# Explore Demo Visual Convergence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the production Explore index and knowledge-panorama surfaces match the approved `g-knowledge-panorama-codex.html` composition, hierarchy, density, responsive behavior, and inline-detail interaction while preserving Plan 2's runtime contracts, routes, and filtering semantics.

**Architecture:** Treat the approved HTML prototype as the presentation source of truth and the existing ViewIndex/full-graph runtime as the data source of truth. Replace the current dashboard/card composition with a shared editorial hero and mode selector, a flat searchable topic list, a horizontally scrollable book/theme stage with a sticky inspector, and a bounded two-axis matrix. Extend only deterministic Web view models; do not change Compiler, Schema, publication, or authored Canvas/MethodChain contracts.

**Tech Stack:** TypeScript, React 19, React Router 7, react-i18next, CSS design tokens, Vitest, Testing Library, Playwright, Vite.

---

## Prerequisites and execution boundary

Execute this corrective plan after `2026-08-12-explore-index-and-knowledge-panorama.md` has been
implemented. Commit this plan before Task 1 so the final worktree audit can distinguish
implementation changes from plan changes. The approved prototype must already be committed at the
hash below. Before Task 1, record `git status --short` as the baseline; either begin from a clean
worktree or preserve unrelated pre-existing changes and compare the final status byte-for-byte with
that baseline instead of requiring a globally clean worktree.

The visual source of truth is:

- `docs/design/explore-samples/g-knowledge-panorama-codex.html`
- approved SHA-256: `468e3b0a693aa43f380422c56eb6981a2f37b7aabc400da4d31a5dc5a77444b6`
- design-token source: `docs/design/design-system.html`
- design-system SHA-256: `82cd3324472dc12e4f91ba3215cba933fea039a3e7cce8e21e101f4c02404492`

The prototype is normative for composition, reading order, density, relative hierarchy, selection
appearance, sticky behavior, and responsive collapse. Production code may differ only where real
data, localization, accessibility, or small-screen behavior requires it. Do not reinterpret the
prototype into a dashboard, a card grid, separate stacked detail panels, or another visual system.

### Preserve from Plan 2

- ViewIndex schema v2 and all Compiler/runtime validation.
- `/explore`, `/graph`, canonical `full-graph`, authored Canvas, and MethodChain routing.
- Topic search/facet URL semantics and five-item expand/collapse behavior.
- Default first-two-book selection and one-or-two-book comparison rules.
- Theme summaries from `BookRuntime.themes` and matrix relations from real `KnowledgeEdge`s.
- Existing i18n, keyboard, forced-colors, reduced-motion, and touch-target contracts.

### Replace from Plan 2

| Current production presentation | Approved presentation |
| --- | --- |
| pill-like mode navigation above a separate hero | large adjacent two-cell selector after the shared hero |
| gradient/dashboard topic page | paper-like editorial page using design-system surfaces and rules |
| rounded filter card | flat sticky search and facet strip |
| three-column topic cards | compact category rows with visible metadata and arrow |
| separate book cards, theme columns, matrix, and bottom details | one horizontal book/theme stage with a sticky right inspector |
| global `NodeDetails` overlay in full-graph | URL-backed node detail inside the panorama inspector |
| matrix in an unbounded rounded card | bounded two-axis matrix with sticky headers and hatched empty cells |

Authored Canvas and MethodChain views continue to use the existing `NodeDetails` overlay until the
guided-reading plan replaces them. This plan changes node-detail placement only for `full-graph`.

## Fixed production composition

### Shared Explore header

Both `/explore` and `full-graph` render, in this exact order:

1. eyebrow: `探索`;
2. page title: `Collection.name`;
3. one-sentence standfirst: `Collection.description`;
4. total tally: topic-view count and covered/total knowledge points;
5. adjacent two-cell mode selector: `知识全景` and `专题视图`.

The selected cell has the prototype's dark ink background and light text. Its title is materially
larger than its explanatory line. At less than `42rem`, the two cells stack vertically. The mode
selector is navigation, not a tab widget: use links and `aria-current="page"`.

### Topic-view index

After the shared header, render:

1. the fixed explanatory paragraph and total-view summary;
2. a sticky flat tools region containing search, type facets, book facets, result count, and reset;
3. question, cross-book, and method sections in that order;
4. compact list rows; each category shows five rows by default, then `展开其余 X 个` or `收起`.

Book facets use union semantics; type facets use union semantics; the two facet groups and search
intersect. Preserve existing query parameters and history behavior. The sticky tools region must not
use a floating rounded card or shadow.

### Knowledge panorama stage

After the shared header, render the prototype's stage:

- for two to four books, a non-interactive connection-band silhouette; hide it for five or more;
- a horizontal rail of book columns in `displayIndex, bookKey` order;
- each column contains one book selector followed by all of that book's theme selectors;
- all books remain in the rail; selected books control the matrix, not column visibility;
- default selection is the first two books;
- the rail is horizontally scrollable by touch, mouse, trackpad, Shift+wheel, and keyboard;
- the right inspector remains sticky on wide screens and follows the stage on narrow screens;
- selecting a theme shows its summary and nodes in the inspector;
- selecting a matrix cell shows all real relations for that pair in the same inspector;
- selecting a node replaces the inspector body and writes `?node=<id>`;
- closing/back from a node removes `node` with `replace` and restores the containing theme detail;
- direct node deep links open the correct inline inspector on first render.

The stage uses one coherent surface. Do not restore a separate book rail, theme-grid section, bottom
theme-detail card, bottom relation-detail card, or full-graph overlay.

### Inline panorama inspector

The inspector has four mutually exclusive states:

| State | Content |
| --- | --- |
| empty | concise instruction to select a theme or relation |
| theme | book/theme identity, authored summary, node list, matching topic-view links |
| relation cell | theme pair, relation types, every edge explanation, endpoint titles, matching topic-view links |
| node | back to theme, type/book/theme, summary, in-book structural position, semantic relations, sources, topic-view links |

Node structural position is derived only from `followed_by` edges: incoming endpoints are previous,
outgoing endpoints are next, each sorted by node ID after preserving edge direction. Semantic
relations exclude `followed_by` and `branches_to`. Sources are resolved from `node.sourceKeys`; a
missing source remains a hard runtime error. Topic-view links use `buildNodeViewReferences` for a
node. A relation cell links to ViewIndex entries whose `nodeIds` contain both endpoints of at least
one cell edge, sorted by priority then key.

### Relation matrix

- Place the book with more themes on rows; preserve Plan 2's deterministic tie-break.
- Set the scroll region to `max-height: 68vh` and allow both-axis scrolling.
- Keep the header row and first column sticky.
- Use design-system book colors on headings, not solid decorative cards.
- Render non-empty cells as buttons with relation labels.
- Render empty cells as non-interactive hatched cells, not disabled buttons.
- Clicking a row/column heading selects that theme in the inspector.
- Clicking a non-empty cell selects that relation pair in the inspector.
- Expose isolated-theme counts as text below the table when a selected book pair has themes with no
  relation cells.

## File map

### Create

- `packages/web/src/components/ExploreSurfaceHeader.tsx` — shared hero, tally, and mode selector.
- `packages/web/src/components/ExploreSurfaceHeader.test.tsx` — semantic order and active-link tests.
- `packages/web/src/explore/panorama-inspector-model.ts` — pure theme/cell/node inspector derivation.
- `packages/web/src/explore/panorama-inspector-model.test.ts` — provenance, source, sequence, and link tests.
- `packages/web/src/explore/PanoramaBookThemeStage.tsx` — horizontal book/theme rail and selection controls.
- `packages/web/src/explore/PanoramaBookThemeStage.test.tsx` — arbitrary-book and keyboard-scroll tests.
- `packages/web/src/explore/PanoramaConnectionBand.tsx` — prototype's non-interactive relation silhouette.
- `packages/web/src/explore/PanoramaConnectionBand.test.tsx` — selection emphasis and many-book hiding.
- `packages/web/src/explore/PanoramaInspector.tsx` — accessible inline inspector renderer.
- `packages/web/src/explore/PanoramaInspector.test.tsx` — all four states and navigation tests.
- `packages/web/src/explore/explore-visual-contract.test.ts` — approved prototype hashes and product tokens.
- `packages/web/e2e/explore-visual-convergence.spec.ts` — fixture-backed responsive and screenshot checks.
- `packages/web/e2e/explore-visual-convergence.spec.ts-snapshots/*.png` — four approved desktop/mobile baselines.
- `packages/web/e2e/explore-visual-convergence-published.spec.ts` — real published smoke without route mocks.

### Modify

- `docs/product/product-spec.md` — make the prototype composition and inline panorama inspector contractual.
- `packages/web/src/components/ExploreModeSwitch.tsx` — present counts/descriptions inside the two cells.
- `packages/web/src/components/ExploreModeSwitch.test.tsx` — selected style semantics and destinations.
- `packages/web/src/pages/ExploreIndexPage.tsx` — shared header and flat list composition.
- `packages/web/src/pages/ExploreIndexPage.test.tsx` — DOM order, list rows, sticky tools, expansion.
- `packages/web/src/pages/ExplorePage.tsx` — inline node state for panorama, overlay only elsewhere.
- `packages/web/src/pages/ExplorePage.test.tsx` — deep-link/history and overlay boundary.
- `packages/web/src/explore/explore-index-model.ts` — shared unfiltered Explore surface statistics.
- `packages/web/src/explore/explore-index-model.test.ts` — full-graph exclusion and node-union tests.
- `packages/web/src/explore/knowledge-panorama-model.ts` — expose all themes and deterministic book relation counts.
- `packages/web/src/explore/knowledge-panorama-model.test.ts` — nine-book and count derivation tests.
- `packages/web/src/explore/KnowledgePanorama.tsx` — assemble header, stage, inspector, and matrix.
- `packages/web/src/explore/KnowledgePanorama.test.tsx` — integrated selection and inspector tests.
- `packages/web/src/explore/ThemeRelationMatrix.tsx` — sticky bounded table and inspector callbacks.
- `packages/web/src/explore/ThemeRelationMatrix.test.tsx` — cell semantics and isolated themes.
- `packages/web/src/styles.css` — replace Plan 2 dashboard blocks with prototype-aligned CSS.
- `packages/web/src/design-tokens.test.ts` — migrate the existing Plan-2 Explore selectors and lock typography, radii, rules, widths, and breakpoints.
- `packages/web/src/i18n/locales/zh-CN/common.json` — new visible copy.
- `packages/web/src/i18n/locales/en-US/common.json` — exact English counterparts.
- `packages/web/src/i18n/i18n.test.ts` — locale key parity.
- `packages/web/src/e2-accessibility.test.tsx` — index, panorama, and inline inspector axe coverage.
- `packages/web/e2e/runtime-fixtures.ts` — nine-book visual fixture with real themes/nodes/edges/sources.
- `packages/web/playwright.config.ts` — ignore the published-only visual spec.
- `packages/web/playwright.published.config.ts` — include the published-only visual spec.
- `packages/web/e2e/explore-surfaces-layout.spec.ts` — retain behavior checks but target the converged DOM.
- `packages/web/e2e/explore-surfaces-published.spec.ts` — retain real-data checks but target the converged DOM.
- `packages/web/src/build/published-e2e-contract.test.ts` — keep default/published Playwright spec selection explicit.

### Delete after atomic migration

- `packages/web/src/explore/PanoramaBookRail.tsx`
- `packages/web/src/explore/PanoramaBookRail.test.tsx`
- `packages/web/src/explore/ThemeDetails.tsx`
- `packages/web/src/explore/ThemeDetails.test.tsx`

Do not delete `NodeDetails`; authored Canvas, MethodChain, and Book Map still use it.

---

### Task 1: Freeze the approved visual contract

**Files:**
- Modify: `docs/product/product-spec.md`
- Create: `packages/web/src/explore/explore-visual-contract.test.ts`

- [ ] **Step 1: Write the failing contract test**

Create a test that reads both approved design files, verifies the exact hashes listed above, and
requires the product specification to contain these exact tokens:

```ts
const requiredContractTokens = [
  "Explore visual source of truth: g-knowledge-panorama-codex.html",
  "topic index: editorial rows, not a card grid",
  "panorama: horizontal book/theme stage plus sticky inspector",
  "full-graph node details render inline in the panorama inspector",
  "matrix viewport: max-height 68vh with sticky row and column headings",
] as const;
```

Use `createHash("sha256")`; resolve paths from `import.meta.url`, never from the process working
directory.

- [ ] **Step 2: Run the test and verify the product contract fails**

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/explore-visual-contract.test.ts
```

Expected: FAIL because the product specification does not yet contain the five tokens.

- [ ] **Step 3: Add the fixed product decisions**

Add a dedicated subsection to `docs/product/product-spec.md` containing the fixed composition,
inspector states, matrix behavior, responsive collapse, and the explicit boundary that other guided
views retain overlays. Do not describe the prototype as inspiration; identify it as the visual source
of truth.

- [ ] **Step 4: Run the contract test**

Expected: PASS.

- [ ] **Step 5: Commit**

```fish
git add docs/product/product-spec.md packages/web/src/explore/explore-visual-contract.test.ts
git commit -m "docs(web): lock explore prototype presentation contract"
```

### Task 2: Build the shared editorial Explore header

**Files:**
- Create: `packages/web/src/components/ExploreSurfaceHeader.tsx`
- Create: `packages/web/src/components/ExploreSurfaceHeader.test.tsx`
- Modify: `packages/web/src/components/ExploreModeSwitch.tsx`
- Modify: `packages/web/src/components/ExploreModeSwitch.test.tsx`
- Modify: `packages/web/src/explore/explore-index-model.ts`
- Modify: `packages/web/src/explore/explore-index-model.test.ts`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/i18n/i18n.test.ts`

- [ ] **Step 1: Write failing semantic-order tests**

Lock this interface:

```ts
export type ExploreSurfaceHeaderProps = {
  readonly routeKey: string;
  readonly collectionTitle: string;
  readonly collectionDescription: string;
  readonly activeMode: "panorama" | "topics";
  readonly bookCount: number;
  readonly topicViewCount: number;
  readonly coveredNodeCount: number;
  readonly totalNodeCount: number;
};
```

Assert that the header order is eyebrow, `h1`, description, tally, navigation; both mode links have
a title and explanatory line; only `activeMode` receives `aria-current="page"`; destinations remain
canonical. Add and test this shared unfiltered statistic function:

```ts
export type ExploreSurfaceStats = {
  readonly topicViewCount: number;
  readonly coveredNodeCount: number;
  readonly totalNodeCount: number;
};

export function exploreSurfaceStats(index: ViewIndex): ExploreSurfaceStats {
  const topicEntries = index.entries.filter((entry) => classifyExploreEntry(entry) !== null);
  return {
    topicViewCount: topicEntries.length,
    coveredNodeCount: new Set(topicEntries.flatMap((entry) => entry.nodeIds)).size,
    totalNodeCount: index.totalNodeCount,
  };
}
```

Assert it excludes `full-graph`, counts the union rather than summing node counts, and does not
change when the user filters the topic list. Assert Chinese and English locale trees expose
identical keys.

- [ ] **Step 2: Run the tests**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/components/ExploreSurfaceHeader.test.tsx packages/web/src/components/ExploreModeSwitch.test.tsx packages/web/src/explore/explore-index-model.test.ts packages/web/src/i18n/i18n.test.ts
```

Expected: FAIL because `ExploreSurfaceHeader` does not exist and the switch lacks descriptive lines.

- [ ] **Step 3: Implement the shared header**

`ExploreSurfaceHeader` owns the editorial markup. `ExploreModeSwitch` becomes presentational and
receives all counts plus `activeMode`; it must not infer active state from `useLocation`.

Use this exact accessible structure:

```tsx
<header className="explore-surface-header">
  <p className="explore-surface-eyebrow">{t("common:exploreSurface.eyebrow")}</p>
  <h1>{collectionTitle}</h1>
  <p className="explore-surface-standfirst">{collectionDescription}</p>
  <p className="explore-surface-tally">
    {t("common:exploreSurface.tally", { bookCount, viewCount: topicViewCount, coveredNodeCount, totalNodeCount })}
  </p>
  <ExploreModeSwitch
    routeKey={routeKey}
    activeMode={activeMode}
    topicViewCount={topicViewCount}
    coveredNodeCount={coveredNodeCount}
    totalNodeCount={totalNodeCount}
  />
</header>
```

- [ ] **Step 4: Run the focused tests and typecheck**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/components/ExploreSurfaceHeader.test.tsx packages/web/src/components/ExploreModeSwitch.test.tsx packages/web/src/explore/explore-index-model.test.ts packages/web/src/i18n/i18n.test.ts
npm run typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```fish
git add packages/web/src/components/ExploreSurfaceHeader.tsx packages/web/src/components/ExploreSurfaceHeader.test.tsx packages/web/src/components/ExploreModeSwitch.tsx packages/web/src/components/ExploreModeSwitch.test.tsx packages/web/src/explore/explore-index-model.ts packages/web/src/explore/explore-index-model.test.ts packages/web/src/i18n
git commit -m "feat(web): add shared editorial explore header"
```

### Task 3: Converge the topic index on the prototype list layout

**Files:**
- Modify: `packages/web/src/pages/ExploreIndexPage.tsx`
- Modify: `packages/web/src/pages/ExploreIndexPage.test.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/design-tokens.test.ts`

- [ ] **Step 1: Write failing composition tests**

Assert the page renders `ExploreSurfaceHeader` before a fixed explanatory paragraph, then a tools
region, result status, and category sections. Assert entries use `.explore-topic-row`, not
`.explore-index-card`; the first five items are visible; expand and collapse preserve query params;
book facets remain union filters. Add CSS contract assertions for:

```ts
const expectedTopicTokens = {
  pageMaxWidth: "var(--page-max-width)",
  toolsPosition: "sticky",
  rowRadius: "0",
  listColumns: "1fr",
  modeBreakpoint: "42rem",
} as const;
```

- [ ] **Step 2: Verify failure**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/pages/ExploreIndexPage.test.tsx packages/web/src/design-tokens.test.ts
```

Expected: FAIL because the page still renders dashboard cards and the old hero ordering.

- [ ] **Step 3: Replace the index composition**

Keep all loader, URL, filter, grouping, and expansion logic. Replace only JSX and the associated CSS
block. Every topic row must render, in order: involved books, node count, title, conclusion, reason,
and an accessible directional mark. Category headings and tools remain sticky without shadows or
rounded floating containers. The result/reset row must have `var(--space-4)` bottom padding so it
does not touch the tools boundary.

- [ ] **Step 4: Run focused tests and the route suite**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/pages/ExploreIndexPage.test.tsx packages/web/src/routes.test.tsx packages/web/src/design-tokens.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```fish
git add packages/web/src/pages/ExploreIndexPage.tsx packages/web/src/pages/ExploreIndexPage.test.tsx packages/web/src/styles.css packages/web/src/design-tokens.test.ts
git commit -m "refactor(web): match topic index editorial layout"
```

### Task 4: Extend the panorama model for the all-book stage

**Files:**
- Modify: `packages/web/src/explore/knowledge-panorama-model.ts`
- Modify: `packages/web/src/explore/knowledge-panorama-model.test.ts`

- [ ] **Step 1: Write failing nine-book model tests**

Change the model contract to expose every book's themes while keeping `selectedThemes` as a derived
compatibility field until Task 6 deletes it:

```ts
export type KnowledgePanoramaModel = {
  readonly books: readonly PanoramaBook[];
  readonly themesByBook: Readonly<Record<string, readonly PanoramaTheme[]>>;
  readonly selectedBookKeys: readonly string[];
  readonly selectedThemes: Readonly<Record<string, readonly PanoramaTheme[]>>;
  readonly relationCountByBookPair: Readonly<Record<string, number>>;
  readonly relationCountByBookKey: Readonly<Record<string, number>>;
  readonly matrix: PanoramaMatrix | null;
};
```

`relationCountByBookKey[bookKey]` counts unique cross-book edges between that book and the first
selected comparison anchor. The anchor itself receives the total unique cross-book edges to the
other selected book, or zero when only one book is selected. `relationCountByBookPair` uses the
canonical `${lowerBookKey}|${higherBookKey}` key and counts each edge ID once. Reject edges with
unknown endpoints. Test nine books, deterministic order, all theme inventories, default first two
selections, anchor preservation, and zero relations.

- [ ] **Step 2: Verify failure**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/knowledge-panorama-model.test.ts
```

Expected: FAIL because the model exposes only selected themes and no counts.

- [ ] **Step 3: Implement deterministic derivation**

Reuse `themesForBook`, `bookSort`, and existing matrix derivation. Build a `nodeBookKey` map once;
count only edges whose endpoint books are both non-null and different. Do not fetch, infer, or write
new runtime data.

- [ ] **Step 4: Run the model tests and typecheck**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/knowledge-panorama-model.test.ts
npm run typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```fish
git add packages/web/src/explore/knowledge-panorama-model.ts packages/web/src/explore/knowledge-panorama-model.test.ts
git commit -m "feat(web): expose all-book panorama stage model"
```

### Task 5: Build the horizontal book/theme stage

**Files:**
- Create: `packages/web/src/explore/PanoramaBookThemeStage.tsx`
- Create: `packages/web/src/explore/PanoramaBookThemeStage.test.tsx`
- Create: `packages/web/src/explore/PanoramaConnectionBand.tsx`
- Create: `packages/web/src/explore/PanoramaConnectionBand.test.tsx`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Write failing interaction tests**

Lock this interface:

```ts
export type PanoramaBookThemeStageProps = {
  readonly books: readonly PanoramaBook[];
  readonly themesByBook: Readonly<Record<string, readonly PanoramaTheme[]>>;
  readonly selectedBookKeys: readonly string[];
  readonly relationCountByBookKey: Readonly<Record<string, number>>;
  readonly activeThemeId: string | null;
  readonly onSelectBook: (bookKey: string) => void;
  readonly onSelectTheme: (themeId: string) => void;
};
```

Test nine book columns, every theme visible without changing comparison selection, `aria-pressed`
on books and themes, 44×44 targets, ArrowLeft/ArrowRight horizontal movement, Home/End, Shift+wheel,
touch-scrollable overflow, and reduced-motion using `auto` scrolling.

Also test the connection band: it renders an `aria-hidden` SVG for two to four books, emphasizes
the selected book pair, uses `relationCountByBookPair` only for geometry/emphasis, accepts no click
handler, and returns `null` for five or more books exactly as the prototype does.

- [ ] **Step 2: Verify failure**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/PanoramaBookThemeStage.test.tsx packages/web/src/explore/PanoramaConnectionBand.test.tsx
```

Expected: FAIL because the two components do not exist.

- [ ] **Step 3: Implement the stage and remove the old rail**

Render one `role="list"` horizontal scroller. Each `role="listitem"` contains a book selector and its
theme selectors. Expose a visible `显示 X–Y / N 本` status driven by measured scroll position. Do not
virtualize; the runtime Collection remains bounded and all selectors must remain keyboard reachable.
Leave `PanoramaBookRail` untouched until Task 6 performs the atomic import migration.

Implement the band with SVG paths whose endpoints are derived from the ordered book count; do not
measure the DOM and do not place relation labels inside it. Its only purpose is the prototype's
quiet visual silhouette.

- [ ] **Step 4: Run the focused suite**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/PanoramaBookThemeStage.test.tsx packages/web/src/explore/PanoramaConnectionBand.test.tsx
```

Expected: PASS.

- [ ] **Step 5: Stage the atomic replacement for the later integration commit**

Do not commit yet: `KnowledgePanorama` still imports the old rail. Task 6 commits the atomic
replacement.

### Task 6: Build the inline inspector and integrate the panorama stage

**Files:**
- Create: `packages/web/src/explore/panorama-inspector-model.ts`
- Create: `packages/web/src/explore/panorama-inspector-model.test.ts`
- Create: `packages/web/src/explore/PanoramaInspector.tsx`
- Create: `packages/web/src/explore/PanoramaInspector.test.tsx`
- Modify: `packages/web/src/explore/knowledge-panorama-model.ts`
- Modify: `packages/web/src/explore/knowledge-panorama-model.test.ts`
- Modify: `packages/web/src/explore/KnowledgePanorama.tsx`
- Modify: `packages/web/src/explore/KnowledgePanorama.test.tsx`
- Modify: `packages/web/src/pages/ExplorePage.tsx`
- Modify: `packages/web/src/pages/ExplorePage.test.tsx`
- Delete: `packages/web/src/explore/PanoramaBookRail.tsx`
- Delete: `packages/web/src/explore/PanoramaBookRail.test.tsx`
- Delete: `packages/web/src/explore/ThemeDetails.tsx`
- Delete: `packages/web/src/explore/ThemeDetails.test.tsx`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Write failing pure-model tests**

Define:

```ts
export type PanoramaInspectorSelection =
  | { readonly kind: "empty" }
  | { readonly kind: "theme"; readonly themeId: string }
  | { readonly kind: "cell"; readonly cell: PanoramaRelationCell }
  | { readonly kind: "node"; readonly nodeId: string; readonly returnThemeId: string };

export function buildPanoramaInspectorModel(input: {
  readonly selection: PanoramaInspectorSelection;
  readonly panorama: KnowledgePanoramaModel;
  readonly books: readonly BookRuntime[];
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly sources: readonly SourceSpan[];
  readonly viewIndex: ViewIndex;
  readonly routeKey: string;
}): PanoramaInspectorModel;
```

Test all four states, missing references, previous/next `followed_by` derivation, semantic relation
exclusion, source order following `node.sourceKeys`, node view references, cell view references, and
stable sorting. Resolve the node's book title and `localSourceFingerprint` from `books`; the
inspector must reuse `SourceQuoteItem` so source availability, fingerprint mismatch, context, and
chapter-link behavior remain identical to the existing NodeDetails contract. A node deep link
outside the currently selected books still resolves its containing theme and adjusts book selection
through the panorama selection callback.

- [ ] **Step 2: Write failing component and route tests**

Assert the inspector is an `aside`, not a modal/dialog; theme nodes replace the inspector content;
Back restores the theme; direct `?node=` opens inline; close uses history replace; and a panorama
never mounts `NodeDetails`. Assert authored Canvas still mounts `NodeDetails` and preserves push,
replace, Escape, and focus restoration.

- [ ] **Step 3: Run the tests**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/panorama-inspector-model.test.ts packages/web/src/explore/PanoramaInspector.test.tsx packages/web/src/explore/KnowledgePanorama.test.tsx packages/web/src/pages/ExplorePage.test.tsx
```

Expected: FAIL because the inspector files and new page integration do not exist.

- [ ] **Step 4: Implement the pure model and inspector**

Keep URL ownership in `ExplorePage`. Pass `activeNodeId`, `onOpenNode`, and `onCloseNode` into
`KnowledgePanorama`; keep theme/cell selection local to `KnowledgePanorama`. Pass books, sources,
ViewIndex, and routeKey directly—never refetch them. `PanoramaInspector` renders semantic sections
from the pure model, reuses `SourceQuoteItem` for Sources, and uses links for topic views.

- [ ] **Step 5: Assemble the stage and inspector**

`KnowledgePanorama` renders exactly:

```tsx
<ExploreSurfaceHeader
  routeKey={routeKey}
  collectionTitle={collectionTitle}
  collectionDescription={collectionDescription}
  activeMode="panorama"
  bookCount={books.length}
  topicViewCount={surfaceStats.topicViewCount}
  coveredNodeCount={surfaceStats.coveredNodeCount}
  totalNodeCount={surfaceStats.totalNodeCount}
/>
<PanoramaConnectionBand
  books={model.books}
  selectedBookKeys={model.selectedBookKeys}
  relationCountByBookPair={model.relationCountByBookPair}
/>
<p className="panorama-stage-hint">{t("common:panorama.stageHint")}</p>
<div className="panorama-stage">
  <PanoramaBookThemeStage
    books={model.books}
    themesByBook={model.themesByBook}
    selectedBookKeys={model.selectedBookKeys}
    relationCountByBookKey={model.relationCountByBookKey}
    activeThemeId={activeThemeId}
    onSelectBook={handleSelectBook}
    onSelectTheme={handleSelectTheme}
  />
  <PanoramaInspector model={inspectorModel} onBack={handleInspectorBack} onOpenNode={onOpenNode} />
</div>
{model.matrix === null ? (
  <PanoramaComparisonPrompt />
) : (
  <ThemeRelationMatrix
    matrix={model.matrix}
    edges={edges}
    onSelectTheme={handleSelectTheme}
    onSelectCell={handleSelectCell}
  />
)}
```

Add `collectionTitle`, `collectionDescription`, `sources`, and `viewIndex` to
`KnowledgePanorama` props. Derive
`surfaceStats` with `exploreSurfaceStats(viewIndex)`. Define the small comparison prompt inside
`KnowledgePanorama.tsx`; do not create a one-use component file.

Delete the old rail and theme details only after the new imports compile. Remove the global
`NodeDetails` branch only when `isPanorama`; leave it unchanged for authored views. Once no caller
uses it, remove the temporary `selectedThemes` compatibility field from
`KnowledgePanoramaModel` and update its model tests in the same commit.

`ExplorePage` currently renders a visually-hidden `h1` for every Explore child. Because
`ExploreSurfaceHeader` owns the panorama's visible `h1`, conditionally omit the legacy hidden `h1`
for `isPanorama` only. Add a test proving panorama has exactly one `h1` while authored Canvas and
MethodChain views retain their existing page heading.

- [ ] **Step 6: Run focused tests and typecheck**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/panorama-inspector-model.test.ts packages/web/src/explore/PanoramaBookThemeStage.test.tsx packages/web/src/explore/PanoramaConnectionBand.test.tsx packages/web/src/explore/PanoramaInspector.test.tsx packages/web/src/explore/KnowledgePanorama.test.tsx packages/web/src/pages/ExplorePage.test.tsx
npm run typecheck
```

Expected: PASS.

- [ ] **Step 7: Commit the atomic stage/inspector replacement**

```fish
git add packages/web/src/explore packages/web/src/pages/ExplorePage.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/styles.css
git commit -m "refactor(web): align panorama stage and inline inspector"
```

### Task 7: Converge the relation matrix

**Files:**
- Modify: `packages/web/src/explore/ThemeRelationMatrix.tsx`
- Modify: `packages/web/src/explore/ThemeRelationMatrix.test.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/design-tokens.test.ts`

- [ ] **Step 1: Write failing matrix tests**

Assert a caption is present; table header and row-header classes are sticky; the scroll wrapper has
the 68vh contract; empty cells are non-interactive and hatched; non-empty cells expose all relation
labels and call `onSelectCell`; theme headings call `onSelectTheme`; isolated themes are counted and
announced below the table.

- [ ] **Step 2: Verify failure**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/ThemeRelationMatrix.test.tsx packages/web/src/design-tokens.test.ts
```

Expected: FAIL because the current matrix lacks the caption, isolated summary, and full sticky
contract.

- [ ] **Step 3: Implement the bounded matrix**

Use semantic `<table>`, `<caption>`, `<thead>`, `<tbody>`, and row headings. Empty cells render a
`span` with `aria-hidden="true"`; never render disabled buttons. Keep relation explanations in the
inspector rather than duplicating them in table accessible names.

- [ ] **Step 4: Run focused tests**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/ThemeRelationMatrix.test.tsx packages/web/src/explore/KnowledgePanorama.test.tsx packages/web/src/design-tokens.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```fish
git add packages/web/src/explore/ThemeRelationMatrix.tsx packages/web/src/explore/ThemeRelationMatrix.test.tsx packages/web/src/styles.css packages/web/src/design-tokens.test.ts
git commit -m "refactor(web): match panorama matrix interaction design"
```

### Task 8: Lock responsive, accessibility, and visual behavior

**Files:**
- Modify: `packages/web/src/e2-accessibility.test.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/design-tokens.test.ts`
- Modify: `packages/web/e2e/runtime-fixtures.ts`
- Create: `packages/web/e2e/explore-visual-convergence.spec.ts`
- Create: `packages/web/e2e/explore-visual-convergence.spec.ts-snapshots/explore-index-desktop-chromium-darwin.png`
- Create: `packages/web/e2e/explore-visual-convergence.spec.ts-snapshots/explore-panorama-desktop-chromium-darwin.png`
- Create: `packages/web/e2e/explore-visual-convergence.spec.ts-snapshots/explore-index-mobile-chromium-darwin.png`
- Create: `packages/web/e2e/explore-visual-convergence.spec.ts-snapshots/explore-panorama-mobile-chromium-darwin.png`
- Modify: `packages/web/e2e/explore-surfaces-layout.spec.ts`
- Modify: `packages/web/playwright.config.ts`

- [ ] **Step 1: Expand the fixture to nine books**

Add nine valid `BookRuntime`s with at least one theme each. Give the first two books multiple themes,
real cross-book edges, nodes, and SourceSpans so the stage, inspector, and matrix all render. Keep
all existing Schema cross-validation valid; do not mock component models directly.

- [ ] **Step 2: Write failing browser journeys**

Cover these viewports:

```ts
const viewports = [
  { width: 1440, height: 1000 },
  { width: 1024, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
] as const;
```

At each viewport verify no document-level horizontal overflow, mode-selector collapse, stage scroll,
sticky inspector/matrix headers when applicable, visible focus, theme→node→back interaction, and
matrix cell→relation interaction. Add `test.describe` blocks using `forcedColors: "active"` and
`reducedMotion: "reduce"`. In the existing Vitest-based
`packages/web/src/e2-accessibility.test.tsx`, add axe coverage for index, empty inspector, theme
inspector, cell inspector, and node inspector; do not add a second Playwright axe dependency. At
1440×1000 and 390×844, pass `explore-index-desktop.png`,
`explore-panorama-desktop.png`, `explore-index-mobile.png`, and
`explore-panorama-mobile.png` to `toHaveScreenshot`; the current Chromium project and default
Playwright template append `-chromium-darwin`, producing the four exact files listed above. Mask no
page content; disable only the caret with the Playwright screenshot option. Guard only the four
screenshot assertions with `process.platform === "darwin"`; all behavioral assertions still run on
every platform. If another platform becomes an approved visual-baseline host, add and review that
platform's generated files rather than renaming or reusing Darwin pixels.

- [ ] **Step 3: Run the browser tests and confirm visual mismatch**

```fish
npm run test:e2e --workspace @bkg/web -- explore-visual-convergence.spec.ts
```

Expected: FAIL until all prototype-aligned CSS is complete.

- [ ] **Step 4: Finish CSS convergence using design tokens**

Remove the old `.panorama-book-rail`, `.panorama-theme-columns`, `.panorama-theme-details`,
`.panorama-relation-details`, `.explore-index-card`, and gradient dashboard rules. Use only existing
design-system font-size, color, spacing, width, radius, and rule tokens. Add no arbitrary hex color
or unrelated type scale. Wide stage uses `minmax(0, 1fr) minmax(18rem, 24rem)`; below `60rem` it
stacks. The book/theme rail remains horizontal at every width.

- [ ] **Step 5: Run unit, browser, forced-colors, and reduced-motion tests**

First open the actual page and the approved prototype side by side. Only after the landmark order,
density, type hierarchy, and spacing agree, generate the four baselines:

```fish
npm run test:e2e --workspace @bkg/web -- explore-visual-convergence.spec.ts --update-snapshots
```

Then run without snapshot updates:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/e2-accessibility.test.tsx packages/web/src/design-tokens.test.ts
npm run test:e2e --workspace @bkg/web -- explore-visual-convergence.spec.ts explore-surfaces-layout.spec.ts
```

Expected: PASS.

- [ ] **Step 6: Perform the native 200% text-zoom check**

In a real Chrome browser, set text/page zoom to 200% at 1280×800. Verify the header, mode selector,
topic tools, stage, inspector, and matrix remain operable; horizontal scrolling is allowed only
inside the stage and matrix. Record the observation in the implementation commit message body.
Do not simulate this with CSS `zoom`, transforms, viewport scaling, or `deviceScaleFactor`.

- [ ] **Step 7: Commit**

```fish
git add packages/web/src/e2-accessibility.test.tsx packages/web/src/styles.css packages/web/src/design-tokens.test.ts packages/web/e2e/runtime-fixtures.ts packages/web/e2e/explore-visual-convergence.spec.ts packages/web/e2e/explore-visual-convergence.spec.ts-snapshots packages/web/e2e/explore-surfaces-layout.spec.ts packages/web/playwright.config.ts
git commit -m "test(web): lock explore visual convergence"
```

### Task 9: Verify the real published Collection and visual source

**Files:**
- Create: `packages/web/e2e/explore-visual-convergence-published.spec.ts`
- Modify: `packages/web/e2e/explore-surfaces-published.spec.ts`
- Modify: `packages/web/playwright.config.ts`
- Modify: `packages/web/playwright.published.config.ts`
- Modify: `packages/web/src/build/published-e2e-contract.test.ts`

- [ ] **Step 1: Add the published-only spec selection contract**

Ensure the default config ignores the new published-only visual spec and the published config
includes both published Explore specs. Extend the existing
`packages/web/src/build/published-e2e-contract.test.ts` read-only config contract with both
assertions; keep Playwright selection assertions out of the visual hash test.

- [ ] **Step 2: Write a no-mock published journey**

Use the formal negotiation Collection. Assert the topic index uses rows, the full panorama uses the
book/theme stage, selecting a formal theme opens its authored summary, selecting a formal node opens
the inline inspector with source and view links, and a non-empty matrix cell opens its real edge
explanation. Do not intercept `/data`, `/skills`, or `/local-sources`.

- [ ] **Step 3: Rebuild and publish before serving**

```fish
npm run build
npm run compile -- publish --route negotiation-strategy--a13f2c --route regenerative-growing--477e79
```

Expected: both routes publish successfully and root `dist/` contains the current Web chunks.

- [ ] **Step 4: Run the published tests**

```fish
npm run test:e2e:published --workspace @bkg/web -- explore-visual-convergence-published.spec.ts explore-surfaces-published.spec.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```fish
git add packages/web/e2e/explore-visual-convergence-published.spec.ts packages/web/e2e/explore-surfaces-published.spec.ts packages/web/playwright.config.ts packages/web/playwright.published.config.ts packages/web/src/build/published-e2e-contract.test.ts
git commit -m "test(web): verify published explore presentation"
```

### Task 10: Run the complete regression and audit the story

**Files:**
- Modify only if a failure proves a missing in-scope migration.

- [ ] **Step 1: Run static checks**

```fish
npm run typecheck
npm run lint
npm run build
npm run check:bundle --workspace @bkg/web
```

Expected: PASS.

- [ ] **Step 2: Run all Node tests under Node 26-safe settings**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npm test
```

Expected: PASS.

- [ ] **Step 3: Run the complete default and published browser suites**

```fish
npm run test:e2e --workspace @bkg/web
npm run test:e2e:published --workspace @bkg/web
```

Expected: PASS.

- [ ] **Step 4: Audit changed files and whitespace across this plan's commit range**

If the plan commit is immediately before Task 1 and Tasks 1–9 produced eight implementation commits
(Task 5 is committed atomically with Task 6):

```fish
git diff --check HEAD~8..HEAD
git diff --name-only HEAD~8..HEAD
git log --oneline --reverse HEAD~8..HEAD
git status --short
```

Expected: no whitespace errors; only the files listed by this plan changed; eight coherent
Conventional Commits appear. If execution began clean, the worktree is clean. Otherwise compare
`git status --short` with the recorded pre-Task-1 baseline and require all unrelated pre-existing
entries to be unchanged, with no new implementation residue.

- [ ] **Step 5: Visually compare against the approved prototype**

Open production index and panorama beside
`docs/design/explore-samples/g-knowledge-panorama-codex.html` at 1440×1000. Compare these exact
landmarks: header order, two-cell selector, topic tools and rows, horizontal book/theme stage,
sticky inspector, matrix density, typography hierarchy, dividers, and whitespace rhythm. Any
material composition difference is a failed acceptance, even when unit tests pass.

## Definition of done

- The production Explore surfaces are recognizably the approved Demo, not a dashboard-inspired
  reinterpretation.
- ViewIndex v2, routes, filters, matrix derivation, publication, and authored guided views retain
  their existing data contracts.
- Both modes share the same editorial header and adjacent large mode selector.
- The topic index is a searchable/faceted editorial list with five-item expansion.
- All books and themes appear in one horizontal stage; selected books control comparison only.
- Theme, cell, and node details occupy one sticky inspector.
- `?node=` remains deep-linkable and history-safe without mounting a full-graph overlay.
- The relation matrix has bounded two-axis scrolling, sticky headings, and non-interactive hatched
  empty cells.
- Nine-book fixture, formal published data, 320–1440px layouts, forced colors, reduced motion,
  keyboard use, touch targets, and axe checks pass.
- Native 200% zoom is manually verified in a real browser.
- No new Compiler, Schema, publication, Canvas, MethodChain, or relation-catalog behavior is added.
