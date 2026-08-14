import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import type { GuidedReadingBase } from "./guided-reading-model.js";

export function GuidedReadingHeader({ model }: { readonly model: GuidedReadingBase }) {
  const { t } = useTranslation();
  const categoryLabel = t(`common:guided.category${model.category === "cross-book" ? "CrossBook" : model.category === "question" ? "Question" : "Method"}`);
  const coverageLabel = model.coverage.kind === "question"
    ? t("common:guided.nodeCount", { count: model.coverage.nodeCount })
    : model.coverage.kind === "cross-book"
      ? `${t("common:guided.coreNodeCount", { count: model.coverage.coreNodeCount })}${model.coverage.contextNodeCount > 0 ? ` · ${t("common:guided.contextCount", { count: model.coverage.contextNodeCount })}` : ""}`
      : t("common:guided.stepCount", { count: model.coverage.stepCount });
  return (
    <header className="guided-header">
      <p className="guided-header-eyebrow">{categoryLabel} · {coverageLabel} · {t("common:guided.bookCount", { count: model.books.length })}{model.requiredForRelease ? ` · ${t("common:guided.coreView")}` : ""}</p>
      <h1>{model.title}</h1>
      {model.category === "question" ? <p className="guided-header-standfirst">{model.purpose}</p> : <p className="guided-header-goal"><strong>{t("common:guided.goalLabel")}</strong>{model.purpose}</p>}
      {model.roleShape.length > 0 ? <p className="guided-role-shape" aria-label={t("common:guided.roleShapeLabel")}>
        {model.roleShape.map((item, index) => <Fragment key={`${item.role}-${index}`}>{index > 0 ? <span className="guided-role-shape-arrow" aria-hidden="true">→</span> : null}<span className="guided-role-shape-step">{t(`common:guided.role.${item.role}`)}{item.count > 1 ? ` ×${item.count}` : ""}</span></Fragment>)}
      </p> : null}
      <ul className="guided-book-list" aria-label={t("common:guided.booksLabel")}>
        {model.books.map((book) => <li key={book.key} data-book-token={book.colorToken}><span className="guided-book-number">{book.displayIndex}</span>{book.title}</li>)}
      </ul>
      <section className="guided-verdict" aria-labelledby="guided-verdict-label">
        <p id="guided-verdict-label" className="guided-label">{t("common:guided.conclusionLabel")}</p>
        <p className="guided-verdict-text">{model.conclusion}</p>
        <p className="guided-verdict-summary">{model.summary}</p>
      </section>
    </header>
  );
}
