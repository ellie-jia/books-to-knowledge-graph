import type { PanoramaBook } from "./knowledge-panorama-model.js";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMediaQuery } from "../hooks/use-media-query.js";

const DEFAULT_VISIBLE_COUNT = 4;

function clampRangeStart(rangeStart: number, bookCount: number, visibleCount: number): number {
  return Math.max(0, Math.min(Math.max(0, bookCount - visibleCount), rangeStart));
}

function railGap(scrollElement: HTMLDivElement): number {
  const computedStyle = window.getComputedStyle(scrollElement);
  const columnGap = Number.parseFloat(computedStyle.columnGap);
  if (Number.isFinite(columnGap)) return columnGap;
  return Number.parseFloat(computedStyle.gap) || 0;
}

function cardStep(scrollElement: HTMLDivElement): number {
  const firstCard = scrollElement.querySelector<HTMLElement>('[role="listitem"]');
  const renderedWidth = firstCard?.getBoundingClientRect().width ?? 0;
  const cardWidth = renderedWidth > 0 ? renderedWidth : firstCard?.offsetWidth ?? 0;
  return cardWidth + railGap(scrollElement);
}

function measuredVisibleCount(scrollElement: HTMLDivElement, bookCount: number): number | null {
  const step = cardStep(scrollElement);
  const gap = railGap(scrollElement);
  if (scrollElement.clientWidth <= 0 || step <= gap) return null;
  return Math.max(1, Math.min(bookCount, Math.floor((scrollElement.clientWidth + gap) / step)));
}

export function PanoramaBookRail({
  books,
  selectedBookKeys,
  onSelectBook,
}: {
  readonly books: readonly PanoramaBook[];
  readonly selectedBookKeys: readonly string[];
  readonly onSelectBook: (bookKey: string) => void;
}) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [rangeStart, setRangeStart] = useState(0);
  const [visibleCount, setVisibleCount] = useState(() => Math.max(1, Math.min(DEFAULT_VISIBLE_COUNT, books.length)));
  const maxRangeStart = Math.max(0, books.length - visibleCount);
  const showRange = books.length > visibleCount;
  const scrollBehavior = prefersReducedMotion ? "auto" : "smooth";

  const measureRail = useCallback(() => {
    const scrollElement = scrollRef.current;
    if (!scrollElement) return;
    const nextVisibleCount = measuredVisibleCount(scrollElement, books.length);
    if (nextVisibleCount === null) return;
    setVisibleCount((current) => current === nextVisibleCount ? current : nextVisibleCount);
    setRangeStart((current) => clampRangeStart(current, books.length, nextVisibleCount));
  }, [books.length]);

  useEffect(() => {
    const scrollElement = scrollRef.current;
    if (!scrollElement) return;
    measureRail();
    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measureRail);
    resizeObserver?.observe(scrollElement);
    const firstCard = scrollElement.querySelector<HTMLElement>('[role="listitem"]');
    if (firstCard) resizeObserver?.observe(firstCard);
    window.addEventListener("resize", measureRail);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", measureRail);
    };
  }, [measureRail]);

  const rangeStartForScroll = (scrollElement: HTMLDivElement): number => {
    const maxScrollLeft = Math.max(0, scrollElement.scrollWidth - scrollElement.clientWidth);
    if (maxScrollLeft > 0 && scrollElement.scrollLeft >= maxScrollLeft - 1) return maxRangeStart;
    return clampRangeStart(Math.round(scrollElement.scrollLeft / Math.max(1, cardStep(scrollElement))), books.length, visibleCount);
  };
  const scrollBooks = (direction: -1 | 1) => {
    const scrollElement = scrollRef.current;
    if (!scrollElement) return;
    const step = cardStep(scrollElement);
    if (typeof scrollElement.scrollBy === "function") {
      scrollElement.scrollBy({ left: direction * step, behavior: scrollBehavior });
    }
    setRangeStart((current) => clampRangeStart(current + direction, books.length, visibleCount));
  };
  const handleScrollKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      scrollBooks(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      scrollBooks(1);
    } else if (event.key === "Home") {
      event.preventDefault();
      if (scrollRef.current && typeof scrollRef.current.scrollTo === "function") {
        scrollRef.current.scrollTo({ left: 0, behavior: scrollBehavior });
      }
      setRangeStart(0);
    } else if (event.key === "End") {
      event.preventDefault();
      if (scrollRef.current && typeof scrollRef.current.scrollTo === "function") {
        scrollRef.current.scrollTo({ left: maxRangeStart * cardStep(scrollRef.current), behavior: scrollBehavior });
      }
      setRangeStart(maxRangeStart);
    }
  };
  return (
    <section className="panorama-book-rail" aria-labelledby="panorama-book-rail-heading" data-testid="panorama-book-rail">
      <div className="panorama-section-heading">
        <div>
          <p className="panorama-kicker">{t("common:panorama.bookRailEyebrow")}</p>
          <h2 id="panorama-book-rail-heading">{t("common:panorama.bookRailHeading")}</h2>
        </div>
        {showRange ? <span className="panorama-book-range">{t("common:panorama.bookRange", { start: rangeStart + 1, end: Math.min(rangeStart + visibleCount, books.length), total: books.length })}</span> : null}
      </div>
      <div className="panorama-book-rail-controls">
        {showRange ? <button type="button" aria-label={t("common:panorama.previousBooks")} disabled={rangeStart === 0} onClick={() => scrollBooks(-1)}>{"‹"}</button> : null}
        <div ref={scrollRef} className="panorama-book-rail-scroll" role="list" tabIndex={0} aria-label={t("common:panorama.bookListLabel")} onKeyDown={handleScrollKeyDown} onScroll={(event) => {
          const nextRangeStart = rangeStartForScroll(event.currentTarget);
          setRangeStart((current) => current === nextRangeStart ? current : nextRangeStart);
        }}>
          {books.map((book) => (
            <div role="listitem" key={book.key}>
              <button
                type="button"
                aria-label={book.title}
                className={`panorama-book-card panorama-book-card--${book.colorToken}`}
                aria-pressed={selectedBookKeys.includes(book.key)}
                onClick={() => onSelectBook(book.key)}
              >
                <span className="panorama-book-card-index">{String(book.displayIndex).padStart(2, "0")}</span>
                <strong>{book.title}</strong>
                <span>{t("common:panorama.themeCount", { count: book.themeCount })}</span>
              </button>
            </div>
          ))}
        </div>
        {showRange ? <button type="button" aria-label={t("common:panorama.nextBooks")} disabled={rangeStart >= maxRangeStart} onClick={() => scrollBooks(1)}>{"›"}</button> : null}
      </div>
    </section>
  );
}
