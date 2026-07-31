import { z } from "zod";
import { countGraphemes } from "./graphemes.js";
import { sha256Schema } from "./primitives.js";
import { anchorIdSchema } from "./source.js";

export const PORTABLE_EXCERPT_REGISTRY_SCHEMA_VERSION = 2 as const;

export const portableExcerptRegistryEntrySchema = z
  .object({
    excerptKey: z.string().regex(/^ex_[a-f0-9]{12}$/),
    sourceKeys: z.array(z.string().min(1)).min(1),
    bookKey: z.string().min(1),
    anchorIds: z.array(anchorIdSchema).min(1),
    normalizedTextHash: sha256Schema,
    meteringQuote: z.string().min(1),
    graphemeCount: z.number().int().positive(),
    usedBy: z.array(z.string().min(1)).min(1),
  })
  .strict()
  .superRefine((entry, ctx) => {
    if (entry.graphemeCount !== countGraphemes(entry.meteringQuote)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "graphemeCount 必须等于 meteringQuote 的实际 grapheme 数",
        path: ["graphemeCount"],
      });
    }
    if (new Set(entry.usedBy).size !== entry.usedBy.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "usedBy 不得重复",
        path: ["usedBy"],
      });
    }
    if (new Set(entry.sourceKeys).size !== entry.sourceKeys.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "sourceKeys 不得重复",
        path: ["sourceKeys"],
      });
    }
  });

export const portableExcerptBookRegistrySchema = z
  .object({
    bookKey: z.string().min(1),
    normalizedBodyGraphemeCount: z.number().int().positive(),
    maxPortableGraphemes: z.number().int().nonnegative(),
    totalUniqueGraphemes: z.number().int().nonnegative(),
    entries: z.array(portableExcerptRegistryEntrySchema),
  })
  .strict()
  .superRefine((book, ctx) => {
    const actualTotal = book.entries.reduce((total, entry) => total + entry.graphemeCount, 0);
    if (book.totalUniqueGraphemes !== actualTotal) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "totalUniqueGraphemes 必须等于唯一 entries 的 graphemeCount 之和",
        path: ["totalUniqueGraphemes"],
      });
    }
    for (const [index, entry] of book.entries.entries()) {
      if (entry.bookKey !== book.bookKey) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "registry entry 的 bookKey 必须与所属 book registry 相同",
          path: ["entries", index, "bookKey"],
        });
      }
    }
    const excerptKeys = book.entries.map((entry) => entry.excerptKey);
    if (new Set(excerptKeys).size !== excerptKeys.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "同一本书内的 excerptKey 不得重复",
        path: ["entries"],
      });
    }
  });

export const portableExcerptRegistrySchema = z
  .object({
    schemaVersion: z.literal(PORTABLE_EXCERPT_REGISTRY_SCHEMA_VERSION),
    publicationFingerprint: z.string().min(1),
    books: z.array(portableExcerptBookRegistrySchema),
  })
  .strict()
  .superRefine((registry, ctx) => {
    const bookKeys = registry.books.map((book) => book.bookKey);
    if (new Set(bookKeys).size !== bookKeys.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "portable excerpt registry 的 bookKey 不得重复",
        path: ["books"],
      });
    }
  });

export type PortableExcerptRegistry = z.infer<typeof portableExcerptRegistrySchema>;
