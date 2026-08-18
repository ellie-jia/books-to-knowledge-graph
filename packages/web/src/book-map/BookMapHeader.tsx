import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { BookMapReadingBook } from "./book-map-model.js";

export type BookMapHeaderProps = {
  readonly book: BookMapReadingBook;
  readonly backHref?: string;
};

export function BookMapHeader({ book, backHref = "/" }: BookMapHeaderProps) {
  const { t } = useTranslation();

  return (
    <header className="book-map-header" data-testid="book-map-header" data-color-token={book.colorToken}>
      <Link className="book-map-header__back" to={backHref}>{t("common:bookReading.backToCollection")}</Link>
      <div className="book-map-header__identity">
        <span className="book-map-header__index" aria-label={t("common:collectionOverview.bookLabel", { index: book.displayIndex })}>
          {book.displayIndex}
        </span>
        <div>
          <h1>{book.title}</h1>
          <p className="book-map-header__author">{book.author}</p>
        </div>
      </div>
      <p className="book-map-header__focus">{book.focusSummary}</p>
      <p className="book-map-header__tally" data-testid="book-map-tally">
        {t("common:bookReading.tally", {
          themes: book.themeCount,
          chapters: book.chapterCount,
          nodes: book.nodeCount,
        })}
      </p>
    </header>
  );
}
