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
    <section aria-labelledby="canvas-relations-heading" className="canvas-relation-list">
      <h2 id="canvas-relations-heading">{t("common:canvas.relationsHeading")}</h2>
      <ul>
        {entries.map((entry) => (
          <li key={entry.edge.id}>
            <p>
              {t("common:canvas.relationEntry", {
                from: entry.fromTitle,
                to: entry.toTitle,
                relation: relationTypeLabel(entry.edge.type, t),
                lineKind: entry.edge.crossBook ? t("relations:lineCrossBook") : t("relations:lineInternal"),
              })}
            </p>
            <p className="canvas-relation-explanation">{entry.edge.explanation}</p>
          </li>
        ))}
        {supportEntries.map((entry, index) => (
          <li key={`support-${index}`}>
            {t("common:canvas.supportEntry", { from: entry.fromTitle, to: entry.toTitle, lineKind: t("relations:lineSupport") })}
          </li>
        ))}
      </ul>
    </section>
  );
}
