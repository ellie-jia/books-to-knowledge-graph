import { useTranslation } from "react-i18next";

export type CanvasLegendBook = {
  readonly bookKey: string;
  readonly displayIndex: number;
  readonly title: string;
  readonly colorToken: string;
};

/** Colour is never the only signal (规格 §5.1): every book swatch carries its number and title too. */
export function CanvasLegend({ books }: { books: readonly CanvasLegendBook[] }) {
  const { t } = useTranslation();

  return (
    <section aria-labelledby="canvas-legend-heading" className="canvas-legend">
      <h2 id="canvas-legend-heading">{t("common:canvas.legendHeading")}</h2>
      <ul>
        {books.map((book) => (
          <li key={book.bookKey} className={`canvas-legend-book canvas-legend-book--${book.colorToken}`}>
            {t("knowledge:nodeCard.bookIndexLabel", { index: book.displayIndex })} · {book.title}
          </li>
        ))}
      </ul>
      <p className="canvas-legend-line canvas-legend-line--internal">{t("relations:lineInternal")}</p>
      <p className="canvas-legend-line canvas-legend-line--cross-book">{t("relations:lineCrossBook")}</p>
      <p className="canvas-legend-disclaimer">{t("common:canvas.legendSummaryDisclaimer")}</p>
    </section>
  );
}
