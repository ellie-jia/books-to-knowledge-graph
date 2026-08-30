import { z } from "zod";

/**
 * Fields shared by every generation contract (book-knowledge, collection-synthesis, ...). Each
 * contract composes these with its own prompt-bundle-hash and budget shapes — see ADR 0004 and
 * plan Task 2. Kept here once rather than duplicated per contract module.
 */

export const promptBundleHashSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/);
export const semverSchema = z.string().regex(/^\d+\.\d+\.\d+$/);

export const generationParametersSchema = z
  .object({
    temperature: z.number().min(0).max(2),
    seed: z.number().int().nullable(),
    maxOutputTokens: z.number().int().positive(),
  })
  .strict();

export const generationContractCommonFieldsShape = {
  provider: z.string().min(1),
  model: z.string().min(1),
  generationParameters: generationParametersSchema,
  implementationVersion: semverSchema,
  evidenceContractVersion: semverSchema,
  outputLanguage: z.string().min(1),
  normalizationRules: z.string().min(1),
};

export type GenerationParameters = z.infer<typeof generationParametersSchema>;
