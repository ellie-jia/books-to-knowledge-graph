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
    <li className="book-summary-card-item">
      <div className={`book-summary-card book-summary-card--${book.colorToken}`}>
        <div className="book-summary-title-wrap">
          <h3
            aria-describedby={showFullTitle ? fullTitleDescriptionId : undefined}
            data-testid="book-summary-title"
            onBlur={() => setFullTitleVisible(false)}
            onFocus={() => setFullTitleVisible(true)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setFullTitleVisible(false);
            }}
            onMouseEnter={() => setFullTitleVisible(true)}
            onMouseLeave={() => setFullTitleVisible(false)}
            tabIndex={showFullTitle ? 0 : undefined}
          >
            {book.title}
          </h3>
          <span
            className={`book-summary-label book-summary-label--${book.colorToken}`}
            data-testid={`book-summary-label-${book.key}`}
          >
            {t("common:collectionOverview.bookLabel", { index: book.displayIndex })}
          </span>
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
        <Link to={`/collections/${routeKey}/books/${encodeURIComponent(book.key)}`}>
          {t("common:collectionOverview.viewBookMap")}
        </Link>
      </div>
    </li>
  );
}
