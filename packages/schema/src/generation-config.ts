import { z } from "zod";
import { countGraphemes } from "./graphemes.js";

export const generationPurposeSchema = z
  .string()
  .trim()
  .min(1)
  .refine((value) => countGraphemes(value) <= 160, "purpose 不超过 160 个 grapheme");
export const generationDepthSchema = z.enum(["reference", "study"]);
export type GenerationPurpose = z.infer<typeof generationPurposeSchema>;
export type GenerationDepth = z.infer<typeof generationDepthSchema>;
