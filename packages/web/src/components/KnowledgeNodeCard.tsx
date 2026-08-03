import { useTranslation } from "react-i18next";

import type { NodeType, ProvenanceNode, TitleSource } from "@bkg/schema";

export type NodeCardModel = {
  id: string;
  /** 覆盖全部 10 种 KnowledgeNode 类型，不是子集。 */
  type: NodeType;
  title: string;
  summary: string;
  /** ai_synthesis 节点不归属任何一本书，两个字段都为 null。见规格 §7.4。 */
  bookTitle: string | null;
  displayIndex: number | null;
  provenance: ProvenanceNode;
  titleSource: TitleSource;
  /** Canvas 聚焦的视觉降权（规格 §6.4「聚焦规则」）：只改变样式，节点仍完整渲染、可点击。 */
  dimmed?: boolean;
};

export const PROVENANCE_KEYS: Record<ProvenanceNode, string> = {
  author_explicit: "knowledge:provenance.authorExplicit",
  author_implied: "knowledge:provenance.authorImplied",
  ai_synthesis: "knowledge:provenance.aiSynthesis",
};

export function KnowledgeNodeCard({ node, onOpen }: { node: NodeCardModel; onOpen?: (nodeId: string) => void }) {
  const { t } = useTranslation();
  const provenanceLabel = t(PROVENANCE_KEYS[node.provenance]);
  const aiNamed = node.titleSource === "curated_label";

  // 规格 §5.1/§5.3：不同书籍的节点只用固定颜色和编号区分，颜色对色觉障碍或纯屏幕朗读
  // 用户不可靠——编号必须同时出现在可见卡面和 accessible name 里，不能只体现在
  // colorToken（渲染层视觉样式）上。ai_synthesis 节点不归属单本书，没有编号。
  const bookIndexNote =
    node.displayIndex !== null ? t("knowledge:nodeCard.bookIndexNote", { index: node.displayIndex }) : "";

  // accessible name 用**整条插值模板**，不是拼接翻译片段——中英文的语序和标点不同，
  // join("。") 只是把硬编码从中文换成了中文标点。AI 标记不创建独立 tab stop。见规格 §5.1。
  const accessibleName = t(
    node.bookTitle === null
      ? "knowledge:nodeCard.accessibleNameSynthesis"
      : "knowledge:nodeCard.accessibleName",
    {
      title: node.title,
      titleSourceNote: aiNamed ? t("knowledge:nodeCard.aiNamed") : "",
      nodeType: t(`knowledge:nodeType.${node.type}`),
      provenance: provenanceLabel,
      book: node.bookTitle ?? "",
      bookIndexNote,
    },
  );

  return (
    <button
      type="button"
      className={`knowledge-node${node.dimmed ? " knowledge-node--dimmed" : ""}`}
      aria-label={accessibleName}
      data-dimmed={node.dimmed ?? false}
      onClick={onOpen ? () => onOpen(node.id) : undefined}
    >
      <span data-testid="node-provenance" className="node-provenance">
        {provenanceLabel}
      </span>
      {node.displayIndex !== null ? (
        <span data-testid="node-book-index" className="node-book-index">
          {t("knowledge:nodeCard.bookIndexLabel", { index: node.displayIndex })}
        </span>
      ) : null}
      <span data-testid="node-title" className="node-title">
        {node.title}
      </span>
      {aiNamed ? (
        <span className="ai-mark" aria-hidden="true">
          {t("knowledge:mark.aiNamed")}
        </span>
      ) : null}
      <span className="node-summary">{node.summary}</span>
    </button>
  );
}
