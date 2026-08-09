import { describe, expect, it } from "vitest";
import type { LoadedBook } from "../curation/load-curation.js";
import type { PortableCurationSnapshot } from "./portable-authority-documents.js";
import { collectPortableAuthorityDocuments } from "./portable-authority-documents.js";

function snapshot(routeKey: string, books: readonly LoadedBook[]): PortableCurationSnapshot {
  return {
    routeKey,
    books,
    connections: { connections: [] },
    synthesis: { synthesis: [] },
    views: { canvases: [], methodChains: [] },
  } as unknown as PortableCurationSnapshot;
}

function book(state: "absent" | "present"): LoadedBook {
  return {
    manifest: { bookKey: "alpha" },
    bookMap: { book: "alpha", sources: {}, items: [], relations: [], themes: [] },
    chapterDigests: state === "absent"
      ? { durable: { state: "absent" } }
      : {
          durable: {
            state: "present",
            digests: [{ chapterKey: "ch01" }, { chapterKey: "ch02" }],
            lock: { schemaVersion: 2, bookKey: "alpha", entries: [] },
          },
        },
  } as unknown as LoadedBook;
}

describe("collectPortableAuthorityDocuments", () => {
  it("adds every ready Digest plus one lock and excludes private analysis paths", () => {
    const documents = collectPortableAuthorityDocuments([snapshot("route-a", [book("present")])]);
    expect(documents.map((document) => [document.kind, document.path])).toContainEqual([
      "chapter-digest",
      "curation/books/alpha/chapter-digests/ch01.yaml",
    ]);
    expect(documents.map((document) => [document.kind, document.path])).toContainEqual([
      "chapter-digests-lock",
      "curation/books/alpha/chapter-digests.lock.json",
    ]);
    expect(documents.every((document) => !document.path.includes("chapter-analysis"))).toBe(true);
  });

  it("adds no chapter documents for an absent pair and deduplicates a shared book", () => {
    const absent = collectPortableAuthorityDocuments([snapshot("route-a", [book("absent")])]);
    expect(absent.filter((document) => document.kind.startsWith("chapter-"))).toEqual([]);

    const shared = collectPortableAuthorityDocuments([
      snapshot("route-a", [book("present")]),
      snapshot("route-b", [book("present")]),
    ]);
    expect(shared.filter((document) => document.kind === "chapter-digest")).toHaveLength(2);
    expect(shared.filter((document) => document.kind === "chapter-digests-lock")).toHaveLength(1);
  });
});
