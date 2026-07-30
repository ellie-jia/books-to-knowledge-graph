import { z } from "zod";
import { countGraphemes } from "./graphemes.js";
import { nodeTypeSchema, semanticKeySchema } from "./primitives.js";
import { bookScopedNodeRefSchema } from "./refs.js";
import { countSentences } from "./sentences.js";

const SUMMARY_MAX_GRAPHEMES = 280;
const SUMMARY_MIN_SENTENCES = 1;
const SUMMARY_MAX_SENTENCES = 2;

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

/**
 * Collection 级综合 item。provenance 恒为 ai_synthesis，不由 Agent 声明——
 * 让它可写就等于允许它写 author_explicit，而 Collection 层没有资格代表任何一位作者。
 * 也没有 sourceRefs：综合判断的依据是 supportedBy 指向的书内节点及其来源（决定三）。
 */
const synthesisItemSchema = z
  .object({
    key: semanticKeySchema,
    type: nodeTypeSchema,
    title: z.string().min(1),
    summary: summarySchema,
    /** Collection 综合节点不是任何作者的原术语，标题只能是策展命名。 */
    titleSource: z.literal("curated_label"),
    supportedBy: z.array(bookScopedNodeRefSchema).min(2, "综合节点必须由至少两个书内节点支持"),
  })
  .strict();

export const collectionSynthesisSchema = z
  .object({ items: z.array(synthesisItemSchema).default([]) })
  .strict()
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    for (const item of file.items) {
      if (seen.has(item.key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `综合 item key 重复：${item.key}`,
          path: ["items"],
        });
      }
      seen.add(item.key);
    }
  });

export type SynthesisItem = z.infer<typeof synthesisItemSchema>;
export type CollectionSynthesis = z.infer<typeof collectionSynthesisSchema>;
