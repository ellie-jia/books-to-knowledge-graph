import { useCallback, useRef, useState, type KeyboardEvent, type WheelEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMediaQuery } from "../hooks/use-media-query.js";
import type { PanoramaBook, PanoramaTheme } from "./knowledge-panorama-model.js";

export type PanoramaBookThemeStageProps = {
  readonly books: readonly PanoramaBook[];
  readonly themesByBook: Readonly<Record<string, readonly PanoramaTheme[]>>;
  readonly selectedBookKeys: readonly string[];
  readonly relationCountByBookKey: Readonly<Record<string, number>>;
  readonly activeThemeId: string | null;
  readonly onSelectBook: (bookKey: string) => void;
  readonly onSelectTheme: (themeId: string) => void;
};

function stepFor(element: HTMLDivElement): number {
  const first = element.querySelector<HTMLElement>('[role="listitem"]');
  if (!first) return 0;
  const gap = Number.parseFloat(window.getComputedStyle(element).columnGap || window.getComputedStyle(element).gap) || 0;
  return first.getBoundingClientRect().width + gap;
}

export function PanoramaBookThemeStage({ books, themesByBook, selectedBookKeys, relationCountByBookKey, activeThemeId, onSelectBook, onSelectTheme }: PanoramaBookThemeStageProps) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [rangeStart, setRangeStart] = useState(0);
  const [visibleCount, setVisibleCount] = useState(Math.min(4, Math.max(1, books.length)));
  const behavior = prefersReducedMotion ? "auto" : "smooth";

  const syncRange = useCallback((element: HTMLDivElement) => {
    const step = stepFor(element);
    if (step <= 0) return;
    const nextVisible = Math.max(1, Math.min(books.length, Math.floor((element.clientWidth + (step - element.getBoundingClientRect().width)) / step)));
    const maxStart = Math.max(0, books.length - nextVisible);
    setVisibleCount(nextVisible);
    setRangeStart(Math.max(0, Math.min(maxStart, Math.round(element.scrollLeft / step))));
  }, [books.length]);

  const scrollToIndex = (index: number) => {
    const element = scrollRef.current;
    if (!element) return;
    const step = stepFor(element);
    element.scrollTo?.({ left: Math.max(0, index) * step, behavior });
    setRangeStart(Math.max(0, Math.min(Math.max(0, books.length - visibleCount), index)));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowRight") { event.preventDefault(); scrollToIndex(rangeStart + 1); }
    if (event.key === "ArrowLeft") { event.preventDefault(); scrollToIndex(rangeStart - 1); }
    if (event.key === "Home") { event.preventDefault(); scrollToIndex(0); }
    if (event.key === "End") { event.preventDefault(); scrollToIndex(Math.max(0, books.length - visibleCount)); }
  };

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!event.shiftKey || !scrollRef.current) return;
    event.preventDefault();
    scrollRef.current.scrollBy?.({ left: event.deltaY || event.deltaX, behavior });
  };

  return (
    <section className="panorama-book-theme-stage" aria-labelledby="panorama-book-theme-stage-heading" data-testid="panorama-book-theme-stage">
      <h2 id="panorama-book-theme-stage-heading" className="visually-hidden">{t("common:panorama.bookRailHeading")}</h2>
      {books.length > 4 ? <div className="panorama-book-rail-head">
        <p>{t("common:panorama.manyBooksHint")}</p>
        <div className="panorama-book-rail-actions">
          <button type="button" onClick={() => scrollToIndex(rangeStart - 1)} aria-label={t("common:panorama.previousBooks")}>←</button>
          <span className="panorama-book-range">{t("common:panorama.bookRange", { start: rangeStart + 1, end: Math.min(rangeStart + visibleCount, books.length), total: books.length })}</span>
          <button type="button" onClick={() => scrollToIndex(rangeStart + 1)} aria-label={t("common:panorama.nextBooks")}>→</button>
        </div>
      </div> : null}
      <div
        ref={scrollRef}
        className="panorama-book-theme-scroll"
        role="list"
        tabIndex={0}
        aria-label={t("common:panorama.bookListLabel")}
        onKeyDown={handleKeyDown}
        onWheel={handleWheel}
        onScroll={(event) => syncRange(event.currentTarget)}
      >
        {books.map((book) => (
          <div role="listitem" className="panorama-book-theme-column" key={book.key}>
            <button type="button" aria-label={book.title} className={`panorama-book-selector panorama-book-selector--${book.colorToken}`} aria-pressed={selectedBookKeys.includes(book.key)} onClick={() => onSelectBook(book.key)}>
              <span className="panorama-book-selector-index">{book.displayIndex}</span>
              <strong>{book.title}</strong>
              <small>{t("common:panorama.themeCount", { count: book.themeCount })} · {relationCountByBookKey[book.key] ?? 0}</small>
            </button>
            <div className="panorama-theme-selector-list">
              {(themesByBook[book.key] ?? []).map((theme) => (
                <button type="button" className="panorama-theme-selector" data-panorama-theme-id={theme.id} key={theme.id} aria-pressed={activeThemeId === theme.id} onClick={() => onSelectTheme(theme.id)}>
                  <span>{theme.title}</span>
                  <small>{t("common:panorama.nodeCount", { count: theme.nodeIds.length })}</small>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
