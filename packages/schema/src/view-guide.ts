import { z } from "zod";
import { countGraphemes } from "./graphemes.js";
import { semanticKeySchema } from "./primitives.js";
import { scopedEdgeRefSchema, scopedNodeRefSchema, scopedSourceRefSchema } from "./refs.js";

export const GUIDE_SUMMARY_MAX = 500;
export const GUIDE_CONCLUSION_MAX = 800;
export const GUIDE_STEP_TEXT_MAX = 800;
export const GUIDE_HOW_ITEM_MAX = 500;
export const GUIDE_STATEMENT_MAX = 500;
export const GUIDE_STEPS_MAX = 8;
export const GUIDE_HOW_ITEMS_MAX = 6;
export const GUIDE_STATEMENTS_MAX = 6;
export const GUIDE_NODE_REFS_MAX = 12;
export const GUIDE_EDGE_REFS_MAX = 12;
export const GUIDE_SOURCE_REFS_MAX = 16;
export const GUIDE_TOTAL_GRAPHEMES_MAX = 12_000;

const limited = (max: number) =>
  z.string().min(1).refine((value) => countGraphemes(value) <= max, `文本不得超过 ${max} 个 grapheme`);

const guideSummarySchema = limited(GUIDE_SUMMARY_MAX);
const guideConclusionSchema = limited(GUIDE_CONCLUSION_MAX);
const guideStepTextSchema = limited(GUIDE_STEP_TEXT_MAX);
const guideHowItemSchema = limited(GUIDE_HOW_ITEM_MAX);
const guideStatementTextSchema = limited(GUIDE_STATEMENT_MAX);

const uniqueStrings = (schema: z.ZodType<string>, max: number) =>
  z.array(schema).min(1).max(max).superRefine((values, ctx) => {
    if (new Set(values).size !== values.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "数组不得包含重复引用" });
    }
  });

const curationStepSchema = z
  .object({
    key: semanticKeySchema,
    title: guideStepTextSchema,
    explanation: guideStepTextSchema,
    why: guideStepTextSchema,
    how: z.array(guideHowItemSchema).min(1).max(GUIDE_HOW_ITEMS_MAX),
    nodeKeys: uniqueStrings(scopedNodeRefSchema, GUIDE_NODE_REFS_MAX),
    edgeKeys: z.array(scopedEdgeRefSchema).max(GUIDE_EDGE_REFS_MAX).superRefine((values, ctx) => {
      if (new Set(values).size !== values.length) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "edgeKeys 不得包含重复引用" });
      }
    }),
    sourceRefs: uniqueStrings(scopedSourceRefSchema, GUIDE_SOURCE_REFS_MAX),
  })
  .strict();

const curationStatementSchema = z
  .object({
    text: guideStatementTextSchema,
    sourceRefs: uniqueStrings(scopedSourceRefSchema, GUIDE_SOURCE_REFS_MAX),
  })
  .strict();

const runtimeStepSchema = z
  .object({
    key: semanticKeySchema,
    title: guideStepTextSchema,
    explanation: guideStepTextSchema,
    why: guideStepTextSchema,
    how: z.array(guideHowItemSchema).min(1).max(GUIDE_HOW_ITEMS_MAX),
    nodeIds: uniqueStrings(z.string().min(1), GUIDE_NODE_REFS_MAX),
    edgeIds: z.array(z.string().min(1)).max(GUIDE_EDGE_REFS_MAX).superRefine((values, ctx) => {
      if (new Set(values).size !== values.length) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "edgeIds 不得包含重复引用" });
      }
    }),
    sourceKeys: uniqueStrings(z.string().min(1), GUIDE_SOURCE_REFS_MAX),
  })
  .strict();

const runtimeStatementSchema = z
  .object({
    text: guideStatementTextSchema,
    sourceKeys: uniqueStrings(z.string().min(1), GUIDE_SOURCE_REFS_MAX),
  })
  .strict();

function totalGuideGraphemes(value: {
  summary: string;
  conclusion: string;
  steps: Array<{ title: string; explanation: string; why: string; how: string[] }>;
  conditions: Array<{ text: string }>;
  limitations: Array<{ text: string }>;
}): number {
  return [
    value.summary,
    value.conclusion,
    ...value.steps.flatMap((step) => [step.title, step.explanation, step.why, ...step.how]),
    ...value.conditions.map((statement) => statement.text),
    ...value.limitations.map((statement) => statement.text),
  ].reduce((total, text) => total + countGraphemes(text), 0);
}

type GuideTextShape = {
  summary: string;
  conclusion: string;
  steps: Array<{ key: string; title: string; explanation: string; why: string; how: string[] }>;
  conditions: Array<{ text: string }>;
  limitations: Array<{ text: string }>;
};

function refineGuide(guide: GuideTextShape, ctx: z.RefinementCtx): void {
  if (new Set(guide.steps.map((step) => step.key)).size !== guide.steps.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "guide step key 不得重复", path: ["steps"] });
  }
  if (totalGuideGraphemes(guide) > GUIDE_TOTAL_GRAPHEMES_MAX) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: `导读文本总量不得超过 ${GUIDE_TOTAL_GRAPHEMES_MAX} 个 grapheme` });
  }
}

export const viewGuideCurationSchema = z
  .object({
    summary: guideSummarySchema,
    conclusion: guideConclusionSchema,
    steps: z.array(curationStepSchema).min(1).max(GUIDE_STEPS_MAX),
    conditions: z.array(curationStatementSchema).min(1).max(GUIDE_STATEMENTS_MAX),
    limitations: z.array(curationStatementSchema).min(1).max(GUIDE_STATEMENTS_MAX),
  })
  .strict()
  .superRefine(refineGuide);

export const viewGuideRuntimeSchema = z
  .object({
    summary: guideSummarySchema,
    conclusion: guideConclusionSchema,
    steps: z.array(runtimeStepSchema).min(1).max(GUIDE_STEPS_MAX),
    conditions: z.array(runtimeStatementSchema).min(1).max(GUIDE_STATEMENTS_MAX),
    limitations: z.array(runtimeStatementSchema).min(1).max(GUIDE_STATEMENTS_MAX),
  })
  .strict()
  .superRefine(refineGuide);

export function countViewGuideGraphemes(
  guide: z.infer<typeof viewGuideCurationSchema> | z.infer<typeof viewGuideRuntimeSchema>,
): number {
  return totalGuideGraphemes(guide);
}

export type ViewGuideCuration = z.infer<typeof viewGuideCurationSchema>;
export type ViewGuideRuntime = z.infer<typeof viewGuideRuntimeSchema>;
