import type { LocalSourceBookIndex, LocalSourceChapter } from "@bkg/schema";
import { canonicalJsonFile } from "./canonical-json.js";
import type { CompileInput } from "./compile-input.js";
import { computeLocalSourceFingerprint, computeShardsManifestHash, hashCanonical } from "./fingerprint.js";
import type { LoadedBook } from "./load-fixture.js";

/**
 * Every field `buildBook` actually reads — the deterministic Parser output, none of the
 * curation-derived fields (`bookMap`, `anchorsLock`) `LoadedBook` also carries. A caller with
 * only a Book Package on hand (e.g. materializing local-sources straight from an immutable
 * `library/book-packages/<packageId>/`, with no candidate curation in scope at all) can build one
 * without needing to fabricate curation data it doesn't have and `buildBook` would never use.
 */
export type ParsedBookForLocalSources = Pick<LoadedBook, "manifest" | "chapters" | "anchors" | "paragraphs">;

export type ChapterOutput = {
  readonly path: string;
  readonly shard: LocalSourceChapter;
  readonly contents: string;
};

export type LocalSourceBook = {
  readonly bookKey: string;
  readonly fingerprint: string;
  readonly index: LocalSourceBookIndex;
  readonly chapters: readonly ChapterOutput[];
};

export type LocalSources = {
  readonly rootIndex: { readonly books: ReadonlyArray<{ bookKey: string; path: string }> };
  readonly books: readonly LocalSourceBook[];
};

export function buildBook(book: ParsedBookForLocalSources): LocalSourceBook {
  const paragraphByAnchor = new Map(book.paragraphs.map((p) => [p.anchorId, p]));
  const sourcePositionByAnchor = new Map(book.anchors.anchors.map((a) => [a.anchorId, a.sourcePosition]));

  const chapters: ChapterOutput[] = book.chapters.chapters
    .slice()
    .sort((left, right) => left.order - right.order)
    .map((chapter) => {
      const shard: LocalSourceChapter = {
        bookKey: book.manifest.bookKey,
        chapterKey: chapter.chapterKey,
        title: chapter.title,
        paragraphs: chapter.anchorIds.map((anchorId) => {
          const paragraph = paragraphByAnchor.get(anchorId);
          if (!paragraph) throw new Error(`章节 ${chapter.chapterKey} 引用了缺失的段落 ${anchorId}`);
          const sourcePosition = sourcePositionByAnchor.get(anchorId);
          if (!sourcePosition) throw new Error(`章节 ${chapter.chapterKey} 的段落 ${anchorId} 在 anchors.json 中缺少 sourcePosition`);
          return { anchorId, order: paragraph.order, text: paragraph.text, sourcePosition };
        }),
      };
      return {
        path: `chapters/${chapter.chapterKey}.json`,
        shard,
        contents: canonicalJsonFile(shard),
      };
    });

  const shardEntries = chapters.map((chapter) => ({
    path: chapter.path,
    sha256: hashCanonical(chapter.shard),
  }));

  const fingerprint = computeLocalSourceFingerprint({
    sourceSha256: book.manifest.sourceSha256,
    parserFingerprint: book.manifest.parserFingerprint,
    bookPackageSchemaVersion: book.manifest.bookPackageSchemaVersion,
    chaptersHash: hashCanonical(book.chapters),
    shardsManifestHash: computeShardsManifestHash(shardEntries),
  });

  return {
    bookKey: book.manifest.bookKey,
    fingerprint,
    index: {
      bookKey: book.manifest.bookKey,
      localSourceFingerprint: fingerprint,
      chapters: chapters.map((chapter, position) => ({
        chapterKey: chapter.shard.chapterKey,
        title: chapter.shard.title,
        path: chapter.path,
        sha256: shardEntries[position]!.sha256,
      })),
    },
    chapters,
  };
}

export function buildLocalSources(input: CompileInput): LocalSources {
  const books = input.books.map(buildBook);
  return {
    rootIndex: {
      books: books.map((book) => ({
        bookKey: book.bookKey,
        path: `books/${book.bookKey}/index.json`,
      })),
    },
    books,
  };
}
