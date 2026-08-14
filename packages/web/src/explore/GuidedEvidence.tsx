import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { GuidedSourceRef } from "./view-guide-model.js";

export type GuidedEvidenceBodyProps = {
  readonly why: string;
  readonly how?: readonly string[];
  readonly sources: readonly GuidedSourceRef[];
};

function Sources({ sources }: { readonly sources: readonly GuidedSourceRef[] }) {
  return <ul className="guided-source-list">{sources.map((source) => <li key={source.key}><Link to={source.href}>{source.bookTitle} · {source.chapterLabel}</Link></li>)}</ul>;
}

export function GuidedEvidenceBody({ why, how, sources }: GuidedEvidenceBodyProps) {
  const { t } = useTranslation();
  return <dl className="guided-evidence-body">
    <div><dt>{t("common:guided.whyLabel")}</dt><dd>{why}</dd></div>
    {how ? <div><dt>{t("common:guided.howLabel")}</dt><dd><ul>{how.map((item) => <li key={item}>{item}</li>)}</ul></dd></div> : null}
    <div><dt>{t("common:guided.sourcesLabel")}</dt><dd><Sources sources={sources} /></dd></div>
  </dl>;
}

export function GuidedEvidenceDisclosure(props: GuidedEvidenceBodyProps & { readonly label: string }) {
  const { label, ...body } = props;
  return <details className="guided-evidence"><summary>{label}</summary><GuidedEvidenceBody {...body} /></details>;
}
