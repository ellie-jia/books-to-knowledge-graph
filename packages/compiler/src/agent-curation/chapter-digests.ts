import {
  bookKnowledgeChapterDigestSchema,
  bookKnowledgeNodeSchema,
  chapterKeySchema,
  type BookKnowledgeChapterDigest,
  type BookKnowledgeNode,
} from "@bkg/schema";
import { z } from "zod";

/**
 * Validates and assembles one chapter's raw Book Knowledge output into a
 * `BookKnowledgeChapterDigest` plus its nodes. Collection-independent: operates only on a single
 * book package's chapterKey/itemKey space (ADR 0006) — no bookKey, no Collection context.
 *
 * New file, despite the plan calling this task "modify chapter-digests.ts": no such file existed
 * (the existing `chapterDigestCurationSchema` pipeline in packages/schema/src/chapter-digest.ts
 * and its compiler-side stage handling in agent-curation/actions.ts is bookKey-scoped and stays
 * in place, unmodified, for the current curation workflow until the Task 9 migration). Book
 * Knowledge's own chapter-digest shape is deliberately simpler — a flat node list rather than the
 * existing concept/method/mechanism/condition/limitation taxonomy — because Task 1's
 * bookKnowledgeNodeSchema already collapsed those into one typed node shape.
 */

export const rawChapterDigestSchema = z
  .object({
    chapterKey: chapterKeySchema,
    summary: z.string().min(1),
    nodes: z.array(bookKnowledgeNodeSchema.omit({ chapterKey: true })),
  })
  .strict();

export type RawChapterDigest = z.infer<typeof rawChapterDigestSchema>;

export type AssembledChapterDigest = {
  readonly digest: BookKnowledgeChapterDigest;
  readonly nodes: readonly BookKnowledgeNode[];
};

export class ChapterDigestValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChapterDigestValidationError";
  }
}

/**
 * Stamps `chapterKey` onto every node (the raw shape omits it — an agent restating a value it
 * cannot itself change is just another way to get it wrong) and checks that every node's evidence
 * stays inside this same chapter: a node whose evidence points at another chapter is not
 * source-backed for the chapter it claims to summarize.
 */
export function assembleChapterDigest(raw: RawChapterDigest): AssembledChapterDigest {
  const parsedRaw = rawChapterDigestSchema.parse(raw);
  const nodes = parsedRaw.nodes.map((node) => bookKnowledgeNodeSchema.parse({ ...node, chapterKey: parsedRaw.chapterKey }));

  for (const node of nodes) {
    const strayEvidence = node.evidenceRefs.find((ref) => ref.chapterKey !== parsedRaw.chapterKey);
    if (strayEvidence) {
      throw new ChapterDigestValidationError(
        `节点 ${node.itemKey} 的证据引用了章节 ${strayEvidence.chapterKey}，但该节点属于 ${parsedRaw.chapterKey}`,
      );
    }
  }

  const itemKeys = nodes.map((node) => node.itemKey);
  if (new Set(itemKeys).size !== itemKeys.length) {
    throw new ChapterDigestValidationError(`章节 ${parsedRaw.chapterKey} 内出现重复的 itemKey`);
  }

  const digest = bookKnowledgeChapterDigestSchema.parse({
    chapterKey: parsedRaw.chapterKey,
    summary: parsedRaw.summary,
    itemKeys,
  });
  return { digest, nodes };
}
