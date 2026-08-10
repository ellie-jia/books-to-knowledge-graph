import { TextEncoder } from "node:util";
import { z } from "zod";
import {
  anchorIdSchema,
  chapterDigestCurationSchema,
  chapterKeySchema,
  semanticKeySchema,
  sha256Schema,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { MAX_CHAPTER_SOURCE_REGISTRY_BYTES, MAX_DIGEST_TRANSFER_BYTES } from "@bkg/schema";

export const MAX_BOOTSTRAP_ANCHOR_INVENTORY_BYTES = 16_777_216;
export const MAX_SOURCE_REGISTRY_LABELS = 4_096;
export const MAX_BINDINGS_PER_SOURCE_LABEL = 64;

const sortedKeys = (values: readonly string[]): boolean => values.every((value, index) => index === 0 || values[index - 1]! < value);

const inventoryAnchorSchema = z.object({
  anchorId: anchorIdSchema,
  chapterKey: chapterKeySchema,
  paragraphOrder: z.number().int().positive(),
  textHash: sha256Schema,
  previousHash: sha256Schema.nullable(),
  nextHash: sha256Schema.nullable(),
}).strict();

export const bootstrapAnchorInventorySchema = z.object({
  schemaVersion: z.literal(1),
  bookKey: semanticKeySchema,
  bookPackageHash: sha256Schema,
  anchors: z.array(inventoryAnchorSchema).min(1),
}).strict().superRefine((value, ctx) => {
  const ids = value.anchors.map((anchor) => anchor.anchorId);
  if (!sortedKeys(ids)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["anchors"], message: "anchors 必须按 anchorId 排序且唯一" });
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["anchors"], message: "anchors 不得重复" });
});

const sourceDeclarationSchema = z.object({
  label: semanticKeySchema,
  bookKey: semanticKeySchema,
  chapterKey: chapterKeySchema,
  anchorIds: z.array(anchorIdSchema).min(1).max(MAX_BINDINGS_PER_SOURCE_LABEL),
}).strict();

const sourceBindingSchema = z.object({ anchorId: anchorIdSchema, textHash: sha256Schema }).strict();

export const chapterSourceRegistrySchema = z.object({
  schemaVersion: z.literal(1),
  bookKey: semanticKeySchema,
  bookPackageHash: sha256Schema,
  sources: z.record(semanticKeySchema, sourceDeclarationSchema),
  bindings: z.record(semanticKeySchema, z.array(sourceBindingSchema).min(1).max(MAX_BINDINGS_PER_SOURCE_LABEL)),
}).strict().superRefine((value, ctx) => {
  const sourceLabels = Object.keys(value.sources).sort();
  const bindingLabels = Object.keys(value.bindings).sort();
  if (sourceLabels.length > MAX_SOURCE_REGISTRY_LABELS) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["sources"], message: `source labels 不超过 ${MAX_SOURCE_REGISTRY_LABELS}` });
  if (sourceLabels.join("\0") !== bindingLabels.join("\0")) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["bindings"], message: "sources 与 bindings 必须拥有完全相同的 label 集合" });
  for (const label of sourceLabels) {
    const source = value.sources[label]!;
    const bindings = value.bindings[label] ?? [];
    const ids = bindings.map((binding) => binding.anchorId);
    if (!sortedKeys(ids) || new Set(ids).size !== ids.length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["bindings", label], message: "bindings 必须按 anchorId 排序且唯一" });
    if (source.label !== label) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["sources", label, "label"], message: "source declaration 的 label 必须与 map key 一致" });
    if (source.bookKey !== value.bookKey) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["sources", label, "bookKey"], message: "source declaration 不得跨 bookKey" });
    if (source.anchorIds.join("\0") !== ids.join("\0")) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["sources", label, "anchorIds"], message: "source anchorIds 必须与 bindings 对齐" });
  }
});

const digestProjectionUnitSchema = z.object({
  kind: z.enum(["concept", "method", "mechanism", "condition", "limitation"]),
  key: semanticKeySchema,
  sourceRefs: z.array(semanticKeySchema).min(1),
  promotedNodeRefs: z.array(semanticKeySchema),
  semanticUnitHash: sha256Schema,
}).strict();

export const digestTransferProjectionSchema = z.object({
  schemaVersion: z.literal(1),
  bookKey: semanticKeySchema,
  chapterKey: chapterKeySchema,
  summarySourceRefs: z.array(semanticKeySchema).min(1),
  units: z.array(digestProjectionUnitSchema).min(1),
  zeroPromotionReason: z.string().min(1).nullable(),
}).strict();

export const provisionalDigestValidationReceiptSchema = z.object({
  schemaVersion: z.literal(1),
  bookKey: semanticKeySchema,
  bookPackageHash: sha256Schema,
  sourceRegistryHash: sha256Schema,
  chapterKeys: z.array(chapterKeySchema).min(1),
  digestHashes: z.array(z.object({ chapterKey: chapterKeySchema, digestHash: sha256Schema }).strict()).min(1),
  chunkRequestHashes: z.array(sha256Schema).min(1),
  promotedNodeRefs: z.array(semanticKeySchema),
  validation: z.literal("provisional"),
}).strict();

export type BootstrapAnchorInventory = z.infer<typeof bootstrapAnchorInventorySchema>;
export type ChapterSourceRegistry = z.infer<typeof chapterSourceRegistrySchema>;
export type DigestTransferProjection = z.infer<typeof digestTransferProjectionSchema>;
export type ProvisionalDigestValidationReceipt = z.infer<typeof provisionalDigestValidationReceiptSchema>;

function boundedCanonical(value: unknown, limit: number, label: string): string {
  const serialized = canonicalJsonFile(value);
  const bytes = new TextEncoder().encode(serialized).byteLength;
  if (bytes > limit) throw new Error(`${label} 超过 ${limit} bytes 的 transfer 上限（实际 ${bytes}）`);
  return serialized;
}

export function parseBootstrapAnchorInventory(raw: string): BootstrapAnchorInventory {
  if (new TextEncoder().encode(raw).byteLength > MAX_BOOTSTRAP_ANCHOR_INVENTORY_BYTES) throw new Error("anchor inventory 超过字节上限");
  return bootstrapAnchorInventorySchema.parse(JSON.parse(raw));
}

export function parseChapterSourceRegistry(raw: string): ChapterSourceRegistry {
  if (new TextEncoder().encode(raw).byteLength > MAX_CHAPTER_SOURCE_REGISTRY_BYTES) throw new Error("chapter source registry 超过字节上限");
  return chapterSourceRegistrySchema.parse(JSON.parse(raw));
}

export function serializeDigestTransferProjection(rawDigest: unknown): string {
  const digest = chapterDigestCurationSchema.parse(rawDigest);
  const units: DigestTransferProjection["units"] = [];
  const add = (kind: DigestTransferProjection["units"][number]["kind"], items: readonly { key: string; sourceRefs: readonly string[]; promotedNodeRefs: readonly string[] }[]) => {
    for (const item of items) units.push({ kind, key: item.key, sourceRefs: [...item.sourceRefs], promotedNodeRefs: [...item.promotedNodeRefs], semanticUnitHash: hashCanonical(item) });
  };
  add("concept", digest.concepts);
  add("method", digest.methods);
  add("mechanism", digest.mechanisms);
  add("condition", digest.conditions);
  add("limitation", digest.limitations);
  const projection = digestTransferProjectionSchema.parse({
    schemaVersion: 1,
    bookKey: digest.bookKey,
    chapterKey: digest.chapterKey,
    summarySourceRefs: [...digest.summary.sourceRefs],
    units,
    zeroPromotionReason: digest.zeroPromotionReason ?? null,
  });
  return boundedCanonical(projection, MAX_DIGEST_TRANSFER_BYTES, "Digest transfer projection");
}

export function serializeChapterSourceRegistry(registry: ChapterSourceRegistry): string {
  return boundedCanonical(chapterSourceRegistrySchema.parse(registry), MAX_CHAPTER_SOURCE_REGISTRY_BYTES, "chapter source registry");
}
