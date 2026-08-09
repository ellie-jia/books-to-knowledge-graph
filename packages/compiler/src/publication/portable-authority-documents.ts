import type { LoadedBook } from "../curation/load-curation.js";
import type { LoadedViews } from "../views/load-views.js";
import type { Connections, CollectionSynthesis } from "@bkg/schema";
import type { PortableAuthorityDocument } from "./artifact-scan.js";

/**
 * Builds the one publication-scanner input for parsed authority curation. It deliberately consumes
 * LoadedCuration rather than walking the filesystem: the caller's authority reader (or complete
 * candidate root) has already fixed the bytes that compilation used.
 */
export type PortableCurationSnapshot = {
  readonly routeKey: string;
  readonly books: readonly LoadedBook[];
  readonly connections: Connections;
  readonly synthesis: CollectionSynthesis;
  readonly views: LoadedViews;
};

export function collectPortableAuthorityDocuments(
  loadedCurations: readonly PortableCurationSnapshot[],
): readonly PortableAuthorityDocument[] {
  const result: PortableAuthorityDocument[] = [];
  const seen = new Set<string>();
  const add = (document: PortableAuthorityDocument): void => {
    const key = `${document.kind}\u0000${document.path}`;
    if (seen.has(key)) return;
    seen.add(key);
    result.push(document);
  };

  for (const loaded of loadedCurations) {
    for (const book of loaded.books) {
      add({
        path: `curation/books/${book.manifest.bookKey}/book-map.yaml`,
        kind: "book-map",
        parsedValue: book.bookMap,
      });
      const chapterDigests = book.chapterDigests?.durable;
      if (chapterDigests?.state !== "present") continue;
      for (const digest of chapterDigests.digests) {
        add({
          path: `curation/books/${book.manifest.bookKey}/chapter-digests/${digest.chapterKey}.yaml`,
          kind: "chapter-digest",
          parsedValue: digest,
        });
      }
      if (chapterDigests.lock) {
        add({
          path: `curation/books/${book.manifest.bookKey}/chapter-digests.lock.json`,
          kind: "chapter-digests-lock",
          parsedValue: chapterDigests.lock,
        });
      }
    }
    add({
      path: `curation/collections/${loaded.routeKey}/connections.yaml`,
      kind: "connections",
      parsedValue: loaded.connections,
    });
    add({
      path: `curation/collections/${loaded.routeKey}/synthesis.yaml`,
      kind: "synthesis",
      parsedValue: loaded.synthesis,
    });
    add({
      path: `curation/collections/${loaded.routeKey}/views`,
      kind: "views",
      parsedValue: loaded.views,
    });
  }
  return result.sort((left, right) => left.path.localeCompare(right.path) || left.kind.localeCompare(right.kind));
}
