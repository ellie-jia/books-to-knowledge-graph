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
    // 原始输入表达式（文件、目录或 quoted glob）：保持用户原始顺序，不强制排序——见
    // product-spec.md §11 "Input expressions 与展开文件快照是两个合同"。只要求去重，因为
    // 顺序对 update 省略参数时的复用没有语义影响，但意外的静默重复没有任何合法理由。
    sourceInputs: z.array(z.string().min(1)).min(1),
    parserVersion: z.string().min(1),
    parserConfigHash: z.string().min(1),
    parserFingerprint: z.string().min(1),
    anchorResolverFingerprint: z.string().min(1),
    scannedAt: isoDateTimeSchema,
    // 展开后的权威文件快照：每个 ready EPUB file 唯一绑定一个 bookKey。数量不要求等于
    // sourceInputs 的数量——一个目录/glob 表达式可能展开出任意多个文件。
    files: z.array(sourceFileSchema).min(1),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    const seenSourceInputs = new Set<string>();
    for (const sourceInput of manifest.sourceInputs) {
      if (seenSourceInputs.has(sourceInput)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `sourceInputs 不得包含重复表达式：${sourceInput}`,
          path: ["sourceInputs"],
        });
        break;
      }
      seenSourceInputs.add(sourceInput);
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
