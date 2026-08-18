import type { KnowledgeNode, SourceSpan } from "@bkg/schema";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useMediaQuery } from "../hooks/use-media-query.js";
import { relationTypeLabel } from "../i18n/relation-label.js";
import { Overlay, type OverlayPlacement } from "./Overlay.js";
import { PROVENANCE_KEYS } from "./KnowledgeNodeCard.js";
import { SourceQuoteItem } from "./SourceQuoteItem.js";
import type { RelationView } from "./node-details-model.js";
import type { NodeViewReference } from "../explore/node-view-references.js";

export type { RelationOtherNode, RelationLinkPolicy, RelationLinkTarget, RelationView } from "./node-details-model.js";
export { buildRelations } from "./node-details-model.js";

export type NodeDetailsPlacement = "rail" | "bottom-sheet" | "inline";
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
  /** 所属主题名。有它时返回按钮点名去处，元信息行也带上这一层。 */
  readonly themeTitle?: string | null;
  /** 关系条目里另一端所属书名，用于「· 《书名》」标注。 */
  readonly bookTitleByKey?: ReadonlyMap<string, string>;
  /**
   * 关系对应的矩阵格链接。单书地图没有矩阵可跳，不传即隐藏这个入口——
   * 与其给一个跳不到位的链接，不如不给。
   */
  readonly relationMatrixHref?: (relation: RelationView) => string | null;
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
  // 调用方传的是整个主题的前驱与后继，但这一节回答的是「在书里的位置」——
  // 只有紧邻的一前一后属于位置，其余是主题清单，左栏的主题脉络已经有了。
  const previous = sequence.previous[sequence.previous.length - 1];
  const next = sequence.next[0];

  // 样张 g-knowledge-panorama.html 的 .flow：↑ 上一个 / ● 当前 / ↓ 下一个，
  // 每行都在，没有的那一端画一条「—」，位置关系一眼可读。
  function Step({ mark, labelKey, node }: {
    readonly mark: string;
    readonly labelKey: string;
    readonly node: { readonly id: string; readonly title: string } | undefined;
  }) {
    return (
      <div>
        <span className="node-details-flow-mark" aria-hidden="true">{mark}</span>
        {node
          // 视觉上只有标题（箭头在左列已经说明了方向），但可读名称仍带「上一步／下一步」——
          // 箭头是 aria-hidden，屏幕阅读器读不到方向。
          ? <button type="button" aria-label={t(labelKey, { title: node.title })} onClick={() => onOpenNode(node.id)}>{node.title}</button>
          : <span className="node-details-flow-none">{t("common:nodeDetails.flowNone")}</span>}
      </div>
    );
  }

  return (
    <section className="node-details-sequence node-details-section" aria-labelledby="node-details-sequence-heading">
      <h3 id="node-details-sequence-heading">{t("common:panorama.sequenceHeading")}</h3>
      <div className="node-details-sequence-flow">
        <Step mark={t("common:nodeDetails.flowPrevious")} labelKey="common:panorama.previousNode" node={previous} />
        <div>
          <span className="node-details-flow-mark" aria-hidden="true">{t("common:nodeDetails.flowCurrent")}</span>
          <span className="node-details-flow-here">{sequence.current.title}</span>
        </div>
        <Step mark={t("common:nodeDetails.flowNext")} labelKey="common:panorama.nextNode" node={next} />
      </div>
    </section>
  );
}


/**
 * 内联形态没有 Overlay，但键盘契约不能跟着丢：详情替换掉主题列表后焦点会落到 body，
 * 而 Escape 也不再有人接管——用户会被困在这一屏。这里补回两件事：
 * 挂载时把焦点送进返回按钮，Escape 退回上一层并恢复触发器焦点。
 * 不做焦点陷阱：它不是模态，Tab 应该能走出去。
 */
function InlineNodeDetails({ children, onClose, restoreFocusTo }: {
  readonly children: ReactNode;
  readonly onClose: () => void;
  readonly restoreFocusTo?: HTMLElement | null;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>(".node-details-back")?.focus();
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
      // 焦点恢复不在这里做：这个组件正在卸载，而 rAF 在标签页隐藏时根本不触发。
      // 由重新渲染列表的 PanoramaInspector 在渲染后接管（见 focusNodeIdOnReturn）。
      restoreFocusTo?.focus();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose, restoreFocusTo]);

  return <div ref={ref}>{children}</div>;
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
  themeTitle = null,
  bookTitleByKey,
  relationMatrixHref,
}: NodeDetailsProps) {
  const { t } = useTranslation();
  const isDesktop = useMediaQuery("(min-width: 48rem)");
  // inline 不进 Overlay，所以这里只在两种 overlay 形态之间解析。
  const resolvedPlacement: OverlayPlacement = placement === "inline" || placement === undefined
    ? (isDesktop ? "rail" : "bottom-sheet")
    : placement;
  const [expandedRelations, setExpandedRelations] = useState<ReadonlySet<string>>(new Set());
  const contentRef = useRef<HTMLDivElement>(null);

  /**
   * 各节常开，不再是 <details>。调用方仍然可以用 initialDisclosure 表达"打开时先看哪一节"，
   * 但它现在只负责把那一节滚进视野，不再决定谁开谁关——展开与否不该是互斥的。
   */
  useEffect(() => {
    const target = contentRef.current?.querySelector(`[data-testid="node-details-disclosure-${initialDisclosure}"]`);
    target?.scrollIntoView({ block: "nearest" });
  }, [initialDisclosure, node.id]);

  function toggleRelation(edgeId: string): void {
    setExpandedRelations((current) => {
      const next = new Set(current);
      if (next.has(edgeId)) next.delete(edgeId);
      else next.add(edgeId);
      return next;
    });
  }

  const body = (
      <div className="node-details-content" ref={contentRef}>
        <button type="button" className="node-details-back" onClick={onClose}>
          ← {themeTitle === null ? t("common:overlay.back") : t("common:nodeDetails.backToNamedTheme", { title: themeTitle })}
        </button>
        <p className="node-details-kicker">{t("common:nodeDetails.knowledgePointLabel")}</p>
        <h2 id="node-details-heading" data-testid="node-details-title">{node.title}</h2>
        <p className="node-details-meta">
          <span>{t(`knowledge:nodeType.${node.type}`)}</span>
          <span>{t(PROVENANCE_KEYS[node.provenance])}</span>
          {bookTitle !== null ? <span>{bookTitle}</span> : null}
          {themeTitle !== null ? <span>{themeTitle}</span> : null}
        </p>
        <p className="node-details-summary" data-testid="node-details-summary">{node.summary}</p>
        <p className="node-details-title-source">
          {node.titleSource === "curated_label" ? t("knowledge:nodeCard.aiNamed") : t("knowledge:nodeCard.titleSourceAuthorTerm")}
        </p>
        <p className="node-details-summary-disclaimer">{t("knowledge:nodeCard.summaryDisclaimer")}</p>

        {sequence ? <Sequence sequence={sequence} onOpenNode={onOpenNode} /> : null}

        <section className="node-details-section" data-testid="node-details-disclosure-relations">
          <h3>{t("common:panorama.relatedKnowledgeLabel")} <b>{relations.length}</b></h3>
          <div className="node-details-section-body">
            {relations.length === 0 ? <p data-testid="node-details-no-relations">{t("common:nodeDetails.noRelations")}</p> : (
              <ul data-testid="node-details-relations">
                {relations.map((relation) => {
                  const expanded = expandedRelations.has(relation.edgeId);
                  return (
                    <li key={relation.edgeId} className="relation-item">
                      {/* 样张 .rel：类型 + 归属（跨书标《书名》、同书标「本书内」）一行，
                          方向与标题一行，说明一段，末尾才是去处。 */}
                      <p className="relation-meta">
                        <span className="relation-type">{relationTypeLabel(relation.type, t)}</span>
                        <span className="relation-scope">
                          {relation.linkTarget.kind !== "book-page"
                            ? t("common:nodeDetails.sameBookRelation")
                            : relation.otherNode.bookKey !== null && bookTitleByKey?.get(relation.otherNode.bookKey) !== undefined
                              // 拿不到对方书名时说「跨书」，不能因为查不到就说成「本书内」。
                              ? `《${bookTitleByKey.get(relation.otherNode.bookKey)}》`
                              : t("common:nodeDetails.crossBookNote")}
                        </span>
                      </p>
                      <p className="relation-other">
                        <span className="relation-direction" aria-hidden="true">{t(relation.direction === "outgoing" ? "common:nodeDetails.relationOutgoingMark" : "common:nodeDetails.relationIncomingMark")}</span>
                        <span className="visually-hidden">{t(relation.direction === "outgoing" ? "common:nodeDetails.relationToward" : "common:nodeDetails.relationFrom")}</span>
                        <RelationOtherNodeLink relation={relation} routeKey={routeKey} onOpenNode={onOpenNode} />
                      </p>
                      <p className="relation-explanation" data-testid={`relation-explanation-${relation.edgeId}`} data-expanded={expanded ? "true" : "false"}>{relation.explanation}</p>
                      <button type="button" className="relation-explanation-toggle" aria-expanded={expanded} onClick={() => toggleRelation(relation.edgeId)}>
                        {expanded ? t("common:themeCoverage.hideThemeSummary") : t("common:themeCoverage.viewThemeSummary")}
                      </button>
                      {(() => {
                        const href = relationMatrixHref?.(relation) ?? null;
                        return href === null ? null : <Link className="relation-matrix-link" to={href}>{t("common:nodeDetails.viewInMatrix")}</Link>;
                      })()}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        <section className="node-details-section" data-testid="node-details-disclosure-sources">
          <h3>{t("common:panorama.sourcesSectionLabel")} <b>{sources.length}</b></h3>
          <div className="node-details-section-body">
            <ul data-testid="node-details-sources">
              {sources.map((source) => <SourceQuoteItem key={source.key} source={source} localSourceFingerprint={localSourceFingerprint} routeKey={routeKey} />)}
            </ul>
          </div>
        </section>

        {viewReferences !== undefined ? (
          <section className="node-details-section" data-testid="node-details-disclosure-views">
            <h3>{t("common:nodeDetails.viewReferencesHeading")} <b>{viewReferences.length}</b></h3>
            <div className="node-details-section-body" data-testid="node-details-view-references">
              <span className="visually-hidden">{t("common:nodeDetails.viewReferencesHeading")}</span>
              {viewReferences.length === 0 ? <p data-testid="node-details-no-view-references">{t("common:nodeDetails.noViewReferences")}</p> : (
                <ul>
                  {viewReferences.map((reference) => <li key={reference.key}><Link to={reference.href}>{reference.title}</Link><span>{t(`common:nodeDetails.viewReferenceCategory.${reference.category}`)}</span></li>)}
                </ul>
              )}
            </div>
          </section>
        ) : null}
      </div>
  );

  // 全景页把它直接放进右侧面板（样张的形态）；单书地图仍然需要 Overlay 的
  // 焦点陷阱／Escape／焦点恢复。主体与容器分开，由调用方决定套哪个壳。
  if (placement === "inline") return <InlineNodeDetails onClose={onClose} restoreFocusTo={restoreFocusTo}>{body}</InlineNodeDetails>;

  return (
    <Overlay
      placement={resolvedPlacement}
      open
      labelledBy="node-details-heading"
      onClose={onClose}
      restoreFocusTo={restoreFocusTo}
      hideCloseButton
    >
      <div className="node-details-content" ref={contentRef}>
        <button type="button" className="node-details-back" onClick={onClose}>
          ← {themeTitle === null ? t("common:overlay.back") : t("common:nodeDetails.backToNamedTheme", { title: themeTitle })}
        </button>
        <p className="node-details-kicker">{t("common:nodeDetails.knowledgePointLabel")}</p>
        <h2 id="node-details-heading" data-testid="node-details-title">{node.title}</h2>
        <p className="node-details-meta">
          <span>{t(`knowledge:nodeType.${node.type}`)}</span>
          <span>{t(PROVENANCE_KEYS[node.provenance])}</span>
          {bookTitle !== null ? <span>{bookTitle}</span> : null}
          {themeTitle !== null ? <span>{themeTitle}</span> : null}
        </p>
        <p className="node-details-summary" data-testid="node-details-summary">{node.summary}</p>
        <p className="node-details-title-source">
          {node.titleSource === "curated_label" ? t("knowledge:nodeCard.aiNamed") : t("knowledge:nodeCard.titleSourceAuthorTerm")}
        </p>
        <p className="node-details-summary-disclaimer">{t("knowledge:nodeCard.summaryDisclaimer")}</p>

        {sequence ? <Sequence sequence={sequence} onOpenNode={onOpenNode} /> : null}

        <section className="node-details-section" data-testid="node-details-disclosure-relations">
          <h3>{t("common:panorama.relatedKnowledgeLabel")} <b>{relations.length}</b></h3>
          <div className="node-details-section-body">
            {relations.length === 0 ? <p data-testid="node-details-no-relations">{t("common:nodeDetails.noRelations")}</p> : (
              <ul data-testid="node-details-relations">
                {relations.map((relation) => {
                  const expanded = expandedRelations.has(relation.edgeId);
                  return (
                    <li key={relation.edgeId} className="relation-item">
                      {/* 样张 .rel：类型 + 归属（跨书标《书名》、同书标「本书内」）一行，
                          方向与标题一行，说明一段，末尾才是去处。 */}
                      <p className="relation-meta">
                        <span className="relation-type">{relationTypeLabel(relation.type, t)}</span>
                        <span className="relation-scope">
                          {relation.linkTarget.kind !== "book-page"
                            ? t("common:nodeDetails.sameBookRelation")
                            : relation.otherNode.bookKey !== null && bookTitleByKey?.get(relation.otherNode.bookKey) !== undefined
                              // 拿不到对方书名时说「跨书」，不能因为查不到就说成「本书内」。
                              ? `《${bookTitleByKey.get(relation.otherNode.bookKey)}》`
                              : t("common:nodeDetails.crossBookNote")}
                        </span>
                      </p>
                      <p className="relation-other">
                        <span className="relation-direction" aria-hidden="true">{t(relation.direction === "outgoing" ? "common:nodeDetails.relationOutgoingMark" : "common:nodeDetails.relationIncomingMark")}</span>
                        <span className="visually-hidden">{t(relation.direction === "outgoing" ? "common:nodeDetails.relationToward" : "common:nodeDetails.relationFrom")}</span>
                        <RelationOtherNodeLink relation={relation} routeKey={routeKey} onOpenNode={onOpenNode} />
                      </p>
                      <p className="relation-explanation" data-testid={`relation-explanation-${relation.edgeId}`} data-expanded={expanded ? "true" : "false"}>{relation.explanation}</p>
                      <button type="button" className="relation-explanation-toggle" aria-expanded={expanded} onClick={() => toggleRelation(relation.edgeId)}>
                        {expanded ? t("common:themeCoverage.hideThemeSummary") : t("common:themeCoverage.viewThemeSummary")}
                      </button>
                      {(() => {
                        const href = relationMatrixHref?.(relation) ?? null;
                        return href === null ? null : <Link className="relation-matrix-link" to={href}>{t("common:nodeDetails.viewInMatrix")}</Link>;
                      })()}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        <section className="node-details-section" data-testid="node-details-disclosure-sources">
          <h3>{t("common:panorama.sourcesSectionLabel")} <b>{sources.length}</b></h3>
          <div className="node-details-section-body">
            <ul data-testid="node-details-sources">
              {sources.map((source) => <SourceQuoteItem key={source.key} source={source} localSourceFingerprint={localSourceFingerprint} routeKey={routeKey} />)}
            </ul>
          </div>
        </section>

        {viewReferences !== undefined ? (
          <section className="node-details-section" data-testid="node-details-disclosure-views">
            <h3>{t("common:nodeDetails.viewReferencesHeading")} <b>{viewReferences.length}</b></h3>
            <div className="node-details-section-body" data-testid="node-details-view-references">
              <span className="visually-hidden">{t("common:nodeDetails.viewReferencesHeading")}</span>
              {viewReferences.length === 0 ? <p data-testid="node-details-no-view-references">{t("common:nodeDetails.noViewReferences")}</p> : (
                <ul>
                  {viewReferences.map((reference) => <li key={reference.key}><Link to={reference.href}>{reference.title}</Link><span>{t(`common:nodeDetails.viewReferenceCategory.${reference.category}`)}</span></li>)}
                </ul>
              )}
            </div>
          </section>
        ) : null}
      </div>
    </Overlay>
  );
}

