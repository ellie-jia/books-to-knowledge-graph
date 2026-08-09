import type { ChapterDigestCuration, ChapterDigestRuntime } from "@bkg/schema";
import { deriveNodeId } from "./ids.js";
import type { LoadedBook } from "./curation/load-curation.js";

function sourceKeys(bookKey: string, refs: readonly string[]): string[] {
  return refs.map((ref) => `${bookKey}/${ref}`);
}

function promotedNodeIds(bookKey: string, refs: readonly string[]): string[] {
  return refs.map((ref) => deriveNodeId(bookKey, ref));
}

export function buildChapterDigestRuntime(
  book: Pick<LoadedBook, "manifest" | "chapterDigests">,
  digest: ChapterDigestCuration,
): ChapterDigestRuntime {
  const bookKey = book.manifest.bookKey;
  return {
    schemaVersion: 1,
    bookKey,
    chapterKey: digest.chapterKey,
    summary: { text: digest.summary.text, sourceKeys: sourceKeys(bookKey, digest.summary.sourceRefs) },
    concepts: digest.concepts.map((item) => ({
      key: item.key,
      term: item.term,
      definition: item.definition,
      sourceKeys: sourceKeys(bookKey, item.sourceRefs),
      promotedNodeIds: promotedNodeIds(bookKey, item.promotedNodeRefs),
    })),
    methods: digest.methods.map((item) => ({
      key: item.key,
      title: item.title,
      whenToUse: item.whenToUse,
      how: [...item.how],
      whyItWorks: item.whyItWorks,
      sourceKeys: sourceKeys(bookKey, item.sourceRefs),
      limitations: item.limitations.map((limitation) => ({
        key: limitation.key,
        text: limitation.text,
        sourceKeys: sourceKeys(bookKey, limitation.sourceRefs),
        promotedNodeIds: promotedNodeIds(bookKey, limitation.promotedNodeRefs),
      })),
      promotedNodeIds: promotedNodeIds(bookKey, item.promotedNodeRefs),
    })),
    mechanisms: digest.mechanisms.map((item) => ({
      key: item.key,
      title: item.title,
      explanation: item.explanation,
      sourceKeys: sourceKeys(bookKey, item.sourceRefs),
      promotedNodeIds: promotedNodeIds(bookKey, item.promotedNodeRefs),
    })),
    conditions: digest.conditions.map((item) => ({
      key: item.key,
      text: item.text,
      sourceKeys: sourceKeys(bookKey, item.sourceRefs),
      promotedNodeIds: promotedNodeIds(bookKey, item.promotedNodeRefs),
    })),
    limitations: digest.limitations.map((item) => ({
      key: item.key,
      text: item.text,
      sourceKeys: sourceKeys(bookKey, item.sourceRefs),
      promotedNodeIds: promotedNodeIds(bookKey, item.promotedNodeRefs),
    })),
  };
}

export function buildChapterDigestOutputs(book: LoadedBook): readonly {
  readonly chapterKey: string;
  readonly runtime: ChapterDigestRuntime;
}[] {
  const digests = book.chapterDigests?.durable.digests ?? [];
  return digests.map((digest) => ({
    chapterKey: digest.chapterKey,
    runtime: buildChapterDigestRuntime(book, digest),
  }));
}
