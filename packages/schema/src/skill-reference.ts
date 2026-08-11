import { z } from "zod";
import { countGraphemes } from "./graphemes.js";
import { DEFAULT_PORTABLE_EXCERPT_POLICY } from "./excerpt-policy.js";
import { chapterKeySchema } from "./primitives.js";
import { collectionIdSchema } from "./runtime.js";
import { anchorIdSchema } from "./source.js";

const sourceKeySchema = z.string().min(1);
const safePortablePathSchema = z.string().min(1).refine(
  (path) => path === `references/books/${path.slice("references/books/".length)}` &&
    path.startsWith("references/books/") &&
    !path.includes("..") && !path.includes("\\") && !path.startsWith("/") &&
    path.endsWith(".md") && path.slice("references/books/".length).split("/").every((segment) => segment.length > 0 && segment !== "." && segment !== ".."),
  "portableQuotePath 必须是安全的 references/books/<sourceKey>.md 路径",
);
const resolverSchema = z.object({
  command: z.literal("npm"),
  args: z.tuple([
    z.literal("run"),
    z.literal("compile"),
    z.literal("--"),
    z.literal("resolve"),
    z.literal("--collection"),
    collectionIdSchema,
    z.literal("--source"),
    sourceKeySchema,
    z.literal("--context"),
    z.literal("span"),
    z.literal("--json"),
  ]),
}).strict();

export const skillReferenceEntrySchema = z
  .object({
    sourceKey: sourceKeySchema,
    bookKey: z.string().min(1),
    bookTitle: z.string().min(1),
    chapterKey: chapterKeySchema,
    chapterTitle: z.string().min(1),
    chapterOrder: z.number().int().positive(),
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
    portableQuotePath: safePortablePathSchema,
    webPath: z.string().regex(/^\/collections\/[a-z][a-z0-9-]*--[a-z0-9]{6}\/sources\?book=[^&]+&chapter=[^&]+&source=[^&]+$/),
    resolver: resolverSchema,
  })
  .strict();

export const skillReferenceIndexSchema = z
  .object({
    schemaVersion: z.literal(2),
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
