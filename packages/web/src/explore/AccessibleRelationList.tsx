import type { KnowledgeEdge } from "@bkg/schema";
import { useTranslation } from "react-i18next";
import { relationTypeLabel } from "../i18n/relation-label.js";

export type AccessibleRelationEntry = {
  readonly edge: KnowledgeEdge;
  readonly fromTitle: string;
  readonly toTitle: string;
};

export type AccessibleSupportEntry = {
  readonly fromTitle: string;
  readonly toTitle: string;
};

/**
 * A keyboard/screen-reader-readable companion to the SVG edges (规格 §6.4「聚焦规则」/Task 8):
 * every line style and provenance shows up as real text here, so nothing on the canvas depends
 * on color alone. Support links get their own neutral line description — they are a
 * common-question convergence projection, never a semantic KnowledgeEdge (决定四).
 */
export function AccessibleRelationList({
  entries,
  supportEntries,
}: {
  entries: readonly AccessibleRelationEntry[];
  supportEntries: readonly AccessibleSupportEntry[];
}) {
  const { t } = useTranslation();

  if (entries.length === 0 && supportEntries.length === 0) {
    return (
      <section aria-labelledby="canvas-relations-heading" className="canvas-relation-list">
        <h2 id="canvas-relations-heading">{t("common:canvas.relationsHeading")}</h2>
        <p data-testid="canvas-relations-empty">{t("common:bookMap.noInternalRelations")}</p>
      </section>
    );
  }

  return (
    <details className="canvas-relation-list">
      <summary>
        <h2>{t("common:canvas.relationsHeading")}</h2>
      </summary>
      <div className="canvas-relation-table-wrap">
        <table className="canvas-relation-table">
          <thead>
            <tr>
              <th scope="col">{t("common:canvas.relationColFrom")}</th>
              <th scope="col">{t("common:canvas.relationColType")}</th>
              <th scope="col">{t("common:canvas.relationColTo")}</th>
              <th scope="col">{t("common:canvas.relationColExplanation")}</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.edge.id}>
                <td>{entry.fromTitle}</td>
                <td>
                  {relationTypeLabel(entry.edge.type, t)}
                  <span className="canvas-relation-line-kind">
                    {entry.edge.crossBook ? t("relations:lineCrossBook") : t("relations:lineInternal")}
                  </span>
                </td>
                <td>{entry.toTitle}</td>
                <td className="canvas-relation-explanation">{entry.edge.explanation}</td>
              </tr>
            ))}
            {supportEntries.map((entry, index) => (
              <tr key={`support-${index}`}>
                <td>{entry.fromTitle}</td>
                <td>{t("relations:lineSupport")}</td>
                <td>{entry.toTitle}</td>
                <td className="canvas-relation-table-empty">—</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
