import { createHash } from "node:crypto";
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import {
  collectionBuildBookSchema,
  collectionBuildManifestSchema,
  collectionCurrentPointerSchema,
} from "@bkg/schema";
import { z } from "zod";
import {
  beginActivation,
  collectionCurrentRelativePath,
  discardActivationCandidate,
  recoverActivation,
  runActivationSafely,
  sealActivationCandidate,
  type ActivationStepHook,
} from "../activation/transaction.js";
import { withWorkspaceWriteLock } from "../activation/workspace-lock.js";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { collectionBuildRoot, libraryBookPackageRoot, librarySourceRoot } from "../collection-storage/paths.js";
import {
  attestPackageCandidateAgainstLibrary,
  treeHash,
} from "../collection-storage/source-library.js";
import { sealBuild, type VerifiedSealedBuild } from "../collection-storage/sealed-build.js";
import { resolveNewBookPackage } from "../workflow/parser-worker.js";

export class PackageTreeHashMigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PackageTreeHashMigrationError";
  }
}

const legacyBuildBookSchema = collectionBuildBookSchema.partial({ packageTreeHash: true });
const legacyBuildManifestSchema = collectionBuildManifestSchema.extend({
  books: z.array(legacyBuildBookSchema).min(1),
});

type LegacyBuildManifest = z.infer<typeof legacyBuildManifestSchema>;
type LegacyBook = z.infer<typeof legacyBuildBookSchema>;

export type PackageTreeHashMigrationResult = {
  readonly status: "already_current" | "migrated";
  readonly migratedCollections: readonly {
    readonly collectionId: string;
    readonly routeKey: string;
    readonly previousBuildId: string;
    readonly buildId: string;
  }[];
  readonly attestedPackageIds: readonly string[];
};

export type PackageAttestationInput = {
  readonly workspaceRoot: string;
  readonly sourceAbsolutePath: string;
  readonly sourceBytes: Uint8Array;
  readonly bookKey: string;
  readonly packageId: string;
  readonly sourceSha256: string;
  readonly parserFingerprint: string;
};

type MigrationOptions = {
  readonly attestPackage?: (input: PackageAttestationInput) => Promise<string>;
  readonly sealBuild?: typeof sealBuild;
  readonly onActivationStep?: ActivationStepHook;
};

function sha256Bytes(bytes: Uint8Array): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

async function pathTreeHash(path: string): Promise<string | null> {
  return (await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  })) ? treeHash(path) : null;
}

function legacyBuildId(manifest: LegacyBuildManifest): string {
  return `build_${hashCanonical(manifest).slice("sha256:".length)}`;
}

async function readLegacyActiveBuild(workspaceRoot: string, routeKey: string): Promise<{
  readonly pointer: z.infer<typeof collectionCurrentPointerSchema>;
  readonly manifest: LegacyBuildManifest;
  readonly buildRoot: string;
}> {
  const pointerPath = join(workspaceRoot, collectionCurrentRelativePath(routeKey));
  const pointer = collectionCurrentPointerSchema.parse(JSON.parse(await readFile(pointerPath, "utf8")) as unknown);
  const buildRoot = collectionBuildRoot(workspaceRoot, pointer.collectionId, pointer.buildId);
  const raw = await readFile(join(buildRoot, "build-manifest.json"), "utf8");
  const manifest = legacyBuildManifestSchema.parse(JSON.parse(raw) as unknown);
  if (raw !== canonicalJsonFile(manifest)) {
    throw new PackageTreeHashMigrationError(`${routeKey}：legacy build manifest 不是 canonical bytes`);
  }
  const manifestHash = hashCanonical(manifest);
  if (pointer.manifestHash !== manifestHash || pointer.buildId !== legacyBuildId(manifest)) {
    throw new PackageTreeHashMigrationError(`${routeKey}：current pointer 与 legacy build manifest 不一致`);
  }
  if (manifest.collectionId !== pointer.collectionId || manifest.routeKey !== routeKey) {
    throw new PackageTreeHashMigrationError(`${routeKey}：legacy build identity 不一致`);
  }
  const [authority, runtime, skill] = await Promise.all([
    treeHash(join(buildRoot, "authority")),
    treeHash(join(buildRoot, "runtime")),
    treeHash(join(buildRoot, "skill")),
  ]);
  if (
    authority !== manifest.artifacts.authority ||
    runtime !== manifest.artifacts.runtime ||
    skill !== manifest.artifacts.skill
  ) {
    throw new PackageTreeHashMigrationError(`${routeKey}：legacy build artifact hash 不一致`);
  }
  return { pointer, manifest, buildRoot };
}

async function activeRouteKeys(workspaceRoot: string): Promise<string[]> {
  const root = join(workspaceRoot, "collections");
  const entries = await readdir(root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
}

async function originalSourcePath(workspaceRoot: string, sourceSha256: string): Promise<string> {
  const sourceRoot = librarySourceRoot(workspaceRoot, sourceSha256);
  const originals = (await readdir(sourceRoot, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.startsWith("original."))
    .map((entry) => entry.name)
    .sort();
  if (originals.length !== 1) {
    throw new PackageTreeHashMigrationError(`${sourceSha256}：library source 必须恰有一个 original.*`);
  }
  const path = join(sourceRoot, originals[0]!);
  const bytes = await readFile(path);
  if (sha256Bytes(bytes) !== sourceSha256) {
    throw new PackageTreeHashMigrationError(`${sourceSha256}：library original bytes hash 不一致`);
  }
  return path;
}

async function defaultAttestPackage(input: PackageAttestationInput): Promise<string> {
  const migrationRoot = join(resolve(input.workspaceRoot), ".work");
  await mkdir(migrationRoot, { recursive: true });
  const privateRoot = await mkdtemp(join(migrationRoot, "prehash-parser-"));
  try {
    const candidateCompiledRoot = join(privateRoot, "compiled");
    // Parser containment intentionally rejects inputs outside its declared workspace. Copy the
    // already hash-verified immutable original into this private workspace before re-analysis;
    // never point the Parser at the live library path directly.
    const privateSourcePath = join(privateRoot, `source${extname(input.sourceAbsolutePath)}`);
    await writeFile(privateSourcePath, input.sourceBytes);
    const { book } = await resolveNewBookPackage({
      sourceAbsolutePath: privateSourcePath,
      bookKey: input.bookKey,
      candidateCompiledRoot,
      workspaceRoot: privateRoot,
    });
    if (
      book.manifest.sourceSha256 !== input.sourceSha256 ||
      book.manifest.parserFingerprint !== input.parserFingerprint
    ) {
      throw new PackageTreeHashMigrationError(
        `${input.bookKey}：重新解析的 source/parser identity 与 legacy build 不一致`,
      );
    }
    // Await inside the try: returning the bare Promise would enter `finally` immediately and
    // delete privateRoot while canonical attestation is still reading from it.
    return await attestPackageCandidateAgainstLibrary({
      workspaceRoot: input.workspaceRoot,
      packageId: input.packageId,
      sourceSha256: input.sourceSha256,
      parserFingerprint: input.parserFingerprint,
      packageCandidateRoot: join(candidateCompiledRoot, "books", input.bookKey),
    });
  } finally {
    await rm(privateRoot, { recursive: true, force: true });
  }
}

async function attestBooks(
  workspaceRoot: string,
  books: readonly LegacyBook[],
  attest: (input: PackageAttestationInput) => Promise<string>,
): Promise<Map<string, string>> {
  const byPackage = new Map<string, LegacyBook>();
  for (const book of books) {
    const prior = byPackage.get(book.packageId);
    if (prior && (
      prior.sourceSha256 !== book.sourceSha256 || prior.parserFingerprint !== book.parserFingerprint
    )) {
      throw new PackageTreeHashMigrationError(`${book.packageId}：不同 Collection 声明了冲突的 package identity`);
    }
    byPackage.set(book.packageId, prior ?? book);
  }
  const result = new Map<string, string>();
  for (const [packageId, book] of [...byPackage.entries()].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)) {
    const sourceAbsolutePath = await originalSourcePath(workspaceRoot, book.sourceSha256);
    const sourceBytes = await readFile(sourceAbsolutePath);
    const packageTreeHash = await attest({
      workspaceRoot,
      sourceAbsolutePath,
      sourceBytes,
      bookKey: book.bookKey,
      packageId,
      sourceSha256: book.sourceSha256,
      parserFingerprint: book.parserFingerprint,
    });
    const actual = await treeHash(libraryBookPackageRoot(workspaceRoot, packageId));
    if (packageTreeHash !== actual) {
      throw new PackageTreeHashMigrationError(`${packageId}：Parser attestation 与 library tree hash 不一致`);
    }
    result.set(packageId, actual);
  }
  return result;
}

/**
 * One-shot migration for builds sealed before packageTreeHash became mandatory. It never patches
 * an old build: every legacy build is re-attested from its immutable original source, resealed
 * under a new buildId, then all current pointers switch in one transaction.
 */
export async function migrateActiveBuildPackageTreeHashes(
  workspaceRoot: string,
  options: MigrationOptions = {},
): Promise<PackageTreeHashMigrationResult> {
  return withWorkspaceWriteLock(workspaceRoot, async () => {
    await recoverActivation(workspaceRoot);
    const routes = await activeRouteKeys(workspaceRoot);
    const active = await Promise.all(routes.map((routeKey) => readLegacyActiveBuild(workspaceRoot, routeKey)));
    const legacy = active.filter(({ manifest }) => manifest.books.some((book) => book.packageTreeHash === undefined));
    if (legacy.length === 0) {
      return { status: "already_current", migratedCollections: [], attestedPackageIds: [] };
    }
    for (const { manifest } of active) {
      const missing = manifest.books.filter((book) => book.packageTreeHash === undefined).length;
      if (missing !== 0 && missing !== manifest.books.length) {
        throw new PackageTreeHashMigrationError(`${manifest.routeKey}：部分 books 缺 packageTreeHash，拒绝猜测迁移`);
      }
    }

    const liveArtifactRoots = ["dist", "local-sources", ".agents/skills"];
    const artifactHashes = new Map<string, string | null>();
    for (const relativePath of liveArtifactRoots) {
      artifactHashes.set(relativePath, await pathTreeHash(join(workspaceRoot, relativePath)));
    }

    const packageHashes = await attestBooks(
      workspaceRoot,
      legacy.flatMap(({ manifest }) => manifest.books),
      options.attestPackage ?? defaultAttestPackage,
    );

    const sealed: { readonly old: typeof legacy[number]; readonly build: VerifiedSealedBuild }[] = [];
    for (const old of legacy) {
      const manifest = collectionBuildManifestSchema.parse({
        ...old.manifest,
        books: old.manifest.books.map((book) => ({
          ...book,
          packageTreeHash: packageHashes.get(book.packageId),
        })),
      });
      const manifestHash = hashCanonical(manifest);
      const buildId = `build_${manifestHash.slice("sha256:".length)}`;
      const build = await (options.sealBuild ?? sealBuild)({
        workspaceRoot,
        buildId,
        manifest,
        authorityRoot: join(old.buildRoot, "authority"),
        runtimeRoot: join(old.buildRoot, "runtime"),
        skillRoot: join(old.buildRoot, "skill"),
      });
      sealed.push({ old, build });
    }

    for (const [relativePath, expected] of artifactHashes) {
      if (await pathTreeHash(join(workspaceRoot, relativePath)) !== expected) {
        throw new PackageTreeHashMigrationError(`${relativePath} 在 preflight 期间发生变化，拒绝激活`);
      }
    }

    const target = { id: "prehash-collection-pointers", kind: "collection-routes" as const, relativePath: "collections" };
    const handle = await beginActivation(workspaceRoot, [target]);
    try {
      await cp(join(workspaceRoot, "collections"), join(handle.candidateRoot, "collections"), { recursive: true });
      for (const { old, build } of sealed) {
        const pointerPath = join(handle.candidateRoot, collectionCurrentRelativePath(old.manifest.routeKey));
        await mkdir(resolve(pointerPath, ".."), { recursive: true });
        await writeFile(pointerPath, canonicalJsonFile({
          schemaVersion: 1,
          collectionId: old.manifest.collectionId,
          routeKey: old.manifest.routeKey,
          buildId: build.buildId,
          manifestHash: build.manifestHash,
        }), "utf8");
      }
      await sealActivationCandidate(workspaceRoot, handle);
    } catch (error) {
      await discardActivationCandidate(workspaceRoot, handle);
      throw error;
    }
    // runActivationSafely owns rollback/discard after activation starts. Any earlier unsealed
    // candidate is confined to .work and recoverActivation will never discover it.
    await runActivationSafely(workspaceRoot, handle, {
      ...(options.onActivationStep ? { onStep: options.onActivationStep } : {}),
    });

    for (const [relativePath, expected] of artifactHashes) {
      if (await pathTreeHash(join(workspaceRoot, relativePath)) !== expected) {
        throw new PackageTreeHashMigrationError(`${relativePath} 在 pointer migration 中发生变化`);
      }
    }

    return {
      status: "migrated",
      migratedCollections: sealed.map(({ old, build }) => ({
        collectionId: old.manifest.collectionId,
        routeKey: old.manifest.routeKey,
        previousBuildId: old.pointer.buildId,
        buildId: build.buildId,
      })),
      attestedPackageIds: [...packageHashes.keys()],
    };
  });
}
