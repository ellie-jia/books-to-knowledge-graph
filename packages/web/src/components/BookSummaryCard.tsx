import type { BookRuntime } from "@bkg/schema";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

export function BookSummaryCard({ book, routeKey }: { book: BookRuntime; routeKey: string }) {
  const { t } = useTranslation();

  return (
    <li className="book-summary-card-item">
      <div className={`book-summary-card book-summary-card--${book.colorToken}`}>
        <h3 data-testid="book-summary-title">{book.title}</h3>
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
