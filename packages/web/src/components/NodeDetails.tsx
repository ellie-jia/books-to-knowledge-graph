import type { KnowledgeNode, SourceSpan } from "@bkg/schema";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useMediaQuery } from "../hooks/use-media-query.js";
import { relationTypeLabel } from "../i18n/relation-label.js";
import { Overlay } from "./Overlay.js";
import { PROVENANCE_KEYS } from "./KnowledgeNodeCard.js";
import { SourceQuoteItem } from "./SourceQuoteItem.js";
import type { RelationView } from "./node-details-model.js";
import type { NodeViewReference } from "../explore/node-view-references.js";

export type { RelationOtherNode, RelationLinkPolicy, RelationLinkTarget, RelationView } from "./node-details-model.js";
export { buildRelations } from "./node-details-model.js";

export type NodeDetailsProps = {
  readonly node: KnowledgeNode;
  readonly bookTitle: string | null;
  readonly relations: readonly RelationView[];
  readonly sources: readonly SourceSpan[];
  /** `null` for ai_synthesis nodes: no book, so no local source to probe or link to (§7.3). */
  readonly localSourceFingerprint: string | null;
  readonly routeKey: string;
  readonly onClose: () => void;
  readonly onOpenNode: (nodeId: string) => void;
  readonly restoreFocusTo?: HTMLElement | null;
  readonly viewReferences?: readonly NodeViewReference[];
};

function RelationOtherNodeLink({
  relation,
  routeKey,
  onOpenNode,
}: {
  relation: RelationView;
  routeKey: string;
  onOpenNode: (nodeId: string) => void;
}) {
  if (relation.linkTarget.kind === "same-page") {
    return (
      <button type="button" className="relation-other-node-link" onClick={() => onOpenNode(relation.otherNode.id)}>
        {relation.otherNode.title}
      </button>
    );
  }
  if (relation.linkTarget.kind === "book-page") {
    return (
      <Link
        className="relation-other-node-link"
        to={`/collections/${routeKey}/books/${encodeURIComponent(relation.linkTarget.bookKey)}?node=${encodeURIComponent(relation.otherNode.id)}`}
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
  viewReferences,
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
      hideCloseButton
    >
      <div className="node-details-content">
        <button type="button" className="node-details-back" onClick={onClose}>← {t("common:overlay.back")}</button>
        <p className="node-details-kicker">{t("common:nodeDetails.knowledgePointLabel")}</p>
        <h2 id="node-details-heading" data-testid="node-details-title">
          {node.title}
        </h2>
        <p className="node-details-meta">
          <span>{t(`knowledge:nodeType.${node.type}`)}</span>
          <span>{t(PROVENANCE_KEYS[node.provenance])}</span>
          {bookTitle !== null ? <span>{bookTitle}</span> : null}
        </p>
        <p className="node-details-summary" data-testid="node-details-summary">
          {node.summary}
        </p>
        <p className="node-details-title-source">
          {node.titleSource === "curated_label" ? t("knowledge:nodeCard.aiNamed") : t("knowledge:nodeCard.titleSourceAuthorTerm")}
        </p>
        <p className="node-details-summary-disclaimer">{t("knowledge:nodeCard.summaryDisclaimer")}</p>

      <section className="node-details-section" aria-labelledby="node-details-relations-heading">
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
                  {relation.linkTarget.kind === "book-page" ? (
                    <span className="relation-other-book">{t("common:nodeDetails.crossBookNote")}</span>
                  ) : null}
                </p>
                <p className="relation-explanation">{relation.explanation}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="node-details-section" aria-labelledby="node-details-sources-heading">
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

      {viewReferences !== undefined ? (
        <section className="node-details-section" aria-labelledby="node-details-views-heading" data-testid="node-details-view-references">
          <h3 id="node-details-views-heading">{t("common:nodeDetails.viewReferencesHeading")}</h3>
          {viewReferences.length === 0 ? (
            <p data-testid="node-details-no-view-references">{t("common:nodeDetails.noViewReferences")}</p>
          ) : (
            <ul>
              {viewReferences.map((reference) => (
                <li key={reference.key}>
                  <Link to={reference.href}>{reference.title}</Link>
                  <span>{t(`common:nodeDetails.viewReferenceCategory.${reference.category}`)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
      </div>
    </Overlay>
  );
}
