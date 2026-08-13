import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { ViewGuideEvidenceModel } from "./view-guide-model.js";

type Statement = ViewGuideEvidenceModel["conditions"][number];

function Statements({ statements }: { readonly statements: readonly Statement[] }) {
  return <ul>{statements.map((statement) => <li key={statement.text}><p>{statement.text}</p><ul className="guided-source-list">{statement.sources.map((source) => <li key={source.key}><Link to={source.href}><span className="guided-source-meta">{source.bookTitle} · {source.chapterLabel}</span></Link></li>)}</ul></li>)}</ul>;
}

export function GuidedCaveats({ conditions, limitations }: { readonly conditions: ViewGuideEvidenceModel["conditions"]; readonly limitations: ViewGuideEvidenceModel["limitations"] }) {
  const { t } = useTranslation();
  return <section className="guided-caveats" aria-label={t("common:guided.conditions")}>
    <section><h2 className="guided-section-title">{t("common:guided.conditions")}</h2><Statements statements={conditions} /></section>
    <section><h2 className="guided-section-title">{t("common:guided.limitations")}</h2><Statements statements={limitations} /></section>
  </section>;
}
