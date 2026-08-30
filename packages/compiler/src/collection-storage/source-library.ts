import { createHash, randomBytes } from "node:crypto";
import { cp, link, lstat, mkdir, open, readFile, readdir, rename, rm, unlink, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import {
  packageIdSchema,
  sourceFormatSchema,
  type AnchorsFile,
  type BookManifest,
  type ChaptersFile,
  type ParagraphRecord,
  type SourceFormat,
} from "@bkg/schema";
import { z } from "zod";
import { canonicalJson, canonicalJsonFile } from "../canonical-json.js";
import { readBookPackageFiles, type LoadedBook } from "../curation/load-curation.js";
import { validateBookPackageConsistency } from "../validate-book-package.js";
import { ELIGIBLE_SOURCE_EXTENSIONS } from "../source-resolution/source-snapshot.js";
import { containedJoin, libraryBookPackageRoot, librarySourceRoot } from "./paths.js";

export class SourceLibraryCorruptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceLibraryCorruptionError";
  }
}

export type IngestSourcePackageInput = {
  readonly workspaceRoot: string;
  readonly sourceBytes: Uint8Array;
  /** Including the leading dot, e.g. `.epub` — used to name `library/sources/<sourceSha256>/original<ext>`. */
  readonly sourceExtension: string;
  readonly parserFingerprint: string;
  /** Absolute path to the Parser's already-written candidate package directory to ingest from. */
  readonly packageCandidateRoot: string;
};

export type IngestedSourcePackage = {
  readonly sourceSha256: string;
  readonly packageId: string;
  readonly sourceRoot: string;
  readonly packageRoot: string;
  readonly treeHash: string;
  readonly occurrenceDiagnostics: OccurrenceDiagnosticsReference;
};

export type OccurrenceDiagnosticsReference = {
  /** Content address of the canonical JSON report bytes. */
  readonly occurrenceId: string;
  /** Absolute path to the immutable report stored outside the canonical package tree. */
  readonly path: string;
};

const parseOccurrenceDiagnosticsSchema = z
  .object({
    sourceFormat: sourceFormatSchema,
    parserProfile: z.string().min(1),
    physicalUnitCount: z.number().int().nonnegative(),
    structureSource: z.string().min(1),
  })
  .passthrough();

export type ParseOccurrenceDiagnostics = z.infer<typeof parseOccurrenceDiagnosticsSchema> & {
  readonly sourceFormat: SourceFormat;
};

function sha256Bytes(bytes: Uint8Array): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

/** Content-address for one exact (source, parser) pair — independent of bookKey or Collection. */
export function parserPackageRequestKey(sourceSha256: string, parserFingerprint: string): string {
  return createHash("sha256").update(`${sourceSha256}\0${parserFingerprint}`).digest("hex");
}

function packageIdFor(sourceSha256: string, parserFingerprint: string): string {
  return packageIdSchema.parse(`pkg_${parserPackageRequestKey(sourceSha256, parserFingerprint)}`);
}

async function fsyncPath(path: string): Promise<void> {
  const handle = await open(path, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function assertLibraryPathSafe(workspaceRoot: string, target: string): Promise<void> {
  const root = resolve(workspaceRoot);
  const offset = relative(root, resolve(target));
  if (offset === ".." || offset.startsWith("../") || offset === "") {
    throw new SourceLibraryCorruptionError(`library path 越出 workspace：${target}`);
  }
  let current = root;
  for (const segment of offset.split("/")) {
    current = join(current, segment);
    const info = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!info) break;
    if (info.isSymbolicLink()) {
      throw new SourceLibraryCorruptionError(`library path 祖先不得是 symbolic link：${current}`);
    }
  }
}

/** Hashes a file's bytes, or a directory's sorted file tree, into one deterministic digest. */
export async function treeHash(absolutePath: string): Promise<string> {
  const stat = await lstat(absolutePath);
  if (stat.isSymbolicLink()) {
    throw new SourceLibraryCorruptionError(`library 中出现非常规文件：${absolutePath}`);
  }
  if (stat.isFile()) {
    return sha256Bytes(await readFile(absolutePath));
  }

  const files: { readonly path: string; readonly sha256: string }[] = [];
  async function walk(dir: string, relative: string): Promise<void> {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
    );
    for (const entry of entries) {
      const absoluteChild = join(dir, entry.name);
      const relativeChild = relative ? `${relative}/${entry.name}` : entry.name;
      const childStat = await lstat(absoluteChild);
      if (childStat.isDirectory()) {
        await walk(absoluteChild, relativeChild);
      } else if (childStat.isFile()) {
        files.push({ path: relativeChild, sha256: sha256Bytes(await readFile(absoluteChild)) });
      } else {
        throw new SourceLibraryCorruptionError(`library 中出现非常规文件：${absoluteChild}`);
      }
    }
  }
  await walk(absolutePath, "");
  return `sha256:${createHash("sha256").update(JSON.stringify(files)).digest("hex")}`;
}

async function fsyncTreeBottomUp(absolutePath: string): Promise<void> {
  const stat = await lstat(absolutePath);
  if (stat.isFile()) {
    await fsyncPath(absolutePath);
    return;
  }
  for (const entry of await readdir(absolutePath, { withFileTypes: true })) {
    await fsyncTreeBottomUp(join(absolutePath, entry.name));
  }
  await fsyncPath(absolutePath);
}

/** Copies `sourceDir` into `destination` durably: temp sibling, fsync every file, then rename. */
async function copyDurable(sourceDir: string, destination: string): Promise<void> {
  const tmp = `${destination}.tmp-${randomBytes(8).toString("hex")}`;
  await rm(tmp, { recursive: true, force: true });
  try {
    await mkdir(dirname(tmp), { recursive: true });
    await cp(sourceDir, tmp, { recursive: true });
    await fsyncTreeBottomUp(tmp);
    await rename(tmp, destination);
    await fsyncPath(dirname(destination));
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** A source is content-addressed by its own hash and its stored bytes are revalidated on reuse. */
async function ensureSourceIngested(
  workspaceRoot: string,
  sourceSha256: string,
  sourceBytes: Uint8Array,
  sourceExtension: string,
): Promise<string> {
  if (!ELIGIBLE_SOURCE_EXTENSIONS.has(sourceExtension)) {
    throw new SourceLibraryCorruptionError(`不支持或不安全的 source extension：${sourceExtension}`);
  }
  const sourceRoot = librarySourceRoot(workspaceRoot, sourceSha256);
  const originalPath = containedJoin(sourceRoot, `original${sourceExtension}`);
  await assertLibraryPathSafe(workspaceRoot, originalPath);
  if (await pathExists(originalPath)) {
    const info = await lstat(originalPath);
    if (!info.isFile() || info.isSymbolicLink()) {
      throw new SourceLibraryCorruptionError(`既有 source original 不是普通文件：${originalPath}`);
    }
    const existingHash = sha256Bytes(await readFile(originalPath));
    if (existingHash !== sourceSha256) {
      throw new SourceLibraryCorruptionError(
        `既有 source original 内容与地址不一致（期望 ${sourceSha256}，实际 ${existingHash}）：${originalPath}`,
      );
    }
    return sourceRoot;
  }

  const tmp = `${originalPath}.tmp-${randomBytes(8).toString("hex")}`;
  await mkdir(dirname(tmp), { recursive: true });
  await writeFile(tmp, sourceBytes);
  await fsyncPath(tmp);
  await rename(tmp, originalPath);
  await fsyncPath(dirname(originalPath));
  return sourceRoot;
}

/** Never part of package identity: this occurrence's diagnostics can contain generatedAt,
 * duration, Collection-local bookKey/sourceFile, and a parser-version-dependent shape. It is
 * stripped from the canonical package tree and persisted separately under the content-addressed
 * occurrence path below. Exported so build sealing and library ingestion use one exact file name. */
export const OCCURRENCE_DIAGNOSTICS_FILE_NAME = "parse-report.json";

const OCCURRENCE_DIAGNOSTICS_SEGMENTS = ["library", "book-package-occurrences"] as const;
const OCCURRENCE_ID_PATTERN = /^occ_[a-f0-9]{64}$/;

function parseOccurrenceId(occurrenceId: string): string {
  if (!OCCURRENCE_ID_PATTERN.test(occurrenceId)) {
    throw new SourceLibraryCorruptionError(`不合法的 occurrence diagnostics id：${occurrenceId}`);
  }
  return occurrenceId;
}

export function occurrenceDiagnosticsPath(workspaceRoot: string, packageId: string, occurrenceId: string): string {
  return containedJoin(
    workspaceRoot,
    ...OCCURRENCE_DIAGNOSTICS_SEGMENTS,
    packageIdSchema.parse(packageId),
    parseOccurrenceId(occurrenceId),
    OCCURRENCE_DIAGNOSTICS_FILE_NAME,
  );
}

function occurrenceIdFor(canonicalReport: string): string {
  return `occ_${createHash("sha256").update(canonicalReport).digest("hex")}`;
}

type PreparedOccurrenceDiagnostics = {
  readonly canonicalReport: string;
  readonly occurrenceId: string;
};

/**
 * Reads and validates the complete parse report without touching library storage. Identity is the
 * SHA-256 of canonical JSON bytes: semantically equal reports reuse one occurrence, while
 * generatedAt/duration/bookKey/sourceFile differences deliberately produce distinct identities.
 */
async function prepareOccurrenceDiagnostics(
  packageCandidateRoot: string,
): Promise<PreparedOccurrenceDiagnostics> {
  const candidatePath = join(packageCandidateRoot, OCCURRENCE_DIAGNOSTICS_FILE_NAME);
  const raw = await readFile(candidatePath, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") {
      throw new SourceLibraryCorruptionError(`候选 Book Package 缺少必需的 ${OCCURRENCE_DIAGNOSTICS_FILE_NAME}`);
    }
    throw error;
  });

  const parsed = JSON.parse(raw) as unknown;
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new SourceLibraryCorruptionError(`${candidatePath} 必须是 JSON object`);
  }
  const diagnostics = parseOccurrenceDiagnosticsSchema.safeParse(parsed);
  if (!diagnostics.success) {
    throw new SourceLibraryCorruptionError(
      `${candidatePath} 缺少有效的 sourceFormat/parserProfile/physicalUnitCount/structureSource：` +
        diagnostics.error.issues.map((issue) => issue.path.join(".")).join(", "),
    );
  }
  const canonicalReport = canonicalJsonFile(diagnostics.data);
  return { canonicalReport, occurrenceId: occurrenceIdFor(canonicalReport) };
}

/** Publishes prepared bytes via a same-directory hard link, which fails rather than clobbering. */
async function publishOccurrenceDiagnostics(
  workspaceRoot: string,
  packageId: string,
  prepared: PreparedOccurrenceDiagnostics,
): Promise<OccurrenceDiagnosticsReference> {
  const { canonicalReport, occurrenceId } = prepared;
  const path = occurrenceDiagnosticsPath(workspaceRoot, packageId, occurrenceId);
  await assertLibraryPathSafe(workspaceRoot, path);
  const parent = dirname(path);
  const tmp = join(parent, `.${OCCURRENCE_DIAGNOSTICS_FILE_NAME}.tmp-${randomBytes(8).toString("hex")}`);
  await mkdir(parent, { recursive: true });
  let ownsTmp = false;

  try {
    const handle = await open(tmp, "wx");
    ownsTmp = true;
    try {
      await handle.writeFile(canonicalReport, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }

    try {
      await link(tmp, path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const existing = await readFile(path, "utf8");
      if (existing !== canonicalReport) {
        throw new SourceLibraryCorruptionError(
          `occurrence diagnostics ${occurrenceId} 已存在但内容不一致：内容寻址记录不得覆盖`,
        );
      }
    }
    await fsyncPath(parent);
  } finally {
    if (ownsTmp) {
      await unlink(tmp).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
    await fsyncPath(parent);
  }
  return { occurrenceId, path };
}

/**
 * Reads and re-verifies one immutable occurrence report. The caller must retain the exact
 * occurrenceId returned by ingest; there is intentionally no mutable "latest" alias.
 */
export async function readOccurrenceDiagnostics(
  workspaceRoot: string,
  packageId: string,
  occurrenceId: string,
): Promise<ParseOccurrenceDiagnostics> {
  const path = occurrenceDiagnosticsPath(workspaceRoot, packageId, occurrenceId);
  await assertLibraryPathSafe(workspaceRoot, path);
  const raw = await readFile(path, "utf8");
  const parsed = parseOccurrenceDiagnosticsSchema.safeParse(JSON.parse(raw) as unknown);
  if (!parsed.success) {
    throw new SourceLibraryCorruptionError(
      `occurrence diagnostics ${occurrenceId} 缺少有效的 ` +
        `sourceFormat/parserProfile/physicalUnitCount/structureSource`,
    );
  }
  const canonicalReport = canonicalJsonFile(parsed.data);
  if (raw !== canonicalReport || occurrenceIdFor(canonicalReport) !== occurrenceId) {
    throw new SourceLibraryCorruptionError(`occurrence diagnostics ${occurrenceId} 的内容与其身份不一致`);
  }
  return parsed.data;
}

/** A placeholder every canonicalized package carries instead of its real bookKey — stable so two
 * Collections curating the same source+parser under different bookKeys converge on identical
 * bytes, valid so the manifest still parses as a real BookManifest for any reader that only cares
 * about source/parser identity (never bookKey) from the shared library copy. Exported so tests
 * that seed a library path directly (bypassing `ingestSourcePackage`) can fake a *correctly*
 * canonicalized precondition instead of duplicating this literal. */
export const CANONICAL_PACKAGE_BOOK_KEY = "shared-package";

/** Stable replacement for manifest.sourceFile, which is parse-occurrence input metadata. */
export const CANONICAL_PACKAGE_SOURCE_FILE = "shared-source";

/**
 * Validates the complete candidate before writing any canonical bytes, then emits only the four
 * schema-owned package files into a fresh full-text temp directory. Any failure removes that temp.
 */
async function canonicalizePackageCandidate(
  candidateRoot: string,
  expectedSourceSha256: string,
  expectedParserFingerprint: string,
): Promise<string> {
  const book = await readBookPackageFiles(candidateRoot);
  validateBookPackageConsistency({
    ...book,
    bookMap: { book: book.manifest.bookKey } as LoadedBook["bookMap"],
    anchorsLock: {},
  });
  if (book.manifest.sourceSha256 !== expectedSourceSha256) {
    throw new SourceLibraryCorruptionError(
      `manifest.sourceSha256（${book.manifest.sourceSha256}）与 ingest 输入（${expectedSourceSha256}）不一致`,
    );
  }
  if (book.manifest.parserFingerprint !== expectedParserFingerprint) {
    throw new SourceLibraryCorruptionError(
      `manifest.parserFingerprint（${book.manifest.parserFingerprint}）与 ingest 输入（${expectedParserFingerprint}）不一致`,
    );
  }

  const canonicalRoot = `${candidateRoot}.canonical-tmp-${randomBytes(8).toString("hex")}`;
  await rm(canonicalRoot, { recursive: true, force: true });
  try {
    await mkdir(canonicalRoot, { recursive: true });
    await Promise.all([
      writeFile(
        join(canonicalRoot, "manifest.json"),
        canonicalJsonFile({
          ...book.manifest,
          bookKey: CANONICAL_PACKAGE_BOOK_KEY,
          sourceFile: CANONICAL_PACKAGE_SOURCE_FILE,
        }),
        "utf8",
      ),
      writeFile(
        join(canonicalRoot, "chapters.json"),
        canonicalJsonFile({ ...book.chapters, bookKey: CANONICAL_PACKAGE_BOOK_KEY }),
        "utf8",
      ),
      writeFile(
        join(canonicalRoot, "anchors.json"),
        canonicalJsonFile({ ...book.anchors, bookKey: CANONICAL_PACKAGE_BOOK_KEY }),
        "utf8",
      ),
      writeFile(
        join(canonicalRoot, "paragraphs.jsonl"),
        book.paragraphs.length > 0 ? `${book.paragraphs.map((paragraph) => canonicalJson(paragraph)).join("\n")}\n` : "",
        "utf8",
      ),
    ]);
    return canonicalRoot;
  } catch (error) {
    await rm(canonicalRoot, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Migration-only attestation: canonicalizes a freshly Parser-regenerated candidate in a private
 * temporary directory and proves its complete tree is byte-identical to the already-stored
 * immutable package. It never writes source, package, or occurrence state.
 */
export async function attestPackageCandidateAgainstLibrary(input: {
  readonly workspaceRoot: string;
  readonly packageId: string;
  readonly sourceSha256: string;
  readonly parserFingerprint: string;
  readonly packageCandidateRoot: string;
}): Promise<string> {
  const derivedPackageId = packageIdFor(input.sourceSha256, input.parserFingerprint);
  if (derivedPackageId !== input.packageId) {
    throw new SourceLibraryCorruptionError(
      `packageId 与 source/parser identity 不绑定：${input.packageId}/${derivedPackageId}`,
    );
  }
  const canonicalRoot = await canonicalizePackageCandidate(
    input.packageCandidateRoot,
    input.sourceSha256,
    input.parserFingerprint,
  );
  try {
    const [candidateHash, existingHash] = await Promise.all([
      treeHash(canonicalRoot),
      treeHash(libraryBookPackageRoot(input.workspaceRoot, input.packageId)),
    ]);
    if (candidateHash !== existingHash) {
      throw new SourceLibraryCorruptionError(
        `重新解析的 package ${input.packageId} 与 library 内容不一致（${candidateHash}/${existingHash}）`,
      );
    }
    return existingHash;
  } finally {
    await rm(canonicalRoot, { recursive: true, force: true });
  }
}

/**
 * A packageId combines two independent inputs (source hash, parser fingerprint) rather than
 * hashing the parsed output itself, so — unlike a source — an existing packageId's bytes must be
 * re-verified against the fresh candidate on every call: a match is a cache hit, a mismatch means
 * the same declared identity now disagrees with itself, which the parser's own byte-identical
 * rerun check should already have ruled out. Hashes and stores the *canonicalized* candidate
 * (see `canonicalizePackageCandidate`), not the raw one, so this check is never a false positive
 * between two Collections that legitimately curate the same source+parser under different
 * bookKeys — each sealed Collection build projects its own bookKey-real copy while this shared
 * library entry remains deliberately bookKey-agnostic.
 */
async function ensurePackageIngested(
  workspaceRoot: string,
  packageId: string,
  canonicalCandidateRoot: string,
): Promise<{ readonly packageRoot: string; readonly treeHash: string }> {
  const packageRoot = libraryBookPackageRoot(workspaceRoot, packageId);
  await assertLibraryPathSafe(workspaceRoot, packageRoot);
  const candidateHash = await treeHash(canonicalCandidateRoot);
  if (await pathExists(packageRoot)) {
    const existingHash = await treeHash(packageRoot);
    if (existingHash !== candidateHash) {
      throw new SourceLibraryCorruptionError(
        `packageId ${packageId} 已存在但内容不一致（既有 ${existingHash}，本次 ${candidateHash}）：` +
          `同一 packageId 必须永远对应同一份字节`,
      );
    }
    return { packageRoot, treeHash: existingHash };
  }
  await copyDurable(canonicalCandidateRoot, packageRoot);
  return { packageRoot, treeHash: candidateHash };
}

/**
 * Ingests one book's original source and its already-parsed candidate output into the shared,
 * immutable `library/`. Re-derives `sourceSha256` from `sourceBytes` itself rather than trusting
 * a caller-supplied hash, so the library never records an identity it hasn't verified.
 */
export async function ingestSourcePackage(input: IngestSourcePackageInput): Promise<IngestedSourcePackage> {
  const sourceSha256 = sha256Bytes(input.sourceBytes);
  const packageId = packageIdFor(sourceSha256, input.parserFingerprint);
  // Both reads/validations happen before the first library write. A malformed occurrence or Book
  // Package must leave no partial source/package/diagnostics tree behind.
  const preparedDiagnostics = await prepareOccurrenceDiagnostics(input.packageCandidateRoot);
  const canonicalCandidateRoot = await canonicalizePackageCandidate(
    input.packageCandidateRoot,
    sourceSha256,
    input.parserFingerprint,
  );
  try {
    const sourceRoot = await ensureSourceIngested(
      input.workspaceRoot,
      sourceSha256,
      input.sourceBytes,
      input.sourceExtension,
    );
    const { packageRoot, treeHash: packageTreeHash } = await ensurePackageIngested(
      input.workspaceRoot,
      packageId,
      canonicalCandidateRoot,
    );
    const occurrenceDiagnostics = await publishOccurrenceDiagnostics(
      input.workspaceRoot,
      packageId,
      preparedDiagnostics,
    );
    return { sourceSha256, packageId, sourceRoot, packageRoot, treeHash: packageTreeHash, occurrenceDiagnostics };
  } finally {
    await rm(canonicalCandidateRoot, { recursive: true, force: true });
  }
}

/**
 * Copies each book's parse occurrence diagnostics (`parse-report.json` — timing, generatedAt, a
 * parser-version-dependent shape) from the shared library into a build's own authority tree, so it
 * becomes part of what that build's sealed `authority` hash covers — `sealBuild`'s own verification
 * requires it at exactly this path for every book a manifest references, legacy or Plan B alike.
 * Shared by every activation path that stages authority ahead of `sealBuild`. Idempotent: staging
 * the same (bookKey, occurrence) pair twice is a no-op as long as the bytes agree.
 */
export async function stageOccurrenceDiagnosticsForSealing(
  authorityRoot: string,
  occurrences: ReadonlyMap<string, OccurrenceDiagnosticsReference>,
): Promise<void> {
  for (const [bookKey, occurrence] of [...occurrences].sort(([left], [right]) => left.localeCompare(right))) {
    const destination = join(
      authorityRoot,
      "books",
      bookKey,
      "occurrences",
      occurrence.occurrenceId,
      "parse-report.json",
    );
    await mkdir(dirname(destination), { recursive: true });
    const incoming = await readFile(occurrence.path);
    const existing = await readFile(destination).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (existing) {
      if (!existing.equals(incoming)) {
        throw new SourceLibraryCorruptionError(`${bookKey} 的 occurrence diagnostics 与已播种候选不一致`);
      }
      continue;
    }
    await writeFile(destination, incoming);
  }
}

/**
 * Reads one Collection's own view of a shared library package, with the canonical placeholder
 * `bookKey` (see `CANONICAL_PACKAGE_BOOK_KEY` above) replaced by the real, Collection-local
 * `bookKey` in every field that carries it (`manifest`, `chapters`, `anchors` — the same three
 * files `canonicalizePackageCandidate` rewrote on the way in).
 *
 * Every library consumer must read a package through this function, never through
 * `readBookPackageFiles(libraryBookPackageRoot(...))` directly: the stored bytes are deliberately
 * bookKey-agnostic so two Collections can share one packageId, and a caller that reads them raw
 * leaks the placeholder into real output instead of the book it actually asked for.
 */
export async function readProjectedBookPackage(
  workspaceRoot: string,
  packageId: string,
  bookKey: string,
  expectedTreeHash: string,
): Promise<{
  readonly manifest: BookManifest;
  readonly chapters: ChaptersFile;
  readonly anchors: AnchorsFile;
  readonly paragraphs: readonly ParagraphRecord[];
}> {
  const packageRoot = libraryBookPackageRoot(workspaceRoot, packageId);
  await assertLibraryPathSafe(workspaceRoot, packageRoot);
  const actualTreeHash = await treeHash(packageRoot);
  if (actualTreeHash !== expectedTreeHash) {
    throw new SourceLibraryCorruptionError(
      `library book package ${packageId} tree hash 不匹配（期望 ${expectedTreeHash}，实际 ${actualTreeHash}）`,
    );
  }
  const { manifest, chapters, anchors, paragraphs } = await readBookPackageFiles(packageRoot);
  const nonCanonicalBookKey = [
    ["manifest", manifest.bookKey],
    ["chapters", chapters.bookKey],
    ["anchors", anchors.bookKey],
  ].find(([, storedBookKey]) => storedBookKey !== CANONICAL_PACKAGE_BOOK_KEY);
  if (nonCanonicalBookKey) {
    throw new SourceLibraryCorruptionError(
      `library book package ${packageId} 的 ${nonCanonicalBookKey[0]}.bookKey 是「${nonCanonicalBookKey[1]}」，` +
        `不是规范占位符「${CANONICAL_PACKAGE_BOOK_KEY}」：这份内容可能未经过 canonicalization，` +
        `或已经被投影过一次——两者都不该发生在共享 library 存储里`,
    );
  }
  if (manifest.sourceFile !== CANONICAL_PACKAGE_SOURCE_FILE) {
    throw new SourceLibraryCorruptionError(
      `library book package ${packageId} 的 manifest.sourceFile 是 occurrence-local 值「${manifest.sourceFile}」，` +
        `不是规范占位符「${CANONICAL_PACKAGE_SOURCE_FILE}」`,
    );
  }
  return {
    manifest: { ...manifest, bookKey },
    chapters: { ...chapters, bookKey },
    anchors: { ...anchors, bookKey },
    paragraphs,
  };
}

/** Writes a Collection-local projection of one immutable shared package into a run candidate. */
export async function materializeProjectedBookPackage(
  workspaceRoot: string,
  packageId: string,
  bookKey: string,
  expectedTreeHash: string,
  destinationRoot: string,
): Promise<void> {
  const projected = await readProjectedBookPackage(workspaceRoot, packageId, bookKey, expectedTreeHash);
  await mkdir(destinationRoot, { recursive: true });
  await Promise.all([
    writeFile(join(destinationRoot, "manifest.json"), canonicalJsonFile(projected.manifest), "utf8"),
    writeFile(join(destinationRoot, "chapters.json"), canonicalJsonFile(projected.chapters), "utf8"),
    writeFile(join(destinationRoot, "anchors.json"), canonicalJsonFile(projected.anchors), "utf8"),
    writeFile(
      join(destinationRoot, "paragraphs.jsonl"),
      projected.paragraphs.length > 0
        ? `${projected.paragraphs.map((paragraph) => canonicalJson(paragraph)).join("\n")}\n`
        : "",
      "utf8",
    ),
  ]);
}
