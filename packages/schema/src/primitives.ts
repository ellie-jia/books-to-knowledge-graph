import { z } from "zod";

const ORDINAL_KEY = /^[A-Z]?\d+$/;
const KEBAB_SEMANTIC_KEY = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** 带算法前缀的完整 SHA-256，不接受缩短占位值。 */
export const sha256Schema = z.string().regex(/^sha256:[a-f0-9]{64}$/);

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

export const traceabilityStatusSchema = z.enum(["ready", "complete", "degraded", "unsupported"]);

export const anchorMigrationStatusSchema = z.enum([
  "unchanged",
  "moved",
  "changed",
  "ambiguous",
  "missing",
]);

/**
 * 章节导航键：`"ch" + order`，至少两位补零（ch01、ch07、ch99、ch100）。
 *
 * 它是**按当前章节归一化顺序确定性生成的导航地址**，不是跨 Parser 版本稳定的内容身份，
 * 也不是显示顺序本身——显示顺序由 `order` 表示，段落身份只由 `anchorId` 承担。
 * 章节归一化规则变化时 `chapterKey` 允许改变，由 `localSourceFingerprint` 阻止旧章节路径
 * 被误用；anchor lock 通过 `anchorId` 迁移，不依赖 `chapterKey`。
 *
 * 收紧到固定形态还有一个作用：`chapterKey` 会被拼进
 * `local-sources/books/<bookKey>/chapters/<chapterKey>.json`，宽松的字符串会给路径注入
 * 留出空间。
 */
export const chapterKeySchema = z
  .string()
  .regex(/^ch[0-9]{2,}$/, "chapterKey 必须是 ch + 至少两位数字，例如 ch01、ch100");

export type ChapterKey = z.infer<typeof chapterKeySchema>;
export type SemanticKey = z.infer<typeof semanticKeySchema>;
export type SemanticRelationType = z.infer<typeof semanticRelationTypeSchema>;
export type StructuralRelationType = z.infer<typeof structuralRelationTypeSchema>;
export type KnowledgeEdgeType = z.infer<typeof knowledgeEdgeTypeSchema>;
export type CollectionConnectionState = z.infer<typeof collectionConnectionStateSchema>;
export type NodeType = z.infer<typeof nodeTypeSchema>;
export type ProvenanceNode = z.infer<typeof provenanceNodeSchema>;
export type ProvenanceEdge = z.infer<typeof provenanceEdgeSchema>;
export type TitleSource = z.infer<typeof titleSourceSchema>;
