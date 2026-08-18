import { z } from "zod";
import { canvasPresetKindSchema } from "./presentation.js";
import { knowledgeEdgeTypeSchema, semanticKeySchema } from "./primitives.js";
import { routeKeySchema } from "./runtime.js";

function isSorted<T>(values: readonly T[], compare: (left: T, right: T) => number): boolean {
  return values.every((value, index) => index === 0 || compare(values[index - 1]!, value) <= 0);
}

function compareString(left: string, right: string): number {
  return left.localeCompare(right);
}

function compareBook(left: { readonly bookKey: string; readonly displayIndex: number }, right: { readonly bookKey: string; readonly displayIndex: number }): number {
  return left.displayIndex - right.displayIndex || compareString(left.bookKey, right.bookKey);
}

const viewIndexEntrySchema = z
  .object({
    viewKey: semanticKeySchema,
    presetKey: semanticKeySchema.nullable(),
    type: z.enum(["canvas", "method-chain"]),
    kind: canvasPresetKindSchema.nullable(),
    title: z.string().min(1),
    priority: z.number().int().nonnegative(),
    requiredForRelease: z.boolean(),
    quickAccess: z.boolean(),
    conclusion: z.string().min(1).nullable(),
    reason: z.string().min(1),
    bookKeys: z.array(semanticKeySchema),
    nodeIds: z.array(z.string().min(1)),
    nodeCount: z.number().int().nonnegative(),
    relationTypes: z.array(knowledgeEdgeTypeSchema),
  })
  .strict();

function compareEntry(
  left: z.infer<typeof viewIndexEntrySchema>,
  right: z.infer<typeof viewIndexEntrySchema>,
): number {
  return left.priority - right.priority
    || compareString(left.type, right.type)
    || compareString(left.viewKey, right.viewKey)
    || compareString(left.presetKey ?? "", right.presetKey ?? "");
}

export const viewIndexSchema = z
  .object({
    schemaVersion: z.literal(2),
    routeKey: routeKeySchema,
    books: z.array(z.object({
      bookKey: semanticKeySchema,
      title: z.string().min(1),
      displayIndex: z.number().int().positive(),
    }).strict()).min(1),
    totalNodeCount: z.number().int().nonnegative(),
    entries: z.array(viewIndexEntrySchema).min(1),
  })
  .strict()
  .superRefine((index, ctx) => {
    const bookKeys = index.books.map((book) => book.bookKey);
    if (new Set(bookKeys).size !== bookKeys.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "ViewIndex books 的 bookKey 不得重复", path: ["books"] });
    }
    if (new Set(index.books.map((book) => book.displayIndex)).size !== index.books.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "ViewIndex books 的 displayIndex 不得重复", path: ["books"] });
    }
    if (!isSorted(index.books, compareBook)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "ViewIndex books 必须按 displayIndex、bookKey 规范排序", path: ["books"] });
    }
    if (!isSorted(index.entries, compareEntry)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "ViewIndex entries 必须按 priority、type、viewKey、presetKey 规范排序", path: ["entries"] });
    }
    const identities = new Set<string>();
    let fullGraphCount = 0;
    index.entries.forEach((entry, entryIndex) => {
      const identity = entry.type === "canvas" ? `canvas:${entry.presetKey}` : `method-chain:${entry.viewKey}`;
      if (identities.has(identity)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `ViewIndex entry identity 重复：${identity}`, path: ["entries", entryIndex] });
      }
      identities.add(identity);
      if (entry.nodeCount !== entry.nodeIds.length) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "nodeCount 必须等于 nodeIds.length", path: ["entries", entryIndex, "nodeCount"] });
      }
      if (new Set(entry.bookKeys).size !== entry.bookKeys.length) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "entry.bookKeys 不得重复", path: ["entries", entryIndex, "bookKeys"] });
      }
      if (!isSorted(entry.bookKeys, compareString)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "entry.bookKeys 必须按 bookKey 规范排序", path: ["entries", entryIndex, "bookKeys"] });
      }
      if (new Set(entry.nodeIds).size !== entry.nodeIds.length) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "entry.nodeIds 不得重复", path: ["entries", entryIndex, "nodeIds"] });
      }
      if (!isSorted(entry.nodeIds, compareString)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "entry.nodeIds 必须按 nodeId 规范排序", path: ["entries", entryIndex, "nodeIds"] });
      }
      if (new Set(entry.relationTypes).size !== entry.relationTypes.length) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "entry.relationTypes 不得重复", path: ["entries", entryIndex, "relationTypes"] });
      }
      if (!isSorted(entry.relationTypes, compareString)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "entry.relationTypes 必须按 relationType 规范排序", path: ["entries", entryIndex, "relationTypes"] });
      }
      if (entry.nodeCount > index.totalNodeCount) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "entry.nodeCount 不得超过 totalNodeCount", path: ["entries", entryIndex, "nodeCount"] });
      }
      entry.bookKeys.forEach((bookKey, bookIndex) => {
        if (!bookKeys.includes(bookKey)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: `entry.bookKeys 引用了不存在的书：${bookKey}`, path: ["entries", entryIndex, "bookKeys", bookIndex] });
        }
      });
      if (entry.type === "canvas") {
        if (entry.viewKey !== "knowledge-canvas" || entry.presetKey === null || entry.kind === null) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Canvas entry 必须使用 knowledge-canvas 与非空 presetKey/kind", path: ["entries", entryIndex] });
        }
        if (entry.presetKey === "full-graph") fullGraphCount += 1;
        if (entry.presetKey === "full-graph" && entry.conclusion !== null) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "full-graph conclusion 必须为 null", path: ["entries", entryIndex, "conclusion"] });
        }
        if (entry.presetKey !== "full-graph" && entry.conclusion === null) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "authored Canvas conclusion 不得为 null", path: ["entries", entryIndex, "conclusion"] });
        }
      } else {
        if (entry.presetKey !== null || entry.kind !== null || entry.conclusion === null) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "MethodChain entry 必须使用 null presetKey/kind 与非空 conclusion", path: ["entries", entryIndex] });
        }
      }
    });
    if (fullGraphCount !== 1) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "ViewIndex 必须恰好包含一个 full-graph target", path: ["entries"] });
    }
  });

export type ViewIndex = z.infer<typeof viewIndexSchema>;
