import { createHash, randomBytes } from "node:crypto";
import { cp, link, lstat, mkdir, open, readFile, readdir, rename, rm, unlink, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import {
  collectionBuildManifestSchema,
  collectionCurationSchema,
  collectionSchema as runtimeCollectionSchema,
  identityLockSchema,
  type CollectionBuildManifest,
} from "@bkg/schema";
import { parse as parseYaml } from "yaml";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { collectionBuildRoot, containedJoin, libraryBookPackageRoot } from "./paths.js";
import {
  parserPackageRequestKey,
  readOccurrenceDiagnostics,
  readProjectedBookPackage,
  treeHash,
} from "./source-library.js";

export class SealedBuildCorruptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SealedBuildCorruptionError";
  }
}

export type VerifiedSealedBuild = {
  readonly buildId: string;
  readonly buildRoot: string;
  readonly manifest: CollectionBuildManifest;
  readonly manifestHash: string;
  readonly authorityRoot: string;
  readonly runtimeRoot: string;
  readonly skillRoot: string;
};

async function fsyncPath(path: string): Promise<void> {
  const handle = await open(path, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function fsyncTree(path: string): Promise<void> {
  const info = await lstat(path);
  if (info.isSymbolicLink()) throw new SealedBuildCorruptionError(`sealed build 不得包含 symlink：${path}`);
  if (info.isFile()) {
    await fsyncPath(path);
    return;
  }
  if (!info.isDirectory()) throw new SealedBuildCorruptionError(`sealed build 包含非常规文件：${path}`);
  for (const entry of await readdir(path)) await fsyncTree(join(path, entry));
  await fsyncPath(path);
}

async function assertNoSymlinkComponents(workspaceRoot: string, path: string): Promise<void> {
  const root = resolve(workspaceRoot);
  const target = resolve(path);
  const rel = relative(root, target);
  if (rel.startsWith("..") || rel === "") {
    if (rel.startsWith("..")) throw new SealedBuildCorruptionError(`sealed build 路径逃出 workspace：${path}`);
  }
  let current = root;
  const components = rel === "" ? [] : rel.split(/[\\/]/);
  for (const component of components) {
    current = join(current, component);
    const info = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!info) return;
    if (info.isSymbolicLink()) throw new SealedBuildCorruptionError(`sealed build 路径包含 symlink：${current}`);
  }
}

async function requireRegularFile(path: string): Promise<string> {
  const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!info?.isFile() || info.isSymbolicLink()) {
    throw new SealedBuildCorruptionError(`sealed build 缺少 regular file：${path}`);
  }
  return readFile(path, "utf8");
}

function occurrenceIdFor(raw: string): string {
  return `occ_${createHash("sha256").update(raw).digest("hex")}`;
}

type VerifyBuildParams = {
  readonly workspaceRoot: string;
  readonly collectionId: string;
  readonly routeKey: string;
  readonly buildId: string;
  readonly expectedManifestHash?: string;
};

async function verifyBuildAtRoot(params: VerifyBuildParams, buildRoot: string): Promise<VerifiedSealedBuild> {
  await assertNoSymlinkComponents(params.workspaceRoot, buildRoot);
  const rootInfo = await lstat(buildRoot).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!rootInfo?.isDirectory() || rootInfo.isSymbolicLink()) {
    throw new SealedBuildCorruptionError(`sealed build 目录不存在或不是 regular directory：${buildRoot}`);
  }

  const manifestPath = containedJoin(buildRoot, "build-manifest.json");
  const manifestRaw = await requireRegularFile(manifestPath);
  let manifest: CollectionBuildManifest;
  try {
    manifest = collectionBuildManifestSchema.parse(JSON.parse(manifestRaw) as unknown);
  } catch (error) {
    throw new SealedBuildCorruptionError(
      `sealed build manifest 非法：${manifestPath}：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (manifestRaw !== canonicalJsonFile(manifest)) {
    throw new SealedBuildCorruptionError(`sealed build manifest 不是 canonical bytes：${manifestPath}`);
  }
  const manifestHash = hashCanonical(manifest);
  const derivedBuildId = `build_${manifestHash.slice("sha256:".length)}`;
  if (derivedBuildId !== params.buildId) {
    throw new SealedBuildCorruptionError(`buildId 与 manifest 内容不绑定：期望 ${derivedBuildId}，实际 ${params.buildId}`);
  }
  if (params.expectedManifestHash && manifestHash !== params.expectedManifestHash) {
    throw new SealedBuildCorruptionError(
      `current manifestHash 与 sealed build 不一致：期望 ${params.expectedManifestHash}，实际 ${manifestHash}`,
    );
  }
  if (manifest.collectionId !== params.collectionId || manifest.routeKey !== params.routeKey) {
    throw new SealedBuildCorruptionError(
      `sealed build identity 不匹配：manifest=${manifest.collectionId}/${manifest.routeKey}，` +
        `expected=${params.collectionId}/${params.routeKey}`,
    );
  }

  const authorityRoot = containedJoin(buildRoot, "authority");
  const runtimeRoot = containedJoin(buildRoot, "runtime");
  const skillRoot = containedJoin(buildRoot, "skill");
  const [authorityHash, runtimeHash, skillHash] = await Promise.all([
    treeHash(authorityRoot),
    treeHash(runtimeRoot),
    treeHash(skillRoot),
  ]).catch((error) => {
    throw new SealedBuildCorruptionError(
      `sealed build artifact tree 无法验证：${error instanceof Error ? error.message : String(error)}`,
    );
  });
  if (
    authorityHash !== manifest.artifacts.authority ||
    runtimeHash !== manifest.artifacts.runtime ||
    skillHash !== manifest.artifacts.skill
  ) {
    throw new SealedBuildCorruptionError(
      `sealed build artifact hash mismatch（authority ${authorityHash}/${manifest.artifacts.authority}；` +
        `runtime ${runtimeHash}/${manifest.artifacts.runtime}；skill ${skillHash}/${manifest.artifacts.skill}）`,
    );
  }
  for (const manifestBook of manifest.books) {
    const runtimeBook = JSON.parse(await requireRegularFile(
      containedJoin(runtimeRoot, "data", "collections", params.routeKey, "books", `${manifestBook.bookKey}.json`),
    )) as { key?: unknown };
    if (runtimeBook.key !== manifestBook.bookKey) {
      throw new SealedBuildCorruptionError(`sealed runtime Book 与 manifest bookKey 不一致：${manifestBook.bookKey}`);
    }
  }

  const collectionLedgerPath = containedJoin(authorityRoot, "collections", params.routeKey, "identity.lock.json");
  const collectionYamlPath = containedJoin(authorityRoot, "collections", params.routeKey, "collection.yaml");
  const collection = collectionCurationSchema.parse(parseYaml(await requireRegularFile(collectionYamlPath)));
  const manifestBookKeys = manifest.books.map((book) => book.bookKey);
  if (
    collection.id !== manifest.collectionId ||
    collection.bookKeys.slice().sort().join("\0") !== manifestBookKeys.join("\0") ||
    collection.sourceInputs.join("\0") !== manifest.sourceInputs.join("\0")
  ) {
    throw new SealedBuildCorruptionError("build manifest 与 sealed collection.yaml 的 identity/books/sourceInputs 不一致");
  }
  const collectionLedger = identityLockSchema.parse(JSON.parse(await requireRegularFile(collectionLedgerPath)) as unknown);
  if (collectionLedger.schemaVersion === 2) {
    throw new SealedBuildCorruptionError(`Collection identity lock 不得使用 book-scoped v2：${collectionLedgerPath}`);
  }
  for (const book of manifest.books) {
    identityLockSchema.parse(
      JSON.parse(
        await requireRegularFile(containedJoin(authorityRoot, "books", book.bookKey, "identity.lock.json")),
      ) as unknown,
    );
    const occurrencePath = containedJoin(
      authorityRoot,
      "books",
      book.bookKey,
      "occurrences",
      book.occurrenceId,
      "parse-report.json",
    );
    const occurrenceRaw = await requireRegularFile(occurrencePath);
    let occurrenceParsed: unknown;
    try {
      occurrenceParsed = JSON.parse(occurrenceRaw) as unknown;
    } catch (error) {
      throw new SealedBuildCorruptionError(
        `occurrence diagnostics 不是合法 JSON：${occurrencePath}：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const canonicalOccurrence = canonicalJsonFile(occurrenceParsed);
    if (occurrenceRaw !== canonicalOccurrence || occurrenceIdFor(canonicalOccurrence) !== book.occurrenceId) {
      throw new SealedBuildCorruptionError(`occurrenceId 无法复核 build authority diagnostics：${book.occurrenceId}`);
    }
    let libraryOccurrence: unknown;
    try {
      libraryOccurrence = await readOccurrenceDiagnostics(
        params.workspaceRoot,
        book.packageId,
        book.occurrenceId,
      );
    } catch (error) {
      throw new SealedBuildCorruptionError(
        `occurrence ${book.occurrenceId} 无法按 package ${book.packageId} 从 library 复核：` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (canonicalJsonFile(libraryOccurrence) !== occurrenceRaw) {
      throw new SealedBuildCorruptionError(
        `build authority occurrence 与 library package occurrence bytes 不一致：${book.packageId}/${book.occurrenceId}`,
      );
    }
    let projectedPackage;
    try {
      const actualPackageTreeHash = await treeHash(libraryBookPackageRoot(params.workspaceRoot, book.packageId));
      if (actualPackageTreeHash !== book.packageTreeHash) {
        throw new SealedBuildCorruptionError(
          `canonical package tree hash 与 build manifest 不一致：${book.packageId}`,
        );
      }
      projectedPackage = await readProjectedBookPackage(
        params.workspaceRoot,
        book.packageId,
        book.bookKey,
        book.packageTreeHash,
      );
    } catch (error) {
      throw new SealedBuildCorruptionError(
        `canonical package ${book.packageId} 无法严格读取：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (projectedPackage.manifest.sourceSha256 !== book.sourceSha256) {
      throw new SealedBuildCorruptionError(
        `build manifest sourceSha256 与 canonical package 不一致：${book.bookKey}`,
      );
    }
    if (
      projectedPackage.manifest.sourceFormat !== book.sourceFormat ||
      projectedPackage.manifest.parserProfile !== book.parserProfile ||
      projectedPackage.manifest.parserFingerprint !== book.parserFingerprint
    ) {
      throw new SealedBuildCorruptionError(`build manifest parser identity 与 canonical package 不一致：${book.bookKey}`);
    }
    const derivedPackageId = `pkg_${parserPackageRequestKey(
      projectedPackage.manifest.sourceSha256,
      projectedPackage.manifest.parserFingerprint,
    )}`;
    if (derivedPackageId !== book.packageId) {
      throw new SealedBuildCorruptionError(
        `packageId 与 canonical package 的 source/parser identity 不绑定：${book.packageId}/${derivedPackageId}`,
      );
    }
  }
  const runtimeCollection = runtimeCollectionSchema.parse(JSON.parse(await requireRegularFile(
    containedJoin(runtimeRoot, "data", "collections", params.routeKey, "collection.json"),
  )) as unknown);
  if (
    runtimeCollection.id !== manifest.collectionId ||
    runtimeCollection.routeKey !== manifest.routeKey ||
    runtimeCollection.bookKeys.join("\0") !== collection.bookKeys.join("\0") ||
    runtimeCollection.skillName !== collection.skill_name
  ) {
    throw new SealedBuildCorruptionError("sealed runtime Collection 与 manifest/authority identity 不一致");
  }
  const skillMd = await requireRegularFile(containedJoin(skillRoot, "SKILL.md"));
  const frontmatter = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(skillMd);
  const skillIdentity = frontmatter ? (parseYaml(frontmatter[1]!) as Record<string, unknown>) : null;
  if (skillIdentity?.name !== collection.skill_name) {
    throw new SealedBuildCorruptionError("sealed Skill identity 与 collection.skill_name 不一致");
  }

  return { buildId: params.buildId, buildRoot, manifest, manifestHash, authorityRoot, runtimeRoot, skillRoot };
}

export async function verifySealedBuild(params: VerifyBuildParams): Promise<VerifiedSealedBuild> {
  const buildRoot = collectionBuildRoot(params.workspaceRoot, params.collectionId, params.buildId);
  return verifyBuildAtRoot(params, buildRoot);
}

type SealClaim = { readonly path: string; readonly token: string };

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

async function releaseClaim(claim: SealClaim, parent: string): Promise<void> {
  const raw = await readFile(claim.path, "utf8").catch(() => null);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { token?: unknown };
      if (parsed.token === claim.token) await unlink(claim.path);
    } catch {
      // A replacement claim is never removed by an owner that no longer recognizes its bytes.
    }
  }
  await fsyncPath(parent);
}

async function recoverStaleClaim(claimPath: string): Promise<boolean> {
  const info = await lstat(claimPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!info) return true;
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new SealedBuildCorruptionError(`seal claim 不是 regular non-symlink file：${claimPath}`);
  }
  let pid: number | null = null;
  try {
    const parsed = JSON.parse(await readFile(claimPath, "utf8")) as { pid?: unknown };
    if (typeof parsed.pid === "number" && Number.isSafeInteger(parsed.pid) && parsed.pid > 0) pid = parsed.pid;
  } catch {
    // Invalid/incomplete bytes are a crashed acquisition and are safe to reclaim.
  }
  if (pid !== null && processIsAlive(pid)) return false;
  await unlink(claimPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  return true;
}

async function acquireClaim(claimPath: string, parent: string): Promise<SealClaim> {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const token = randomBytes(16).toString("hex");
    const candidatePath = `${claimPath}.candidate-${token}`;
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    let published = false;
    try {
      handle = await open(candidatePath, "wx");
      await handle.writeFile(canonicalJsonFile({ pid: process.pid, token }), "utf8");
      await handle.sync();
      await handle.close();
      handle = undefined;
      await link(candidatePath, claimPath);
      published = true;
      await fsyncPath(parent);
      await unlink(candidatePath);
      return { path: claimPath, token };
    } catch (error) {
      await handle?.close().catch(() => undefined);
      await unlink(candidatePath).catch(() => undefined);
      if (published) {
        const raw = await readFile(claimPath, "utf8").catch(() => null);
        if (raw) {
          try {
            if ((JSON.parse(raw) as { token?: unknown }).token === token) await unlink(claimPath);
          } catch {
            // Do not remove a path whose bytes no longer prove our ownership.
          }
        }
      }
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        if (!(await recoverStaleClaim(claimPath))) {
          await new Promise((resolveDelay) => setTimeout(resolveDelay, 10));
        }
        continue;
      }
      await fsyncPath(parent);
      throw error;
    }
  }
  throw new SealedBuildCorruptionError(`exclusive seal claim 长时间未释放：${claimPath}`);
}

export async function sealBuild(params: {
  readonly workspaceRoot: string;
  readonly buildId: string;
  readonly manifest: CollectionBuildManifest;
  readonly authorityRoot: string;
  readonly runtimeRoot: string;
  readonly skillRoot: string;
}): Promise<VerifiedSealedBuild> {
  const finalRoot = collectionBuildRoot(params.workspaceRoot, params.manifest.collectionId, params.buildId);
  const parent = dirname(finalRoot);
  await mkdir(parent, { recursive: true });
  const claimPath = join(parent, `.${params.buildId}.seal-claim`);
  const claim = await acquireClaim(claimPath, parent);

  const tempRoot = join(parent, `.${params.buildId}.tmp-${randomBytes(8).toString("hex")}`);
  try {
    const existing = await lstat(finalRoot).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (existing) {
      return await verifySealedBuild({
        workspaceRoot: params.workspaceRoot,
        collectionId: params.manifest.collectionId,
        routeKey: params.manifest.routeKey,
        buildId: params.buildId,
        expectedManifestHash: hashCanonical(params.manifest),
      });
    }
    await mkdir(tempRoot, { recursive: false });
    await Promise.all([
      cp(params.authorityRoot, join(tempRoot, "authority"), { recursive: true, errorOnExist: true, force: false }),
      cp(params.runtimeRoot, join(tempRoot, "runtime"), { recursive: true, errorOnExist: true, force: false }),
      cp(params.skillRoot, join(tempRoot, "skill"), { recursive: true, errorOnExist: true, force: false }),
    ]);
    await writeFile(join(tempRoot, "build-manifest.json"), canonicalJsonFile(params.manifest), {
      encoding: "utf8",
      flag: "wx",
    });
    await fsyncTree(tempRoot);
    await verifyBuildAtRoot(
      {
        workspaceRoot: params.workspaceRoot,
        collectionId: params.manifest.collectionId,
        routeKey: params.manifest.routeKey,
        buildId: params.buildId,
        expectedManifestHash: hashCanonical(params.manifest),
      },
      tempRoot,
    );
    await rename(tempRoot, finalRoot);
    await fsyncPath(parent);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
    await releaseClaim(claim, parent);
  }

  return verifySealedBuild({
    workspaceRoot: params.workspaceRoot,
    collectionId: params.manifest.collectionId,
    routeKey: params.manifest.routeKey,
    buildId: params.buildId,
    expectedManifestHash: hashCanonical(params.manifest),
  });
}
