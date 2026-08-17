import { z } from "zod";

export const routeKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*--[a-z0-9]{6}$/, "routeKey 必须是 <slug>--<shortId>");

export const colorTokenSchema = z.string().regex(/^book-[1-9][0-9]*$/);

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
    description: z.string().min(1),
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
    displayIndex: z.number().int().positive(),
    title: z.string().min(1),
    author: z.string().min(1),
    language: z.string().min(2),
    focusSummary: z.string().min(1),
    colorToken: colorTokenSchema,
    localSourceFingerprint: z.string().regex(/^lsrc_[a-z0-9]+$/),
  })
  .strict();

const distIndexBookSummarySchema = z
  .object({
    bookKey: z.string().min(1),
    title: z.string().min(1),
    // Same identity fields as BookRuntime / overview BookSheet — list cards must not invent colors.
    displayIndex: z.number().int().positive(),
    colorToken: colorTokenSchema,
  })
  .strict();

export const distIndexSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    collections: z
      .array(
        z
          .object({
            // resolve --collection <collectionId> 收的是不可变 UUID（规格 §14），
            // 但产物路径用 routeKey；这个映射必须由 index.json 提供，CLI 不能靠猜。
            collectionId: collectionIdSchema,
            routeKey: routeKeySchema,
            name: z.string().min(1),
            description: z.string().min(1),
            // 最小 portable 书籍摘要，保持 Collection bookKeys/displayIndex 顺序，供列表卡直接
            // 渲染书名与 colorToken 徽章，不代表完整 Book 详情（规格 §6.1）。
            books: z.array(distIndexBookSummarySchema).min(1),
            bookCount: z.number().int().positive(),
            presentationCount: z.number().int().nonnegative(),
            crossBookEdgeCount: z.number().int().nonnegative(),
            hasSkill: z.boolean(),
          })
          .strict()
          .superRefine((entry, ctx) => {
            if (entry.bookCount !== entry.books.length) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "bookCount 必须等于 books.length",
                path: ["bookCount"],
              });
            }
          }),
      )
      .default([]),
  })
  .strict();

export type Collection = z.infer<typeof collectionSchema>;
export type Book = z.infer<typeof bookSchema>;
export type DistIndex = z.infer<typeof distIndexSchema>;
