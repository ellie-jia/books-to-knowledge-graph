import { z } from "zod";
import { countGraphemes } from "./graphemes.js";
import {
  knowledgeEdgeTypeSchema,
  nodeTypeSchema,
  provenanceEdgeSchema,
  provenanceNodeSchema,
  structuralRelationTypeSchema,
  titleSourceSchema,
} from "./primitives.js";

const CROSS_BOOK_EXPLANATION_MAX = 500;
const SUMMARY_MAX_GRAPHEMES = 280;

/**
 * 跨任务约定：所有长度限制一律用 countGraphemes()，不用 String.length/z.max()——
 * 后者按 UTF-16 code unit 计数，emoji 等多 code unit 字符会被重复计数，
 * 导致语义上等长的摘要被不一致地拒绝。
 */
const summarySchema = z
  .string()
  .min(1)
  .refine((value) => countGraphemes(value) <= SUMMARY_MAX_GRAPHEMES, {
    message: `summary 不超过 ${SUMMARY_MAX_GRAPHEMES} 个 grapheme`,
  });

export const knowledgeNodeSchema = z
  .object({
    id: z.string().regex(/^n_[a-z0-9_]+$/),
    type: nodeTypeSchema,
    title: z.string().min(1),
    summary: summarySchema,
    bookKey: z.string().min(1).nullable(),
    sourceKeys: z.array(z.string().min(1)),
    provenance: provenanceNodeSchema,
    titleSource: titleSourceSchema,
    supportedBy: z.array(z.string().min(1)).optional(),
  })
  .strict()
  .superRefine((node, ctx) => {
    if (node.provenance === "ai_synthesis") {
      if (node.bookKey !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "ai_synthesis 节点的 bookKey 必须为 null",
          path: ["bookKey"],
        });
      }
      if (!node.supportedBy || node.supportedBy.length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "ai_synthesis 节点必须由至少两个书内知识节点支持",
          path: ["supportedBy"],
        });
      }
      return;
    }
    if (node.bookKey === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "非 ai_synthesis 节点必须归属一本书",
        path: ["bookKey"],
      });
    }
    if (node.sourceKeys.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "书内节点必须至少引用一个来源",
        path: ["sourceKeys"],
      });
    }
  });

export const knowledgeEdgeSchema = z
  .object({
    id: z.string().regex(/^e_[a-z0-9_]+$/),
    from: z.string().min(1),
    to: z.string().min(1),
    type: knowledgeEdgeTypeSchema,
    explanation: z.string().min(1),
    evidenceSourceKeys: z.array(z.string().min(1)).min(1),
    provenance: provenanceEdgeSchema,
    crossBook: z.boolean(),
  })
  .strict()
  .superRefine((edge, ctx) => {
    // §2.3.2：结构关系只允许连接同一本非空 bookKey 的两个节点。
    const isStructural = structuralRelationTypeSchema.safeParse(edge.type).success;
    if (isStructural && edge.crossBook) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "结构关系（followed_by / branches_to）不得跨书",
        path: ["type"],
      });
    }
    if (!edge.crossBook) return;
    if (edge.provenance !== "agent_curated") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "跨书边的 provenance 必须是 agent_curated",
        path: ["provenance"],
      });
    }
    if (edge.evidenceSourceKeys.length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "跨书边必须引用两端来源",
        path: ["evidenceSourceKeys"],
      });
    }
    if (countGraphemes(edge.explanation) > CROSS_BOOK_EXPLANATION_MAX) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `跨书 explanation 不超过 ${CROSS_BOOK_EXPLANATION_MAX} 个字符`,
        path: ["explanation"],
      });
    }
  });

export type KnowledgeNode = z.infer<typeof knowledgeNodeSchema>;
export type KnowledgeEdge = z.infer<typeof knowledgeEdgeSchema>;
