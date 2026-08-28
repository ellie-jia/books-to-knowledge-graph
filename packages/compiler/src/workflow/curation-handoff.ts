import { createHash } from "node:crypto";
import { cp, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import {
  curationBaselineSchema,
  curationCompleteSubmissionSchema,
  curationRequestInputSchema,
  curationRequestSchema,
  guideRecurationAuthoritySnapshotSchema,
  type CandidateBookPackageRef,
  type ChangedSourcesSummary,
  type CurationBaseline,
  type CurationRequest,
  type CurationRequestInput,
  type GateProfile,
  type WorkflowRun,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { CURATION_BOOKS_DIR, CURATION_COLLECTIONS_DIR } from "../paths.js";
import { COMPILED_COLLECTIONS_DIR } from "../paths.js";
import { resolveSkillDestination } from "../skill/manifest.js";
import { readRun } from "./run-store.js";
import { completeDirectBuild } from "./direct-activation.js";
import { applyRenameToCandidateCuration, deriveRenameRouteKey } from "./workflow-publication.js";
import { assertGuideOnlyCandidateMutation } from "./guide-recuration-validation.js";
import { readAuthoritySourceInventoryForUpdate } from "./legacy-source-manifest.js";

function sha256OfFileBytes(bytes: Buffer): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

/**
 * `curation-request.json` / `curation-complete.json`: the handoff contract between the Compiler
 * and the Agent for the `awaiting_curation` stage. The Agent edits YAML directly under the run's
 * candidate curation root; the Compiler never generates or patches curation content itself. See
 * product-spec.md §8.6 "Agent 语义自检".
 */

export class CurationHandoffError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CurationHandoffError";
  }
}

export type { CandidateBookPackageRef, ChangedSourcesSummary, CurationBaseline, CurationRequest, CurationRequestInput, GateProfile };

export function buildCurationRequest(input: CurationRequestInput): CurationRequest {
  const parsed = curationRequestInputSchema.safeParse(input);
  if (!parsed.success) throw new CurationHandoffError(parsed.error.message);
  return curationRequestSchema.parse({ ...parsed.data, requestHash: hashCanonical(parsed.data) });
}

/**
 * The sole safe way to read `curation-request.json` back off disk, mirroring
 * `generation-request.ts`'s `parseAndVerifyGenerationRequest`: structural validation first, then
 * the request's own `requestHash` is independently recomputed from its *other* fields and compared
 * — never just trusted as whatever the file happens to already claim. Only once the file is proven
 * internally consistent is it checked against `boundRequestHash` — the hash captured onto the
 * `awaiting_curation` run itself at the moment this request was persisted (`run.curationRequestHash`).
 * A request edited in place (`requiredSelfChecks` weakened, `affectedBookKeys` narrowed) without its
 * own `requestHash` changing to match is rejected by the first check; a request wholesale replaced
 * by a different, internally-consistent one is rejected by the second.
 */
export function parseAndVerifyCurationRequest(raw: string, boundRequestHash: string): CurationRequest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new CurationHandoffError(
      `curation-request.json 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const request = curationRequestSchema.parse(parsed);
  const { requestHash, ...content } = request;
  const recomputed = hashCanonical(content);
  if (recomputed !== requestHash) {
    throw new CurationHandoffError(
      `curation-request.json 的 requestHash（${requestHash}）与其内容重新计算的结果` +
        `（${recomputed}）不一致；文件可能已被篡改或与其余字段不同步，拒绝信任`,
    );
  }
  if (requestHash !== boundRequestHash) {
    throw new CurationHandoffError(
      `curation-request.json 的 requestHash（${requestHash}）与 run 记录的 curationRequestHash` +
        `（${boundRequestHash}）不一致；request 在 run 进入 awaiting_curation 后已被替换`,
    );
  }
  return request;
}

/**
 * The sole safe way to read `curation-baseline.json` back off disk. Unlike the request, the
 * baseline carries no self-reported hash of its own — it is compared directly against
 * `boundBaselineHash` (`run.curationBaselineHash`, captured at the same moment the request was
 * persisted). A baseline swapped for one that already bakes in the Agent's undeclared edits — which
 * would otherwise make real changes silently vanish from `diffCurationSnapshots` — is rejected here
 * before it ever reaches the diff.
 */
export function parseAndVerifyCurationBaseline(raw: string, boundBaselineHash: string): CurationBaseline {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new CurationHandoffError(
      `curation-baseline.json 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const baseline = curationBaselineSchema.parse(parsed);
  const recomputed = hashCanonical(baseline);
  if (recomputed !== boundBaselineHash) {
    throw new CurationHandoffError(
      `curation-baseline.json 的内容哈希（${recomputed}）与 run 记录的 curationBaselineHash` +
        `（${boundBaselineHash}）不一致；baseline 在 run 进入 awaiting_curation 后已被替换`,
    );
  }
  return baseline;
}

export type SelfCheckResult = {
  readonly checkId: string;
  readonly passed: boolean;
  readonly notes: string;
};

export type CurationCompleteSubmission = import("@bkg/schema").CurationCompleteSubmission;

/** The Agent's submission must reference the exact request and complete every required self-check. */
export function assertSubmissionMatchesRequest(
  request: CurationRequest,
  submission: CurationCompleteSubmission,
): void {
  if (submission.requestHash !== request.requestHash) {
    throw new CurationHandoffError(
      `curation-complete.requestHash（${submission.requestHash}）与当前 request hash` +
        `（${request.requestHash}）不一致；request 在提交前已发生变化，需要重新确认`,
    );
  }
  const submitted = new Map(submission.selfCheckResults.map((result) => [result.checkId, result]));
  const missing = request.requiredSelfChecks.filter((checkId) => !submitted.has(checkId));
  if (missing.length > 0) {
    throw new CurationHandoffError(`curation-complete 缺少必须完成的自检项：${missing.join(", ")}`);
  }
  const extra = [...submitted.keys()].filter((checkId) => !request.requiredSelfChecks.includes(checkId)).sort();
  if (extra.length > 0) {
    throw new CurationHandoffError(`curation-complete 包含本次 request 未要求的自检项：${extra.join(", ")}`);
  }
  const failed = [...submitted.values()].filter((result) => !result.passed).map((result) => result.checkId);
  if (failed.length > 0) {
    throw new CurationHandoffError(`curation-complete 中以下自检项未通过：${failed.join(", ")}`);
  }
}

/** Remote execution is only permitted under the exact mode/provider the user confirmed. */
export function assertSubmissionMatchesGenerationDecision(
  run: Extract<WorkflowRun, { status: "awaiting_curation" }>,
  submission: CurationCompleteSubmission,
): void {
  const decision = run.generationDecision;
  if (!decision) {
    throw new CurationHandoffError("awaiting_curation run 缺少 generationDecision");
  }
  if (submission.executionMode !== decision.executionMode || submission.provider !== decision.provider) {
    throw new CurationHandoffError(
      `curation-complete 的 executionMode/provider（${submission.executionMode}/${submission.provider ?? "null"}）` +
        `与已确认配置（${decision.executionMode}/${decision.provider ?? "null"}）不一致`,
    );
  }
}

// --- Seeding (update only) ------------------------------------------------------------------------

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/**
 * `update` seeds the candidate curation root with a full copy of the current authoritative
 * curation (the Collection's own directory plus every one of its declared books, not just the
 * affected ones) so the Agent always edits a complete, coherent snapshot — never a partial one it
 * would have to reconstruct context for. `build` never calls this: its candidate curation root
 * starts empty and is populated by the Agent from scratch.
 *
 * A book's `anchors.lock.json` is excluded from this copy when the candidate root already has one
 * — conditional-analyze (workflow/update-coordinator.ts's `processConditionalAnalyze`, run earlier
 * in the same `update`) already wrote a freshly migrated candidate lock there for every
 * modified/rebuild-required/newly-assigned bookKey, reflecting the *current* candidate Book
 * Package's sourceSha256. Overwriting it with authority's still-old lock here would silently pair
 * a new Book Package with a stale lock, which `inspectFormalLockSources` then rejects at publish
 * time as `lock 的 migration.sourceSha256 与当前 Book Package 不一致`. `unchanged`/`renamed`
 * bookKeys never get a candidate lock from conditional-analyze, so they still take a full,
 * untouched mirror of authority's lock here, exactly as before.
 */
export async function seedCandidateCurationForUpdate(
  workspaceRoot: string,
  routeKey: string,
  candidateCurationRoot: string,
  collectionBookKeys: readonly string[],
): Promise<void> {
  const root = resolve(workspaceRoot);
  const candidateRoot = resolve(candidateCurationRoot);

  await cp(
    join(root, CURATION_COLLECTIONS_DIR, routeKey),
    join(candidateRoot, "collections", routeKey),
    { recursive: true },
  );
  for (const bookKey of collectionBookKeys) {
    const candidateBookDir = join(candidateRoot, "books", bookKey);
    const candidateAlreadyHasFreshLock = await pathExists(join(candidateBookDir, "anchors.lock.json"));
    await cp(join(root, CURATION_BOOKS_DIR, bookKey), candidateBookDir, {
      recursive: true,
      ...(candidateAlreadyHasFreshLock
        ? { filter: (source: string) => basename(source) !== "anchors.lock.json" }
        : {}),
    });
  }
}

// --- Candidate diff verification -------------------------------------------------------------------

/** relativePath (within the curation root) -> sha256 of file content. Symlinks are rejected, not followed. */
export type CurationTreeSnapshot = ReadonlyMap<string, string>;

async function walk(absoluteDir: string, relativeDir: string, out: Map<string, string>): Promise<void> {
  let entries;
  try {
    entries = await readdir(absoluteDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      throw new CurationHandoffError(`候选 curation 中不得包含 symbolic link：${join(relativeDir, entry.name)}`);
    }
    const childAbsolute = join(absoluteDir, entry.name);
    const childRelative = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await walk(childAbsolute, childRelative, out);
    } else if (entry.isFile()) {
      const bytes = await readFile(childAbsolute);
      out.set(childRelative, sha256OfFileBytes(bytes));
    }
  }
}

/** Snapshots every file under a candidate curation root, keyed by path relative to that root. */
export async function snapshotCurationTree(curationRoot: string): Promise<CurationTreeSnapshot> {
  const out = new Map<string, string>();
  await walk(resolve(curationRoot), "", out);
  return out;
}

export function hashCurationTreeSnapshot(snapshot: CurationTreeSnapshot): string {
  return hashCanonical([...snapshot.entries()]
    .map(([relativePath, sha256]) => ({ relativePath, sha256 }))
    .sort((left, right) => left.relativePath.localeCompare(right.relativePath)));
}

export async function assertReadyCurationCandidateUnchanged(workspaceRoot: string, runId: string): Promise<void> {
  const root = resolve(workspaceRoot);
  let submissionRaw: string;
  try {
    submissionRaw = await readFile(join(root, `.work/collections/${runId}/curation-complete.json`), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  const submission = curationCompleteSubmissionSchema.parse(JSON.parse(submissionRaw));
  const current = await snapshotCurationTree(join(root, `.work/collections/${runId}/curation`));
  if (hashCurationTreeSnapshot(current) !== submission.candidateCurationHash) {
    throw new CurationHandoffError("candidate curation 在完成验收后发生了变化；拒绝发布未经确认的内容");
  }
}

export type CurationDiff = {
  readonly changed: readonly string[];
  readonly added: readonly string[];
  readonly removed: readonly string[];
};

/** Compares two snapshots of the same curation root taken before/after the Agent's edits. */
export function diffCurationSnapshots(before: CurationTreeSnapshot, after: CurationTreeSnapshot): CurationDiff {
  const changed: string[] = [];
  const added: string[] = [];
  const removed: string[] = [];
  for (const [path, hash] of after) {
    const previousHash = before.get(path);
    if (previousHash === undefined) added.push(path);
    else if (previousHash !== hash) changed.push(path);
  }
  for (const path of before.keys()) {
    if (!after.has(path)) removed.push(path);
  }
  const sortFn = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return { changed: changed.sort(sortFn), added: added.sort(sortFn), removed: removed.sort(sortFn) };
}

/** The path prefixes (relative to the candidate curation root) an Agent may modify for this run. */
export function allowedCurationScope(routeKey: string, affectedBookKeys: readonly string[]): readonly string[] {
  return [`collections/${routeKey}/`, ...affectedBookKeys.map((bookKey) => `books/${bookKey}/`)];
}

/**
 * Cross-checks the Agent's `modifiedFiles` claim against the real candidate diff: every actually
 * changed/added/removed file must be declared (no silent under-reporting), and every actually
 * changed/added/removed file must fall within `allowedScope` (no reaching outside the declared
 * Collection/Book range) — regardless of whether it was declared. Declaring a file that turned out
 * unchanged is not an error; only under-reporting and scope violations block the handoff.
 */
export function assertCurationCompleteMatchesCandidateDiff(
  diff: CurationDiff,
  claimedModifiedFiles: readonly string[],
  allowedScope: readonly string[],
): void {
  const claimed = new Set(claimedModifiedFiles);
  const actuallyTouched = [...diff.changed, ...diff.added, ...diff.removed].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const underReported = actuallyTouched.filter((path) => !claimed.has(path));
  if (underReported.length > 0) {
    throw new CurationHandoffError(
      `候选 curation 中以下文件实际发生了变化，但未出现在 modifiedFiles 声明中：${underReported.join(", ")}`,
    );
  }

  const inScope = (path: string) => allowedScope.some((prefix) => path.startsWith(prefix));
  const outOfScope = actuallyTouched.filter((path) => !inScope(path));
  if (outOfScope.length > 0) {
    throw new CurationHandoffError(
      `以下文件的变更超出本次 request 宣告的 Collection/Book 范围：${outOfScope.join(", ")}`,
    );
  }
}

/** Convenience: relativize an absolute path for callers that walked the tree with `node:path`. */
export function toCurationRelativePath(curationRoot: string, absolutePath: string): string {
  return relative(resolve(curationRoot), absolutePath).split("\\").join("/");
}

/** Exported so `chapter-analysis/finalize.ts` can read the same baseline file by its one true name. */
export const CURATION_BASELINE_FILE = "curation-baseline.json";

async function writeJsonFile(absolutePath: string, value: unknown): Promise<void> {
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, `${JSON.stringify(value)}\n`, "utf8");
}

export async function assertGuideAuthoritySnapshotUnchanged(
  root: string,
  run: Pick<WorkflowRun, "runId" | "guideRecurationAuthoritySnapshotHash">,
): Promise<void> {
  const snapshotPath = join(root, `.work/collections/${run.runId}/guide-recuration-authority-snapshot.json`);
  const snapshot = guideRecurationAuthoritySnapshotSchema.parse(JSON.parse(await readFile(snapshotPath, "utf8")));
  const { snapshotHash, ...snapshotInput } = snapshot;
  if (
    run.guideRecurationAuthoritySnapshotHash === null ||
    snapshotHash !== run.guideRecurationAuthoritySnapshotHash ||
    hashCanonical(snapshotInput) !== snapshotHash
  ) {
    throw new CurationHandoffError("guide recuration authority snapshot 与 run 绑定的 hash 不一致");
  }
  const collectionPrefix = `${CURATION_COLLECTIONS_DIR}/${snapshot.routeKey}`;
  const currentCollectionSnapshot = new Map<string, string>();
  await walk(join(root, collectionPrefix), "", currentCollectionSnapshot);
  const currentFiles = [...currentCollectionSnapshot]
    .map(([relativePath, sha256]) => ({ relativePath: `${collectionPrefix}/${relativePath}`, sha256 }))
    .sort((left, right) => left.relativePath.localeCompare(right.relativePath));
  const expectedFiles = snapshot.collectionFiles.map(({ relativePath, sha256 }) => ({ relativePath, sha256 }));
  if (hashCanonical(currentFiles) !== hashCanonical(expectedFiles)) {
    throw new CurationHandoffError(
      "authority 在 guide-only recuration 期间新增、删除或修改了 Collection 文件",
    );
  }
  if (hashCanonical({ collectionFiles: currentFiles }) !== snapshot.collectionTreeHash) {
    throw new CurationHandoffError("authority snapshot 与当前 Collection tree hash 不一致");
  }
  for (const view of snapshot.viewFiles) {
    if (sha256OfFileBytes(Buffer.from(view.contentsUtf8, "utf8")) !== view.sha256) {
      throw new CurationHandoffError(`snapshot 中的 view contents/hash 不一致：${view.relativePath}`);
    }
  }
  const hashDirectory = async (directory: string): Promise<string | null> => {
    const entries: Array<{ relativePath: string; sha256: string }> = [];
    const walkDirectory = async (current: string, prefix: string): Promise<void> => {
      let children;
      try {
        children = await readdir(current, { withFileTypes: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT" && prefix === "") return;
        throw error;
      }
      for (const child of children.sort((left, right) => left.name.localeCompare(right.name))) {
        const childRelative = prefix ? `${prefix}/${child.name}` : child.name;
        const childAbsolute = join(current, child.name);
        if (child.isDirectory()) await walkDirectory(childAbsolute, childRelative);
        else if (child.isFile()) entries.push({ relativePath: childRelative, sha256: sha256OfFileBytes(await readFile(childAbsolute)) });
      }
    };
    await walkDirectory(directory, "");
    return entries.length === 0 ? null : hashCanonical(entries);
  };
  const compiledCollectionHash = await hashDirectory(
    join(root, COMPILED_COLLECTIONS_DIR, snapshot.collectionId),
  );
  const skillTarget = await resolveSkillDestination(
    root,
    snapshot.identity.skillOutputPath,
    snapshot.identity.skillName,
  );
  const skillTargetHash = await hashDirectory(join(root, skillTarget.relativePath));
  // 必须与 captureGuideRecurationAuthoritySnapshot() 用同一个读取器：那边现在读的是
  // readAuthoritySourceInventoryForUpdate() 归一化后的对象（对 legacy v1 authority 容错），
  // 这里如果直接读原始 JSON 再 hash，形状不同会导致 hash 恒不相等，把每一次合法确认都
  // 错判成"authority 已发生变化"。
  const sourceManifest = await readAuthoritySourceInventoryForUpdate(root, snapshot.collectionId);
  const sourceManifestHash = hashCanonical(sourceManifest);
  if (
    compiledCollectionHash !== snapshot.compiledCollectionHash ||
    skillTargetHash !== snapshot.skillTargetHash ||
    sourceManifestHash !== snapshot.sourceManifestHash ||
    hashCanonical({
      collectionTreeHash: snapshot.collectionTreeHash,
      compiledCollectionHash,
      skillTargetHash,
      sourceManifestHash,
    }) !== snapshot.authorityInventoryHash
  ) {
    throw new CurationHandoffError("guide-only recuration 的 Collection/Skill/compiled authority 已发生变化");
  }
}

/**
 * Persists the exact request and pre-Agent tree snapshot used by the later resume CAS, and returns
 * both their canonical hashes so the caller can bind them onto the `awaiting_curation` run itself
 * (`curationRequestHash`/`curationBaselineHash`) — the anchor `parseAndVerifyCurationRequest`/
 * `parseAndVerifyCurationBaseline` check against at resume time, independent of whatever the files
 * on disk happen to claim about themselves by then.
 */
export async function persistCurationHandoff(
  workspaceRoot: string,
  runId: string,
  requestInput: CurationRequestInput,
): Promise<{
  readonly request: CurationRequest;
  readonly requestPath: string;
  readonly curationBaselineHash: string;
}> {
  const root = resolve(workspaceRoot);
  const request = buildCurationRequest(requestInput);
  const requestPath = `.work/collections/${runId}/curation-request.json`;
  const candidateRoot = join(root, request.candidateCurationRoot);
  const baseline = await snapshotCurationTree(candidateRoot);
  const baselineObject = curationBaselineSchema.parse(Object.fromEntries(baseline));
  await writeJsonFile(join(root, requestPath), request);
  await writeJsonFile(join(root, `.work/collections/${runId}/${CURATION_BASELINE_FILE}`), baselineObject);
  return { request, requestPath, curationBaselineHash: hashCanonical(baselineObject) };
}

/**
 * Validates `curation-complete.json`, then compiles, seals, and activates the candidate directly
 * — the run's terminal `completed` revision is exactly one direct-activation `runId`/`revision`
 * write, never a separate `ready_to_publish` waypoint.
 */
export async function completeCurationHandoff(
  workspaceRoot: string,
  runId: string,
  options: {
    readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
    readonly clock?: () => string;
  },
): Promise<Extract<WorkflowRun, { status: "completed" }>> {
  const root = resolve(workspaceRoot);
  const { run } = await readRun(root, runId);
  if (run.status !== "awaiting_curation") {
    throw new CurationHandoffError(`run 必须处于 awaiting_curation，当前是 ${run.status}`);
  }
  const requestRaw = await readFile(join(root, run.requestPath), "utf8");
  const request = parseAndVerifyCurationRequest(requestRaw, run.curationRequestHash);
  const submission = curationCompleteSubmissionSchema.parse(
    JSON.parse(await readFile(join(root, `.work/collections/${runId}/curation-complete.json`), "utf8")),
  );
  assertSubmissionMatchesRequest(request, submission);
  assertSubmissionMatchesGenerationDecision(run, submission);
  if (run.curationScope === "view_guides") {
    await assertGuideAuthoritySnapshotUnchanged(root, run);
    await assertGuideOnlyCandidateMutation(root, run);
  }

  const baselineRaw = await readFile(join(root, `.work/collections/${runId}/${CURATION_BASELINE_FILE}`), "utf8");
  const baseline = parseAndVerifyCurationBaseline(baselineRaw, run.curationBaselineHash);
  const before = new Map(Object.entries(baseline));
  const after = await snapshotCurationTree(join(root, run.curationRoot));
  if (hashCurationTreeSnapshot(after) !== submission.candidateCurationHash) {
    throw new CurationHandoffError("curation-complete.candidateCurationHash 与候选策展树不一致");
  }
  const diff = diffCurationSnapshots(before, after);
  assertCurationCompleteMatchesCandidateDiff(
    diff,
    submission.modifiedFiles,
    run.curationScope === "view_guides"
      ? [`collections/${run.targetRouteKey}/views/`]
      : allowedCurationScope(run.targetRouteKey, run.affectedBookKeys),
  );

  if (run.generationDecision === null) {
    throw new CurationHandoffError("run 缺少 generationDecision，无法直接 activate");
  }
  // A rename choice only ever reaches this run's own final activation via a first-time build
  // (`resolveSkillConflictChoice`) disambiguating a proposed name collision — an already-active
  // Collection's rename is rejected earlier, at `resolveUpdateSkillConflictChoice`. `targetRouteKey`
  // is derived once from the *originally proposed* name and is never mutated by that later choice,
  // so the candidate curation and the activation itself both need the resolved new route here.
  let targetRouteKeyOverride: string | undefined;
  if (run.skillConflictChoice?.kind === "rename") {
    const newSkillName = run.skillConflictChoice.renamedSkillName!;
    if (run.generationDecision.skillName !== newSkillName) {
      throw new CurationHandoffError(
        `run ${runId} 的 skillConflictChoice.renamedSkillName（${newSkillName}）与已确认的 generationDecision.skillName` +
          `（${run.generationDecision.skillName}）不一致`,
      );
    }
    await applyRenameToCandidateCuration(
      workspaceRoot,
      runId,
      run.targetRouteKey,
      newSkillName,
      run.generationDecision.skillOutputPath,
      run.generationDecision,
    );
    targetRouteKeyOverride = deriveRenameRouteKey(newSkillName, run.targetCollectionId);
  }
  const anchorResolverFingerprint = await options.getAnchorResolverFingerprint(workspaceRoot);
  const result = await completeDirectBuild({
    workspaceRoot,
    runId,
    anchorResolverFingerprint,
    skillOutputPath: run.generationDecision.skillOutputPath,
    skillName: run.generationDecision.skillName,
    ...(targetRouteKeyOverride ? { targetRouteKey: targetRouteKeyOverride } : {}),
    ...(options.clock ? { clock: options.clock } : {}),
  });
  if (result.run.status !== "completed") throw new CurationHandoffError("内部状态推进失败");
  return result.run;
}
