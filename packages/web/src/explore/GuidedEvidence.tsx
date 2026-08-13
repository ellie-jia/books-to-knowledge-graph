import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { GuidedNodeRef, GuidedSourceRef } from "./view-guide-model.js";

export type GuidedEvidenceBodyProps = {
  readonly why: string;
  readonly how?: readonly string[];
  readonly nodes: readonly GuidedNodeRef[];
  readonly sources: readonly GuidedSourceRef[];
  readonly onOpenNode?: (nodeId: string) => void;
};

function Sources({ sources }: { readonly sources: readonly GuidedSourceRef[] }) {
  return <ul className="guided-source-list">{sources.map((source) => <li key={source.key}><Link to={source.href}><span className="guided-source-meta">{source.bookTitle} · {source.chapterLabel}</span><q>{source.quote}</q></Link></li>)}</ul>;
}

export function GuidedEvidenceBody({ why, how, nodes, sources, onOpenNode }: GuidedEvidenceBodyProps) {
  const { t } = useTranslation();
  return <div className="guided-evidence-body">
    <section><h4>{t("common:guided.whyLabel")}</h4><p className="guided-reading-prose">{why}</p></section>
    {how ? <section><h4>{t("common:guided.howLabel")}</h4><ul>{how.map((item) => <li key={item}>{item}</li>)}</ul></section> : null}
    <section><h4>{t("common:guided.nodeLabel")}</h4><ul className="guided-evidence-nodes">{nodes.map((node) => <li key={node.id}><button type="button" onClick={() => onOpenNode?.(node.id)} disabled={!onOpenNode}><span className="guided-source-meta">{node.book?.title ?? ""}</span>{node.title}</button></li>)}</ul><h4>{t("common:guided.sourcesLabel")}</h4><Sources sources={sources} /></section>
  </div>;
}

export function GuidedEvidenceDisclosure(props: GuidedEvidenceBodyProps & { readonly label: string }) {
  const { label, ...body } = props;
  return <details className="guided-evidence"><summary>{label}</summary><GuidedEvidenceBody {...body} /></details>;
}
