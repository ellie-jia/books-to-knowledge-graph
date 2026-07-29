import { z } from "zod";
import { countGraphemes } from "./graphemes.js";
import { DEFAULT_PORTABLE_EXCERPT_POLICY } from "./excerpt-policy.js";
import { chapterKeySchema } from "./primitives.js";
import { collectionIdSchema } from "./runtime.js";
import { anchorIdSchema } from "./source.js";

export const skillReferenceEntrySchema = z
  .object({
    sourceKey: z.string().min(1),
    bookKey: z.string().min(1),
    bookTitle: z.string().min(1),
    chapterKey: chapterKeySchema,
    anchorIds: z.array(anchorIdSchema).min(1),
    quote: z
      .string()
      .min(1)
      .refine(
        (quote) =>
          countGraphemes(quote) <=
          DEFAULT_PORTABLE_EXCERPT_POLICY.skillQuoteMaxGraphemesPerSource,
        "Skill 引文超过 portable excerpt budget",
      ),
    localSourceFingerprint: z.string().min(1).nullable(),
  })
  .strict();

export const skillReferenceIndexSchema = z
  .object({
    schemaVersion: z.literal(1),
    collectionId: collectionIdSchema,
    references: z.record(z.string().min(1), skillReferenceEntrySchema),
  })
  .strict()
  .superRefine((index, ctx) => {
    for (const [key, entry] of Object.entries(index.references)) {
      if (key !== entry.sourceKey) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "references 的 map key 必须与 entry.sourceKey 相同",
          path: ["references", key, "sourceKey"],
        });
      }
    }
  });

export type SkillReferenceIndex = z.infer<typeof skillReferenceIndexSchema>;
