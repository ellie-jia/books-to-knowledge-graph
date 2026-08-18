import type { KnowledgeNode, SourceSpan } from "@bkg/schema";
import { type SyntheticEvent, useEffect, useState } from "react";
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

export type NodeDetailsPlacement = "rail" | "bottom-sheet";
export type NodeDetailsDisclosure = "sources" | "relations" | "views";
export type NodeDetailsSequence = {
  readonly previous: readonly KnowledgeNode[];
  readonly current: KnowledgeNode;
  readonly next: readonly KnowledgeNode[];
};
export type NodeDetailsOpenContext = {
  readonly initialDisclosure?: NodeDetailsDisclosure;
  /** Authored node ids in their canonical reading order, supplied by the entry surface. */
  readonly sequence?: readonly string[];
};
export type NodeDetailsOpenHandler = (nodeId: string, context?: NodeDetailsOpenContext) => void;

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
  /** Explicit for callers that already own responsive state; otherwise follows the 48rem contract. */
  readonly placement?: NodeDetailsPlacement;
  readonly initialDisclosure?: NodeDetailsDisclosure;
  readonly sequence?: NodeDetailsSequence;
};

function RelationOtherNodeLink({
  relation,
  routeKey,
  onOpenNode,
}: {
  readonly relation: RelationView;
  readonly routeKey: string;
  readonly onOpenNode: (nodeId: string) => void;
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
  return <span className="relation-other-node-text">{relation.otherNode.title}</span>;
}

function Sequence({ sequence, onOpenNode }: { readonly sequence: NodeDetailsSequence; readonly onOpenNode: (nodeId: string) => void }) {
  const { t } = useTranslation();
  // 调用方传的是整个主题的前驱与后继（BookMapPage 用 slice 切出全部），但这一节回答的是
  // 「在书里的位置」——只有紧邻的一前一后属于位置，其余是主题清单，左栏的主题脉络已经有了。
  // 全渲染会在 30rem 的 rail 里堆出一面按钮墙（实测 9 节点主题 = 8 个按钮、220px）。
  const previous = sequence.previous[sequence.previous.length - 1];
  const next = sequence.next[0];
  const total = sequence.previous.length + 1 + sequence.next.length;

  return (
    <section className="node-details-sequence node-details-section" aria-labelledby="node-details-sequence-heading">
      <h3 id="node-details-sequence-heading">{t("common:panorama.sequenceHeading")}</h3>
      <p className="node-details-sequence-position">
        {t("common:panorama.sequencePosition", { current: sequence.previous.length + 1, total })}
      </p>
      <div className="node-details-sequence-flow">
        {previous ? <button type="button" onClick={() => onOpenNode(previous.id)}>{t("common:panorama.previousNode", { title: previous.title })}</button> : null}
        <strong>{sequence.current.title}</strong>
        {next ? <button type="button" onClick={() => onOpenNode(next.id)}>{t("common:panorama.nextNode", { title: next.title })}</button> : null}
      </div>
    </section>
  );
}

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
  placement,
  initialDisclosure = "sources",
  sequence,
}: NodeDetailsProps) {
  const { t } = useTranslation();
  const isDesktop = useMediaQuery("(min-width: 48rem)");
  const resolvedPlacement = placement ?? (isDesktop ? "rail" : "bottom-sheet");
  /**
   * 每一节各自开合，不是互斥手风琴。此前是单值状态，有两个后果：
   * 想同时看"关系"和"来源"做不到；而且打开 B 会让 A 被程序性关闭，A 的 onToggle
   * 又以 open=false 回调，把刚设好的 B 一起清掉——表现就是"必须点两次"。
   */
  const [openDisclosures, setOpenDisclosures] = useState<ReadonlySet<NodeDetailsDisclosure>>(
    () => new Set([initialDisclosure]),
  );
  const [expandedRelations, setExpandedRelations] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => setOpenDisclosures(new Set([initialDisclosure])), [initialDisclosure]);

  function handleDisclosureToggle(section: NodeDetailsDisclosure, event: SyntheticEvent<HTMLDetailsElement>): void {
    const open = event.currentTarget.open;
    setOpenDisclosures((current) => {
      if (current.has(section) === open) return current;
      const next = new Set(current);
      if (open) next.add(section);
      else next.delete(section);
      return next;
    });
  }

  function toggleRelation(edgeId: string): void {
    setExpandedRelations((current) => {
      const next = new Set(current);
      if (next.has(edgeId)) next.delete(edgeId);
      else next.add(edgeId);
      return next;
    });
  }

  return (
    <Overlay
      placement={resolvedPlacement}
      open
      labelledBy="node-details-heading"
      onClose={onClose}
      restoreFocusTo={restoreFocusTo}
      hideCloseButton
    >
      <div className="node-details-content">
        <button type="button" className="node-details-back" onClick={onClose}>← {t("common:overlay.back")}</button>
        <p className="node-details-kicker">{t("common:nodeDetails.knowledgePointLabel")}</p>
        <h2 id="node-details-heading" data-testid="node-details-title">{node.title}</h2>
        <p className="node-details-meta">
          <span>{t(`knowledge:nodeType.${node.type}`)}</span>
          <span>{t(PROVENANCE_KEYS[node.provenance])}</span>
          {bookTitle !== null ? <span>{bookTitle}</span> : null}
        </p>
        <p className="node-details-summary" data-testid="node-details-summary">{node.summary}</p>
        <p className="node-details-title-source">
          {node.titleSource === "curated_label" ? t("knowledge:nodeCard.aiNamed") : t("knowledge:nodeCard.titleSourceAuthorTerm")}
        </p>
        <p className="node-details-summary-disclaimer">{t("knowledge:nodeCard.summaryDisclaimer")}</p>

        {sequence ? <Sequence sequence={sequence} onOpenNode={onOpenNode} /> : null}

        <details
          className="node-details-disclosure node-details-section"
          data-testid="node-details-disclosure-relations"
          open={openDisclosures.has("relations")}
          onToggle={(event) => handleDisclosureToggle("relations", event)}
        >
          <summary>{t("common:panorama.relatedKnowledge", { count: relations.length })}</summary>
          <div className="node-details-disclosure-body">
            {relations.length === 0 ? <p data-testid="node-details-no-relations">{t("common:nodeDetails.noRelations")}</p> : (
              <ul data-testid="node-details-relations">
                {relations.map((relation) => {
                  const expanded = expandedRelations.has(relation.edgeId);
                  return (
                    <li key={relation.edgeId} className="relation-item">
                      <p className="relation-meta">
                        <span className="relation-direction">{t(relation.direction === "outgoing" ? "common:nodeDetails.relationToward" : "common:nodeDetails.relationFrom")}</span>
                        <span className="relation-type">{relationTypeLabel(relation.type, t)}</span>
                      </p>
                      <p className="relation-other">
                        <RelationOtherNodeLink relation={relation} routeKey={routeKey} onOpenNode={onOpenNode} />
                        {relation.linkTarget.kind === "book-page" ? <span className="relation-other-book">{t("common:nodeDetails.crossBookNote")}</span> : null}
                      </p>
                      <p className="relation-explanation" data-testid={`relation-explanation-${relation.edgeId}`} data-expanded={expanded ? "true" : "false"}>{relation.explanation}</p>
                      <button type="button" className="relation-explanation-toggle" aria-expanded={expanded} onClick={() => toggleRelation(relation.edgeId)}>
                        {expanded ? t("common:themeCoverage.hideThemeSummary") : t("common:themeCoverage.viewThemeSummary")}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </details>

        <details
          className="node-details-disclosure node-details-section"
          data-testid="node-details-disclosure-sources"
          open={openDisclosures.has("sources")}
          onToggle={(event) => handleDisclosureToggle("sources", event)}
        >
          <summary>{t("common:panorama.sourcesWithCount", { count: sources.length })}</summary>
          <div className="node-details-disclosure-body">
            <ul data-testid="node-details-sources">
              {sources.map((source) => <SourceQuoteItem key={source.key} source={source} localSourceFingerprint={localSourceFingerprint} routeKey={routeKey} />)}
            </ul>
          </div>
        </details>

        {viewReferences !== undefined ? (
          <details
            className="node-details-disclosure node-details-section"
            data-testid="node-details-disclosure-views"
            open={openDisclosures.has("views")}
            onToggle={(event) => handleDisclosureToggle("views", event)}
          >
            <summary>{t("common:nodeDetails.viewReferencesHeading")} · {viewReferences.length}</summary>
            <div className="node-details-disclosure-body" data-testid="node-details-view-references">
              <span className="visually-hidden">{t("common:nodeDetails.viewReferencesHeading")}</span>
              {viewReferences.length === 0 ? <p data-testid="node-details-no-view-references">{t("common:nodeDetails.noViewReferences")}</p> : (
                <ul>
                  {viewReferences.map((reference) => <li key={reference.key}><Link to={reference.href}>{reference.title}</Link><span>{t(`common:nodeDetails.viewReferenceCategory.${reference.category}`)}</span></li>)}
                </ul>
              )}
            </div>
          </details>
        ) : null}
      </div>
    </Overlay>
  );
}
