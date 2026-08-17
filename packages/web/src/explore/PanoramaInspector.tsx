import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { relationTypeLabel } from "../i18n/relation-label.js";
import { SourceQuoteItem } from "../components/SourceQuoteItem.js";
import type { PanoramaInspectorModel, PanoramaInspectorNode } from "./panorama-inspector-model.js";

function ViewLinks({ model }: { readonly model: Extract<PanoramaInspectorModel, { readonly viewReferences: readonly unknown[] }> }) {
  const { t } = useTranslation();
  if (model.viewReferences.length === 0) return null;
  return <section className="panorama-inspector-links" data-testid="node-details-view-references" aria-labelledby="panorama-inspector-links-heading">
    <p className="panorama-kicker" id="panorama-inspector-links-heading">{t("common:panorama.viewLinksHeading", { count: model.viewReferences.length })}</p>
    <ul>{model.viewReferences.map((reference) => <li key={reference.key}><Link to={reference.href}>{t("common:panorama.viewLinkLabel", { category: t(`common:nodeDetails.viewReferenceCategory.${reference.category}`), title: reference.title })}</Link></li>)}</ul>
  </section>;
}

function NodeInspector({ model, routeKey, onOpenNode, onBackToTheme }: { readonly model: PanoramaInspectorNode; readonly routeKey: string; readonly onOpenNode: (nodeId: string) => void; readonly onBackToTheme: () => void }) {
  const { t } = useTranslation();
  return <>
    <button type="button" className="panorama-detail-back" onClick={onBackToTheme}>← {t("common:panorama.backToNamedTheme", { theme: model.theme?.title ?? t("common:panorama.unknownTheme") })}</button>
    <p className="panorama-kicker">{t("common:panorama.knowledgePoint")}</p>
    <h2 id="panorama-inspector-heading">{model.node.title}</h2>
    <p className="panorama-inspector-meta"><span>{t(`knowledge:nodeType.${model.node.type}`)}</span>{model.bookTitle ? <span>{model.bookTitle}</span> : null}{model.theme ? <span>{model.theme.title}</span> : null}</p>
    <p className="panorama-inspector-summary">{model.node.summary}</p>
    <section className="panorama-detail-section panorama-inspector-sequence" aria-labelledby="panorama-inspector-sequence-heading">
      <h3 id="panorama-inspector-sequence-heading">{t("common:panorama.sequenceHeading")}</h3>
      <div className="panorama-detail-flow">
        {model.previousNodes.length ? model.previousNodes.map((node) => <div className="panorama-detail-flow-row" key={node.id}><span aria-hidden="true">↑</span><button type="button" onClick={() => onOpenNode(node.id)}>{node.title}</button></div>) : <div className="panorama-detail-flow-row"><span aria-hidden="true">↑</span><em>—</em></div>}
        <div className="panorama-detail-flow-row"><span aria-hidden="true">{t("common:panorama.currentNodeMark")}</span><strong>{model.node.title}</strong></div>
        {model.nextNodes.length ? model.nextNodes.map((node) => <div className="panorama-detail-flow-row" key={node.id}><span aria-hidden="true">↓</span><button type="button" onClick={() => onOpenNode(node.id)}>{node.title}</button></div>) : <div className="panorama-detail-flow-row"><span aria-hidden="true">↓</span><em>—</em></div>}
      </div>
    </section>
    <section className="panorama-detail-section panorama-inspector-relations" data-testid="panorama-inspector-relations" aria-labelledby="panorama-inspector-relations-heading"><h3 id="panorama-inspector-relations-heading">{t("common:panorama.relatedKnowledge", { count: model.relations.length })}</h3>{model.relations.length === 0 ? <p className="panorama-inspector-empty-copy">{t("common:nodeDetails.noRelations")}</p> : <ul>{model.relations.map((relation) => <li key={relation.edgeId}><strong>{relationTypeLabel(relation.type, t)}</strong><button type="button" aria-label={relation.otherNode.title} onClick={() => onOpenNode(relation.otherNode.id)}>{relation.direction === "outgoing" ? "→" : "←"} {relation.otherNode.title}</button><p>{relation.explanation}</p></li>)}</ul>}</section>
    <section className="panorama-detail-section panorama-inspector-sources" aria-labelledby="panorama-inspector-sources-heading"><h3 id="panorama-inspector-sources-heading">{t("common:panorama.sourcesWithCount", { count: model.sources.length })}</h3><ul>{model.sources.map((source) => <SourceQuoteItem key={source.key} source={source} localSourceFingerprint={model.localSourceFingerprint} routeKey={routeKey} variant="panorama" />)}</ul></section>
    <ViewLinks model={model} />
  </>;
}

export function PanoramaInspector({ model, routeKey, onOpenNode, onBackToTheme, onOpenRelation, onClearRelation }: {
  readonly model: PanoramaInspectorModel;
  readonly routeKey: string;
  readonly onOpenNode: (nodeId: string) => void;
  readonly onBackToTheme: () => void;
  readonly onOpenRelation?: (edgeId: string, bookKeys: readonly [string, string]) => void;
  readonly onClearRelation?: () => void;
}) {
  const { t } = useTranslation();
  return <aside className="panorama-inspector" aria-labelledby="panorama-inspector-heading" data-testid="panorama-inspector">
    {model.kind === "empty" ? <div className="panorama-inspector-empty"><h2 id="panorama-inspector-heading">{t("common:panorama.inspectorEmptyTitle")}</h2><p>{t("common:panorama.inspectorEmptyDescription")}</p></div> : null}
    {model.kind === "theme" ? <section data-testid="panorama-theme-details">
      <p className="panorama-kicker">{t("common:panorama.themeEyebrow", { bookTitle: model.theme.bookTitle })}</p>
      <h2 id="panorama-inspector-heading">{model.theme.title}</h2>
      <p className="panorama-inspector-summary">{model.theme.summary}</p>
      <p className="panorama-kicker panorama-inspector-node-count">{t("common:panorama.nodeCount", { count: model.nodes.length })}</p>
      <ul className="panorama-inspector-node-list">{model.nodes.map((node) => <li key={node.id}>
        <button type="button" aria-label={node.title} onClick={() => onOpenNode(node.id)}>
          <span className="panorama-inspector-node-title">{node.title}</span>
          <span className="panorama-inspector-node-meta">
            {t(`knowledge:nodeType.${node.type}`)}{node.sourceKeys.length > 0 ? ` · ${t("common:panorama.sourceCount", { count: node.sourceKeys.length })}` : ""}
          </span>
          <span className="panorama-inspector-node-summary">{node.summary}</span>
        </button>
      </li>)}</ul>
      <ViewLinks model={model} />
    </section> : null}
    {model.kind === "cell" || model.kind === "exact-relation" ? <section data-testid="panorama-relation-details"><p className="panorama-kicker">{t("common:panorama.crossBookRelation")}</p>{model.edges.map(({ edge, fromTitle, toTitle }) => <article className="panorama-inspector-relation" key={edge.id}><h2 id="panorama-inspector-heading">{relationTypeLabel(edge.type, t)}</h2><p><strong>{fromTitle}</strong> → <strong>{toTitle}</strong></p><p>{edge.explanation}</p>{model.kind === "cell" ? <button type="button" onClick={() => onOpenRelation?.(edge.id, model.bookKeys)} aria-label={t("common:panorama.edgeAccessibleName", { from: fromTitle, to: toTitle, relation: relationTypeLabel(edge.type, t) })}>{t("common:panorama.relationDetailsHeading")}</button> : <button type="button" onClick={onClearRelation}>{t("common:panorama.backToTheme")}</button>}</article>)}<ViewLinks model={model} /></section> : null}
    {model.kind === "node" ? <NodeInspector model={model} routeKey={routeKey} onOpenNode={onOpenNode} onBackToTheme={onBackToTheme} /> : null}
  </aside>;
}
