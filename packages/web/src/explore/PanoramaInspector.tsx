import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { relationTypeLabel } from "../i18n/relation-label.js";
import { PROVENANCE_KEYS } from "../components/KnowledgeNodeCard.js";
import { SourceQuoteItem } from "../components/SourceQuoteItem.js";
import type { PanoramaInspectorModel, PanoramaInspectorNode } from "./panorama-inspector-model.js";

function ViewLinks({ model }: { readonly model: Extract<PanoramaInspectorModel, { readonly viewReferences: readonly unknown[] }> }) {
  const { t } = useTranslation();
  if (model.viewReferences.length === 0) return null;
  return <section className="panorama-inspector-links" data-testid="node-details-view-references" aria-labelledby="panorama-inspector-links-heading"><h3 id="panorama-inspector-links-heading">{t("common:nodeDetails.viewReferencesHeading")}</h3><ul>{model.viewReferences.map((reference) => <li key={reference.key}><Link to={reference.href}>{reference.title}</Link><span>{t(`common:nodeDetails.viewReferenceCategory.${reference.category}`)}</span></li>)}</ul></section>;
}

function NodeInspector({ model, routeKey, onOpenNode, onBackToTheme }: { readonly model: PanoramaInspectorNode; readonly routeKey: string; readonly onOpenNode: (nodeId: string) => void; readonly onBackToTheme: () => void }) {
  const { t } = useTranslation();
  return <>
    <div className="panorama-inspector-heading"><div><p className="panorama-kicker">{model.bookTitle ?? t("common:panorama.unknownTheme")}</p><h2>{model.node.title}</h2></div><button type="button" onClick={onBackToTheme}>{t("common:panorama.backToTheme")}</button></div>
    <p className="panorama-inspector-meta">{t(`knowledge:nodeType.${model.node.type}`)} · {t(PROVENANCE_KEYS[model.node.provenance])}{model.bookTitle ? ` · ${model.bookTitle}` : ""}</p>
    <p className="panorama-inspector-summary">{model.node.summary}</p>
    {model.theme ? <p className="panorama-inspector-context">{t("common:panorama.themeContext", { theme: model.theme.title })}</p> : null}
    {model.previousNodes.length || model.nextNodes.length ? <section className="panorama-inspector-sequence" aria-labelledby="panorama-inspector-sequence-heading"><h3 id="panorama-inspector-sequence-heading">{t("common:panorama.sequenceHeading")}</h3>{model.previousNodes.map((node) => <button type="button" key={node.id} onClick={() => onOpenNode(node.id)}>{t("common:panorama.previousNode", { title: node.title })}</button>)}{model.nextNodes.map((node) => <button type="button" key={node.id} onClick={() => onOpenNode(node.id)}>{t("common:panorama.nextNode", { title: node.title })}</button>)}</section> : null}
    <section className="panorama-inspector-relations" data-testid="panorama-inspector-relations" aria-labelledby="panorama-inspector-relations-heading"><h3 id="panorama-inspector-relations-heading">{t("common:nodeDetails.relationsHeading")}</h3>{model.relations.length === 0 ? <p>{t("common:nodeDetails.noRelations")}</p> : <ul>{model.relations.map((relation) => <li key={relation.edgeId}><strong>{relationTypeLabel(relation.type, t)}</strong><button type="button" onClick={() => onOpenNode(relation.otherNode.id)}>{relation.otherNode.title}</button><p>{relation.explanation}</p></li>)}</ul>}</section>
    <section className="panorama-inspector-sources" aria-labelledby="panorama-inspector-sources-heading"><h3 id="panorama-inspector-sources-heading">{t("common:nodeDetails.sourcesHeading")}</h3><ul>{model.sources.map((source) => <SourceQuoteItem key={source.key} source={source} localSourceFingerprint={model.localSourceFingerprint} routeKey={routeKey} />)}</ul></section>
    <ViewLinks model={model} />
  </>;
}

export function PanoramaInspector({ model, routeKey, onOpenNode, onBackToTheme, onClose }: {
  readonly model: PanoramaInspectorModel;
  readonly routeKey: string;
  readonly onOpenNode: (nodeId: string) => void;
  readonly onBackToTheme: () => void;
  readonly onClose?: () => void;
}) {
  const { t } = useTranslation();
  return <aside className="panorama-inspector" aria-labelledby="panorama-inspector-heading" data-testid="panorama-inspector">
    <div className="panorama-inspector-topline"><p className="panorama-kicker">{t("common:panorama.inspectorEyebrow")}</p>{onClose ? <button type="button" aria-label={t("common:overlay.close")} onClick={onClose}>×</button> : null}</div>
    {model.kind === "empty" ? <div className="panorama-inspector-empty"><h2 id="panorama-inspector-heading">{t("common:panorama.inspectorEmptyTitle")}</h2><p>{t("common:panorama.inspectorEmptyDescription")}</p></div> : null}
    {model.kind === "theme" ? <section data-testid="panorama-theme-details"><h2 id="panorama-inspector-heading">{model.theme.title}</h2><p className="panorama-kicker">{model.theme.bookTitle}</p><p className="panorama-inspector-summary">{model.theme.summary}</p><ul className="panorama-inspector-node-list">{model.nodes.map((node) => <li key={node.id}><button type="button" onClick={() => onOpenNode(node.id)}>{node.title}</button></li>)}</ul><ViewLinks model={model} /></section> : null}
    {model.kind === "relation" ? <section data-testid="panorama-relation-details"><div className="panorama-inspector-heading"><h2 id="panorama-inspector-heading">{model.rowTheme.title} × {model.columnTheme.title}</h2>{onClose ? <button type="button" aria-label={t("common:overlay.close")} onClick={onClose}>×</button> : null}</div>{model.edges.map(({ edge, fromTitle, toTitle }) => <article className="panorama-inspector-relation" key={edge.id}><strong>{relationTypeLabel(edge.type, t)}</strong><p>{edge.explanation}</p><small>{fromTitle} → {toTitle}</small></article>)}<ViewLinks model={model} /></section> : null}
    {model.kind === "node" ? <NodeInspector model={model} routeKey={routeKey} onOpenNode={onOpenNode} onBackToTheme={onBackToTheme} /> : null}
  </aside>;
}
