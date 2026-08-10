import { readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  publicationSourceManifestSchema,
  type BookManifest,
  type PublicationSourceManifest,
  type WorkflowPublicationReceipt,
} from "@bkg/schema";
import { fixtureToCompileInput, type CompileInput } from "../compile-input.js";
import { createFilesystemReader, type AuthorityReader } from "./authority-inventory.js";
import { type BuildCandidateCollectionInput } from "./build-candidate.js";
import { collectPortableAuthorityDocuments } from "./portable-authority-documents.js";
import type { BuildReportVersions } from "./build-report.js";
import type { RunGit } from "./git-preflight.js";
import { loadAuthoritativeIdentity } from "../identity-ledger.js";
import { loadFixture } from "../load-fixture.js";
import { CURATION_COLLECTIONS_DIR } from "../paths.js";
import { resolveSkillDestination } from "../skill/manifest.js";
import { hashCanonical } from "../fingerprint.js";
import type { LoadedCuration } from "../curation/load-curation.js";
import { withPublicationWriteLock, type PublicationWriteContext } from "./publication-lock.js";
import { finishPublish, runPublicationOverlayUnderLock, type CollectionMeta } from "./overlay.js";
import { recoverPublication } from "./transaction.js";

export class PublishError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PublishError";
  }
}

export type RunPublishOptions = {
  readonly routeKeys: readonly string[];
  readonly allowFixture: boolean;
  readonly dryRun: boolean;
};

export type RunPublishDeps = {
  readonly workspaceRoot: string;
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
  readonly assertGate1PassedForPublish: (
    workspaceRoot: string,
    original: LoadedCuration,
    projected: CompileInput,
    mode: "normal" | "degraded",
    reader: AuthorityReader,
  ) => Promise<void>;
  readonly runGit?: RunGit;
  readonly clock?: () => string;
  readonly runtimeVersions?: () => BuildReportVersions;
  /** Published Agent runs whose receipts must be refreshed atomically with a plain all-route republish. */
  readonly republishReceipts?: readonly WorkflowPublicationReceipt[];
};

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** Dedupes while preserving first-seen order — unlike bookKeys, sourceInputs order is user-meaningful. */
function dedupePreservingOrder(values: readonly string[]): string[] {
  const seen: string[] = [];
  for (const value of values) {
    if (!seen.includes(value)) seen.push(value);
  }
  return seen;
}

/** publish 版的 main() 入口：解析后的选项 + 注入依赖，编排 decision list 的第 2-14 步。 */
export async function runPublish(options: RunPublishOptions, deps: RunPublishDeps): Promise<void> {
  if (options.routeKeys.length === 0) throw new PublishError("缺少必需参数 --route");
  if (new Set(options.routeKeys).size !== options.routeKeys.length) {
    throw new PublishError("--route 不得重复");
  }

  const workspaceRoot = resolve(deps.workspaceRoot);
  const isFixtureWorkspace = await pathExists(join(workspaceRoot, "fixture.json"));
  if (isFixtureWorkspace && !options.allowFixture) {
    throw new PublishError(
      `${workspaceRoot} 是 synthetic fixture（存在 fixture.json）。compile publish 面向正式发布，` +
        `需要显式传入 --allow-fixture 才能发布 fixture 数据。`,
    );
  }

  await withPublicationWriteLock(workspaceRoot, async (lockContext) => {
    // Step 3: journal-only recovery — 必须是拿到锁之后做的第一件事，早于任何新工作。
    await recoverPublication(workspaceRoot);

    if (isFixtureWorkspace) {
      await runFixturePublish(workspaceRoot, options, deps, lockContext);
    } else {
      await runFormalPublish(workspaceRoot, options, deps, lockContext);
    }
  });
}

function inferFormat(sourceFile: string): string {
  const dot = sourceFile.lastIndexOf(".");
  return dot >= 0 ? sourceFile.slice(dot + 1).toLowerCase() : "";
}

/**
 * fixture 工作区没有可流式哈希的原始输入文件，也没有正式的 AuthorityInventory；
 * 直接用 Book Package manifest 已经记录的历史事实构造一份形状合法的 SourceManifest，
 * 仅供发布链路的机制性验证使用（--allow-fixture 是仅用于本地/测试的路径）。
 */
function buildFixtureSourceManifest(
  collectionId: string,
  sourceInputs: readonly string[],
  books: readonly { readonly manifest: BookManifest }[],
  now: () => string,
): PublicationSourceManifest {
  const descriptor = books[0]!.manifest.parserDescriptor;
  return publicationSourceManifestSchema.parse({
    collectionId,
    sourceInputs: dedupePreservingOrder(sourceInputs),
    parserVersion: descriptor.parserCodeVersion,
    parserConfigHash: descriptor.parserConfigHash,
    parserFingerprint: descriptor.parserFingerprint,
    anchorResolverFingerprint: "resolver_fixture0000",
    scannedAt: now(),
    files: [...books]
      .map((book) => ({
        sourceKey: book.manifest.bookKey,
        relativePath: book.manifest.sourceFile,
        format: inferFormat(book.manifest.sourceFile),
        size: 0,
        modifiedAt: now(),
        sha256: book.manifest.sourceSha256,
        bookKey: book.manifest.bookKey,
        sourceGranularity: book.manifest.sourceGranularity,
        traceabilityStatus: book.manifest.traceabilityStatus,
      }))
      .sort((left, right) => (left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0)),
  });
}

async function runFixturePublish(
  workspaceRoot: string,
  options: RunPublishOptions,
  deps: RunPublishDeps,
  lockContext: PublicationWriteContext,
): Promise<void> {
  if (options.routeKeys.length !== 1) {
    throw new PublishError("--allow-fixture 一次只支持一个 --route");
  }
  const routeKey = options.routeKeys[0]!;
  const fixture = await loadFixture(workspaceRoot);
  if (fixture.routeKey !== routeKey) {
    throw new PublishError(`--route ${routeKey} 与 fixture.json 记录的 routeKey（${fixture.routeKey}）不一致`);
  }
  const original: CompileInput = fixtureToCompileInput(fixture);
  const bookKeys = original.books.map((book) => book.manifest.bookKey);
  const now = deps.clock ?? (() => new Date().toISOString());

  await lockContext.withSortedBookLocks(bookKeys, async () => {
    const reader = createFilesystemReader(workspaceRoot);
    const previousIdentity = await loadAuthoritativeIdentity(workspaceRoot, original, { reader });
    const skillTarget = await resolveSkillDestination(
      workspaceRoot,
      original.collection.skillOutputPath,
      original.collection.skill_name,
    );
    const sourceManifest = buildFixtureSourceManifest(
      original.collection.id,
      original.collection.sourceInputs,
      original.books,
      now,
    );

    const collectionInput: BuildCandidateCollectionInput = {
      original,
      skillRelativePath: skillTarget.relativePath,
      previousIdentity,
      sourceManifest,
    };
    const meta: CollectionMeta = {
      routeKey,
      collectionId: original.collection.id,
      bookKeys,
      skillRelativePath: skillTarget.relativePath,
    };

    await finishPublish({
      workspaceRoot,
      collections: [meta],
      collectionInputs: [collectionInput],
      portableAuthorityDocuments: collectPortableAuthorityDocuments([fixture]),
      inputSnapshotHash: hashCanonical({ fixture: true, routeKey, curationFingerprint: original.curationFingerprint }),
      dryRun: options.dryRun,
      deps,
    });
  });
}

/**
 * 兼容 wrapper：一次性发布全部声明的 Collection（与 compile staging 相同的规则），全部从
 * authority root 加载——`runPublicationOverlayUnderLock` 的 candidate map 传空。真正的路由发现/
 * 加锁/inventory CAS/candidate 构建/commit 逻辑都在 overlay.ts 里，这里不重复一份。
 */
async function runFormalPublish(
  workspaceRoot: string,
  options: RunPublishOptions,
  deps: RunPublishDeps,
  lockContext: PublicationWriteContext,
): Promise<void> {
  // Step 4: 正式发布必须在一次原子输出中包含全部声明的 Collection（与 compile staging 相同的规则）。
  const declaredRoutes = (await readdir(join(workspaceRoot, CURATION_COLLECTIONS_DIR), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const requestedRoutes = [...options.routeKeys].sort();
  if (JSON.stringify(declaredRoutes) !== JSON.stringify(requestedRoutes)) {
    throw new PublishError(
      "正式发布必须在一次原子输出中包含全部 Collection。" +
        `当前声明：${declaredRoutes.join(", ")}；本次请求：${requestedRoutes.join(", ")}`,
    );
  }

  await runPublicationOverlayUnderLock({
    workspaceRoot,
    lockContext,
    authorityRouteKeys: options.routeKeys,
    candidateRoutes: new Map(),
    replacedRouteKeys: [],
    removedRouteKeys: [],
    dryRun: options.dryRun,
    deps,
  });
}
