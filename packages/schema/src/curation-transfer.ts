import { z } from "zod";
import { curationProfileSchema } from "./curation-profile.js";
import { sha256Schema, semanticKeySchema } from "./primitives.js";

export const MAX_DIGEST_TRANSFER_BYTES = 65_536 as const;
export const MAX_CHAPTER_SOURCE_REGISTRY_BYTES = 1_048_576 as const;
export const MAX_CURATION_STAGE_INPUT_BYTES = 16_777_216 as const;
export const MAX_CURATION_TOTAL_INPUT_BYTES = 67_108_864 as const;
export const MAX_CURATION_TOTAL_OUTPUT_BYTES = 33_554_432 as const;

const nonNegativeSafeInt = z.number().int().safe().nonnegative();
const positiveSafeInt = z.number().int().safe().positive();
const sortedUnique = <T extends string>(schema: z.ZodType<T>, min = 0) => z.array(schema).min(min).superRefine((values, ctx) => {
  for (let index = 1; index < values.length; index += 1) {
    if (values[index - 1]! >= values[index]!) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "数组必须按 code point 排序且无重复" });
  }
});

export const curationTransferStageSchema = z.enum([
  "book-maps",
  "connections",
  "presentations",
  "guides",
  "quality-review",
]);

export const curationTransferArtifactKindSchema = z.enum([
  "chapter_digest",
  "chapter_source_registry",
  "book_map",
  "source_span",
  "promotion_assessment",
  "promotion_finalization",
  "connection",
  "theme_documents",
  "connection_candidates",
  "connection_disposition_receipt",
  "presentation",
  "guide",
  "coverage_report",
  "curation_lock",
]);

const upstreamOutputSchema = z.object({
  kind: z.enum(["chapter_digest", "chapter_source_registry"]),
  itemCount: positiveSafeInt,
  maxBytes: positiveSafeInt,
}).strict();

const stageBudgetSchema = z.object({
  stage: curationTransferStageSchema,
  bookKeys: sortedUnique(semanticKeySchema),
  inputArtifactKinds: sortedUnique(curationTransferArtifactKindSchema, 1),
  itemCount: nonNegativeSafeInt,
  knownInputBytes: nonNegativeSafeInt,
  maxInputBytes: positiveSafeInt.max(MAX_CURATION_STAGE_INPUT_BYTES),
  maxOutputBytes: positiveSafeInt,
}).strict();

export const curationTransferManifestSchema = z.object({
  schemaVersion: z.literal(2),
  profile: curationProfileSchema,
  collectionBookKeys: sortedUnique(semanticKeySchema, 1),
  affectedBookKeys: sortedUnique(semanticKeySchema),
  upstreamOutputCeilings: z.array(z.object({
    stage: z.literal("chapter-digests"),
    bookKeys: sortedUnique(semanticKeySchema, 1),
    outputs: z.array(upstreamOutputSchema).length(2),
    maxOutputBytes: positiveSafeInt,
  }).strict()).max(1),
  stages: z.array(stageBudgetSchema).min(1),
  totals: z.object({
    knownInputBytes: nonNegativeSafeInt,
    maxInputBytes: positiveSafeInt.max(MAX_CURATION_TOTAL_INPUT_BYTES),
    maxInputTokens: positiveSafeInt,
    maxOutputBytes: positiveSafeInt.max(MAX_CURATION_TOTAL_OUTPUT_BYTES),
    maxOutputTokens: positiveSafeInt,
  }).strict(),
  manifestHash: sha256Schema,
}).strict().superRefine((value, ctx) => {
  const stageOrder = ["book-maps", "connections", "presentations", "guides", "quality-review"];
  let previous = -1;
  for (const stage of value.stages) {
    const index = stageOrder.indexOf(stage.stage);
    if (index <= previous) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "curation transfer stages 必须按协议顺序且无重复" });
    previous = index;
    if (stage.knownInputBytes > stage.maxInputBytes) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${stage.stage} 的已知输入超过确认上限` });
    for (const bookKey of stage.bookKeys) if (!value.collectionBookKeys.includes(bookKey)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${stage.stage} 引用了不属于当前 collection 的书籍 ${bookKey}` });
  }
  for (const bookKey of value.affectedBookKeys) if (!value.collectionBookKeys.includes(bookKey)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `affectedBookKeys 必须是 collectionBookKeys 的子集：${bookKey}` });
  for (const ceiling of value.upstreamOutputCeilings) {
    const digest = ceiling.outputs.find((output) => output.kind === "chapter_digest");
    const registry = ceiling.outputs.find((output) => output.kind === "chapter_source_registry");
    if (!digest || !registry) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "chapter-digests ceiling 必须同时包含 Digest 与 registry" });
    if (digest && digest.maxBytes !== digest.itemCount * MAX_DIGEST_TRANSFER_BYTES) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Digest ceiling 与 itemCount 不一致" });
    if (registry && registry.maxBytes !== registry.itemCount * MAX_CHAPTER_SOURCE_REGISTRY_BYTES) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "registry ceiling 与 itemCount 不一致" });
    if (ceiling.maxOutputBytes !== ceiling.outputs.reduce((sum, output) => sum + output.maxBytes, 0)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "upstream maxOutputBytes 与 outputs 不一致" });
  }
  const knownInputBytes = value.stages.reduce((sum, stage) => sum + stage.knownInputBytes, 0);
  const maxInputBytes = value.stages.reduce((sum, stage) => sum + stage.maxInputBytes, 0);
  const maxOutputBytes = value.stages.reduce((sum, stage) => sum + stage.maxOutputBytes, 0);
  if (value.totals.knownInputBytes !== knownInputBytes || value.totals.maxInputBytes !== maxInputBytes || value.totals.maxOutputBytes !== maxOutputBytes) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "curation transfer totals 与 stage budgets 不一致" });
  }
  if (value.totals.maxInputTokens !== Math.ceil(maxInputBytes / 3) || value.totals.maxOutputTokens !== Math.ceil(maxOutputBytes / 3)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "curation transfer token ceilings 与 byte ceilings 不一致" });
  }
});

export const curationTransferEstimateSchema = z.object({
  provider: z.string().trim().min(1).max(160),
  model: z.string().trim().min(1).max(160),
  method: z.string().trim().min(1).max(500),
  estimatedInputTokens: positiveSafeInt,
  estimatedOutputTokens: positiveSafeInt,
}).strict();

export type CurationTransferStage = z.infer<typeof curationTransferStageSchema>;
export type CurationTransferManifest = z.infer<typeof curationTransferManifestSchema>;
export type CurationTransferEstimate = z.infer<typeof curationTransferEstimateSchema>;
