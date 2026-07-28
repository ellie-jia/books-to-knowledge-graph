import { z } from "zod";
import { DEFAULT_PORTABLE_EXCERPT_POLICY } from "./excerpt-policy.js";
import { countGraphemes } from "./graphemes.js";
import {
  knowledgeEdgeTypeSchema,
  nodeTypeSchema,
  provenanceEdgeSchema,
  provenanceNodeSchema,
  semanticKeySchema,
  titleSourceSchema,
} from "./primitives.js";

/** quoteHint 只用于迁移交叉校验，不是原文存档。见版权边界。 */
const QUOTE_HINT_MAX = DEFAULT_PORTABLE_EXCERPT_POLICY.quoteHintMaxGraphemes;
const SUMMARY_MAX_GRAPHEMES = 280;

/** 长度限制一律用 countGraphemes()，不用 z.max()（按 UTF-16 code unit 计数）。 */
const summarySchema = z
  .string()
  .min(1)
  .refine((value) => countGraphemes(value) <= SUMMARY_MAX_GRAPHEMES, {
    message: `summary 不超过 ${SUMMARY_MAX_GRAPHEMES} 个 grapheme`,
  });

export const sourceDeclarationSchema = z
  .object({
    chapterHint: z.string().min(1),
    rangeHint: z.string().min(1),
    quoteHint: z.string().min(1),
  })
  .strict()
  .refine((value) => countGraphemes(value.quoteHint) <= QUOTE_HINT_MAX, {
    message: `quoteHint 不超过 ${QUOTE_HINT_MAX} 个字符`,
    path: ["quoteHint"],
  });

export const bookMapItemSchema = z
  .object({
    key: semanticKeySchema,
    type: nodeTypeSchema,
    title: z.string().min(1),
    summary: summarySchema,
    sourceRefs: z.array(semanticKeySchema).min(1),
    provenance: provenanceNodeSchema,
    titleSource: titleSourceSchema,
    details: z.string().optional(),
    steps: z.array(z.string()).optional(),
    when_to_use: z.string().optional(),
    limitations: z.string().optional(),
  })
  .strict();

export const bookMapRelationSchema = z
  .object({
    key: semanticKeySchema,
    from: semanticKeySchema,
    to: semanticKeySchema,
    type: knowledgeEdgeTypeSchema,
    explanation: z.string().min(1),
    provenance: provenanceEdgeSchema,
  })
  .strict();

export const bookMapThemeSchema = z
  .object({
    key: semanticKeySchema,
    title: z.string().min(1),
    sourceRefs: z.array(semanticKeySchema).min(1),
  })
  .strict();

export const bookMapSchema = z
  .object({
    book: z.string().min(1),
    focus_summary: z.string().min(1),
    sources: z.record(semanticKeySchema, sourceDeclarationSchema),
    themes: z.array(bookMapThemeSchema).default([]),
    items: z.array(bookMapItemSchema).min(1),
    relations: z.array(bookMapRelationSchema).default([]),
    retiredKeys: z
      .object({
        items: z.array(semanticKeySchema).default([]),
        relations: z.array(semanticKeySchema).default([]),
        sources: z.array(semanticKeySchema).default([]),
      })
      .strict(),
  })
  .strict()
  .superRefine((map, ctx) => {
    const sourceLabels = new Set(Object.keys(map.sources));
    const itemKeys = new Set<string>();
    const relationKeys = new Set<string>();

    const requireUnique = (key: string, seen: Set<string>, label: string, path: string) => {
      if (seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${label} key 重复：${key}`,
          path: [path],
        });
      }
      seen.add(key);
    };

    const requireSourceRefs = (refs: readonly string[], path: string) => {
      for (const ref of refs) {
        if (!sourceLabels.has(ref)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `引用了未声明的 source label：${ref}`,
            path: [path],
          });
        }
      }
    };

    for (const theme of map.themes) requireSourceRefs(theme.sourceRefs, "themes");
    for (const item of map.items) {
      requireUnique(item.key, itemKeys, "item", "items");
      requireSourceRefs(item.sourceRefs, "items");
    }
    for (const relation of map.relations) {
      requireUnique(relation.key, relationKeys, "relation", "relations");
      for (const endpoint of [relation.from, relation.to]) {
        if (!itemKeys.has(endpoint)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `关系端点不是本书的 item key：${endpoint}`,
            path: ["relations"],
          });
        }
      }
    }

    const conflicts: Array<[readonly string[], Set<string>, string]> = [
      [map.retiredKeys.items, itemKeys, "items"],
      [map.retiredKeys.relations, relationKeys, "relations"],
      [map.retiredKeys.sources, sourceLabels, "sources"],
    ];
    for (const [retired, active, path] of conflicts) {
      for (const key of retired) {
        if (active.has(key)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `key 同时出现在活跃列表与 retiredKeys：${key}`,
            path: ["retiredKeys", path],
          });
        }
      }
    }
  });

export type BookMap = z.infer<typeof bookMapSchema>;
