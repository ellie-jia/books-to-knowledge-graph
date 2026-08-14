import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { OverviewBookModel, OverviewThemeModel } from "./collection-overview-model.js";

type OverviewBookShelfProps = {
  readonly books: readonly OverviewBookModel[];
};

function BookTitle({ book, headingId }: { readonly book: OverviewBookModel; readonly headingId: string }) {
  const [visible, setVisible] = useState(false);
  const tooltipId = `overview-book-full-title-${book.key}`;

  return (
    <div className="book-summary-title-wrap overview-book-shelf-title-wrap">
      <h2
        id={headingId}
        className="overview-book-title"
        tabIndex={0}
        aria-describedby={tooltipId}
        onBlur={() => setVisible(false)}
        onFocus={() => setVisible(true)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setVisible(false);
        }}
        onMouseEnter={() => setVisible(true)}
        onMouseLeave={() => setVisible(false)}
      >
        {book.title}
      </h2>
      <span className={`book-full-title-tooltip${visible ? " is-visible" : ""}`} id={tooltipId} role="tooltip">
        {book.fullTitle}
      </span>
    </div>
  );
}

function ThemeChip({
  bookKey,
  theme,
  expanded,
  onToggle,
}: {
  readonly bookKey: string;
  readonly theme: OverviewThemeModel;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const { t } = useTranslation();
  const summaryId = `overview-theme-summary-${bookKey}-${theme.key}`;
  const stateKey = theme.isConnected ? "connected" : "unconnected";
  const stateLabel = t(`common:overviewBookShelf.${stateKey}`);
  const actionLabel = t(`common:overviewBookShelf.${expanded ? "collapseThemeSummary" : "expandThemeSummary"}`);
  const nodeCountLabel = t("common:overviewBookShelf.themeNodeCount", { count: theme.nodeCount });

  return (
    <div className={`overview-book-theme${expanded ? " is-expanded" : ""}`}>
      <button
        type="button"
        className="overview-book-theme-chip"
        data-connected={theme.isConnected}
        aria-controls={summaryId}
        aria-expanded={expanded}
        aria-label={`${theme.title} · ${nodeCountLabel} · ${stateLabel} · ${actionLabel}`}
        onClick={onToggle}
        style={{ minBlockSize: "44px", minInlineSize: "44px" }}
      >
        <span aria-hidden="true">{theme.isConnected ? "●" : "○"}</span>
        <span>{theme.title}</span>
        <span>{nodeCountLabel}</span>
        <span className="overview-book-theme-state">{stateLabel}</span>
      </button>
      <p id={summaryId} className="overview-book-theme-summary" hidden={!expanded}>
        {theme.summary}
      </p>
    </div>
  );
}

function BookSheet({ book }: { readonly book: OverviewBookModel }) {
  const { t } = useTranslation();
  const [expandedThemeKey, setExpandedThemeKey] = useState<string | null>(null);
  const headingId = `overview-book-heading-${book.key}`;

  function toggleTheme(themeKey: string): void {
    setExpandedThemeKey((current) => current === themeKey ? null : themeKey);
  }

  return (
    <section
      className={`overview-book-sheet overview-book-sheet--${book.colorToken}`}
      data-book-key={book.key}
      data-testid="overview-book-sheet"
      aria-labelledby={headingId}
    >
      <div className="overview-book-sheet-header">
        <span className="overview-book-display-index">
          {t("common:collectionOverview.bookLabel", { index: book.displayIndex })}
        </span>
        <BookTitle book={book} headingId={headingId} />
        <p className="overview-book-author">{book.author}</p>
      </div>
      <p className="overview-book-focus-summary">{book.focusSummary}</p>
      <p className="overview-book-counts">
        <span>{t("common:overviewBookShelf.themeCount", { count: book.themes.length })}</span>
        <span aria-hidden="true"> · </span>
        <span>{t("common:overviewBookShelf.chapterCount", { count: book.chapterCount })}</span>
        <span aria-hidden="true"> · </span>
        <span>{t("common:overviewBookShelf.nodeCount", { count: book.nodeCount })}</span>
      </p>
      <div className="overview-book-themes" aria-label={t("common:overviewBookShelf.themesLabel")}>
        {book.themes.map((theme) => (
          <ThemeChip
            key={theme.key}
            bookKey={book.key}
            theme={theme}
            expanded={expandedThemeKey === theme.key}
            onToggle={() => toggleTheme(theme.key)}
          />
        ))}
      </div>
      <Link
        className="overview-book-map-link"
        to={book.href}
        style={{ display: "inline-flex", minBlockSize: "44px", minInlineSize: "44px" }}
      >
        {t("common:overviewBookShelf.openBookMap")}
      </Link>
    </section>
  );
}

export function OverviewBookShelf({ books }: OverviewBookShelfProps) {
  const { t } = useTranslation();
  const shelfId = useId();

  return (
    <section className="overview-book-shelf" data-testid="overview-book-shelf" aria-labelledby={shelfId}>
      <h2 id={shelfId}>{t("common:overviewBookShelf.heading")}</h2>
      <div
        className="overview-book-shelf__list"
        data-testid="overview-book-shelf-list"
        style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: "1.5rem" }}
      >
        {books.map((book) => <BookSheet key={book.key} book={book} />)}
      </div>
    </section>
  );
}
