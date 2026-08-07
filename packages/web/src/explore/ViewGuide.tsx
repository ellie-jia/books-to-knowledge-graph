import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ViewGuideEvidenceModel } from "./view-guide-model.js";

export type ViewGuideProps = {
  readonly model: ViewGuideEvidenceModel;
  readonly activeStepKey: string | null;
  readonly onSelectStep: (key: string | null) => void;
  readonly onOpenNode: (id: string) => void;
};

export function ViewGuide({ model, activeStepKey, onSelectStep, onOpenNode }: ViewGuideProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="view-guide" aria-label={t("common:viewGuide.label")}>
      <p className="view-guide-eyebrow">{t("common:viewGuide.eyebrow")}</p>
      <p className="view-guide-summary">{model.summary}</p>
      <p className="view-guide-conclusion">{model.conclusion}</p>
      <button
        type="button"
        className="view-guide-disclosure"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        {expanded ? t("common:viewGuide.collapse") : t("common:viewGuide.expand")}
      </button>
      {expanded ? (
        <div className="view-guide-details">
          <ol className="view-guide-steps">
            {model.steps.map((step) => {
              const active = activeStepKey === step.key;
              return (
                <li key={step.key} className={active ? "is-active" : undefined}>
                  <button
                    type="button"
                    aria-pressed={active}
                    className="view-guide-step-button"
                    onClick={() => onSelectStep(active ? null : step.key)}
                  >
                    <span>{step.title}</span>
                    <small>{step.explanation}</small>
                  </button>
                  <p>{step.why}</p>
                  <ul>{step.how.map((action) => <li key={action}>{action}</li>)}</ul>
                  <div className="view-guide-evidence">
                    {step.nodes.map((node) => (
                      <button type="button" key={node.id} onClick={() => onOpenNode(node.id)}>{node.title}</button>
                    ))}
                    <span>{step.sources.map((source) => `${source.bookTitle} · ${source.chapterLabel}`).join("；")}</span>
                  </div>
                </li>
              );
            })}
          </ol>
          <GuideStatements title={t("common:viewGuide.conditions")} statements={model.conditions} />
          <GuideStatements title={t("common:viewGuide.limitations")} statements={model.limitations} />
        </div>
      ) : null}
    </section>
  );
}

function GuideStatements({
  title,
  statements,
}: {
  readonly title: string;
  readonly statements: ViewGuideEvidenceModel["conditions"];
}) {
  return (
    <section className="view-guide-statements">
      <h3>{title}</h3>
      <ul>{statements.map((statement) => <li key={statement.text}>{statement.text}</li>)}</ul>
    </section>
  );
}
