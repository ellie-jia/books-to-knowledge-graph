import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { relationTypeLabel } from "../i18n/relation-label.js";
import type { PanoramaInspectorModel } from "./panorama-inspector-model.js";

function ViewLinks({ model }: { readonly model: Extract<PanoramaInspectorModel, { readonly viewReferences: readonly unknown[] }> }) {
  const { t } = useTranslation();
  if (model.viewReferences.length === 0) return null;
  return <section className="panorama-inspector-links" data-testid="node-details-view-references" aria-labelledby="panorama-inspector-links-heading">
    <p className="panorama-kicker" id="panorama-inspector-links-heading">{t("common:panorama.viewLinksHeading", { count: model.viewReferences.length })}</p>
    <ul>{model.viewReferences.map((reference) => <li key={reference.key}><Link to={reference.href}>{t("common:panorama.viewLinkLabel", { category: t(`common:nodeDetails.viewReferenceCategory.${reference.category}`), title: reference.title })}</Link></li>)}</ul>
  </section>;
}

export function PanoramaInspector({ model, onOpenNode, onOpenRelation, onClearRelation }: {
  readonly model: PanoramaInspectorModel;
  readonly routeKey: string;
  readonly onOpenNode: (nodeId: string) => void;
  readonly onBackToTheme?: () => void;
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
    {model.kind === "cell" || model.kind === "exact-relation" ? <section data-testid="panorama-relation-details" aria-labelledby="panorama-inspector-heading"><p className="panorama-kicker">{t("common:panorama.crossBookRelation")}</p><h2 id="panorama-inspector-heading">{t("common:panorama.crossBookRelation")}</h2>{model.edges.map(({ edge, fromTitle, toTitle }) => <article className="panorama-inspector-relation" key={edge.id}><h3 id={`panorama-relation-heading-${edge.id}`}>{relationTypeLabel(edge.type, t)}</h3><p><strong>{fromTitle}</strong> → <strong>{toTitle}</strong></p><p>{edge.explanation}</p>{model.kind === "cell" ? <button type="button" onClick={() => onOpenRelation?.(edge.id, model.bookKeys)} aria-label={t("common:panorama.edgeAccessibleName", { from: fromTitle, to: toTitle, relation: relationTypeLabel(edge.type, t) })}>{t("common:panorama.relationDetailsHeading")}</button> : onClearRelation ? <button type="button" onClick={onClearRelation}>{t("common:panorama.backToTheme")}</button> : null}</article>)}<ViewLinks model={model} /></section> : null}
  </aside>;
}
