# Overview Book Shelf Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Replace the overview page's full-width book card grid with a compact, scalable horizontal book shelf.

**Architecture:** `BookShelf` owns horizontal scroll state, scroll-snap behavior, overflow detection, arrow controls, and Shift + wheel translation. `BookSummaryCard` becomes a single compact, whole-card link, while `CollectionOverviewPage` supplies the ordered books and localized count heading.

**Tech Stack:** React 19, React Router, react-i18next, CSS scroll snap, ResizeObserver, Testing Library, Vitest.

---

### Task 1: Build the horizontal shelf behavior

**Files:**
- Create: `packages/web/src/components/BookShelf.tsx`
- Create: `packages/web/src/components/BookShelf.test.tsx`
- Modify: `packages/web/src/pages/CollectionOverviewPage.tsx`

- [x] Render ordered book cards in a native horizontal scroll container with `scroll-snap-type: x mandatory`.
- [x] Track overflow and scroll position with `ResizeObserver` plus scroll events; render previous/next buttons only when content overflows and disable them at the ends.
- [x] Scroll by one full card plus gap with smooth behavior, and translate Shift + vertical wheel movement into horizontal scrolling.
- [x] Keep the card list left-aligned for two books and naturally expandable to larger collections.

### Task 2: Tighten card content and entry behavior

**Files:**
- Modify: `packages/web/src/components/BookSummaryCard.tsx`
- Modify: `packages/web/src/styles.css`

- [x] Use compact 320–360px desktop cards, 45vw tablet cards, and 84–88vw mobile cards with a fixed compact vertical rhythm.
- [x] Keep book number/color, short title, two-line focus summary, and node count; remove the duplicate inner map link.
- [x] Make the full card the single map link and retain full-title tooltip behavior for hover and keyboard focus.

### Task 3: Localize the shelf UI and cover behavior

**Files:**
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/pages/CollectionOverviewPage.test.tsx`
- Test: `packages/web/src/components/BookShelf.test.tsx`

- [x] Add localized book-count heading and previous/next shelf button labels.
- [x] Assert the overview renders a compact shelf, preserves book order, and exposes one whole-card link per book.
- [ ] Assert overflow controls stay hidden when the shelf fits and appear when mocked dimensions report overflow.
