import { z } from "zod";

/** 可携带摘录预算。只进入 Compiler/publication fingerprint，不进入 Parser fingerprint。 */
export const portableExcerptPolicySchema = z
  .object({
    quoteHintMaxGraphemes: z.number().int().positive(),
    sourceSpanQuoteMaxGraphemes: z.number().int().positive(),
    skillQuoteMaxGraphemesPerSource: z.number().int().positive(),
    portableQuoteMaxRatioPerBook: z.number().positive().max(1),
    portableQuoteMaxGraphemesPerBook: z.number().int().positive(),
  })
  .strict()
  .refine(
    (policy) =>
      policy.sourceSpanQuoteMaxGraphemes === policy.skillQuoteMaxGraphemesPerSource,
    {
      message: "V1 的 UI 与 Skill 必须复用同一 canonical quote 预算",
      path: ["skillQuoteMaxGraphemesPerSource"],
    },
  );

export const DEFAULT_PORTABLE_EXCERPT_POLICY: PortableExcerptPolicy = {
  quoteHintMaxGraphemes: 100,
  sourceSpanQuoteMaxGraphemes: 150,
  skillQuoteMaxGraphemesPerSource: 150,
  portableQuoteMaxRatioPerBook: 0.02,
  portableQuoteMaxGraphemesPerBook: 20_000,
};

export type PortableExcerptPolicy = z.infer<typeof portableExcerptPolicySchema>;
