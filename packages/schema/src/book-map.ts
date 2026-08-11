import { z } from "zod";
import { DEFAULT_PORTABLE_EXCERPT_POLICY } from "./excerpt-policy.js";
import { countGraphemes } from "./graphemes.js";
import {
  knowledgeEdgeTypeSchema,
  nodeTypeSchema,
  provenanceEdgeSchema,
  semanticKeySchema,
  titleSourceSchema,
} from "./primitives.js";
import { countSentences } from "./sentences.js";

/** quoteHint 只用于迁移交叉校验，不是原文存档。见版权边界。 */
const QUOTE_HINT_MAX = DEFAULT_PORTABLE_EXCERPT_POLICY.quoteHintMaxGraphemes;
const SUMMARY_MAX_GRAPHEMES = 280;
const SUMMARY_MIN_SENTENCES = 1;
const SUMMARY_MAX_SENTENCES = 2;
export const THEME_SUMMARY_MIN_GRAPHEMES = 40;
export const THEME_SUMMARY_MAX_GRAPHEMES = 320;

/** Book Map item 节点级 provenance：`ai_synthesis` 只属于后续阶段的 Collection 综合节点。 */
export const bookMapNodeProvenanceSchema = z.enum(["author_explicit", "author_implied"]);

/** 长度限制一律用 countGraphemes()，不用 z.max()（按 UTF-16 code unit 计数）。 */
const summarySchema = z
  .string()
  .min(1)
  .refine((value) => countGraphemes(value) <= SUMMARY_MAX_GRAPHEMES, {
    message: `summary 不超过 ${SUMMARY_MAX_GRAPHEMES} 个 grapheme`,
  })
  .refine(
    (value) => {
      const sentences = countSentences(value);
      return sentences >= SUMMARY_MIN_SENTENCES && sentences <= SUMMARY_MAX_SENTENCES;
    },
    { message: `summary 必须是 ${SUMMARY_MIN_SENTENCES}-${SUMMARY_MAX_SENTENCES} 句话` },
  );

export const themeSummarySchema = z
  .string()
  .min(1)
  .refine((value) => countGraphemes(value) >= THEME_SUMMARY_MIN_GRAPHEMES, {
    message: `summary 至少 ${THEME_SUMMARY_MIN_GRAPHEMES} 个 grapheme`,
  })
  .refine((value) => countGraphemes(value) <= THEME_SUMMARY_MAX_GRAPHEMES, {
    message: `summary 不超过 ${THEME_SUMMARY_MAX_GRAPHEMES} 个 grapheme`,
  })
  .refine(
    (value) => {
      const count = countSentences(value);
      return count >= 2 && count <= 3;
    },
    { message: "summary 必须是 2-3 句话" },
  );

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
    provenance: bookMapNodeProvenanceSchema,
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
    /**
     * 决定七：所有书内关系都必须显式声明依据，结构关系也不例外。
     * 两端节点各自的来源只能证明两个知识点存在，证明不了它们之间的先后或分支关系。
     */
    evidenceSourceRefs: z.array(semanticKeySchema).min(1),
  })
  .strict();

export const bookMapThemeSchema = z
  .object({
    key: semanticKeySchema,
    title: z.string().min(1),
    summary: themeSummarySchema.optional(),
    sourceRefs: z.array(semanticKeySchema).min(1),
    itemRefs: z.array(semanticKeySchema).min(1),
  })
  .strict();

export const bookMapSchema = z
  .object({
    book: z.string().min(1),
    /** 人工策展的页面展示名；不得由 Parser 的完整标题自动截断。 */
    short_title: z.string().min(1),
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
    const itemsByKey = new Map<string, (typeof map.items)[number]>();
    const relationKeys = new Set<string>();
    const themeKeys = new Set<string>();

    const requireUnique = (
      key: string,
      seen: Set<string>,
      label: string,
      path: readonly (string | number)[],
    ) => {
      if (seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${label} key 重复：${key}`,
          path: [...path],
        });
      }
      seen.add(key);
    };

    const requireSourceRefs = (
      refs: readonly string[],
      path: readonly (string | number)[],
      issuePathForRefIndex?: (refIndex: number) => readonly (string | number)[],
    ) => {
      for (const [refIndex, ref] of refs.entries()) {
        if (!sourceLabels.has(ref)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `引用了未声明的 source label：${ref}`,
            path: [...(issuePathForRefIndex?.(refIndex) ?? path)],
          });
        }
      }
    };

    for (const [index, item] of map.items.entries()) {
      requireUnique(item.key, itemKeys, "item", ["items", index, "key"]);
      if (!itemsByKey.has(item.key)) itemsByKey.set(item.key, item);
      requireSourceRefs(item.sourceRefs, ["items", index, "sourceRefs"]);
    }

    // 分组（themes）是本书稳定的逻辑分区：每个活跃 item 必须恰好属于一个分组，
    // 否则后续的单书地图既可能漏掉节点，也可能把同一节点重复呈现在两个分组下。
    const groupMembershipCount = new Map<string, number>();
    for (const [index, theme] of map.themes.entries()) {
      requireUnique(theme.key, themeKeys, "theme", ["themes", index, "key"]);
      requireSourceRefs(
        theme.sourceRefs,
        ["themes", index, "sourceRefs"],
        (refIndex) => ["themes", index, "sourceRefs", refIndex],
      );
      const themeItemSourceRefs = new Set<string>();
      for (const [itemRefIndex, itemRef] of theme.itemRefs.entries()) {
        if (!itemKeys.has(itemRef)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `分组引用了不存在的 item key：${itemRef}`,
            path: ["themes", index, "itemRefs", itemRefIndex],
          });
          continue;
        }
        groupMembershipCount.set(itemRef, (groupMembershipCount.get(itemRef) ?? 0) + 1);
        const item = itemsByKey.get(itemRef);
        if (!item) continue;
        for (const ref of item.sourceRefs) themeItemSourceRefs.add(ref);
      }
      for (const [refIndex, sourceRef] of theme.sourceRefs.entries()) {
        if (!themeItemSourceRefs.has(sourceRef)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `theme sourceRefs 必须来自成员 item 的 sourceRefs 并集：${sourceRef}`,
            path: ["themes", index, "sourceRefs", refIndex],
          });
        }
      }
    }
    for (const item of map.items) {
      const membershipCount = groupMembershipCount.get(item.key) ?? 0;
      if (membershipCount !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `item 必须恰好属于一个分组，当前 ${membershipCount} 个：${item.key}`,
          path: ["themes"],
        });
      }
    }

    for (const [index, relation] of map.relations.entries()) {
      requireUnique(relation.key, relationKeys, "relation", ["relations", index, "key"]);
      for (const endpoint of [relation.from, relation.to]) {
        if (!itemKeys.has(endpoint)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `关系端点不是本书的 item key：${endpoint}`,
            path: ["relations", index],
          });
        }
      }
      requireSourceRefs(relation.evidenceSourceRefs, ["relations", index, "evidenceSourceRefs"]);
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
export type BookMapTheme = z.infer<typeof bookMapThemeSchema>;
