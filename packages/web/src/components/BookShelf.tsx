import type { BookRuntime } from "@bkg/schema";
import { useCallback, useEffect, useId, useRef, useState, type WheelEvent } from "react";
import { useTranslation } from "react-i18next";
import { BookSummaryCard } from "./BookSummaryCard.js";

type BookShelfProps = {
  readonly books: readonly BookRuntime[];
  readonly routeKey: string;
};

type ScrollState = {
  readonly hasOverflow: boolean;
  readonly canScrollPrevious: boolean;
  readonly canScrollNext: boolean;
};

const INITIAL_SCROLL_STATE: ScrollState = {
  hasOverflow: false,
  canScrollPrevious: false,
  canScrollNext: false,
};

function getScrollState(element: HTMLUListElement): ScrollState {
  const maxScrollLeft = Math.max(0, element.scrollWidth - element.clientWidth);
  return {
    hasOverflow: maxScrollLeft > 1,
    canScrollPrevious: element.scrollLeft > 1,
    canScrollNext: element.scrollLeft < maxScrollLeft - 1,
  };
}

function getScrollStep(element: HTMLUListElement): number {
  const firstCard = element.firstElementChild;
  if (!(firstCard instanceof HTMLElement)) return element.clientWidth;
  const computedStyle = window.getComputedStyle(element);
  const gap = Number.parseFloat(computedStyle.columnGap || computedStyle.gap || "0") || 0;
  return firstCard.getBoundingClientRect().width + gap;
}

export function BookShelf({ books, routeKey }: BookShelfProps) {
  const { t } = useTranslation();
  const shelfId = useId();
  const shelfRef = useRef<HTMLUListElement>(null);
  const [scrollState, setScrollState] = useState<ScrollState>(INITIAL_SCROLL_STATE);

  const updateScrollState = useCallback(() => {
    const shelf = shelfRef.current;
    if (shelf) setScrollState(getScrollState(shelf));
  }, []);

  useEffect(() => {
    const shelf = shelfRef.current;
    if (!shelf) return;

    const handleScroll = () => updateScrollState();
    shelf.addEventListener("scroll", handleScroll, { passive: true });
    const resizeObserver =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateScrollState);
    resizeObserver?.observe(shelf);
    const frameId =
      typeof window.requestAnimationFrame === "function" ? window.requestAnimationFrame(updateScrollState) : undefined;

    return () => {
      shelf.removeEventListener("scroll", handleScroll);
      resizeObserver?.disconnect();
      if (frameId !== undefined) window.cancelAnimationFrame(frameId);
    };
  }, [books.length, updateScrollState]);

  function scrollByCard(direction: -1 | 1): void {
    const shelf = shelfRef.current;
    if (!shelf) return;
    const left = direction * getScrollStep(shelf);
    if (typeof shelf.scrollBy === "function") {
      shelf.scrollBy({ left, behavior: "smooth" });
    } else {
      shelf.scrollLeft += left;
      updateScrollState();
    }
  }

  function handleWheel(event: WheelEvent<HTMLUListElement>): void {
    if (!event.shiftKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    event.preventDefault();
    const shelf = shelfRef.current;
    if (shelf) shelf.scrollLeft += event.deltaY;
  }

  return (
    <div className="book-shelf-shell" data-testid="book-summary-shelf">
      {scrollState.hasOverflow ? (
        <button
          type="button"
          className="book-shelf-arrow book-shelf-arrow--previous"
          aria-label={t("common:collectionOverview.previousBook")}
          aria-controls={shelfId}
          disabled={!scrollState.canScrollPrevious}
          onClick={() => scrollByCard(-1)}
        >
          ‹
        </button>
      ) : null}
      <ul
        ref={shelfRef}
        id={shelfId}
        className="book-summary-list book-shelf-scroll"
        data-testid="book-summary-list"
        aria-label={t("common:collectionOverview.booksHeading", { count: books.length })}
        tabIndex={0}
        onScroll={updateScrollState}
        onWheel={handleWheel}
      >
        {books.map((book) => (
          <BookSummaryCard key={book.key} book={book} routeKey={routeKey} showFullTitle />
        ))}
      </ul>
      {scrollState.hasOverflow ? (
        <button
          type="button"
          className="book-shelf-arrow book-shelf-arrow--next"
          aria-label={t("common:collectionOverview.nextBook")}
          aria-controls={shelfId}
          disabled={!scrollState.canScrollNext}
          onClick={() => scrollByCard(1)}
        >
          ›
        </button>
      ) : null}
    </div>
  );
}
