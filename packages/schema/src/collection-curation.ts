import { z } from "zod";
import { countGraphemes } from "./graphemes.js";
import { semanticKeySchema, semanticRelationTypeSchema } from "./primitives.js";
import {
  RESERVED_COLLECTION_SCOPE,
  parseScopedRef,
  scopedNodeRefSchema,
  scopedSourceRefSchema,
} from "./refs.js";

const CROSS_BOOK_EXPLANATION_MAX = 500;

export const collectionCurationSchema = z
  .object({
    id: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    name: z.string().min(1),
    skill_name: semanticKeySchema,
    slug: semanticKeySchema,
    contentLocale: z.string().min(2),
    bookKeys: z.array(z.string().min(1)).min(1),
    defaultCanvasPresetKey: semanticKeySchema,
    releasePolicy: z
      .object({
        minNodeCount: z.number().int().nonnegative(),
        minCrossBookEdgeCount: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict()
  .superRefine((collection, ctx) => {
    if (collection.slug !== collection.skill_name) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "slug 必须等于 skill_name",
        path: ["slug"],
      });
    }
    if (new Set(collection.bookKeys).size !== collection.bookKeys.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "bookKeys 不得重复",
        path: ["bookKeys"],
      });
    }
  });

/** 跨书连接。类型域刻意只用 SemanticRelationType：结构关系不得跨书。见规格 §2.3.2。 */
export const connectionSchema = z
  .object({
    key: semanticKeySchema,
    title: z.string().min(1),
    from: scopedNodeRefSchema,
    to: scopedNodeRefSchema,
    type: semanticRelationTypeSchema,
    explanation: z.string().min(1),
    evidenceSourceRefs: z.array(scopedSourceRefSchema).min(2, "跨书关系必须引用两端来源"),
    recommendedPresetKey: semanticKeySchema.optional(),
  })
  .strict()
  .superRefine((connection, ctx) => {
    const { scope: fromBook } = parseScopedRef(connection.from);
    const { scope: toBook } = parseScopedRef(connection.to);
    for (const [scope, path] of [[fromBook, "from"], [toBook, "to"]] as const) {
      if (scope === RESERVED_COLLECTION_SCOPE) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "connections.yaml 的端点必须是书籍节点，不能是 collection 综合节点",
          path: [path],
        });
      }
    }
    if (fromBook === toBook) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "connections.yaml 中的关系必须连接不同书籍",
        path: ["to"],
      });
    }
    if (countGraphemes(connection.explanation) > CROSS_BOOK_EXPLANATION_MAX) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `跨书 explanation 不超过 ${CROSS_BOOK_EXPLANATION_MAX} 个 grapheme`,
        path: ["explanation"],
      });
    }
  });

export const connectionsSchema = z
  .object({ connections: z.array(connectionSchema).default([]) })
  .strict()
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    for (const connection of file.connections) {
      if (seen.has(connection.key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `connection key 重复：${connection.key}`,
          path: ["connections"],
        });
      }
      seen.add(connection.key);
    }
  });

export type CollectionCuration = z.infer<typeof collectionCurationSchema>;
export type Connection = z.infer<typeof connectionSchema>;
