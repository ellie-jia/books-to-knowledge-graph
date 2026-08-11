# Sources Reading Experience Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Make the `/sources` reader comfortable for long-form reading while keeping book/chapter context visible and preventing duplicate chapter titles.

**Architecture:** Keep source resolution, deep-link parameters, and three-state local-source availability unchanged. Add presentation-only state to `ChapterReader` for font size, add book switching and a compact mobile context control to `SourceBrowserPage`, and filter an exact duplicate first paragraph at the UI boundary as a defensive fallback.

**Tech Stack:** React 19, React Router, react-i18next, CSS custom properties, Testing Library, Vitest.

---

### Task 1: Improve chapter reading layout and typography controls

**Files:**
- Modify: `packages/web/src/components/ChapterReader.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Test: `packages/web/src/pages/SourceBrowserPage.test.tsx`

- [x] Add a `small`/`medium`/`large` font-size state to `ChapterReader`, render a localized toolbar with pressed-state buttons, and apply the size as a reader modifier class.
- [x] Filter only the first sorted paragraph when its trimmed text exactly equals the chapter title.
- [x] Constrain `.chapter-reader` to `var(--content-max-width)`, set paragraph line-height to `1.8`, increase paragraph spacing, and style the compact reader toolbar without competing with the text.
- [x] Add bilingual strings for the font-size label and three choices.
- [x] Extend the source page fixture with a title-equal first paragraph and assert the reader renders that title exactly once.

### Task 2: Keep book and chapter context visible across responsive layouts

**Files:**
- Modify: `packages/web/src/pages/SourceBrowserPage.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Test: `packages/web/src/pages/SourceBrowserPage.test.tsx`

- [x] Add a mobile context bar showing the active book and chapter while preserving the existing outline-opening action.
- [x] Add a desktop segmented book switcher above the chapter outline; selecting a book updates `book`, clears `chapter` and `source`, and reuses the existing honest availability states.
- [x] Add responsive styles so the context bar is visible below the desktop breakpoint and the book switcher is visible in the desktop sidebar.
- [x] Add bilingual labels for the context action and book switcher.
- [x] Test that the mobile context contains the active book/chapter and that switching books updates the deep-link query parameters.

### Task 3: Keep the source journey accessible

**Files:**
- Modify: `packages/web/src/pages/SourceBrowserPage.test.tsx`

- [x] Preserve the existing source highlight, chapter loading, abort, invalid-parameter, and three-state availability coverage while adding assertions for the new context and typography controls.
- [x] Keep the existing axe coverage for a highlighted source and multiple referencing nodes.

### Task 4: Scale book selection

**Files:**
- Create: `packages/web/src/components/BookPicker.tsx`
- Create: `packages/web/src/components/BookPicker.test.tsx`
- Modify: `packages/web/src/pages/SourceBrowserPage.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`

- [x] Keep a segmented picker for up to three books and switch desktop layouts with four or more books to a searchable combobox backed by a datalist.
- [x] Use a compact native select on mobile so book selection remains usable without horizontal overflow.
- [x] Preserve the existing `book`/`chapter`/`source` URL semantics through the shared `onSelectBook` callback.
- [x] Add component tests covering the segmented and searchable variants.

### Task 5: Review the implementation

- [ ] Run the focused SourceBrowserPage and component tests.
- [ ] Inspect the `/sources` route at desktop and 375px widths for line length, context visibility, book switching, title deduplication, and font-size controls.
