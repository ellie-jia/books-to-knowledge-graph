import { cp, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  collectionCurationSchema,
  collectionIdSchema,
  routeKeySchema,
  type CollectionBuildBook,
  type CollectionCuration,
} from "@bkg/schema";
import { readCurrent } from "../activation/transaction.js";
import { canonicalJsonFile } from "../canonical-json.js";
import { materializeProjectedBookPackage, readOccurrenceDiagnostics } from "./source-library.js";
import { containedJoin } from "./paths.js";
import { verifySealedBuild, type VerifiedSealedBuild } from "./sealed-build.js";

export class ActiveCollectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ActiveCollectionError";
  }
}

export type ActiveCollectionContext = {
  readonly routeKey: string;
  readonly collection: CollectionCuration;
  readonly build: VerifiedSealedBuild;
  readonly booksByKey: ReadonlyMap<string, CollectionBuildBook>;
};

async function routeKeys(workspaceRoot: string): Promise<string[]> {
  const root = join(resolve(workspaceRoot), "collections");
  const rootInfo = await lstat(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!rootInfo) return [];
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) {
    throw new ActiveCollectionError(`active Collections root 不是 regular directory：${root}`);
  }
  const entries = await readdir(root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const keys: string[] = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !routeKeySchema.safeParse(entry.name).success) {
      throw new ActiveCollectionError(`active Collections root 包含非法 entry：${entry.name}`);
    }
    keys.push(entry.name);
  }
  return keys;
}

async function contextForRoute(workspaceRoot: string, routeKey: string): Promise<ActiveCollectionContext> {
  routeKeySchema.parse(routeKey);
  const routeRoot = join(resolve(workspaceRoot), "collections", routeKey);
  const routeInfo = await lstat(routeRoot).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!routeInfo?.isDirectory() || routeInfo.isSymbolicLink()) {
    throw new ActiveCollectionError(`active Collection route 不是 regular directory：${routeKey}`);
  }
  const currentInfo = await lstat(join(routeRoot, "current.json")).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!currentInfo?.isFile() || currentInfo.isSymbolicLink()) {
    throw new ActiveCollectionError(`active Collection current.json 不是 regular file：${routeKey}`);
  }
  const pointer = await readCurrent(workspaceRoot, routeKey);
  if (!pointer) throw new ActiveCollectionError(`找不到 route key 为 ${routeKey} 的 active Collection`);
  if (pointer.routeKey !== routeKey) throw new ActiveCollectionError(`current.json routeKey 与目录不一致：${routeKey}`);
  const build = await verifySealedBuild({
    workspaceRoot,
    collectionId: pointer.collectionId,
    routeKey,
    buildId: pointer.buildId,
    expectedManifestHash: pointer.manifestHash,
  });
  const collectionPath = containedJoin(build.authorityRoot, "collections", routeKey, "collection.yaml");
  const collection = collectionCurationSchema.parse(parseYaml(await readFile(collectionPath, "utf8")));
  if (collection.id !== pointer.collectionId) {
    throw new ActiveCollectionError(`sealed collection.yaml id 与 current.json 不一致：${routeKey}`);
  }
  return {
    routeKey,
    collection,
    build,
    booksByKey: new Map(build.manifest.books.map((book) => [book.bookKey, book])),
  };
}

/** Locates only through verified current pointers. Display names and legacy authority are ignored. */
export async function loadActiveCollectionContext(
  workspaceRoot: string,
  target: string,
): Promise<ActiveCollectionContext> {
  const asRoute = routeKeySchema.safeParse(target).success;
  const asId = collectionIdSchema.safeParse(target).success;
  if (!asRoute && !asId) {
    throw new ActiveCollectionError(`${target} 既不是合法的 Collection UUID，也不是合法的 route key`);
  }
  if (asRoute) return contextForRoute(workspaceRoot, target);
  const matches: ActiveCollectionContext[] = [];
  for (const routeKey of await routeKeys(workspaceRoot)) {
    const context = await contextForRoute(workspaceRoot, routeKey);
    if (context.collection.id === target) matches.push(context);
  }
  if (matches.length !== 1) {
    throw new ActiveCollectionError(
      matches.length === 0 ? `找不到 UUID 为 ${target} 的 active Collection` : `UUID ${target} 被多个 active route 声明`,
    );
  }
  return matches[0]!;
}

export async function listActiveCollectionContexts(workspaceRoot: string): Promise<readonly ActiveCollectionContext[]> {
  return Promise.all((await routeKeys(workspaceRoot)).map((routeKey) => contextForRoute(workspaceRoot, routeKey)));
}

/** Seeds a complete private candidate from one verified predecessor build. */
export async function seedCandidateFromActiveBuild(params: {
  readonly workspaceRoot: string;
  readonly context: ActiveCollectionContext;
  readonly candidateCompiledRoot: string;
  readonly candidateCurationRoot: string;
}): Promise<void> {
  const { workspaceRoot, context } = params;
  const candidateCompiledRoot = resolve(params.candidateCompiledRoot);
  const candidateCurationRoot = resolve(params.candidateCurationRoot);
  const parent = join(resolve(workspaceRoot), ".work/candidate-seeds");
  await mkdir(parent, { recursive: true });
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const temporaryRoot = join(parent, token);
  const temporaryCompiled = join(temporaryRoot, "compiled");
  const temporaryCuration = join(temporaryRoot, "curation");
  await cp(context.build.authorityRoot, temporaryCuration, { recursive: true });
  for (const book of context.build.manifest.books) {
    const destination = join(temporaryCompiled, "books", book.bookKey);
    await materializeProjectedBookPackage(workspaceRoot, book.packageId, book.bookKey, book.packageTreeHash, destination);
    const diagnostics = await readOccurrenceDiagnostics(workspaceRoot, book.packageId, book.occurrenceId);
    await writeFile(join(destination, "parse-report.json"), canonicalJsonFile(diagnostics), "utf8");
  }
  try {
    await rm(candidateCompiledRoot, { recursive: true, force: true });
    await rm(candidateCurationRoot, { recursive: true, force: true });
    await mkdir(join(candidateCompiledRoot, ".."), { recursive: true });
    await mkdir(join(candidateCurationRoot, ".."), { recursive: true });
    await rename(temporaryCompiled, candidateCompiledRoot);
    await rename(temporaryCuration, candidateCurationRoot);
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}
