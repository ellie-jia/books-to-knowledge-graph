import { cp, lstat, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import {
  DEFAULT_PORTABLE_EXCERPT_POLICY,
  collectionCurationSchema,
  publicationSourceManifestSchema,
  type BuildReport,
  type PublicationSourceManifest,
} from "@bkg/schema";
import { parse as parseYaml } from "yaml";
import { assertPortableTree } from "../assert-partitions.js";
import { canonicalJsonFile } from "../canonical-json.js";
import { curationToCompileInput } from "../compile-input.js";
import { loadCandidateCuration, loadCuration, type LoadedCuration } from "../curation/load-curation.js";
import { hashCanonical } from "../fingerprint.js";
import { loadAuthoritativeIdentity } from "../identity-ledger.js";
import { CURATION_COLLECTIONS_DIR, DIST_SKILLS_DIR } from "../paths.js";
import { resolveSkillDestination } from "../skill/manifest.js";
import type { OutputFile } from "../write-outputs.js";
import type { PortableAuthorityDocument } from "./artifact-scan.js";
import { collectPortableAuthorityDocuments } from "./portable-authority-documents.js";
import {
  assertAuthorityInventoryUnchanged,
  captureAuthorityInventory,
  createInventoryReader,
  type AuthorityInventory,
} from "./authority-inventory.js";
import {
  buildPublicationCandidate,
  computeCandidateOutputManifestHash,
  computeTransactionTargets,
  computeWorkflowReceiptTarget,
  type BuildCandidateCollectionInput,
  type BuildCandidateResult,
} from "./build-candidate.js";
import { buildPublicationReport } from "./build-report.js";
import { defaultRunGit, runGitPreflight } from "./git-preflight.js";
import { buildIsolationPlan, projectCompileInput } from "./isolation.js";
import { hasCompleteAgentPromotionCommitments } from "../agent-curation/promotion-commitments.js";
import type { PublicationWriteContext } from "./publication-lock.js";
import type { RunPublishDeps } from "./publish.js";
import { buildPublicationSourceManifest } from "./source-manifest.js";
import {
  beginPublicationTransaction,
  commitPublicationTransactionSafely,
  discardPublicationCandidate,
  sealPublicationCandidate,
  type PublicationTransactionHandle,
} from "./transaction.js";
import { captureWebAssetInventory } from "./web-assets.js";
import { buildWorkflowPublicationReceipt, captureTargetContentHashes } from "../workflow/publication-receipt.js";
import { assertAuthorityPublicationInvariants } from "./authority-invariants.js";

/** Vite always builds the Web shell to this fixed, gitignored path (never the repo-root dist/). */
const WEB_DIST_RELATIVE_PATH = "packages/web/dist";

export class OverlayError extends Error {
  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = "OverlayError";
  }
}

export type CollectionMeta = {
  readonly routeKey: string;
  readonly collectionId: string;
  readonly bookKeys: readonly string[];
  readonly skillRelativePath: string;
};

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function readCollectionYamlAt(
  root: string,
  routeKey: string,
): Promise<{ readonly collectionId: string; readonly bookKeys: readonly string[] }> {
  const path = join(root, CURATION_COLLECTIONS_DIR, routeKey, "collection.yaml");
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    throw new OverlayError(`无法读取 ${routeKey} 的 collection.yaml：${path}`, { cause: error });
  }
  const collection = collectionCurationSchema.parse(parseYaml(raw));
  return { collectionId: collection.id, bookKeys: collection.bookKeys };
}

function assertInventoryMatchesDiscovery(
  inventory: AuthorityInventory,
  routeKeys: readonly string[],
  discovered: ReadonlyMap<string, { readonly collectionId: string; readonly bookKeys: readonly string[] }>,
  lockedBookKeys: readonly string[],
): void {
  const collectionRoot = inventory.directories.find((directory) => directory.path === CURATION_COLLECTIONS_DIR);
  // A first-ever build in a workspace with no prior Collection at all legitimately has no
  // curation/collections/ directory yet — that is indistinguishable from "listed, zero entries"
  // when routeKeys is itself empty. Any non-empty routeKeys still requires a real "listed" state.
  if (!collectionRoot || (collectionRoot.state !== "listed" && routeKeys.length > 0)) {
    throw new OverlayError(`inventory 中缺少 ${CURATION_COLLECTIONS_DIR}/ 根目录成员`);
  }
  const actualEntries = collectionRoot && collectionRoot.state === "listed" ? collectionRoot.entries : [];
  if (JSON.stringify(actualEntries) !== JSON.stringify([...routeKeys].sort())) {
    throw new OverlayError(`inventory 捕获的 Collection 集合与 discovery 不一致：${actualEntries.join(", ")}`);
  }
  const lockedSet = new Set(lockedBookKeys);
  for (const routeKey of routeKeys) {
    const expected = discovered.get(routeKey);
    if (!expected) throw new OverlayError(`inventory 断言缺少路由发现结果：${routeKey}`);
    const collectionFile = inventory.files.find(
      (file) => file.path === `${CURATION_COLLECTIONS_DIR}/${routeKey}/collection.yaml`,
    );
    if (!collectionFile || collectionFile.state !== "buffered") {
      throw new OverlayError(`inventory 中缺少 ${routeKey} 的 collection.yaml`);
    }
    const collection = collectionCurationSchema.parse(
      parseYaml(Buffer.from(collectionFile.bytes).toString("utf8")),
    );
    if (collection.id !== expected.collectionId) {
      throw new OverlayError(`inventory 捕获的 ${routeKey} collectionId 与发现阶段不一致，阻断发布`);
    }
    if (JSON.stringify(sortedUnique(collection.bookKeys)) !== JSON.stringify(sortedUnique(expected.bookKeys))) {
      throw new OverlayError(`inventory 捕获的 ${routeKey} bookKeys 与发现阶段不一致，阻断发布`);
    }
    for (const bookKey of collection.bookKeys) {
      if (!lockedSet.has(bookKey)) {
        throw new OverlayError(`${routeKey} 引用了未加锁的书籍：${bookKey}，阻断发布`);
      }
    }
  }
}

async function readCandidateSourceManifest(
  candidateWorkspaceRoot: string,
  routeKey: string,
  collectionId: string,
): Promise<PublicationSourceManifest> {
  const path = join(candidateWorkspaceRoot, "compiled/collections", collectionId, "source-manifest.json");
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    throw new OverlayError(`candidate route ${routeKey} 缺少预先构建的 source-manifest.json：${path}`, { cause: error });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new OverlayError(`candidate route ${routeKey} 的 source-manifest.json 无法解析：${path}`, { cause: error });
  }
  const manifest = publicationSourceManifestSchema.parse(parsed);
  if (manifest.collectionId !== collectionId) {
    throw new OverlayError(
      `candidate route ${routeKey} 的 source-manifest.json collectionId（${manifest.collectionId}）` +
        `与 collection.yaml（${collectionId}）不一致`,
    );
  }
  return manifest;
}

async function assertCandidateRootSafe(
  workspaceRoot: string,
  routeKey: string,
  candidateWorkspaceRoot: string,
): Promise<void> {
  const root = resolve(workspaceRoot);
  const candidate = resolve(candidateWorkspaceRoot);
  if (!candidate.startsWith(`${root}${sep}`)) {
    throw new OverlayError(
      `candidate route ${routeKey} 的候选根越界（必须在 workspace 内部）：${candidateWorkspaceRoot}`,
    );
  }
  const info = await lstat(candidate).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!info) {
    throw new OverlayError(`candidate route ${routeKey} 的候选根不存在：${candidateWorkspaceRoot}`);
  }
  if (info.isSymbolicLink()) {
    throw new OverlayError(`candidate route ${routeKey} 的候选根不得是 symbolic link：${candidateWorkspaceRoot}`);
  }
}

export type CandidateRouteMap = ReadonlyMap<string, string>;

export type RunPublicationOverlayOptions = {
  readonly workspaceRoot: string;
  readonly lockContext: PublicationWriteContext;
  /** The full authority route set — including any about to be replaced or removed this round. */
  readonly authorityRouteKeys: readonly string[];
  /** routeKey → an explicit candidate curation root (mirrors the workspace's curation/+compiled/ substructure). */
  readonly candidateRoutes: CandidateRouteMap;
  /** Authority routes superseded by a same-named entry in `candidateRoutes` (an update or a rename's old routeKey). */
  readonly replacedRouteKeys: readonly string[];
  /** Authority routes dropped entirely from the final set (no candidate counterpart). */
  readonly removedRouteKeys: readonly string[];
  readonly dryRun: boolean;
  readonly deps: RunPublishDeps;
};

/**
 * The final published route set is always `authorityRouteKeys − replacedRouteKeys −
 * removedRouteKeys + candidateRoutes.keys()`, sorted and de-duplicated by construction (a `Set`
 * union can't produce a duplicate) — `assertOverlayInputsValid` is what actually guards against a
 * caller passing an ambiguous combination that would make this formula ill-defined.
 */
function computeFinalRouteKeys(options: Pick<RunPublicationOverlayOptions, "authorityRouteKeys" | "candidateRoutes" | "replacedRouteKeys" | "removedRouteKeys">): string[] {
  const replaced = new Set(options.replacedRouteKeys);
  const removed = new Set(options.removedRouteKeys);
  const finalSet = new Set<string>();
  for (const routeKey of options.authorityRouteKeys) {
    if (!replaced.has(routeKey) && !removed.has(routeKey)) finalSet.add(routeKey);
  }
  for (const routeKey of options.candidateRoutes.keys()) finalSet.add(routeKey);
  return [...finalSet].sort();
}

function assertOverlayInputsValid(options: RunPublicationOverlayOptions): void {
  const { authorityRouteKeys, candidateRoutes, replacedRouteKeys, removedRouteKeys } = options;
  if (new Set(authorityRouteKeys).size !== authorityRouteKeys.length) {
    throw new OverlayError("authorityRouteKeys 不得重复");
  }
  if (new Set(replacedRouteKeys).size !== replacedRouteKeys.length) {
    throw new OverlayError("replacedRouteKeys 不得重复");
  }
  if (new Set(removedRouteKeys).size !== removedRouteKeys.length) {
    throw new OverlayError("removedRouteKeys 不得重复");
  }
  const authoritySet = new Set(authorityRouteKeys);
  const replacedSet = new Set(replacedRouteKeys);
  const removedSet = new Set(removedRouteKeys);
  for (const routeKey of replacedRouteKeys) {
    if (!authoritySet.has(routeKey)) {
      throw new OverlayError(`replacedRouteKeys 引用了不属于 authorityRouteKeys 的 route：${routeKey}`);
    }
    if (removedSet.has(routeKey)) {
      throw new OverlayError(`route 不得同时出现在 replacedRouteKeys 和 removedRouteKeys：${routeKey}`);
    }
  }
  for (const routeKey of removedRouteKeys) {
    if (!authoritySet.has(routeKey)) {
      throw new OverlayError(`removedRouteKeys 引用了不属于 authorityRouteKeys 的 route：${routeKey}`);
    }
  }
  for (const routeKey of candidateRoutes.keys()) {
    if (authoritySet.has(routeKey) && !replacedSet.has(routeKey)) {
      throw new OverlayError(
        `candidate route ${routeKey} 与 authority route 重复，但未声明为 replacedRouteKeys；` +
          "无法判断应从哪一侧加载，阻断发布",
      );
    }
  }
}

/**
 * Runs a full publish where each final route is sourced from either the authority workspace or an
 * explicit candidate curation root, sharing every downstream step (release gate, candidate build,
 * seal, Git preflight, commit) with the plain path via `finishPublish`. Assumes the caller already
 * holds the exclusive publication lock and has already run `recoverPublication` in this same
 * locked session — this function never acquires the lock or runs recovery itself.
 */
export async function runPublicationOverlayUnderLock(options: RunPublicationOverlayOptions): Promise<void> {
  const { workspaceRoot, lockContext, authorityRouteKeys, candidateRoutes, dryRun, deps } = options;
  assertOverlayInputsValid(options);
  for (const [routeKey, candidateWorkspaceRoot] of candidateRoutes) {
    await assertCandidateRootSafe(workspaceRoot, routeKey, candidateWorkspaceRoot);
  }

  const finalRouteKeys = computeFinalRouteKeys(options);

  const discoveredAuthority = new Map<string, { collectionId: string; bookKeys: readonly string[] }>();
  for (const routeKey of authorityRouteKeys) {
    discoveredAuthority.set(routeKey, await readCollectionYamlAt(workspaceRoot, routeKey));
  }
  const discoveredCandidate = new Map<string, { collectionId: string; bookKeys: readonly string[] }>();
  for (const [routeKey, candidateWorkspaceRoot] of candidateRoutes) {
    discoveredCandidate.set(routeKey, await readCollectionYamlAt(candidateWorkspaceRoot, routeKey));
  }

  const allBookKeys = sortedUnique([
    ...[...discoveredAuthority.values()].flatMap((entry) => entry.bookKeys),
    ...[...discoveredCandidate.values()].flatMap((entry) => entry.bookKeys),
  ]);

  await lockContext.withSortedBookLocks(allBookKeys, async (lockedBookKeys) => {
    const inventoryBefore = await captureAuthorityInventory(workspaceRoot, authorityRouteKeys, {
      getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint,
    });
    assertInventoryMatchesDiscovery(inventoryBefore, authorityRouteKeys, discoveredAuthority, lockedBookKeys);

    const reader = createInventoryReader(inventoryBefore);
    const anchorResolverFingerprint = inventoryBefore.resolverFingerprint;

    const loadedAuthority = new Map<string, LoadedCuration>();
    // Freeze and validate the complete authority inventory, including routes that this overlay will
    // replace or remove. A malformed published route cannot use overlay disposition as a bypass.
    for (const routeKey of authorityRouteKeys) {
      loadedAuthority.set(routeKey, await loadCuration(workspaceRoot, routeKey, { anchorResolverFingerprint, reader }));
    }

    const inventoryAfterLoad = await captureAuthorityInventory(workspaceRoot, authorityRouteKeys, {
      getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint,
    });
    assertAuthorityInventoryUnchanged(inventoryBefore, inventoryAfterLoad);
    await assertAuthorityPublicationInvariants({
      workspaceRoot,
      loadedAuthority,
      inventory: inventoryBefore,
    });

    const loadedCandidate = new Map<string, LoadedCuration>();
    for (const [routeKey, candidateWorkspaceRoot] of candidateRoutes) {
      loadedCandidate.set(
        routeKey,
        await loadCandidateCuration(candidateWorkspaceRoot, routeKey, { anchorResolverFingerprint }),
      );
    }

    const now = deps.clock ?? (() => new Date().toISOString());
    const collections: CollectionMeta[] = [];
    const collectionInputs: BuildCandidateCollectionInput[] = [];
    const loadedForPortableScan: LoadedCuration[] = [];

    for (const routeKey of finalRouteKeys) {
      const isCandidate = candidateRoutes.has(routeKey);
      const loaded = isCandidate ? loadedCandidate.get(routeKey)! : loadedAuthority.get(routeKey)!;
      loadedForPortableScan.push(loaded);
      const original = curationToCompileInput(loaded);
      const plan = buildIsolationPlan(original);
      const projected = projectCompileInput(original, plan);
      const mode: "normal" | "degraded" = loaded.isolatedSourceRefs.length > 0 ? "degraded" : "normal";
      if (!hasCompleteAgentPromotionCommitments(loaded)) {
        await deps.assertGate1PassedForPublish(workspaceRoot, loaded, projected, mode, reader);
      }

      const skillTarget = await resolveSkillDestination(
        workspaceRoot,
        loaded.collection.skillOutputPath,
        loaded.collection.skill_name,
      );
      const previousIdentity = await loadAuthoritativeIdentity(workspaceRoot, original, { reader });
      const sourceManifest = isCandidate
        ? await readCandidateSourceManifest(candidateRoutes.get(routeKey)!, routeKey, loaded.collection.id)
        : buildPublicationSourceManifest(loaded.collection, loaded.books, inventoryAfterLoad, { now });

      collectionInputs.push({ original, skillRelativePath: skillTarget.relativePath, previousIdentity, sourceManifest });
      collections.push({
        routeKey,
        collectionId: loaded.collection.id,
        bookKeys: loaded.collection.bookKeys,
        skillRelativePath: skillTarget.relativePath,
      });

    }
    const portableAuthorityDocuments = collectPortableAuthorityDocuments(loadedForPortableScan);

    const inputSnapshotHash = hashCanonical({
      authorityInventoryHash: inventoryBefore.inventoryHash,
      candidateCurationFingerprints: [...candidateRoutes.keys()].sort().map((routeKey) => ({
        routeKey,
        curationFingerprint: loadedCandidate.get(routeKey)!.curationFingerprint,
      })),
    });

    await finishPublish({
      workspaceRoot,
      collections,
      collectionInputs,
      portableAuthorityDocuments,
      inputSnapshotHash,
      dryRun,
      finalInventoryCheck: {
        inventoryBefore,
        routeKeys: authorityRouteKeys,
        getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint,
      },
      deps,
    });
  });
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
      throw new OverlayError(`Skill 双出口文件集合不一致：${collection.routeKey}`);
    }
    for (const [index, file] of distFiles.entries()) {
      if (file.contents !== realFiles[index]!.contents) {
        throw new OverlayError(`Skill 双出口内容不一致：${collection.routeKey}/${file.path}`);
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

export type FinishPublishArgs = {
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
 * Steps 9-14，共享于 fixture 与正式发布（包括 overlay 混合发布）：构建候选、写 build-report、
 * seal、Git preflight、可选的最终 inventory CAS，然后要么 dry-run 写 preview 要么 commit。commit
 * 开始前的失败会在 finally 中丢弃候选；commit 开始后的失败只能由 transaction recovery 回滚或续
 * 完，绝不能再用 candidate discard 删除 ACTIVE journal/backup。
 */
export async function finishPublish(args: FinishPublishArgs): Promise<void> {
  const { workspaceRoot, collections, collectionInputs, portableAuthorityDocuments, inputSnapshotHash, dryRun, finalInventoryCheck, deps } =
    args;

  const nonReceiptTargets = computeTransactionTargets(collections);
  const receiptRefreshes = deps.republishReceipts ?? [];
  const collectionById = new Map(collections.map((collection) => [collection.collectionId, collection]));
  for (const receipt of receiptRefreshes) {
    const collection = collectionById.get(receipt.collectionId);
    if (!collection || collection.routeKey !== receipt.routeKey) {
      throw new OverlayError(`Agent workflow receipt 不属于本次发布 route：${receipt.runId}`);
    }
  }
  const targets = [
    ...nonReceiptTargets,
    ...receiptRefreshes.map((receipt) => computeWorkflowReceiptTarget(receipt.collectionId)),
  ];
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
      throw new OverlayError(`发布被阻断：${reason}`);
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

    if (receiptRefreshes.length > 0) {
      const nonReceiptTargetHashes = await captureTargetContentHashes(handle.candidateRoot, nonReceiptTargets);
      for (const previous of receiptRefreshes) {
        const refreshed = buildWorkflowPublicationReceipt({
          runId: previous.runId,
          requestHash: previous.requestHash,
          operation: previous.operation,
          collectionId: previous.collectionId,
          routeKey: previous.routeKey,
          publicationFingerprint: buildReport.publicationFingerprint,
          changeSummary: previous.changeSummary,
          nonReceiptTargetHashes,
        });
        const target = computeWorkflowReceiptTarget(previous.collectionId);
        const targetPath = join(handle.candidateRoot, ...target.relativePath.split("/"));
        await mkdir(dirname(targetPath), { recursive: true });
        await writeFile(targetPath, canonicalJsonFile(refreshed), "utf8");
      }
    }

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
      throw new OverlayError(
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
