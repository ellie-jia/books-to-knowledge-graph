import { basename } from "node:path";
import {
  publicationSourceManifestSchema,
  type BookManifest,
  type CollectionCuration,
  type PublicationSourceManifest,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import type { AuthorityInventory } from "./authority-inventory.js";

/** Only `manifest` is read; a full `LoadedBook` satisfies this structurally without importing it. */
export type SourceManifestBookInput = { readonly manifest: BookManifest };

export class SourceManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceManifestError";
  }
}

function sortedByCodePoint(values: readonly string[]): string[] {
  return [...values].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

/**
 * Pairs each raw `collection.sourceInputs` entry to the book whose Book Package manifest
 * recorded it as `sourceFile` (a basename, e.g. `优势谈判.epub`). This is more robust than
 * pairing by array position: `sourceInputs` and `bookKeys` only need to agree as sets, not as
 * parallel, index-aligned arrays.
 */
function matchSourceInputToBook(
  sourceInputs: readonly string[],
  books: readonly SourceManifestBookInput[],
): ReadonlyMap<string, SourceManifestBookInput> {
  const byBaseName = new Map<string, string[]>();
  for (const sourceInput of sourceInputs) {
    const name = basename(sourceInput);
    byBaseName.set(name, [...(byBaseName.get(name) ?? []), sourceInput]);
  }

  const matched = new Map<string, SourceManifestBookInput>();
  for (const book of books) {
    // `manifest.sourceFile` is a historical fact and its exact form has varied (a bare
    // basename in real Book Packages, a full relative path in some test fixtures); comparing
    // basenames on both sides matches either convention without guessing which one is current.
    const candidates = byBaseName.get(basename(book.manifest.sourceFile)) ?? [];
    if (candidates.length === 0) {
      throw new SourceManifestError(
        `${book.manifest.bookKey}：collection.sourceInputs 中没有文件名匹配 Book Package 记录的 sourceFile（${book.manifest.sourceFile}）`,
      );
    }
    if (candidates.length > 1) {
      throw new SourceManifestError(
        `${book.manifest.bookKey}：collection.sourceInputs 中有多个文件名匹配 sourceFile（${book.manifest.sourceFile}），无法唯一配对：${candidates.join(", ")}`,
      );
    }
    matched.set(candidates[0]!, book);
  }
  return matched;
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
  const matched = matchSourceInputToBook(collection.sourceInputs, books);

  const files = [...matched].map(([sourceInput, book]) => {
    const captured = inventory.files.find((file) => file.path === sourceInput);
    if (!captured || captured.state === "missing") {
      throw new SourceManifestError(`${sourceInput}：未在 authority inventory 中找到该原始输入文件`);
    }
    if (captured.state !== "streamHashed") {
      throw new SourceManifestError(
        `${sourceInput}：authority inventory 中的状态是 ${captured.state}，SourceManifest 需要的是流式 hash 后的原始输入`,
      );
    }
    if (captured.sha256 !== book.manifest.sourceSha256) {
      throw new SourceManifestError(
        `${book.manifest.bookKey}：当前 ${sourceInput} 的 SHA-256 与 Book Package manifest.sourceSha256 不一致，` +
          "原始文件已变化但 Book Package 尚未重建；请先重新 analyze 该书",
      );
    }
    const extension = sourceInput.includes(".") ? sourceInput.slice(sourceInput.lastIndexOf(".") + 1) : "";
    return {
      sourceKey: book.manifest.bookKey,
      relativePath: sourceInput,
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
    sourceInputs: sortedByCodePoint(collection.sourceInputs),
    parserVersion: descriptor.parserCodeVersion,
    parserConfigHash: descriptor.parserConfigHash,
    parserFingerprint: descriptor.parserFingerprint,
    anchorResolverFingerprint: inventory.resolverFingerprint,
    scannedAt: now(),
    files: files.slice().sort((left, right) => (left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0)),
  });
}
