import { z } from "zod";

const ORDINAL_KEY = /^[A-Z]?\d+$/;
const KEBAB_SEMANTIC_KEY = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** 语义 key：拒绝纯序号，要求 kebab-case。见规格 §7.2。 */
export const semanticKeySchema = z
  .string()
  .min(1)
  .refine((value) => !ORDINAL_KEY.test(value), {
    message: "key 不能是纯序号形态（如 A1、H1、1），必须使用语义 slug",
  })
  .refine((value) => KEBAB_SEMANTIC_KEY.test(value), {
    message: "key 必须匹配 ^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$",
  });

/** 语义关系（14 个）。`no_reliable_connection` 是 Collection 状态，不入此枚举。见 §2.3.1。 */
export const semanticRelationTypeSchema = z.enum([
  "common_question",
  "shared_domain",
  "convergent_conclusion",
  "complementary_combination",
  "knowledge_to_action",
  "different_methods_same_goal",
  "different_levels",
  "multiple_perspectives",
  "different_contexts",
  "condition_limits",
  "supports",
  "diverges",
  "contradicts",
  "partial_overlap",
]);

/** 书内结构关系（§2.3.2）。只允许连接同一本非空 bookKey 的两个节点。 */
export const structuralRelationTypeSchema = z.enum(["followed_by", "branches_to"]);

/** KnowledgeEdge 的完整类型域。 */
export const knowledgeEdgeTypeSchema = z.union([
  semanticRelationTypeSchema,
  structuralRelationTypeSchema,
]);

/** Collection 分析状态，刻意不混入任何 KnowledgeEdge Schema。 */
export const collectionConnectionStateSchema = z.enum(["no_reliable_connection"]);

export const nodeTypeSchema = z.enum([
  "question",
  "claim",
  "principle",
  "method",
  "step",
  "condition",
  "case",
  "limitation",
  "objection",
  "open_question",
]);

export const provenanceNodeSchema = z.enum([
  "author_explicit",
  "author_implied",
  "ai_synthesis",
]);

export const provenanceEdgeSchema = z.enum(["author_explicit", "agent_curated"]);

export const titleSourceSchema = z.enum(["author_term", "curated_label"]);

export const sourceGranularitySchema = z.enum(["paragraph", "chapter", "document"]);

export const traceabilityStatusSchema = z.enum(["ready", "degraded", "unsupported"]);

export const anchorMigrationStatusSchema = z.enum([
  "unchanged",
  "moved",
  "changed",
  "ambiguous",
  "missing",
]);

export type SemanticKey = z.infer<typeof semanticKeySchema>;
export type SemanticRelationType = z.infer<typeof semanticRelationTypeSchema>;
export type StructuralRelationType = z.infer<typeof structuralRelationTypeSchema>;
export type KnowledgeEdgeType = z.infer<typeof knowledgeEdgeTypeSchema>;
export type CollectionConnectionState = z.infer<typeof collectionConnectionStateSchema>;
export type NodeType = z.infer<typeof nodeTypeSchema>;
export type ProvenanceNode = z.infer<typeof provenanceNodeSchema>;
export type ProvenanceEdge = z.infer<typeof provenanceEdgeSchema>;
export type TitleSource = z.infer<typeof titleSourceSchema>;
