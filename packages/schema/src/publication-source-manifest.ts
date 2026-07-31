import { z } from "zod";
import { sha256Schema, sourceGranularitySchema, traceabilityStatusSchema } from "./primitives.js";
import { collectionIdSchema } from "./runtime.js";

const isoDateTimeSchema = z.string().datetime({ offset: true });

const sourceFileSchema = z
  .object({
    sourceKey: z.string().min(1),
    relativePath: z.string().min(1),
    format: z.string().min(1),
    size: z.number().int().nonnegative(),
    modifiedAt: isoDateTimeSchema,
    sha256: sha256Schema,
    bookKey: z.string().min(1),
    sourceGranularity: sourceGranularitySchema,
    traceabilityStatus: traceabilityStatusSchema,
  })
  .strict();

export const publicationSourceManifestSchema = z
  .object({
    collectionId: collectionIdSchema,
    sourceInputs: z.array(z.string().min(1)).min(1),
    parserVersion: z.string().min(1),
    parserConfigHash: z.string().min(1),
    parserFingerprint: z.string().min(1),
    anchorResolverFingerprint: z.string().min(1),
    scannedAt: isoDateTimeSchema,
    files: z.array(sourceFileSchema).min(1),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    for (const [index, sourceInput] of manifest.sourceInputs.entries()) {
      if (index > 0 && manifest.sourceInputs[index - 1]! >= sourceInput) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "sourceInputs 必须按 code-point 排序且唯一",
          path: ["sourceInputs"],
        });
        break;
      }
    }
    for (const [index, file] of manifest.files.entries()) {
      if (index > 0 && manifest.files[index - 1]!.relativePath >= file.relativePath) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "files 必须按 relativePath 排序且唯一", path: ["files"] });
        break;
      }
    }
    const sourceKeys = new Set<string>();
    for (const file of manifest.files) {
      if (sourceKeys.has(file.sourceKey)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "files.sourceKey 必须唯一", path: ["files"] });
        break;
      }
      sourceKeys.add(file.sourceKey);
    }
  });

export type PublicationSourceManifest = z.infer<typeof publicationSourceManifestSchema>;
