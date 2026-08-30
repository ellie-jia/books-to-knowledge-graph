import { z } from "zod";
import { bookKnowledgeIdSchema, bookKnowledgeNodeRefSchema, type BookKnowledgeNodeRef } from "./book-knowledge.js";
import { countGraphemes } from "./graphemes.js";
import { semanticKeySchema, semanticRelationTypeSchema } from "./primitives.js";
import { sortedUniqueArray } from "./workflow-run.js";

/**
 * A Collection's complete learning synthesis over its pinned Book Knowledge baselines (ADR 0003).
 *
 * Named `collectionLearningSynthesis` — not `collectionSynthesis` — to avoid colliding with the
 * existing `collection-synthesis.ts`, which is a different, currently-live schema for curation-time
 * cross-book synthesis items (`synthesisItemSchema`, keyed by the legacy `bookKey`-scoped node
 * model). That module keeps serving the current curation pipeline; this one is the ADR 0002/0003/0006
 * contract for the reusable Book Knowledge baseline pipeline. The two are intentionally independent
 * until a later task migrates existing Collections onto this contract (see plan Task 9).
 */

export const COLLECTION_LEARNING_SYNTHESIS_SCHEMA_VERSION = 1;

const OVERVIEW_MAX_GRAPHEMES = 2_000;
const ROLE_FIELD_MAX_GRAPHEMES = 1_200;
const RELATION_EXPLANATION_MAX_GRAPHEMES = 500;

function graphemeBounded(limit: number, label: string) {
  return z
    .string()
    .min(1)
    .refine((value) => countGraphemes(value) <= limit, `${label} 不超过 ${limit} 个 grapheme`);
}

function refKey(ref: BookKnowledgeNodeRef): string {
  return `${ref.knowledgeId}::${ref.itemKey}`;
}

/** synthesisRequestKey = hash(sorted knowledgeIds + collectionSynthesisContractFingerprint + optional focus). */
export const collectionSynthesisRequestKeySchema = z.string().regex(/^csreq_[0-9a-f]{64}$/);

/** synthesisId = hash(canonical validated synthesis bytes) — names exact content, never an input. */
export const collectionSynthesisIdSchema = z.string().regex(/^cs_[0-9a-f]{64}$/);

export const synthesisThemeSchema = z
  .object({
    key: semanticKeySchema,
    title: z.string().min(1),
    summary: graphemeBounded(OVERVIEW_MAX_GRAPHEMES, "theme.summary"),
    memberRefs: sortedUniqueArray(bookKnowledgeNodeRefSchema, refKey, 1),
  })
  .strict();

/** Each book's contribution to the Collection: role, strengths, boundaries, unique material. */
export const bookRoleSchema = z
  .object({
    knowledgeId: bookKnowledgeIdSchema,
    role: graphemeBounded(ROLE_FIELD_MAX_GRAPHEMES, "bookRole.role"),
    strengths: graphemeBounded(ROLE_FIELD_MAX_GRAPHEMES, "bookRole.strengths"),
    boundaries: graphemeBounded(ROLE_FIELD_MAX_GRAPHEMES, "bookRole.boundaries"),
    uniqueMaterial: graphemeBounded(ROLE_FIELD_MAX_GRAPHEMES, "bookRole.uniqueMaterial"),
  })
  .strict();

/** Cross-book relations reuse the project-wide semantic relation vocabulary (primitives.ts). */
export const crossBookRelationSchema = z
  .object({
    key: semanticKeySchema,
    type: semanticRelationTypeSchema,
    explanation: graphemeBounded(RELATION_EXPLANATION_MAX_GRAPHEMES, "crossBookRelation.explanation"),
    memberRefs: sortedUniqueArray(bookKnowledgeNodeRefSchema, refKey, 2),
  })
  .strict();

export const synthesisViewKindSchema = z.enum([
  "topic",
  "question",
  "method_path",
  "book_map",
  "guide",
  "skill",
  "focus",
]);

/** Source-backed projections (topic/question/method-path/book-map/guide/Skill/optional focus). */
export const synthesisViewSchema = z
  .object({
    kind: synthesisViewKindSchema,
    key: semanticKeySchema,
    title: z.string().min(1),
    summary: graphemeBounded(OVERVIEW_MAX_GRAPHEMES, "view.summary"),
    memberRefs: sortedUniqueArray(bookKnowledgeNodeRefSchema, refKey),
  })
  .strict();

/**
 * `unreachableRefs` is a literal empty array, not an application-level check: a synthesis whose
 * bytes claim an unreachable baseline node can never validate, let alone seal or activate.
 */
export const synthesisCoverageSchema = z
  .object({
    baselineRefs: sortedUniqueArray(bookKnowledgeNodeRefSchema, refKey),
    placedRefs: sortedUniqueArray(bookKnowledgeNodeRefSchema, refKey),
    fallbackAssignedRefs: sortedUniqueArray(bookKnowledgeNodeRefSchema, refKey),
    unreachableRefs: z.array(bookKnowledgeNodeRefSchema).length(0),
  })
  .strict()
  .superRefine((coverage, ctx) => {
    const baselineKeys = new Set(coverage.baselineRefs.map(refKey));
    const placedKeys = new Set(coverage.placedRefs.map(refKey));
    const fallbackKeys = new Set(coverage.fallbackAssignedRefs.map(refKey));

    for (const key of placedKeys) {
      if (fallbackKeys.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `节点同时被计入 placedRefs 与 fallbackAssignedRefs：${key}`,
          path: ["fallbackAssignedRefs"],
        });
      }
    }
    for (const key of [...placedKeys, ...fallbackKeys]) {
      if (!baselineKeys.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `placedRefs/fallbackAssignedRefs 引用了不在 baselineRefs 中的节点：${key}`,
          path: ["baselineRefs"],
        });
      }
    }
    for (const key of baselineKeys) {
      if (!placedKeys.has(key) && !fallbackKeys.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `baseline 节点既未被 placed 也未 fallback 分配，不可达：${key}`,
          path: ["baselineRefs"],
        });
      }
    }
  });

export const synthesisReviewNoteSchema = z
  .object({
    ref: bookKnowledgeNodeRefSchema,
    reason: z.string().min(1),
  })
  .strict();

export const synthesisReviewSchema = z
  .object({
    fallbackNotes: z.array(synthesisReviewNoteSchema),
  })
  .strict();

export const collectionLearningSynthesisSchema = z
  .object({
    schemaVersion: z.literal(COLLECTION_LEARNING_SYNTHESIS_SCHEMA_VERSION),
    overview: graphemeBounded(OVERVIEW_MAX_GRAPHEMES, "overview"),
    themes: sortedUniqueArray(synthesisThemeSchema, (theme) => theme.key, 1),
    bookRoles: sortedUniqueArray(bookRoleSchema, (role) => role.knowledgeId, 1),
    crossBookRelations: sortedUniqueArray(crossBookRelationSchema, (relation) => relation.key),
    views: sortedUniqueArray(synthesisViewSchema, (view) => view.key),
    coverage: synthesisCoverageSchema,
    review: synthesisReviewSchema,
  })
  .strict()
  .superRefine((synthesis, ctx) => {
    const baselineKeys = new Set(synthesis.coverage.baselineRefs.map(refKey));
    const bookRoleKnowledgeIds = new Set(synthesis.bookRoles.map((role) => role.knowledgeId));
    const baselineKnowledgeIds = new Set(synthesis.coverage.baselineRefs.map((ref) => ref.knowledgeId));

    const memberRefGroups: { path: (string | number)[]; refs: readonly BookKnowledgeNodeRef[] }[] = [
      ...synthesis.themes.map((theme, index) => ({ path: ["themes", index, "memberRefs"], refs: theme.memberRefs })),
      ...synthesis.crossBookRelations.map((relation, index) => ({
        path: ["crossBookRelations", index, "memberRefs"],
        refs: relation.memberRefs,
      })),
      ...synthesis.views.map((view, index) => ({ path: ["views", index, "memberRefs"], refs: view.memberRefs })),
    ];
    for (const group of memberRefGroups) {
      for (const ref of group.refs) {
        if (!baselineKeys.has(refKey(ref))) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `引用了不在 coverage.baselineRefs 中的节点：${refKey(ref)}`,
            path: group.path,
          });
        }
      }
    }

    for (const knowledgeId of baselineKnowledgeIds) {
      if (!bookRoleKnowledgeIds.has(knowledgeId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `baseline 中出现的 knowledgeId 缺少对应的 bookRoles 条目：${knowledgeId}`,
          path: ["bookRoles"],
        });
      }
    }
  });

export type SynthesisTheme = z.infer<typeof synthesisThemeSchema>;
export type BookRole = z.infer<typeof bookRoleSchema>;
export type CrossBookRelation = z.infer<typeof crossBookRelationSchema>;
export type SynthesisViewKind = z.infer<typeof synthesisViewKindSchema>;
export type SynthesisView = z.infer<typeof synthesisViewSchema>;
export type SynthesisCoverage = z.infer<typeof synthesisCoverageSchema>;
export type SynthesisReviewNote = z.infer<typeof synthesisReviewNoteSchema>;
export type SynthesisReview = z.infer<typeof synthesisReviewSchema>;
export type CollectionLearningSynthesis = z.infer<typeof collectionLearningSynthesisSchema>;
