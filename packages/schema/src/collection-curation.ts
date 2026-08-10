import { z } from "zod";
import { curationProfileSchema } from "./curation-profile.js";
import { generationDepthSchema, generationPurposeSchema } from "./generation-config.js";
import { countGraphemes } from "./graphemes.js";
import { semanticKeySchema, semanticRelationTypeSchema } from "./primitives.js";
import {
  RESERVED_COLLECTION_SCOPE,
  parseScopedRef,
  scopedNodeRefSchema,
  scopedSourceRefSchema,
} from "./refs.js";
import { collectionIdSchema } from "./runtime.js";
import { countSentences } from "./sentences.js";

const CROSS_BOOK_EXPLANATION_MAX = 500;
const CROSS_BOOK_EXPLANATION_MIN_SENTENCES = 1;
const CROSS_BOOK_EXPLANATION_MAX_SENTENCES = 3;

/** 通用 Collection 构建设置；本 Demo 的具体取值（Skill 根、purpose 字符串等）由 Task 8 断言，不是 Schema 不变量。 */
export const collectionCurationSchema = z
  .object({
    // 与运行时 collectionSchema 共用同一个 UUIDv7 约束，见 runtime.ts 的注释。
    id: collectionIdSchema,
    name: z.string().min(1),
    description: z.string().min(1),
    skill_name: semanticKeySchema,
    slug: semanticKeySchema,
    contentLocale: z.string().min(2),
    bookKeys: z.array(semanticKeySchema).min(1),
    sourceInputs: z.array(z.string().min(1)).min(1),
    skillOutputPath: z.string().min(1),
    purpose: generationPurposeSchema,
    depth: generationDepthSchema,
    curationProfile: curationProfileSchema,
    defaultCanvasPresetKey: semanticKeySchema,
    releasePolicy: z
      .object({
        minNodeCount: z.number().int().nonnegative(),
        minCrossBookEdgeCount: z.number().int().nonnegative(),
        minChapterDigestCoverageRatio: z.number().finite().min(0).max(1),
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
    // sourceInputs 是用户原始输入表达式（文件、目录或 quoted glob），保持书写顺序，不要求
    // 排序，也不要求数量等于 bookKeys 数量——一个目录/glob 可能展开出多本书。见
    // product-spec.md §11 "Input expressions 与展开文件快照是两个合同"。
    if (new Set(collection.sourceInputs).size !== collection.sourceInputs.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "sourceInputs 不得包含重复表达式",
        path: ["sourceInputs"],
      });
    }
    for (const bookKey of collection.bookKeys) {
      if (bookKey === RESERVED_COLLECTION_SCOPE) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `bookKeys 不能使用保留 scope：${RESERVED_COLLECTION_SCOPE}`,
          path: ["bookKeys"],
        });
      }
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
    // "至少两条来源"不等于"两端各至少一条"：两条都来自同一端点书籍时，
    // 另一端点的语义关联完全没有来源支持。
    const evidenceScopes = new Set(
      connection.evidenceSourceRefs.map((ref) => parseScopedRef(ref).scope),
    );
    if (!evidenceScopes.has(fromBook) || !evidenceScopes.has(toBook)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "跨书关系必须至少包含一条来自每个端点书籍的来源",
        path: ["evidenceSourceRefs"],
      });
    }
    if (countGraphemes(connection.explanation) > CROSS_BOOK_EXPLANATION_MAX) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `跨书 explanation 不超过 ${CROSS_BOOK_EXPLANATION_MAX} 个 grapheme`,
        path: ["explanation"],
      });
    }
    const explanationSentences = countSentences(connection.explanation);
    if (
      explanationSentences < CROSS_BOOK_EXPLANATION_MIN_SENTENCES ||
      explanationSentences > CROSS_BOOK_EXPLANATION_MAX_SENTENCES
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `跨书 explanation 必须是 ${CROSS_BOOK_EXPLANATION_MIN_SENTENCES}-${CROSS_BOOK_EXPLANATION_MAX_SENTENCES} 句话`,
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
export type Connections = z.infer<typeof connectionsSchema>;
