import { z } from "zod";
import { collectionIdSchema } from "./runtime.js";

export const collectionSkillManifestSchema = z
  .object({
    key: z.string().min(1),
    name: z.string().min(1),
    collectionId: collectionIdSchema,
    sourceBookKeys: z.array(z.string().min(1)).min(1),
    skillBrowsePath: z.string().regex(/^dist\/skills\/[a-z0-9][a-z0-9-]*--[a-z0-9]+$/),
    entryFile: z.literal("SKILL.md"),
    moduleKeys: z.array(z.string().min(1)),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    for (const [field, values] of [
      ["sourceBookKeys", manifest.sourceBookKeys],
      ["moduleKeys", manifest.moduleKeys],
    ] as const) {
      if (values.some((value, index) => index > 0 && values[index - 1]! >= value)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${field} 必须排序且唯一`, path: [field] });
      }
    }
  });

export type CollectionSkillManifest = z.infer<typeof collectionSkillManifestSchema>;
