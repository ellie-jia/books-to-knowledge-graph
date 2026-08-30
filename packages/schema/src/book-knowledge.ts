import { z } from "zod";
import { packageIdSchema } from "./collection-storage.js";
import { countGraphemes } from "./graphemes.js";
import {
  chapterKeySchema,
  knowledgeEdgeTypeSchema,
  nodeTypeSchema,
  semanticKeySchema,
  titleSourceSchema,
} from "./primitives.js";
import { anchorIdSchema } from "./source.js";

/**
 * One book's complete, source-backed, Collection-independent knowledge baseline (ADR 0002).
 * Deliberately carries no Collection `bookKey`, Collection ID, or runtime node ID (ADR 0006) —
 * those identities belong only to the Collection that later pins `{ knowledgeId, itemKey }` refs
 * into its own synthesis and runtime materialization.
 */

export const BOOK_KNOWLEDGE_SCHEMA_VERSION = 1;

const SUMMARY_MAX_GRAPHEMES = 500;

function graphemeBounded(limit: number, label: string) {
  return z
    .string()
    .min(1)
    .refine((value) => countGraphemes(value) <= limit, `${label} 不超过 ${limit} 个 grapheme`);
}

const summarySchema = graphemeBounded(SUMMARY_MAX_GRAPHEMES, "summary");

/** requestKey = hash(packageId + bookKnowledgeContractFingerprint) — selects a sealed result, never bytes. */
export const bookKnowledgeRequestKeySchema = z.string().regex(/^bkreq_[0-9a-f]{64}$/);

/** knowledgeId = hash(canonical validated Book Knowledge bytes) — names exact content, never an input. */
export const bookKnowledgeIdSchema = z.string().regex(/^bk_[0-9a-f]{64}$/);

/** A pinned reference to exactly one baseline node. Never a raw runtime node ID (ADR 0006). */
export const bookKnowledgeNodeRefSchema = z
  .object({
    knowledgeId: bookKnowledgeIdSchema,
    itemKey: semanticKeySchema,
  })
  .strict();

/** Evidence anchors point into the immutable Book Package; they never carry copied book text. */
export const bookKnowledgeEvidenceRefSchema = z
  .object({
    chapterKey: chapterKeySchema,
    anchorIds: z.array(anchorIdSchema).min(1),
  })
  .strict();

export const bookKnowledgeNodeSchema = z
  .object({
    itemKey: semanticKeySchema,
    type: nodeTypeSchema,
    title: z.string().min(1),
    titleSource: titleSourceSchema,
    summary: summarySchema,
    chapterKey: chapterKeySchema,
    evidenceRefs: z.array(bookKnowledgeEvidenceRefSchema).min(1, "每个书内节点至少引用一处证据"),
  })
  .strict();

/** Book-local relations connect two item keys within the same Book Knowledge object only. */
export const bookKnowledgeRelationSchema = z
  .object({
    type: knowledgeEdgeTypeSchema,
    fromItemKey: semanticKeySchema,
    toItemKey: semanticKeySchema,
    explanation: z.string().min(1),
  })
  .strict()
  .superRefine((relation, ctx) => {
    if (relation.fromItemKey === relation.toItemKey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "book-local relation 不能连接同一个 itemKey",
        path: ["toItemKey"],
      });
    }
  });

export const bookKnowledgeChapterDigestSchema = z
  .object({
    chapterKey: chapterKeySchema,
    summary: summarySchema,
    itemKeys: z.array(semanticKeySchema),
  })
  .strict();

export const bookKnowledgeCoverageSchema = z
  .object({
    chapterCount: z.number().int().nonnegative(),
    coveredChapterCount: z.number().int().nonnegative(),
    nodeCount: z.number().int().nonnegative(),
  })
  .strict()
  .superRefine((coverage, ctx) => {
    if (coverage.coveredChapterCount > coverage.chapterCount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "coveredChapterCount 不能超过 chapterCount",
        path: ["coveredChapterCount"],
      });
    }
  });

export const bookKnowledgeGeneratorProvenanceSchema = z
  .object({
    contractFingerprint: z.string().min(1),
    provider: z.string().min(1),
    model: z.string().min(1),
    generatedAt: z.string().datetime({ offset: true }),
  })
  .strict();

export const bookKnowledgeSchema = z
  .object({
    schemaVersion: z.literal(BOOK_KNOWLEDGE_SCHEMA_VERSION),
    packageId: packageIdSchema,
    chapterDigests: z.array(bookKnowledgeChapterDigestSchema),
    nodes: z.array(bookKnowledgeNodeSchema),
    relations: z.array(bookKnowledgeRelationSchema),
    coverage: bookKnowledgeCoverageSchema,
    generator: bookKnowledgeGeneratorProvenanceSchema,
  })
  .strict()
  .superRefine((knowledge, ctx) => {
    const itemKeys = knowledge.nodes.map((node) => node.itemKey);
    if (new Set(itemKeys).size !== itemKeys.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "itemKey 不得重复", path: ["nodes"] });
    }
    const known = new Set(itemKeys);
    for (const [index, relation] of knowledge.relations.entries()) {
      if (!known.has(relation.fromItemKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `relation 引用了未知的 fromItemKey：${relation.fromItemKey}`,
          path: ["relations", index, "fromItemKey"],
        });
      }
      if (!known.has(relation.toItemKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `relation 引用了未知的 toItemKey：${relation.toItemKey}`,
          path: ["relations", index, "toItemKey"],
        });
      }
    }
    if (knowledge.coverage.nodeCount !== knowledge.nodes.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "coverage.nodeCount 必须等于 nodes.length",
        path: ["coverage", "nodeCount"],
      });
    }
  });

export type BookKnowledgeNodeRef = z.infer<typeof bookKnowledgeNodeRefSchema>;
export type BookKnowledgeEvidenceRef = z.infer<typeof bookKnowledgeEvidenceRefSchema>;
export type BookKnowledgeNode = z.infer<typeof bookKnowledgeNodeSchema>;
export type BookKnowledgeRelation = z.infer<typeof bookKnowledgeRelationSchema>;
export type BookKnowledgeChapterDigest = z.infer<typeof bookKnowledgeChapterDigestSchema>;
export type BookKnowledgeCoverage = z.infer<typeof bookKnowledgeCoverageSchema>;
export type BookKnowledgeGeneratorProvenance = z.infer<typeof bookKnowledgeGeneratorProvenanceSchema>;
export type BookKnowledge = z.infer<typeof bookKnowledgeSchema>;
