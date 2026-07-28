import { z } from "zod";

export const routeKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*--[a-z0-9]{6}$/, "routeKey 必须是 <slug>--<shortId>");

export const colorTokenSchema = z.enum([
  "book-1",
  "book-2",
  "book-3",
  "book-4",
  "book-5",
  "book-6",
]);

const sourceMaintenanceStatusSchema = z
  .object({
    state: z.literal("degraded"),
    isolatedNodeCount: z.number().int().nonnegative(),
    messageKey: z.string().min(1),
  })
  .strict();

export const collectionIdSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    "必须是 UUIDv7",
  );

export const collectionSchema = z
  .object({
    // 规格使用 UUIDv7。不用 z.string().uuid()：部分 Zod 版本的 uuid 正则只接受版本位
    // 1–5，会误拒 v7。这里显式约束版本位为 7、variant 为 [89ab]。
    id: collectionIdSchema,
    name: z.string().min(1),
    slug: z.string().min(1),
    routeKey: routeKeySchema,
    contentLocale: z.string().min(2),
    skillName: z.string().min(1),
    skillBrowsePath: z.string().min(1),
    bookKeys: z.array(z.string().min(1)).min(1),
    defaultCanvasPresetKey: z.string().min(1),
    sourceMaintenanceStatus: sourceMaintenanceStatusSchema.nullable(),
    schemaVersion: z.number().int().positive(),
  })
  .strict();

export const bookSchema = z
  .object({
    key: z.string().min(1),
    displayIndex: z.number().int().positive().max(6),
    title: z.string().min(1),
    author: z.string().min(1),
    language: z.string().min(2),
    focusSummary: z.string().min(1),
    colorToken: colorTokenSchema,
    localSourceFingerprint: z.string().regex(/^lsrc_[a-z0-9]+$/),
  })
  .strict();

export const distIndexSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    collections: z
      .array(
        z
          .object({
            routeKey: routeKeySchema,
            name: z.string().min(1),
            bookCount: z.number().int().positive(),
            presentationCount: z.number().int().nonnegative(),
            crossBookEdgeCount: z.number().int().nonnegative(),
            hasSkill: z.boolean(),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();

export type Collection = z.infer<typeof collectionSchema>;
export type Book = z.infer<typeof bookSchema>;
export type DistIndex = z.infer<typeof distIndexSchema>;
