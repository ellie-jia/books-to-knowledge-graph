import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  DEFAULT_PORTABLE_EXCERPT_POLICY,
  collectionCurationSchema,
  publicationSourceManifestSchema,
  type BookManifest,
  type PublicationSourceManifest,
} from "@bkg/schema";
import { parse as parseYaml } from "yaml";
import { assertPortableTree } from "../assert-partitions.js";
import { canonicalJsonFile } from "../canonical-json.js";
import { curationToCompileInput, fixtureToCompileInput, type CompileInput } from "../compile-input.js";
import { loadCuration, type LoadedCuration } from "../curation/load-curation.js";
import { hashCanonical } from "../fingerprint.js";
import { loadAuthoritativeIdentity } from "../identity-ledger.js";
import { loadFixture } from "../load-fixture.js";
import { CURATION_COLLECTIONS_DIR, DIST_SKILLS_DIR } from "../paths.js";
import { resolveSkillDestination } from "../skill/manifest.js";
import type { OutputFile } from "../write-outputs.js";
import type { PortableAuthorityDocument } from "./artifact-scan.js";
import {
  assertAuthorityInventoryUnchanged,
  captureAuthorityInventory,
  createFilesystemReader,
  createInventoryReader,
  type AuthorityReader,
  type AuthorityInventory,
} from "./authority-inventory.js";
import {
  buildPublicationCandidate,
  computeCandidateOutputManifestHash,
  computeTransactionTargets,
  type BuildCandidateCollectionInput,
  type BuildCandidateResult,
} from "./build-candidate.js";
import { buildPublicationReport, type BuildReportVersions } from "./build-report.js";
import { defaultRunGit, runGitPreflight, type RunGit } from "./git-preflight.js";
import { buildIsolationPlan, projectCompileInput } from "./isolation.js";
import { withPublicationWriteLock, type PublicationWriteContext } from "./publication-lock.js";
import { buildPublicationSourceManifest } from "./source-manifest.js";
import {
  beginPublicationTransaction,
  commitPublicationTransactionSafely,
  discardPublicationCandidate,
  recoverPublication,
  sealPublicationCandidate,
  type PublicationTransactionHandle,
} from "./transaction.js";
import { captureWebAssetInventory } from "./web-assets.js";
import type { BuildReport } from "@bkg/schema";

/** Vite always builds the Web shell to this fixed, gitignored path (never the repo-root dist/). */
const WEB_DIST_RELATIVE_PATH = "packages/web/dist";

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
};

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

type CollectionMeta = {
  readonly routeKey: string;
  readonly collectionId: string;
  readonly bookKeys: readonly string[];
  readonly skillRelativePath: string;
};

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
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
      portableAuthorityDocuments: [],
      inputSnapshotHash: hashCanonical({ fixture: true, routeKey, curationFingerprint: original.curationFingerprint }),
      dryRun: options.dryRun,
      deps,
    });
  });
}

async function readCollectionYaml(
  workspaceRoot: string,
  routeKey: string,
): Promise<{ readonly collectionId: string; readonly bookKeys: readonly string[] }> {
  const path = join(workspaceRoot, CURATION_COLLECTIONS_DIR, routeKey, "collection.yaml");
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    throw new Error(`无法读取 ${routeKey} 的 collection.yaml：${path}`, { cause: error });
  }
  const collection = collectionCurationSchema.parse(parseYaml(raw));
  return { collectionId: collection.id, bookKeys: collection.bookKeys };
}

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

  const discovered = new Map<string, { collectionId: string; bookKeys: readonly string[] }>();
  for (const routeKey of options.routeKeys) {
    discovered.set(routeKey, await readCollectionYaml(workspaceRoot, routeKey));
  }
  const allBookKeys = sortedUnique([...discovered.values()].flatMap((entry) => entry.bookKeys));

  await lockContext.withSortedBookLocks(allBookKeys, async (lockedBookKeys) => {
    // Step 6: inventory-before，并断言其 route/book 集合与 discovery/已锁集合完全一致。
    const inventoryBefore = await captureAuthorityInventory(workspaceRoot, options.routeKeys, {
      getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint,
    });
    assertInventoryMatchesDiscovery(inventoryBefore, options.routeKeys, discovered, lockedBookKeys);

    // Step 7: 从 AuthorityReader 加载 curation 与 Gate 1。
    const reader = createInventoryReader(inventoryBefore);
    const anchorResolverFingerprint = inventoryBefore.resolverFingerprint;
    const loadedByRoute = new Map<string, LoadedCuration>();
    for (const routeKey of options.routeKeys) {
      loadedByRoute.set(routeKey, await loadCuration(workspaceRoot, routeKey, { anchorResolverFingerprint, reader }));
    }

    // Step 8: inventory-after 并比较——发现读取期间发生的漂移。
    const inventoryAfterLoad = await captureAuthorityInventory(workspaceRoot, options.routeKeys, {
      getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint,
    });
    assertAuthorityInventoryUnchanged(inventoryBefore, inventoryAfterLoad);

    const now = deps.clock ?? (() => new Date().toISOString());
    const collectionInputs: BuildCandidateCollectionInput[] = [];
    const collections: CollectionMeta[] = [];
    const portableAuthorityDocuments: PortableAuthorityDocument[] = [];

    for (const routeKey of options.routeKeys) {
      const loaded = loadedByRoute.get(routeKey)!;
      const original = curationToCompileInput(loaded);
      const plan = buildIsolationPlan(original);
      const projected = projectCompileInput(original, plan);
      const mode: "normal" | "degraded" = loaded.isolatedSourceRefs.length > 0 ? "degraded" : "normal";
      await deps.assertGate1PassedForPublish(workspaceRoot, loaded, projected, mode, reader);

      const skillTarget = await resolveSkillDestination(
        workspaceRoot,
        loaded.collection.skillOutputPath,
        loaded.collection.skill_name,
      );
      const previousIdentity = await loadAuthoritativeIdentity(workspaceRoot, original, { reader });
      const sourceManifest = buildPublicationSourceManifest(loaded.collection, loaded.books, inventoryAfterLoad, {
        now,
      });

      collectionInputs.push({
        original,
        skillRelativePath: skillTarget.relativePath,
        previousIdentity,
        sourceManifest,
      });
      collections.push({
        routeKey,
        collectionId: loaded.collection.id,
        bookKeys: loaded.collection.bookKeys,
        skillRelativePath: skillTarget.relativePath,
      });

      for (const book of loaded.books) {
        portableAuthorityDocuments.push({
          path: `curation/books/${book.manifest.bookKey}/book-map.yaml`,
          kind: "book-map",
          parsedValue: book.bookMap,
        });
      }
      portableAuthorityDocuments.push({
        path: `${CURATION_COLLECTIONS_DIR}/${routeKey}/connections.yaml`,
        kind: "connections",
        parsedValue: loaded.connections,
      });
      portableAuthorityDocuments.push({
        path: `${CURATION_COLLECTIONS_DIR}/${routeKey}/synthesis.yaml`,
        kind: "synthesis",
        parsedValue: loaded.synthesis,
      });
      portableAuthorityDocuments.push({
        path: `${CURATION_COLLECTIONS_DIR}/${routeKey}/views`,
        kind: "views",
        parsedValue: loaded.views,
      });
    }

    await finishPublish({
      workspaceRoot,
      collections,
      collectionInputs,
      portableAuthorityDocuments,
      inputSnapshotHash: inventoryBefore.inventoryHash,
      dryRun: options.dryRun,
      finalInventoryCheck: { inventoryBefore, routeKeys: options.routeKeys, getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint },
      deps,
    });
  });
}

function assertInventoryMatchesDiscovery(
  inventory: AuthorityInventory,
  routeKeys: readonly string[],
  discovered: ReadonlyMap<string, { readonly collectionId: string; readonly bookKeys: readonly string[] }>,
  lockedBookKeys: readonly string[],
): void {
  const collectionRoot = inventory.directories.find((directory) => directory.path === CURATION_COLLECTIONS_DIR);
  if (!collectionRoot || collectionRoot.state !== "listed") {
    throw new PublishError(`inventory 中缺少 ${CURATION_COLLECTIONS_DIR}/ 根目录成员`);
  }
  if (JSON.stringify(collectionRoot.entries) !== JSON.stringify([...routeKeys].sort())) {
    throw new PublishError(
      `inventory 捕获的 Collection 集合与 discovery 不一致：${collectionRoot.entries.join(", ")}`,
    );
  }
  const lockedSet = new Set(lockedBookKeys);
  for (const routeKey of routeKeys) {
    const expected = discovered.get(routeKey);
    if (!expected) throw new PublishError(`inventory 断言缺少路由发现结果：${routeKey}`);
    const collectionFile = inventory.files.find(
      (file) => file.path === `${CURATION_COLLECTIONS_DIR}/${routeKey}/collection.yaml`,
    );
    if (!collectionFile || collectionFile.state !== "buffered") {
      throw new PublishError(`inventory 中缺少 ${routeKey} 的 collection.yaml`);
    }
    const collection = collectionCurationSchema.parse(
      parseYaml(Buffer.from(collectionFile.bytes).toString("utf8")),
    );
    if (collection.id !== expected.collectionId) {
      throw new PublishError(`inventory 捕获的 ${routeKey} collectionId 与发现阶段不一致，阻断发布`);
    }
    if (JSON.stringify(sortedUnique(collection.bookKeys)) !== JSON.stringify(sortedUnique(expected.bookKeys))) {
      throw new PublishError(`inventory 捕获的 ${routeKey} bookKeys 与发现阶段不一致，阻断发布`);
    }
    for (const bookKey of collection.bookKeys) {
      if (!lockedSet.has(bookKey)) {
        throw new PublishError(`${routeKey} 引用了未加锁的书籍：${bookKey}，阻断发布`);
      }
    }
  }
}

type FinalInventoryCheck = {
  readonly inventoryBefore: AuthorityInventory;
  readonly routeKeys: readonly string[];
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
};

async function listCandidateFiles(root: string): Promise<OutputFile[]> {
  const results: OutputFile[] = [];
  async function walk(dir: string, relativePath: string): Promise<void> {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
    );
    for (const entry of entries) {
      const absoluteChild = join(dir, entry.name);
      const relativeChild = relativePath ? `${relativePath}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(absoluteChild, relativeChild);
      } else {
        results.push({ path: relativeChild, contents: await readFile(absoluteChild, "utf8") });
      }
    }
  }
  await walk(root, "");
  return results;
}

/**
 * "Mirror hash" 校验（decision list 第 10 步）：Decision 2 承诺 dist/skills/<routeKey> 与项目级
 * skillOutputPath 里的字节完全相同——build-candidate.ts 已经从同一份 renderer 输出写了两遍，
 * 这里从磁盘重新读回两侧文件集合与内容逐一比对，不相信"代码本该保证"这件事本身。
 */
async function assertSkillMirrorsMatch(
  candidateRoot: string,
  collections: readonly CollectionMeta[],
): Promise<void> {
  for (const collection of collections) {
    const distDir = join(candidateRoot, DIST_SKILLS_DIR, collection.routeKey);
    const realDir = join(candidateRoot, ...collection.skillRelativePath.split("/"));
    const distFiles = (await listCandidateFiles(distDir)).sort((left, right) => (left.path < right.path ? -1 : 1));
    const realFiles = (await listCandidateFiles(realDir)).sort((left, right) => (left.path < right.path ? -1 : 1));
    if (
      distFiles.length !== realFiles.length ||
      distFiles.some((file, index) => file.path !== realFiles[index]!.path)
    ) {
      throw new PublishError(`Skill 双出口文件集合不一致：${collection.routeKey}`);
    }
    for (const [index, file] of distFiles.entries()) {
      if (file.contents !== realFiles[index]!.contents) {
        throw new PublishError(`Skill 双出口内容不一致：${collection.routeKey}/${file.path}`);
      }
    }
  }
}

function sanitizeForPathSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "_");
}

/**
 * dry-run preview 固定写入 `.work/releases/dry-run/<inventoryHash>/preview/`，只包含可携带 Skill
 * 与 canonical build-report.json，绝不复制 local-sources。相同 inventory 覆盖同一 preview；
 * 整树替换（先删后写）保证不会残留一份旧 preview 遗留的文件。每个 Collection 的 Skill 文件
 * 去掉 `dist/skills/<routeKey>/` 前缀后直接落在 preview 根（`preview/SKILL.md`），方便人工
 * 直接打开检查；多 Collection 时改为按 routeKey 分子目录，避免互相覆盖。
 */
async function writeDryRunPreview(
  workspaceRoot: string,
  inputSnapshotHash: string,
  candidateRoot: string,
  collections: readonly CollectionMeta[],
): Promise<string> {
  const previewRoot = join(
    workspaceRoot,
    ".work/releases/dry-run",
    sanitizeForPathSegment(inputSnapshotHash),
    "preview",
  );
  await rm(previewRoot, { recursive: true, force: true });
  await mkdir(previewRoot, { recursive: true });

  const flatten = collections.length === 1;
  for (const collection of collections) {
    const distSkillsSource = join(candidateRoot, DIST_SKILLS_DIR, collection.routeKey);
    if (await pathExists(distSkillsSource)) {
      const destination = flatten ? previewRoot : join(previewRoot, collection.routeKey);
      await cp(distSkillsSource, destination, { recursive: true });
    }
  }
  await cp(join(candidateRoot, "build-report.json"), join(previewRoot, "build-report.json"));

  return previewRoot;
}

function printGate2cSummary(result: BuildCandidateResult, report: BuildReport, dryRun: boolean): void {
  const lines = [
    `compile publish：status=${result.status}${dryRun ? "（dry-run，未提交）" : ""}`,
    `publicationFingerprint=${report.publicationFingerprint}`,
    ...result.collections.map(
      (summary) =>
        `  - ${summary.routeKey}: ${summary.decision.status}` +
        `（nodes=${summary.nodeCount}, crossBookEdges=${summary.crossBookEdgeCount}, presentations=${summary.presentationCount}）`,
    ),
    `excerptBudget: ${report.excerptBudget.usedGraphemes}/${report.excerptBudget.maxGraphemes} graphemes across ${report.excerptBudget.bookCount} books`,
    `securityScan: ${report.securityScan.findingCount} findings（${report.securityScan.blockingFindingCount} blocking）`,
  ];
  console.log(lines.join("\n"));
}

type FinishPublishArgs = {
  readonly workspaceRoot: string;
  readonly collections: readonly CollectionMeta[];
  readonly collectionInputs: readonly BuildCandidateCollectionInput[];
  readonly portableAuthorityDocuments: readonly PortableAuthorityDocument[];
  readonly inputSnapshotHash: string;
  readonly dryRun: boolean;
  readonly finalInventoryCheck?: FinalInventoryCheck;
  readonly deps: RunPublishDeps;
};

/**
 * Steps 9-14，共享于 fixture 与正式发布：构建候选、写 build-report、seal、Git preflight、
 * 可选的最终 inventory CAS，然后要么 dry-run 写 preview 要么 commit。commit 开始前的失败会在
 * finally 中丢弃候选；commit 开始后的失败只能由 transaction recovery 回滚或续完，绝不能再用
 * candidate discard 删除 ACTIVE journal/backup。
 */
async function finishPublish(args: FinishPublishArgs): Promise<void> {
  const { workspaceRoot, collections, collectionInputs, portableAuthorityDocuments, inputSnapshotHash, dryRun, finalInventoryCheck, deps } =
    args;

  const targets = computeTransactionTargets(collections);
  const handle: PublicationTransactionHandle = await beginPublicationTransaction(workspaceRoot, targets);

  let commitStarted = false;
  let committed = false;
  try {
    // Web shell inventory-before: captured after the lock, before the candidate is assembled,
    // mirroring the authority inventory CAS pattern (Decision 4).
    const webAssetsBefore = await captureWebAssetInventory(join(workspaceRoot, WEB_DIST_RELATIVE_PATH));

    const result = await buildPublicationCandidate(collectionInputs, {
      candidateRoot: handle.candidateRoot,
      portableAuthorityDocuments,
      webAssets: webAssetsBefore,
      portableExcerptPolicy: DEFAULT_PORTABLE_EXCERPT_POLICY,
    });

    if (result.status === "blocked") {
      const reason =
        result.scanReport.blockingFindingCount > 0
          ? `安全扫描发现 ${result.scanReport.blockingFindingCount} 个 blocking finding`
          : "release gate 判定为 blocked";
      throw new PublishError(`发布被阻断：${reason}`);
    }

    const outputManifestHash = await computeCandidateOutputManifestHash(handle.candidateRoot);
    const buildReport = buildPublicationReport(
      {
        status: result.status,
        collections: result.collections,
        excerptBudget: result.excerptBudget,
        securityScan: result.scanReport,
        inputSnapshotHash,
        outputManifestHash,
        portableExcerptPolicy: DEFAULT_PORTABLE_EXCERPT_POLICY,
      },
      {
        ...(deps.clock ? { clock: deps.clock } : {}),
        ...(deps.runtimeVersions ? { runtimeVersions: deps.runtimeVersions } : {}),
      },
    );
    await writeFile(join(handle.candidateRoot, "build-report.json"), canonicalJsonFile(buildReport), "utf8");

    // Step 9 结束：fsync 并 seal candidate。
    await sealPublicationCandidate(workspaceRoot, handle);

    // Step 10：workspace budget 已经在 buildPublicationCandidate 内完成；这里做 partition、
    // Git preflight、mirror hash。
    const candidateFiles = await listCandidateFiles(handle.candidateRoot);
    assertPortableTree(candidateFiles);
    const skillTargets = collections.map((collection) => ({ relativePath: collection.skillRelativePath }));
    const runGit = deps.runGit ?? defaultRunGit;
    await runGitPreflight(workspaceRoot, skillTargets, { runGit });
    await assertSkillMirrorsMatch(handle.candidateRoot, collections);

    // Step 11：最终重新枚举并 CAS authority，再运行一次 Git preflight。
    if (finalInventoryCheck) {
      const inventoryFinal = await captureAuthorityInventory(workspaceRoot, finalInventoryCheck.routeKeys, {
        getAnchorResolverFingerprint: finalInventoryCheck.getAnchorResolverFingerprint,
      });
      assertAuthorityInventoryUnchanged(finalInventoryCheck.inventoryBefore, inventoryFinal);
    }

    // Web shell inventory-after: same CAS semantics as authority inventory (Decision 4) — a Web
    // shell that changed on disk during this publish must block commit and leave dist/ untouched,
    // never race a half-old, half-new bundle into the atomically-committed candidate.
    const webAssetsFinal = await captureWebAssetInventory(join(workspaceRoot, WEB_DIST_RELATIVE_PATH));
    if (webAssetsFinal.inventoryHash !== webAssetsBefore.inventoryHash) {
      throw new PublishError(
        `Web shell（${WEB_DIST_RELATIVE_PATH}）在发布期间发生变化，阻断发布并保留上一版 dist/`,
      );
    }

    await runGitPreflight(workspaceRoot, skillTargets, { runGit });

    if (dryRun) {
      const previewRoot = await writeDryRunPreview(workspaceRoot, inputSnapshotHash, handle.candidateRoot, collections);
      console.log(`compile publish --dry-run：预览已写入 ${previewRoot}（未提交事务，未推进权威账本）`);
      printGate2cSummary(result, buildReport, true);
      return;
    }

    // Step 13：commit。
    commitStarted = true;
    await commitPublicationTransactionSafely(workspaceRoot, handle);
    committed = true;
    printGate2cSummary(result, buildReport, false);
  } finally {
    if (!committed && !commitStarted) {
      await discardPublicationCandidate(workspaceRoot, handle);
    }
  }
}
