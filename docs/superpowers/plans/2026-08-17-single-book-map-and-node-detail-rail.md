# Single-Book Map and Node Detail Rail Implementation Plan

> **For Codex:** REQUIRED SUB-SKILL: Use `subagent-driven-development` only if the user explicitly asks for subagents; otherwise execute this plan inline, one task at a time.

**Goal:** Replace the legacy single-book cards/graph surface with the authored, expandable reading map shown in the approved prototype, and make full node details use the approved push-aside desktop rail while preserving a modal bottom sheet on narrow screens.

**Architecture:** Build a strict pure projection from existing `BookRuntime`, nodes, sources, relations, and ChapterDigests into a single-book reading model. `BookMapPage` owns URL selection and renders the reading map; it does not create a second knowledge or ordering authority. Full node details remain a shared surface, but desktop uses a new explicitly non-modal `rail` overlay contract and mobile keeps the existing modal bottom-sheet contract. Existing source, relation, view-reference, URL, and evidence contracts stay authoritative.

**Tech Stack:** React 19, TypeScript, React Router, i18next, Zod runtime data, Vitest, Testing Library, Playwright, CSS design-system tokens.

---

## Execution assumptions and fixed decisions

This plan begins after the shared shell, Explore index/panorama, guided-reading surfaces, collection discovery/delivery surfaces, and retired `/connections` route work have landed.

The following prototypes are normative visual inputs, not runtime files:

- `docs/design/explore-samples/i-book-map-codex.html`
  - SHA-256: `aafb01e3a25d3fccd31e46404e79e1c556b95b78ff3d8e45c9dbb17cd2cba111`
- `docs/design/explore-samples/h-question-solving.html`
  - SHA-256: `2e28654ff719c03a595cf528cd8114d48fd3747d3b5d58a2bc3ae19a95961312`

If either hash changes before implementation, stop and review the changed prototype before updating the hash contract. Do not silently accept a different visual reference.

Fixed product decisions:

1. The single-book map is a thematic, chapter-grounded reading list. It is not a graph and has no cards/graph toggle.
2. Theme order comes from `BookRuntime.themes`. Chapter order comes from `BookRuntime.outline`. Node order inside a theme comes from that theme's `nodeIds`.
3. A chapter row expands inline. The ordinary reading path does not force a node overlay.
4. A full-node action and a valid deep link `?node=<nodeId>` open the shared node-detail surface.
5. The desktop node-detail surface is a fixed push-aside rail with no backdrop, no body-scroll lock, no focus trap, and no `aria-modal` claim. The page remains operable.
6. Below the existing shared-shell density breakpoint, the same details use the existing modal bottom sheet with backdrop, scroll lock, focus trap, Escape handling, and focus restoration.
7. The new rail behavior is an explicit placement contract. Do not weaken existing `side`, `modal`, `popover`, or `bottom-sheet` overlays.
8. Cross-book relationships remain inline annotations in the book map and link back to the exact panorama state. They do not recreate the retired Connections page.
9. The prototype's explanatory design notes are not product content and must never render in the Web app.
10. No Parser, curation, or authored-authority schema change is required. This phase is a projection and interaction change over current portable runtime data.

## Canonical projection rules

The pure model must apply these rules mechanically:

- Every `book.themes[]` entry becomes exactly one theme section.
- Every theme node is resolved from the collection node inventory and must belong to the active book.
- Every `node.sourceKeys[]` entry is resolved. Its source must belong to the active book and resolve to a chapter in `book.outline`.
- A node is placed once, under the earliest outline chapter referenced by its resolved sources. If it references more than one chapter, expose all chapter keys and `spansChapters: true`; do not duplicate the node.
- Nodes sharing the same placement chapter remain in authored theme-node order.
- Theme chapter rows are sorted by outline order. Missing outline positions between rows become explicit gap markers; non-contiguous coverage must not be rendered as a continuous range.
- A chapter row may contain multiple curated nodes.
- ChapterDigest content is read only through the existing BookRuntime outline digest contract. `ready` exposes the portable digest; `unavailable` renders a localized unavailable state; no private analysis files are read.
- Source locations show chapter title and paragraph range from portable `SourceSpan` data. They never expose local filesystem paths.
- Cross-book relation annotations are derived only from runtime relations touching the row's node IDs. The relation direction and type are preserved.
- Links to panorama use the canonical repeated-book relation target defined below. Links to authored views use existing ViewIndex entries; no route is guessed from raw IDs.
- The model rejects missing/duplicate theme keys, unknown nodes, foreign-book nodes/sources, unknown chapters, and dangling relations instead of silently omitting them.

Canonical panorama relation URL:

```text
/collections/<routeKey>/explore/knowledge-canvas?preset=full-graph&book=<fromBookKey>&book=<toBookKey>&relation=<edgeId>
```

The two repeated `book` values are ordered by BookRuntime `displayIndex`, not edge direction. `relation` preserves the authored edge direction. The panorama resolver must verify that the edge is cross-book, its endpoint books are exactly the two selected books, and both endpoint nodes belong to full-graph themes. Invalid or stale parameters are removed with `replace`; they never select a different relation by guesswork.

## Task 1: Lock the product and visual contracts

**Files:**

- Modify: `docs/product/product-spec.md`
- Create: `packages/web/src/book-map/book-map-product-contract.test.ts`
- Create: `packages/web/src/book-map/book-map-visual-contract.test.ts`

**Step 1: Write failing product-contract tests**

Add assertions that the product spec states all ten fixed decisions above, including:

- list-first single-book map;
- inline chapter expansion;
- four-level evidence drill-down: theme summary → node summary → ChapterDigest → paragraph location;
- explicit non-contiguous chapter coverage;
- desktop non-modal rail versus mobile modal bottom sheet;
- no retired graph toggle and no prototype design-note copy.

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/book-map/book-map-product-contract.test.ts
```

Expected: FAIL because the stable product contract does not yet describe the new surface.

**Step 2: Write the visual-reference contract**

The visual test must:

- read both prototype files;
- assert the exact SHA-256 hashes listed above;
- assert the book-map prototype contains the theme strand, chapter rows, inline details, gap treatment, and source-location patterns used by this plan;
- assert the question prototype contains the push-aside `.npanel` desktop contract and narrow bottom-sheet contract;
- assert production CSS will use named design tokens rather than copying prototype-only hard-coded presentation notes.

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/book-map/book-map-visual-contract.test.ts
```

Expected: FAIL until the test file and documented contract exist.

**Step 3: Update the product spec**

Document data ownership, URL behavior, responsive behavior, accessibility semantics, and the explicit exclusions. State that Book Map themes and nodes are projections of portable authored runtime data, not a new authority.

**Step 4: Verify**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/book-map/book-map-product-contract.test.ts packages/web/src/book-map/book-map-visual-contract.test.ts
```

Expected: PASS.

**Step 5: Commit**

```fish
git add docs/product/product-spec.md packages/web/src/book-map/book-map-product-contract.test.ts packages/web/src/book-map/book-map-visual-contract.test.ts
git commit -m "docs(web): define single-book map and node detail rail"
```

## Task 2: Build the strict single-book projection

**Files:**

- Create: `packages/web/src/book-map/book-map-model.ts`
- Create: `packages/web/src/book-map/book-map-model.test.ts`
- Create: `packages/web/src/explore/panorama-routing.ts`
- Create: `packages/web/src/explore/panorama-routing.test.ts`

**Step 1: Define complete output types**

The model must expose, at minimum:

```ts
type BookMapReadingModel = {
  book: {
    bookKey: string;
    title: string;
    author: string | null;
    displayIndex: number;
    colorToken: string;
    focusSummary: string;
    chapterCount: number;
    nodeCount: number;
    themeCount: number;
  };
  themes: BookMapTheme[];
  nodeIds: string[];
};

type BookMapTheme = {
  key: string;
  title: string;
  summary: string;
  nodeCount: number;
  chapterCount: number;
  coverageRuns: Array<{ startOrder: number; endOrder: number }>;
  rows: Array<BookMapChapterRow | BookMapChapterGap>;
};
```

Define full row, node, Digest, source-location, relation-annotation, and authored-view-link shapes. Components must never infer display strings from raw IDs.

**Step 2: Write failing tests for valid projections**

Cover:

- one theme with contiguous chapter coverage;
- non-contiguous coverage producing a gap marker;
- one node spanning two chapters but appearing once;
- multiple nodes in one chapter preserving theme order;
- ready and unavailable Digest states;
- relation direction/type and the exact repeated-book panorama link;
- source paragraph range and localized-independent raw model values;
- stable output when input maps are constructed in a different insertion order.

**Step 3: Write failing rejection tests**

Cover missing and duplicate theme keys, duplicate node membership, unknown node, foreign-book node, unknown/foreign source, unknown chapter, and dangling relation endpoint.

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/book-map/book-map-model.test.ts
```

Expected: FAIL because the module does not exist.

**Step 4: Implement the pure builder**

Export one public builder with all required authority supplied explicitly. Put canonical panorama URL construction/parsing in `panorama-routing.ts` and reuse it from Book Map and Explore. Do not import i18n, React, the filesystem, or fetch.

**Step 5: Verify**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/book-map/book-map-model.test.ts packages/web/src/explore/panorama-routing.test.ts
```

Expected: PASS.

**Step 6: Commit**

```fish
git add packages/web/src/book-map/book-map-model.ts packages/web/src/book-map/book-map-model.test.ts packages/web/src/explore/panorama-routing.ts packages/web/src/explore/panorama-routing.test.ts
git commit -m "feat(web): project portable single-book reading maps"
```

## Task 3: Implement the book-map reading components

**Files:**

- Create: `packages/web/src/book-map/BookMapHeader.tsx`
- Create: `packages/web/src/book-map/BookMapHeader.test.tsx`
- Create: `packages/web/src/book-map/BookThemeStrand.tsx`
- Create: `packages/web/src/book-map/BookThemeStrand.test.tsx`
- Create: `packages/web/src/book-map/BookThemeReading.tsx`
- Create: `packages/web/src/book-map/BookThemeReading.test.tsx`
- Modify: `packages/web/src/i18n/locales/en.ts`
- Modify: `packages/web/src/i18n/locales/zh-CN.ts`

**Step 1: Write component tests from the prototype structure**

Assert:

- header hierarchy and tally;
- theme strand order, active state, authored summary, chapter coverage, and progress;
- correct accessible current-state semantics;
- chapter title and curated node titles both render;
- a chapter row expands inline and collapses without opening an overlay;
- multiple nodes render within one chapter;
- gap markers render for non-contiguous coverage;
- ready Digest fields and unavailable state;
- source location uses a real routed link;
- relation annotations link to the exact panorama target;
- full-node buttons call `onOpenNode(nodeId)`;
- no graph toggle, prototype explanation, or raw identifier label is rendered.

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/book-map/BookMapHeader.test.tsx packages/web/src/book-map/BookThemeStrand.test.tsx packages/web/src/book-map/BookThemeReading.test.tsx
```

Expected: FAIL because the components do not exist.

**Step 2: Implement semantic, localized components**

Match the prototype's hierarchy and density while using design-system tokens. Use native buttons for row disclosure; do not nest links inside buttons. Keep all tap targets at least 44×44 CSS pixels.

**Step 3: Verify**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/book-map/BookMapHeader.test.tsx packages/web/src/book-map/BookThemeStrand.test.tsx packages/web/src/book-map/BookThemeReading.test.tsx
```

Expected: PASS.

**Step 4: Commit**

```fish
git add packages/web/src/book-map/BookMapHeader.tsx packages/web/src/book-map/BookMapHeader.test.tsx packages/web/src/book-map/BookThemeStrand.tsx packages/web/src/book-map/BookThemeStrand.test.tsx packages/web/src/book-map/BookThemeReading.tsx packages/web/src/book-map/BookThemeReading.test.tsx packages/web/src/i18n/locales/en.ts packages/web/src/i18n/locales/zh-CN.ts
git commit -m "feat(web): add expandable single-book reading map"
```

## Task 4: Replace the legacy Book Map page atomically

**Files:**

- Modify: `packages/web/src/pages/BookMapPage.tsx`
- Modify: `packages/web/src/pages/BookMapPage.test.tsx`
- Modify: `packages/web/src/pages/ExplorePage.tsx`
- Modify: `packages/web/src/pages/ExplorePage.test.tsx`
- Modify: `packages/web/src/explore/KnowledgePanorama.tsx`
- Modify: `packages/web/src/explore/KnowledgePanorama.test.tsx`
- Modify: `packages/web/src/routes.test.tsx`
- Modify: `packages/web/src/e1-accessibility.test.tsx`
- Modify: `packages/web/src/components/CollectionWorkspaceLayout.test.tsx`

**Step 1: Rewrite the tests before production code**

Lock these URL rules:

- `theme=<themeKey>` selects the theme; absent selects the first theme; invalid is removed with `replace`.
- A valid `chapter=<chapterKey>` opens that chapter. If it belongs to another theme, select that theme deterministically. Invalid chapter is removed with `replace`.
- Clicking the open chapter removes `chapter` without losing unrelated search parameters.
- A valid `node=<nodeId>` opens details; close removes only `node` with `replace`.
- A foreign or unknown node is removed.
- Legacy `view=graph` is removed with `replace`; no graph surface or toggle renders.
- A valid repeated `book` pair plus `relation=<edgeId>` on full-graph restores the exact relation inspector state.
- A stale edge, non-cross-book edge, wrong endpoint-book pair, duplicate book, or theme-ineligible endpoint is removed with `replace` and does not open another relation.
- Selecting a panorama relation writes the canonical repeated-book relation URL; clearing it removes only `relation` and preserves the selected books.
- Back/forward navigation restores theme, chapter, and node state.
- Loader errors remain typed and render the existing error boundary.

Also assert the page no longer renders `BookOutline`, `ThemeNodeGrid`, `BookKnowledgeCanvas`, or `MobileKnowledgeCanvas`.

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/pages/BookMapPage.test.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/explore/KnowledgePanorama.test.tsx packages/web/src/routes.test.tsx packages/web/src/e1-accessibility.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx
```

Expected: FAIL on the new page contract.

**Step 2: Replace the page implementation**

Keep the current loader validation and local-source probing. Replace only the presentation and URL state. Build the pure model once from loader data and pass it to the new components. Make `ExplorePage` the owner of canonical panorama URL state and pass resolved book/relation selection plus callbacks into `KnowledgePanorama`; do not leave a second competing local selection authority.

The chapter row remains the primary interaction. A visible localized full-node action opens details; do not turn every row click into an overlay.

**Step 3: Remove dead page-only imports and state**

Remove the old graph/cards toggle, outline drawer state, graph rendering, and obsolete helper functions only after the new tests pass. Do not delete shared components still used elsewhere.

**Step 4: Verify**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/pages/BookMapPage.test.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/explore/KnowledgePanorama.test.tsx packages/web/src/routes.test.tsx packages/web/src/e1-accessibility.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx
```

Expected: PASS.

**Step 5: Commit**

```fish
git add packages/web/src/pages/BookMapPage.tsx packages/web/src/pages/BookMapPage.test.tsx packages/web/src/pages/ExplorePage.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/explore/KnowledgePanorama.tsx packages/web/src/explore/KnowledgePanorama.test.tsx packages/web/src/routes.test.tsx packages/web/src/e1-accessibility.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx
git commit -m "refactor(web): replace legacy book map with reading view"
```

## Task 5: Add an explicit non-modal desktop rail contract

**Files:**

- Modify: `packages/web/src/components/Overlay.tsx`
- Modify: `packages/web/src/components/Overlay.test.tsx`
- Modify: `packages/web/src/components/CollectionWorkspaceLayout.tsx`
- Modify: `packages/web/src/components/CollectionWorkspaceLayout.test.tsx`

**Step 1: Write failing behavior tests**

Add `placement="rail"` tests proving:

- no backdrop is rendered;
- body scrolling is not locked;
- focus is not trapped;
- the surface is a named complementary/region landmark, not a modal dialog;
- Escape closes it;
- opening another rail updates content without remounting a backdrop;
- the workspace gets a rail-open layout state and cleanup removes it;
- existing side/modal/popover/bottom-sheet contracts are unchanged.

Add a responsive test showing the caller can switch to `bottom-sheet` at the shared breakpoint and receives the existing modal semantics.

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/components/Overlay.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx
```

Expected: FAIL because `rail` is not supported.

**Step 2: Implement `rail` as a separate branch**

Do not add broad booleans such as `modal={false}` to every overlay. The placement must select its own semantics. Ensure layout-state cleanup runs on unmount and route change.

**Step 3: Verify**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/components/Overlay.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx
```

Expected: PASS.

**Step 4: Commit**

```fish
git add packages/web/src/components/Overlay.tsx packages/web/src/components/Overlay.test.tsx packages/web/src/components/CollectionWorkspaceLayout.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx
git commit -m "feat(web): add non-modal node detail rail"
```

## Task 6: Converge shared node details on the approved overlay

**Files:**

- Modify: `packages/web/src/components/NodeDetails.tsx`
- Modify: `packages/web/src/components/NodeDetails.test.tsx`
- Modify: `packages/web/src/explore/KnowledgePanorama.tsx`
- Modify: `packages/web/src/explore/KnowledgePanorama.test.tsx`
- Modify: `packages/web/src/explore/KnowledgeCanvas.tsx`
- Modify: `packages/web/src/explore/KnowledgeCanvas.test.tsx`
- Modify: `packages/web/src/pages/BookMapPage.tsx`
- Modify: `packages/web/src/pages/BookMapPage.test.tsx`

**Step 1: Define the caller contract**

Add explicit props for:

- responsive placement (`rail` desktop, `bottom-sheet` mobile);
- initial disclosure section: `sources`, `relations`, or `views`;
- optional structural sequence `{ previous, current, next }`;
- existing relation-node navigation;
- existing source expansion and chapter navigation;
- existing view-reference navigation.

Never infer the initial disclosure or sequence from a CSS class.

**Step 2: Write failing NodeDetails tests**

Match `h-question-solving.html`:

- quiet back/close control, serif node title, metadata, summary;
- Sources & original text disclosure with count;
- Related knowledge disclosure with count, relation type/direction, other-node action, clamped explanation and expansion;
- optional previous/current/next structural position;
- Other views disclosure with count and routed links;
- the requested initial section alone is open;
- a missing sequence is omitted, not fabricated;
- selecting a related node updates the rail and URL;
- Escape and close preserve focus restoration appropriate to each responsive placement.

Also test that local source fingerprint/probe behavior and `SourceQuoteItem` actions are unchanged.

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/components/NodeDetails.test.tsx packages/web/src/explore/KnowledgePanorama.test.tsx packages/web/src/explore/KnowledgeCanvas.test.tsx packages/web/src/pages/BookMapPage.test.tsx
```

Expected: FAIL on the new composition.

**Step 3: Implement the shared detail composition**

Keep source text, relations, and view references sourced from existing runtime contracts. The Book Map supplies sequence from current theme-node order. Authored Canvas supplies sequence from its canonical `nodeIds`. Panorama supplies sequence only where its current theme has an authored node order.

Entry behavior:

- figure/canvas node → `sources` initially open;
- guided step → `relations` initially open when a relation triggered entry, otherwise `sources`;
- Book Map full-node action → `sources` initially open.

**Step 4: Verify**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/components/NodeDetails.test.tsx packages/web/src/explore/KnowledgePanorama.test.tsx packages/web/src/explore/KnowledgeCanvas.test.tsx packages/web/src/pages/BookMapPage.test.tsx
```

Expected: PASS.

**Step 5: Commit**

```fish
git add packages/web/src/components/NodeDetails.tsx packages/web/src/components/NodeDetails.test.tsx packages/web/src/explore/KnowledgePanorama.tsx packages/web/src/explore/KnowledgePanorama.test.tsx packages/web/src/explore/KnowledgeCanvas.tsx packages/web/src/explore/KnowledgeCanvas.test.tsx packages/web/src/pages/BookMapPage.tsx packages/web/src/pages/BookMapPage.test.tsx
git commit -m "refactor(web): unify node details in responsive rail"
```

## Task 7: Apply the visual system and responsive layout

**Files:**

- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/design-tokens.test.ts`
- Create: `packages/web/src/book-map/book-map-layout-contract.test.ts`
- Create: `packages/web/src/components/node-detail-rail-layout.test.ts`

**Step 1: Write failing CSS contract tests**

Lock the prototype-derived structure while requiring current design tokens:

- Book Map uses the same content width and page gutters as Explore.
- Desktop uses a 19rem sticky theme strand plus fluid reading column.
- Theme progress, book identity, relation type, and source location use tokenized colors.
- Chapter rows are border-led editorial list items, not cards.
- Rail width is 30rem and shifts the collection workspace without shrinking below its documented readable minimum.
- The rail has no backdrop on desktop.
- Narrow screens use a bottom sheet capped at 78vh.
- 44×44 targets, visible focus, forced-colors support, and reduced-motion behavior remain explicit.
- No selector globally alters unrelated `.source-quote*`, overlay, Canvas, or panorama styles.

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/design-tokens.test.ts packages/web/src/book-map/book-map-layout-contract.test.ts packages/web/src/components/node-detail-rail-layout.test.ts
```

Expected: FAIL until CSS is added.

**Step 2: Implement CSS by component namespace**

Port visual measurements from the prototypes into named Book Map and node-rail selectors, then replace raw colors, font stacks, and spacing with the repository's design tokens. Do not copy prototype reset rules or global element rules.

**Step 3: Verify CSS contracts and production build**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/design-tokens.test.ts packages/web/src/book-map/book-map-layout-contract.test.ts packages/web/src/components/node-detail-rail-layout.test.ts
env NODE_OPTIONS=--no-experimental-webstorage npm run typecheck
env NODE_OPTIONS=--no-experimental-webstorage npm run lint
npm run build --workspace @bkg/web
npm run check:bundle --workspace @bkg/web
```

Expected: PASS.

**Step 4: Commit**

```fish
git add packages/web/src/styles.css packages/web/src/design-tokens.test.ts packages/web/src/book-map/book-map-layout-contract.test.ts packages/web/src/components/node-detail-rail-layout.test.ts
git commit -m "feat(web): style book map and node detail rail"
```

## Task 8: Add development E2E coverage

**Files:**

- Create: `packages/web/e2e/book-map-node-detail-layout.spec.ts`
- Modify: `packages/web/e2e/runtime-fixtures.ts`
- Modify: `packages/web/playwright.config.ts`

**Step 1: Extend fixtures deliberately**

Provide a valid portable book with:

- at least three themes;
- a non-contiguous theme;
- two nodes in one chapter;
- one multi-chapter node;
- one ready and one unavailable Digest;
- one cross-book relation and one authored-view reference.

Keep fixture reverse source indexes exact.

**Step 2: Write no-implementation E2E assertions**

Cover desktop and narrow layouts:

- open Collection Overview → current Book Map route;
- theme selection and sticky strand;
- expand/collapse a chapter;
- URL back/forward restoration;
- source paragraph link;
- relation link to exact panorama state;
- open full node details;
- desktop rail has no backdrop and the page remains operable;
- narrow details are a modal bottom sheet;
- Escape and close restore focus;
- no horizontal page overflow at 320px;
- forced-colors and reduced-motion `test.describe` blocks.

Run:

```fish
npm run test:e2e --workspace @bkg/web -- book-map-node-detail-layout.spec.ts
```

Expected: PASS after implementation.

**Step 3: Commit**

```fish
git add packages/web/e2e/book-map-node-detail-layout.spec.ts packages/web/e2e/runtime-fixtures.ts packages/web/playwright.config.ts
git commit -m "test(web): cover book map and node detail layouts"
```

## Task 9: Add published artifact coverage

**Files:**

- Create: `packages/web/e2e/book-map-node-detail-published.spec.ts`
- Modify: `packages/web/playwright.published.config.ts`
- Modify: `packages/web/playwright.config.ts`
- Modify: `packages/web/src/build/published-e2e-contract.test.ts`

**Step 1: Register the spec in the correct configurations**

The published spec must be in published `testMatch` and default `testIgnore`. Lock that with the existing read-only configuration contract test.

**Step 2: Write a no-mock formal journey**

Using the published negotiation Collection:

- enter the new single-book map from Overview;
- verify authored theme summary and at least one real chapter/node row;
- expand a row and verify Digest/source location;
- open the full node detail rail;
- verify one source, one relation, and one authored view reference;
- navigate to the source and back without losing Book Map state.

Do not intercept `/data`, `/skills`, or `/local-sources`.

Run:

```fish
npm run test:e2e:published --workspace @bkg/web -- book-map-node-detail-published.spec.ts
```

Expected: PASS against rebuilt formal dist.

**Step 3: Commit**

```fish
git add packages/web/e2e/book-map-node-detail-published.spec.ts packages/web/playwright.published.config.ts packages/web/playwright.config.ts packages/web/src/build/published-e2e-contract.test.ts
git commit -m "test(web): verify published book map journey"
```

## Task 10: Remove obsolete page code and complete regression

**Files:**

- Modify only if now unused: `packages/web/src/components/BookOutline.tsx`
- Modify only if now unused: `packages/web/src/components/BookOutline.test.tsx`
- Modify only if now unused: `packages/web/src/components/ThemeNodeGrid.tsx`
- Modify only if now unused: `packages/web/src/components/ThemeNodeGrid.test.tsx`
- Modify: `packages/web/src/pages/BookMapPage.test.tsx`
- Modify: `docs/product/running-the-app.md`

**Step 1: Prove dead-code scope before deleting**

```fish
rg "BookOutline|ThemeNodeGrid|BookKnowledgeCanvas|MobileKnowledgeCanvas" packages/web/src
```

Delete a component only if no other production route uses it. Do not remove shared Canvas components merely because Book Map stopped using them.

**Step 2: Update stable usage documentation**

Document the new Book Map URL/query behavior and the desktop/mobile node-detail behavior. Do not add phase-specific shell transcripts.

**Step 3: Run the complete regression**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npm test
env NODE_OPTIONS=--no-experimental-webstorage npm run typecheck
env NODE_OPTIONS=--no-experimental-webstorage npm run lint
npm run build --workspace @bkg/web
npm run check:bundle --workspace @bkg/web
npm run test:e2e --workspace @bkg/web
npm run test:e2e:published --workspace @bkg/web
```

Expected: all commands PASS.

**Step 4: Complete manual browser checks**

Record results for:

- 200% browser text zoom;
- keyboard-only Book Map, rail, and bottom sheet;
- screen-reader landmarks/names;
- desktop rail open while interacting with another theme/chapter;
- narrow-screen focus trap and restoration;
- long translated titles, summaries, and nine-book Collection navigation;
- no page-level horizontal overflow.

**Step 5: Commit cleanup and docs**

Stage only files actually changed:

```fish
git add packages/web/src/pages/BookMapPage.test.tsx docs/product/running-the-app.md
git commit -m "chore(web): retire legacy book map presentation"
```

If dead files were removed, add their exact paths to the same `git add` before committing.

## Final acceptance

Before Task 1, capture the baseline:

```fish
set plan6_base (git rev-parse HEAD)
```

After all task commits:

```fish
git diff --check $plan6_base..HEAD
git status --short
git log --oneline $plan6_base..HEAD
```

Acceptance requires:

- `git diff --check` is clean;
- the worktree contains no new uncommitted Plan 6 files;
- unrelated pre-existing files remain untouched;
- all automated and manual checks above are recorded as passing;
- formal published artifacts were rebuilt before the published journey;
- Book Map never renders the legacy graph/cards toggle;
- desktop node details are non-modal and mobile node details remain modal;
- no data or display text is guessed from raw IDs.
