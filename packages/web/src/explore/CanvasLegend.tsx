import { useTranslation } from "react-i18next";
import { BookBadge } from "../components/BookBadge.js";

export type CanvasLegendBook = {
  readonly bookKey: string;
  readonly displayIndex: number;
  readonly title: string;
  readonly colorToken: string;
};

type LegendRelation = {
  readonly key: "internal" | "cross-book" | "support";
  readonly labelKey: "relations:legendInternal" | "relations:legendCrossBook" | "relations:legendSupport";
  readonly accessibleKey: "relations:lineInternal" | "relations:lineCrossBook" | "relations:lineSupport";
};

const LEGEND_RELATIONS: readonly LegendRelation[] = [
  { key: "internal", labelKey: "relations:legendInternal", accessibleKey: "relations:lineInternal" },
  { key: "cross-book", labelKey: "relations:legendCrossBook", accessibleKey: "relations:lineCrossBook" },
  { key: "support", labelKey: "relations:legendSupport", accessibleKey: "relations:lineSupport" },
];

/** Colour is never the only signal (规格 §5.1): every book swatch carries its number and title too. */
export function CanvasLegend({
  books,
  compact = false,
  hideDisclaimer = false,
}: {
  books: readonly CanvasLegendBook[];
  compact?: boolean;
  hideDisclaimer?: boolean;
}) {
  const { t } = useTranslation();
  const body = <>
      <div className="canvas-legend-grid">
        <div className="canvas-legend-column">
          {!compact ? <h3>{t("common:canvas.legendBooksHeading")}</h3> : null}
          <ul className="canvas-legend-books">
            {books.map((book) => (
              <li
                key={book.bookKey}
                className={`canvas-legend-book canvas-legend-book--${book.colorToken}`}
                data-testid={`canvas-legend-book-${book.bookKey}`}
              >
                <BookBadge displayIndex={book.displayIndex} colorToken={book.colorToken} title={book.title} />
                <span className="canvas-legend-book-title">{book.title}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="canvas-legend-column">
          {!compact ? <h3>{t("common:canvas.legendRelationsHeading")}</h3> : null}
          <ul className="canvas-legend-relations">
            {LEGEND_RELATIONS.map((relation) => (
              <li
                key={relation.key}
                className={`canvas-legend-relation canvas-legend-relation--${relation.key}`}
                aria-label={t(relation.accessibleKey)}
              >
                <svg
                  className="canvas-legend-line-sample"
                  viewBox="0 0 64 12"
                  aria-hidden="true"
                  focusable="false"
                  data-testid={`canvas-legend-line-${relation.key}`}
                >
                  <line x1="2" y1="6" x2="62" y2="6" />
                </svg>
                <span aria-hidden="true">{t(relation.labelKey)}</span>
              </li>
            ))}
            <li className="canvas-legend-relation canvas-legend-relation--label" aria-label={t("relations:legendRelationLabelAccessible")}>
              <span className="canvas-legend-label-sample" aria-hidden="true" data-testid="canvas-legend-relation-label" />
              <span aria-hidden="true">{t("relations:legendRelationLabel")}</span>
            </li>
          </ul>
        </div>
      </div>
      {hideDisclaimer ? null : <p className="canvas-legend-disclaimer">{t("common:canvas.legendSummaryDisclaimer")}</p>}
  </>;

  if (compact) return <div className="canvas-legend canvas-legend--compact">{body}</div>;
  return (
    <details className="canvas-legend" open>
      <summary><h2>{t("common:canvas.legendHeading")}</h2></summary>
      {body}
    </details>
  );
}
