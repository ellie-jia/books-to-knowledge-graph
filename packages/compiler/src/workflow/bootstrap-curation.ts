import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { collectionCurationSchema, curationLockSchema, type CollectionCuration, type CurationDescriptor } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { buildCurationLock } from "../agent-curation/descriptor.js";
import { bootstrapAnchorInventorySchema, type BootstrapAnchorInventory } from "../agent-curation/bootstrap-contract.js";

export type FreshBootstrapBook = BootstrapAnchorInventory;

export type FreshBootstrapOptions = {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly candidateCurationRoot: string;
  readonly routeKey: string;
  readonly collection: CollectionCuration;
  readonly descriptor: CurationDescriptor;
  readonly books: readonly FreshBootstrapBook[];
};

export type FreshBootstrapResult = {
  readonly collectionPath: string;
  readonly curationLockPath: string;
  readonly inventoryPaths: readonly string[];
  readonly inventoryHashes: Readonly<Record<string, string>>;
};

export class BootstrapCurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BootstrapCurationError";
  }
}

function assertInside(root: string, target: string): void {
  const rel = relative(resolve(root), resolve(target));
  if (rel === "" || rel.startsWith("..") || rel.includes("\0") || rel.split(/[/\\]/).includes("..")) {
    throw new BootstrapCurationError(`bootstrap 输出路径越界：${target}`);
  }
}

async function writeIfSameOrCreate(path: string, bytes: string): Promise<void> {
  try {
    const existing = await readFile(path, "utf8");
    if (existing !== bytes) throw new BootstrapCurationError(`bootstrap 重放发现不同字节：${path}`);
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.tmp-${process.pid}`;
  await writeFile(temporary, bytes, { encoding: "utf8", mode: 0o600 });
  await rename(temporary, path);
}

/**
 * Fresh builds start with an empty semantic candidate. This function writes only the confirmed
 * Collection descriptor and private, text-free anchor inventories; it intentionally does not
 * create a Book Map or any durable anchor/Digest/identity lock.
 */
export async function bootstrapFreshCuration(options: FreshBootstrapOptions): Promise<FreshBootstrapResult> {
  const collection = collectionCurationSchema.parse(options.collection);
  const routeSlug = options.routeKey.split("--")[0];
  if (collection.slug !== routeSlug) throw new BootstrapCurationError("bootstrap routeKey 的 slug 部分必须等于 Collection slug");
  if (options.descriptor.collectionId !== collection.id || options.descriptor.routeKey !== options.routeKey || options.descriptor.profile !== collection.curationProfile) {
    throw new BootstrapCurationError("bootstrap descriptor 与 Collection identity/profile/route 不一致");
  }
  const bookKeys = [...collection.bookKeys].sort();
  const books = [...options.books].sort((left, right) => left.bookKey.localeCompare(right.bookKey));
  if (books.length !== bookKeys.length || books.some((book, index) => book.bookKey !== bookKeys[index])) {
    throw new BootstrapCurationError("bootstrap anchor inventories 必须恰好覆盖每一本 included book");
  }
  for (const book of books) {
    bootstrapAnchorInventorySchema.parse(book);
  }

  const candidateRoot = resolve(options.candidateCurationRoot);
  const collectionDir = join(candidateRoot, "collections", options.routeKey);
  const collectionPath = join(collectionDir, "collection.yaml");
  const curationLockPath = join(collectionDir, "curation.lock.json");
  const bootstrapRoot = join(resolve(options.workspaceRoot), ".work", "collections", options.runId, "agent-curation", "bootstrap", "books");
  assertInside(candidateRoot, collectionPath);
  assertInside(resolve(options.workspaceRoot), bootstrapRoot);

  const lock = curationLockSchema.parse(buildCurationLock(options.descriptor));
  await writeIfSameOrCreate(collectionPath, stringifyYaml(collection));
  await writeIfSameOrCreate(curationLockPath, canonicalJsonFile(lock));

  const inventoryPaths: string[] = [];
  const inventoryHashes: Record<string, string> = {};
  for (const book of books) {
    const path = join(bootstrapRoot, book.bookKey, "anchor-inventory.json");
    await writeIfSameOrCreate(path, canonicalJsonFile(book));
    inventoryPaths.push(path);
    inventoryHashes[book.bookKey] = hashCanonical(book);
  }
  return { collectionPath, curationLockPath, inventoryPaths, inventoryHashes };
}
