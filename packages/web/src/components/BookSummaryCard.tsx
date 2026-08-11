import type { BookRuntime } from "@bkg/schema";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

export function BookSummaryCard({
  book,
  routeKey,
  showFullTitle = false,
}: {
  book: BookRuntime;
  routeKey: string;
  showFullTitle?: boolean;
}) {
  const { t } = useTranslation();
  const [isFullTitleVisible, setFullTitleVisible] = useState(false);
  const fullTitleDescriptionId = `book-full-title-${book.key}`;

  return (
    <li className="book-summary-card-item" data-testid="book-summary-card-item">
      <Link
        className={`book-summary-card book-summary-card--${book.colorToken}`}
        to={`/collections/${routeKey}/books/${encodeURIComponent(book.key)}`}
        aria-describedby={showFullTitle ? fullTitleDescriptionId : undefined}
        onBlur={() => setFullTitleVisible(false)}
        onFocus={() => setFullTitleVisible(true)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setFullTitleVisible(false);
        }}
        onMouseEnter={() => setFullTitleVisible(true)}
        onMouseLeave={() => setFullTitleVisible(false)}
      >
        <div className="book-summary-title-wrap">
          <span
            className={`book-summary-label book-summary-label--${book.colorToken}`}
            data-testid={`book-summary-label-${book.key}`}
          >
            {t("common:collectionOverview.bookLabel", { index: book.displayIndex })}
          </span>
          <h3
            data-testid="book-summary-title"
          >
            {book.title}
          </h3>
          {showFullTitle ? (
            <span
              className={`book-full-title-tooltip${isFullTitleVisible ? " is-visible" : ""}`}
              id={fullTitleDescriptionId}
              role="tooltip"
            >
              {book.fullTitle}
            </span>
          ) : null}
        </div>
        <p data-testid="book-summary-focus">{book.focusSummary}</p>
        <p data-testid="book-summary-node-count">
          {t("common:collectionOverview.bookNodeCount", { count: book.nodeIds.length })}
        </p>
        <span className="visually-hidden">{t("common:collectionOverview.viewBookMap")}</span>
      </Link>
    </li>
  );
}
