import { z } from "zod";
import { countGraphemes } from "./graphemes.js";
import { chapterKeySchema, semanticKeySchema, sha256Schema } from "./primitives.js";

const MAX_SOURCE_REFS = 64;
const MAX_PROMOTED_REFS = 32;
const MAX_DIGEST_KEY_GRAPHEMES = 160;
const MAX_TOTAL_PROSE_GRAPHEMES = 12_000;
const MAX_TOP_LEVEL_SEMANTIC_UNITS = 48;

const MAX_SUMMARY_GRAPHEMES = 1_200;
const MAX_TERM_TITLE_GRAPHEMES = 160;
const MAX_LONG_PROSE_GRAPHEMES = 800;
const MAX_SHORT_PROSE_GRAPHEMES = 500;

const digestKeySchema = semanticKeySchema.refine(
  (value) => countGraphemes(value) <= MAX_DIGEST_KEY_GRAPHEMES,
  `Digest semantic key 不超过 ${MAX_DIGEST_KEY_GRAPHEMES} 个 grapheme`,
);
const sourceRefsSchema = z
  .array(semanticKeySchema)
  .min(1)
  .max(MAX_SOURCE_REFS)
  .refine((values) => unique(values), "sourceRefs 不得重复");
const promotedNodeRefsSchema = z
  .array(semanticKeySchema)
  .max(MAX_PROMOTED_REFS)
  .refine((values) => unique(values), "promotedNodeRefs 不得重复");

function unique(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

function graphemeBounded(limit: number, label: string) {
  return z
    .string()
    .min(1)
    .refine((value) => countGraphemes(value) <= limit, `${label} 不超过 ${limit} 个 grapheme`);
}

const summaryTextSchema = graphemeBounded(MAX_SUMMARY_GRAPHEMES, "summary.text");
const termTitleSchema = graphemeBounded(MAX_TERM_TITLE_GRAPHEMES, "term/title");
const longProseSchema = graphemeBounded(MAX_LONG_PROSE_GRAPHEMES, "definition/explanation/whenToUse/whyItWorks");
const shortProseSchema = graphemeBounded(MAX_SHORT_PROSE_GRAPHEMES, "how item/condition/limitation");
const zeroPromotionReasonSchema = graphemeBounded(MAX_SHORT_PROSE_GRAPHEMES, "zeroPromotionReason");

const sourcedStatementSchema = z
  .object({
    key: digestKeySchema,
    text: shortProseSchema,
    sourceRefs: sourceRefsSchema,
    promotedNodeRefs: promotedNodeRefsSchema,
  })
  .strict();

const conceptSchema = z
  .object({
    key: digestKeySchema,
    term: termTitleSchema,
    definition: longProseSchema,
    sourceRefs: sourceRefsSchema,
    promotedNodeRefs: promotedNodeRefsSchema,
  })
  .strict();

const methodSchema = z
  .object({
    key: digestKeySchema,
    title: termTitleSchema,
    whenToUse: longProseSchema,
    how: z.array(shortProseSchema).min(1).max(12),
    whyItWorks: longProseSchema,
    sourceRefs: sourceRefsSchema,
    limitations: z.array(sourcedStatementSchema).max(8),
    promotedNodeRefs: promotedNodeRefsSchema,
  })
  .strict();

const mechanismSchema = z
  .object({
    key: digestKeySchema,
    title: termTitleSchema,
    explanation: longProseSchema,
    sourceRefs: sourceRefsSchema,
    promotedNodeRefs: promotedNodeRefsSchema,
  })
  .strict();

const digestBodySchema = z
  .object({
    schemaVersion: z.literal(1),
    bookKey: semanticKeySchema,
    chapterKey: chapterKeySchema,
    summary: z.object({ text: summaryTextSchema, sourceRefs: sourceRefsSchema }).strict(),
    concepts: z.array(conceptSchema).max(24),
    methods: z.array(methodSchema).max(16),
    mechanisms: z.array(mechanismSchema).max(16),
    conditions: z.array(sourcedStatementSchema).max(12),
    limitations: z.array(sourcedStatementSchema).max(12),
    zeroPromotionReason: zeroPromotionReasonSchema.optional(),
  })
  .strict();

function proseFields(value: z.infer<typeof digestBodySchema>): string[] {
  return [
    value.summary.text,
    ...value.concepts.flatMap((item) => [item.term, item.definition]),
    ...value.methods.flatMap((item) => [
      item.title,
      item.whenToUse,
      ...item.how,
      item.whyItWorks,
      ...item.limitations.flatMap((limitation) => [limitation.text]),
    ]),
    ...value.mechanisms.flatMap((item) => [item.title, item.explanation]),
    ...value.conditions.map((item) => item.text),
    ...value.limitations.map((item) => item.text),
    ...(value.zeroPromotionReason ? [value.zeroPromotionReason] : []),
  ];
}

export const chapterDigestCurationSchema = digestBodySchema.superRefine((digest, ctx) => {
  const items = [
    ...digest.concepts,
    ...digest.methods,
    ...digest.mechanisms,
    ...digest.conditions,
    ...digest.limitations,
    ...digest.methods.flatMap((method) => method.limitations),
  ];
  if (items.length === 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["concepts"], message: "Digest 至少包含一个语义单元" });
  }
  const topLevelUnitCount =
    digest.concepts.length + digest.methods.length + digest.mechanisms.length + digest.conditions.length + digest.limitations.length;
  if (topLevelUnitCount > MAX_TOP_LEVEL_SEMANTIC_UNITS) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["concepts"],
      message: `顶层语义单元合计不超过 ${MAX_TOP_LEVEL_SEMANTIC_UNITS} 个`,
    });
  }
  const keys = items.map((item) => item.key);
  if (!unique(keys)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["concepts"], message: "Digest semantic key 不得重复" });
  }
  for (const [index, item] of items.entries()) {
    if (!unique(item.sourceRefs)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["semanticUnits", index], message: "sourceRefs 不得重复" });
    }
    if (!unique(item.promotedNodeRefs)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["semanticUnits", index],
        message: "promotedNodeRefs 不得重复",
      });
    }
  }
  const promotions = items.flatMap((item) => item.promotedNodeRefs);
  if (promotions.length === 0 && digest.zeroPromotionReason === undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["zeroPromotionReason"], message: "无提升节点时必须说明原因" });
  }
  if (promotions.length > 0 && digest.zeroPromotionReason !== undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["zeroPromotionReason"], message: "有提升节点时不能填写 zeroPromotionReason" });
  }
  const proseLength = proseFields(digest).reduce((total, field) => total + countGraphemes(field), 0);
  if (proseLength > MAX_TOTAL_PROSE_GRAPHEMES) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["summary", "text"], message: "Digest 总 prose budget 超限" });
  }
});

export type ChapterDigestCuration = z.infer<typeof chapterDigestCurationSchema>;
export type SourcedStatement = z.infer<typeof sourcedStatementSchema>;
export type ChapterDigestConcept = z.infer<typeof conceptSchema>;
export type ChapterDigestMethod = z.infer<typeof methodSchema>;
export type ChapterDigestMechanism = z.infer<typeof mechanismSchema>;

const resolvedStatementSchema = sourcedStatementSchema
  .omit({ sourceRefs: true, promotedNodeRefs: true })
  .extend({
    sourceKeys: z.array(z.string().min(1)).min(1),
    promotedNodeIds: z.array(z.string().min(1)),
  });

export const chapterDigestRuntimeSchema = z
  .object({
    schemaVersion: z.literal(1),
    bookKey: semanticKeySchema,
    chapterKey: chapterKeySchema,
    summary: z.object({ text: z.string().min(1), sourceKeys: z.array(z.string().min(1)).min(1) }).strict(),
    concepts: z.array(
      conceptSchema.omit({ sourceRefs: true, promotedNodeRefs: true }).extend({
        sourceKeys: z.array(z.string().min(1)).min(1),
        promotedNodeIds: z.array(z.string().min(1)),
      }),
    ),
    methods: z.array(
      methodSchema.omit({ sourceRefs: true, promotedNodeRefs: true }).extend({
        sourceKeys: z.array(z.string().min(1)).min(1),
        promotedNodeIds: z.array(z.string().min(1)),
        limitations: z.array(resolvedStatementSchema).max(8),
      }),
    ),
    mechanisms: z.array(
      mechanismSchema.omit({ sourceRefs: true, promotedNodeRefs: true }).extend({
        sourceKeys: z.array(z.string().min(1)).min(1),
        promotedNodeIds: z.array(z.string().min(1)),
      }),
    ),
    conditions: z.array(resolvedStatementSchema).max(12),
    limitations: z.array(resolvedStatementSchema).max(12),
  })
  .strict();

export type ChapterDigestRuntime = z.infer<typeof chapterDigestRuntimeSchema>;

export const chapterDigestHashSchema = sha256Schema;
