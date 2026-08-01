import type { KnowledgeEdgeType, KnowledgeNode, SourceSpan } from "@bkg/schema";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useMediaQuery } from "../hooks/use-media-query.js";
import { RELATION_TYPE_KEYS, STRUCTURAL_RELATION_KEYS } from "../i18n/relation-keys.js";
import { Overlay } from "./Overlay.js";
import { PROVENANCE_KEYS } from "./KnowledgeNodeCard.js";
import { SourceQuoteItem } from "./SourceQuoteItem.js";

export type RelationOtherNode = {
  readonly id: string;
  readonly title: string;
  readonly bookKey: string | null;
};

export type RelationView = {
  readonly edgeId: string;
  readonly type: KnowledgeEdgeType;
  /** outgoing：本节点是 edge.from；incoming：本节点是 edge.to。 */
  readonly direction: "outgoing" | "incoming";
  readonly explanation: string;
  readonly otherNode: RelationOtherNode;
  readonly sameBook: boolean;
};

export type NodeDetailsProps = {
  readonly node: KnowledgeNode;
  readonly bookTitle: string | null;
  readonly relations: readonly RelationView[];
  readonly sources: readonly SourceSpan[];
  readonly localSourceFingerprint: string;
  readonly routeKey: string;
  readonly onClose: () => void;
  readonly onOpenNode: (nodeId: string) => void;
  readonly restoreFocusTo?: HTMLElement | null;
};

/**
 * 16 个 KnowledgeEdgeType 都可能出现在书内关系里（规格 §6.10 行 662-667）：14 个语义关系用
 * RELATION_TYPE_KEYS，followed_by/branches_to 两个结构关系用独立的 structure.* 文案，
 * 不套用"互补搭配"一类语义标签。
 */
function relationTypeLabel(type: KnowledgeEdgeType, t: (key: string) => string): string {
  if (type in RELATION_TYPE_KEYS) {
    const key = RELATION_TYPE_KEYS[type as keyof typeof RELATION_TYPE_KEYS];
    return t(`relations:${key.replace("relations.", "")}`);
  }
  const key = STRUCTURAL_RELATION_KEYS[type as keyof typeof STRUCTURAL_RELATION_KEYS];
  return t(`relations:${key.replace("relations.", "")}`);
}

function RelationOtherNodeLink({
  relation,
  routeKey,
  onOpenNode,
}: {
  relation: RelationView;
  routeKey: string;
  onOpenNode: (nodeId: string) => void;
}) {
  if (relation.sameBook) {
    return (
      <button type="button" className="relation-other-node-link" onClick={() => onOpenNode(relation.otherNode.id)}>
        {relation.otherNode.title}
      </button>
    );
  }
  if (relation.otherNode.bookKey !== null) {
    return (
      <Link
        className="relation-other-node-link"
        to={`/collections/${routeKey}/books/${encodeURIComponent(relation.otherNode.bookKey)}?node=${encodeURIComponent(relation.otherNode.id)}`}
      >
        {relation.otherNode.title}
      </Link>
    );
  }
  // ai_synthesis 节点没有归属的单书页面，无法跳转，只能作为文字展示。
  return <span className="relation-other-node-text">{relation.otherNode.title}</span>;
}

/**
 * 同一份内容同时用于桌面 side drawer 和移动 bottom sheet，placement 由视口宽度实时决定
 * （规格 §6.7）。URL 的 push/replace 合同由调用方（BookMapPage）通过 onOpenNode/onClose
 * 管理，本组件只负责渲染和发出交互意图。
 */
export function NodeDetails({
  node,
  bookTitle,
  relations,
  sources,
  localSourceFingerprint,
  routeKey,
  onClose,
  onOpenNode,
  restoreFocusTo = null,
}: NodeDetailsProps) {
  const { t } = useTranslation();
  const isDesktop = useMediaQuery("(min-width: 48rem)");

  return (
    <Overlay
      placement={isDesktop ? "side" : "bottom-sheet"}
      open
      labelledBy="node-details-heading"
      onClose={onClose}
      restoreFocusTo={restoreFocusTo}
    >
      <h2 id="node-details-heading" data-testid="node-details-title">
        {node.title}
      </h2>
      <p className="node-details-meta">
        <span>{t(`knowledge:nodeType.${node.type}`)}</span>
        <span>{t(PROVENANCE_KEYS[node.provenance])}</span>
        {bookTitle !== null ? <span>{bookTitle}</span> : null}
      </p>
      <p className="node-details-title-source">
        {node.titleSource === "curated_label" ? t("knowledge:nodeCard.aiNamed") : t("knowledge:nodeCard.titleSourceAuthorTerm")}
      </p>
      <p className="node-details-summary" data-testid="node-details-summary">
        {node.summary}
      </p>
      <p className="node-details-summary-disclaimer">{t("knowledge:nodeCard.summaryDisclaimer")}</p>

      <section aria-labelledby="node-details-relations-heading">
        <h3 id="node-details-relations-heading">{t("common:nodeDetails.relationsHeading")}</h3>
        {relations.length === 0 ? (
          <p data-testid="node-details-no-relations">{t("common:nodeDetails.noRelations")}</p>
        ) : (
          <ul data-testid="node-details-relations">
            {relations.map((relation) => (
              <li key={relation.edgeId} className="relation-item">
                <p className="relation-meta">
                  <span className="relation-direction">
                    {t(
                      relation.direction === "outgoing"
                        ? "common:nodeDetails.relationToward"
                        : "common:nodeDetails.relationFrom",
                    )}
                  </span>
                  <span className="relation-type">{relationTypeLabel(relation.type, t)}</span>
                </p>
                <p className="relation-other">
                  <RelationOtherNodeLink relation={relation} routeKey={routeKey} onOpenNode={onOpenNode} />
                  {!relation.sameBook && relation.otherNode.bookKey !== null ? (
                    <span className="relation-other-book">{t("common:nodeDetails.crossBookNote")}</span>
                  ) : null}
                </p>
                <p className="relation-explanation">{relation.explanation}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="node-details-sources-heading">
        <h3 id="node-details-sources-heading">{t("common:nodeDetails.sourcesHeading")}</h3>
        <ul data-testid="node-details-sources">
          {sources.map((source) => (
            <SourceQuoteItem
              key={source.key}
              source={source}
              localSourceFingerprint={localSourceFingerprint}
              routeKey={routeKey}
            />
          ))}
        </ul>
      </section>
    </Overlay>
  );
}
