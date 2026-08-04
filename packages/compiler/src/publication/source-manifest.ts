import {
  publicationSourceManifestSchema,
  type BookManifest,
  type CollectionCuration,
  type PublicationSourceManifest,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import type { AuthorityFile, AuthorityInventory } from "./authority-inventory.js";

/** Only `manifest` is read; a full `LoadedBook` satisfies this structurally without importing it. */
export type SourceManifestBookInput = { readonly manifest: BookManifest };

type StreamHashedFile = Extract<AuthorityFile, { readonly state: "streamHashed" }>;

export class SourceManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceManifestError";
  }
}

/** Dedupes while preserving first-seen order — `sourceInputs` order is user-meaningful, not sorted. */
function dedupePreservingOrder(values: readonly string[]): string[] {
  const seen: string[] = [];
  for (const value of values) {
    if (!seen.includes(value)) seen.push(value);
  }
  return seen;
}

/**
 * Binds each book to exactly one of the authority inventory's expanded, stream-hashed source
 * files by content (`sourceSha256`) — not by matching `sourceFile`'s basename against a
 * `sourceInputs` string. `sourceInputs` can now be a directory or glob expanding to any number of
 * files (see `captureSourceSnapshot`/`captureAuthorityInventory`), so there is no longer a
 * one-to-one array to pair by position or filename; content hash is the only fact both sides
 * agree on regardless of where a file currently lives or what it's currently named. Two expanded
 * files sharing identical bytes for the same book is rejected as ambiguous, exactly the way a
 * duplicate basename used to be.
 */
function bindBookToExpandedFile(
  book: SourceManifestBookInput,
  streamHashedBySha: ReadonlyMap<string, readonly StreamHashedFile[]>,
): StreamHashedFile {
  const candidates = streamHashedBySha.get(book.manifest.sourceSha256) ?? [];
  if (candidates.length === 0) {
    throw new SourceManifestError(
      `${book.manifest.bookKey}：authority inventory 中没有 SHA-256 与 Book Package 记录的 sourceSha256` +
        `（${book.manifest.sourceSha256}）一致的展开文件；请确认 sourceInputs 仍能找到该书，或重新 analyze`,
    );
  }
  if (candidates.length > 1) {
    throw new SourceManifestError(
      `${book.manifest.bookKey}：authority inventory 中有多个展开文件的内容 SHA-256 与该书一致` +
        `（${candidates.map((candidate) => candidate.path).join(", ")}），无法唯一绑定：请去除重复来源`,
    );
  }
  return candidates[0]!;
}

function assertUniformParserDescriptor(books: readonly SourceManifestBookInput[]): BookManifest["parserDescriptor"] {
  if (books.length === 0) {
    throw new SourceManifestError("SourceManifest 至少需要一本书");
  }
  const first = books[0]!;
  const firstHash = hashCanonical(first.manifest.parserDescriptor);
  for (const book of books.slice(1)) {
    if (hashCanonical(book.manifest.parserDescriptor) !== firstHash) {
      throw new SourceManifestError(
        `${book.manifest.bookKey} 与 ${first.manifest.bookKey} 的 parserDescriptor 不一致；` +
          "同一 Collection 内所有书必须使用同一 Parser descriptor，请重新解析后再发布",
      );
    }
  }
  return first.manifest.parserDescriptor;
}

export type BuildPublicationSourceManifestOptions = {
  readonly now?: () => string;
};

/**
 * Builds the product-defined §7.3/§11 SourceManifest from data already bound to the immutable
 * authority inventory: `books` are what `loadCuration` resolved, `inventory` is the same snapshot
 * that produced them. Never reads the current Parser runtime — every Parser fact comes from the
 * historical `parserDescriptor` persisted in each Book Package manifest.
 */
export function buildPublicationSourceManifest(
  collection: CollectionCuration,
  books: readonly SourceManifestBookInput[],
  inventory: AuthorityInventory,
  options: BuildPublicationSourceManifestOptions = {},
): PublicationSourceManifest {
  const now = options.now ?? (() => new Date().toISOString());
  const descriptor = assertUniformParserDescriptor(books);

  const streamHashedBySha = new Map<string, StreamHashedFile[]>();
  for (const file of inventory.files) {
    if (file.state !== "streamHashed") continue;
    const bucket = streamHashedBySha.get(file.sha256);
    if (bucket) bucket.push(file);
    else streamHashedBySha.set(file.sha256, [file]);
  }

  const files = books.map((book) => {
    const captured = bindBookToExpandedFile(book, streamHashedBySha);
    const extension = captured.path.includes(".") ? captured.path.slice(captured.path.lastIndexOf(".") + 1) : "";
    return {
      sourceKey: book.manifest.bookKey,
      relativePath: captured.path,
      format: extension.toLowerCase(),
      size: captured.size,
      modifiedAt: captured.modifiedAt,
      sha256: captured.sha256,
      bookKey: book.manifest.bookKey,
      sourceGranularity: book.manifest.sourceGranularity,
      traceabilityStatus: book.manifest.traceabilityStatus,
    };
  });

  return publicationSourceManifestSchema.parse({
    collectionId: collection.id,
    sourceInputs: dedupePreservingOrder(collection.sourceInputs),
    parserVersion: descriptor.parserCodeVersion,
    parserConfigHash: descriptor.parserConfigHash,
    parserFingerprint: descriptor.parserFingerprint,
    anchorResolverFingerprint: inventory.resolverFingerprint,
    scannedAt: now(),
    files: files.slice().sort((left, right) => (left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0)),
  });
}
