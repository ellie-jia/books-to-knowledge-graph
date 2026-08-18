# Single-Book Map and Node Detail Rail Implementation Plan

> **For Codex:** REQUIRED SUB-SKILL: Use `subagent-driven-development` only if the user explicitly asks for subagents; otherwise execute this plan inline, one task at a time.

**Goal:** Replace the legacy single-book cards/graph surface with the authored, expandable reading map shown in the approved prototype, and make full node details use the approved push-aside desktop rail while preserving a modal bottom sheet on narrow screens.

**Architecture:** Build a strict pure projection from existing `BookRuntime`, nodes, sources, relations, and ChapterDigest descriptors into a single-book reading model. The pure model never fetches Digest bodies: an expanded ready chapter reuses the existing abortable `ChapterDigest` lazy loader, while an unavailable chapter renders its existing localized state. `BookMapPage` owns URL selection and renders the reading map; it does not create a second knowledge or ordering authority. Full node details remain a shared surface, but desktop uses a new explicitly non-modal `rail` overlay contract registered through the Collection workspace layout, and mobile keeps the existing modal bottom-sheet contract. Existing source, relation, view-reference, URL, and evidence contracts stay authoritative.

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
6. Below the existing `48rem` content-structure breakpoint, the same details use the existing modal bottom sheet with backdrop, scroll lock, focus trap, Escape handling, and focus restoration. The independent `51.9375rem` shared-shell density breakpoint does not change rail versus bottom-sheet behavior.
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
- The pure model projects only the existing outline descriptor `{ chapterKey, digestState, digestPath }`; it never reads a Digest body. When a chapter row is expanded, `ready` mounts the existing `ChapterDigest` component and calls `loadChapterDigest(bookKey, chapterKey, signal)`; collapsing or unmounting aborts that request. `unavailable` renders the existing localized unavailable state without a request. No private analysis files are read.
- Source locations show chapter title and paragraph range from portable `SourceSpan` data. They never expose local filesystem paths.
- Cross-book relation annotations are derived only from runtime relations touching the row's node IDs. The relation direction and type are preserved.
- Links to panorama use the canonical repeated-book relation target defined below. Links to authored views use existing ViewIndex entries; no route is guessed from raw IDs.
- The model rejects missing/duplicate theme keys, unknown nodes, foreign-book nodes/sources, unknown chapters, and dangling relations instead of silently omitting them.

Canonical panorama relation URL:

```text
/collections/<routeKey>/explore/knowledge-canvas?preset=full-graph&book=<fromBookKey>&book=<toBookKey>&relation=<edgeId>
```

The two repeated `book` values are ordered by BookRuntime `displayIndex`, not edge direction. `relation` preserves the authored edge direction. The panorama resolver must verify that the edge is cross-book, its endpoint books are exactly the two selected books, and both endpoint nodes belong to full-graph themes. Invalid or stale parameters are removed with `replace`; they never select a different relation by guesswork.

Matrix cells and exact relations are deliberately separate interaction states:

- clicking a `ThemeRelationMatrix` cell opens the cell inspector with all authored `edgeIds`; it does not write a singular `relation` query and must not choose the first edge;
- each relation rendered inside `PanoramaInspector` has its own localized action; only that action writes the canonical repeated-book URL for the selected `edge.id`;
- an exact Book Map relation annotation may navigate directly to the same canonical URL;
- clearing an exact relation removes only `relation`, preserves the validated repeated `book` pair, and returns to the pair's matrix/cell browsing state.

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
- the pure Book Map model carries Digest descriptors only, while expanded ready rows use the existing abortable lazy loader;
- explicit non-contiguous chapter coverage;
- a matrix cell remains a multi-relation selection until the user chooses one exact relation action;
- Book Map loader data includes the complete Collection BookRuntime roster and `ViewIndex`, with roster identities validated against both `collection.bookKeys` and `viewIndex.books` before canonical relation endpoint order or authored-view links are projected;
- desktop non-modal rail versus mobile modal bottom sheet at the `48rem` content breakpoint, independent of the `51.9375rem` shell-density breakpoint;
- workspace-owned rail registration exposes reactive `railOpen` to an inner workspace frame, with a named failure outside `CollectionWorkspaceRailProvider`;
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

type BookMapDigestDescriptor = {
  chapterKey: string;
  digestState: "ready" | "unavailable";
  digestPath: string | null;
};
```

Define full row, node, Digest-descriptor, source-location, relation-annotation, and authored-view-link shapes. A chapter row carries its `BookRuntime["outline"][number]`-derived descriptor but never a `ChapterDigestRuntime` body. Components must never infer display strings from raw IDs.

**Step 2: Write failing tests for valid projections**

Cover:

- one theme with contiguous chapter coverage;
- non-contiguous coverage producing a gap marker;
- one node spanning two chapters but appearing once;
- multiple nodes in one chapter preserving theme order;
- ready and unavailable Digest descriptors, including exact `digestPath` nullability;
- relation direction/type and the exact repeated-book panorama link;
- relation URLs remain ordered by `BookRuntime.displayIndex` when the roster input is shuffled and the stored edge direction is the reverse of display order;
- source paragraph range and localized-independent raw model values;
- stable output when input maps are constructed in a different insertion order.

**Step 3: Write failing rejection tests**

Cover missing and duplicate theme keys, duplicate node membership, unknown node, foreign-book node, unknown/foreign source, unknown chapter, dangling relation endpoint, and missing/extra/duplicate/ViewIndex-mismatched roster identities.

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/book-map/book-map-model.test.ts
```

Expected: FAIL because the module does not exist.

**Step 4: Implement the pure builder**

Export one public builder with all required authority supplied explicitly. Its inputs are the active `BookRuntime`, collection nodes, sources, relations, the loader-validated complete Collection `BookRuntime[]` roster, and ViewIndex; there is no Digest-body input. Cross-check the roster's `{ bookKey, displayIndex }` identities against `ViewIndex.books`, then order relation URL endpoints by `displayIndex` with `bookKey` as the deterministic final tie-breaker. Reject missing, extra, duplicate, or ViewIndex-mismatched roster entries rather than falling back to edge direction or input order. Put canonical panorama URL construction/parsing in `panorama-routing.ts` and reuse it from Book Map and Explore. Do not import i18n, React, the filesystem, `loadChapterDigest`, or fetch.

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
- Modify: `packages/web/src/components/ChapterDigest.test.tsx`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`

**Step 1: Write component tests from the prototype structure**

Assert:

- header hierarchy and tally;
- theme strand order, active state, authored summary, chapter coverage, and progress;
- correct accessible current-state semantics;
- chapter title and curated node titles both render;
- a chapter row expands inline and collapses without opening an overlay;
- multiple nodes render within one chapter;
- gap markers render for non-contiguous coverage;
- a ready descriptor performs no request before expansion, then mounts the existing `ChapterDigest` loader exactly once after expansion;
- collapsing/unmounting a loading row aborts the request, an error retains the existing retry behavior, and an unavailable descriptor performs no request;
- source location uses a real routed link;
- relation annotations link to the exact panorama target;
- full-node buttons call `onOpenNode(nodeId)`;
- no graph toggle, prototype explanation, or raw identifier label is rendered.

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/book-map/BookMapHeader.test.tsx packages/web/src/book-map/BookThemeStrand.test.tsx packages/web/src/book-map/BookThemeReading.test.tsx packages/web/src/components/ChapterDigest.test.tsx
```

Expected: FAIL because the components do not exist.

**Step 2: Implement semantic, localized components**

Match the prototype's hierarchy and density while using design-system tokens. Use native buttons for row disclosure; do not nest links inside buttons. Keep all tap targets at least 44×44 CSS pixels. `BookThemeReading` mounts the existing `ChapterDigest` component only inside the expanded ready row and passes the exact `bookKey`, outline chapter descriptor, `routeKey`, source-key inventory, and `onOpenNode`; it must not duplicate the loader or preload other chapters.

**Step 3: Verify**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/book-map/BookMapHeader.test.tsx packages/web/src/book-map/BookThemeStrand.test.tsx packages/web/src/book-map/BookThemeReading.test.tsx packages/web/src/components/ChapterDigest.test.tsx
```

Expected: PASS.

**Step 4: Commit**

```fish
git add packages/web/src/book-map/BookMapHeader.tsx packages/web/src/book-map/BookMapHeader.test.tsx packages/web/src/book-map/BookThemeStrand.tsx packages/web/src/book-map/BookThemeStrand.test.tsx packages/web/src/book-map/BookThemeReading.tsx packages/web/src/book-map/BookThemeReading.test.tsx packages/web/src/components/ChapterDigest.test.tsx packages/web/src/i18n/locales/en-US/common.json packages/web/src/i18n/locales/zh-CN/common.json
git commit -m "feat(web): add expandable single-book reading map"
```

## Task 4: Replace the legacy Book Map page atomically

**Files:**

- Modify: `packages/web/src/pages/BookMapPage.tsx`
- Modify: `packages/web/src/pages/BookMapPage.test.tsx`
- Modify: `packages/web/src/pages/ExplorePage.tsx`
- Modify: `packages/web/src/pages/ExplorePage.test.tsx`
- Modify: `packages/web/src/pages/ExploreIndexPage.test.tsx`
- Modify: `packages/web/src/pages/GraphAliasPage.test.tsx`
- Modify: `packages/web/src/explore/explore-routing.ts`
- Modify: `packages/web/src/explore/explore-routing.test.ts`
- Modify: `packages/web/src/explore/KnowledgePanorama.tsx`
- Modify: `packages/web/src/explore/KnowledgePanorama.test.tsx`
- Modify: `packages/web/src/explore/ThemeRelationMatrix.tsx`
- Modify: `packages/web/src/explore/ThemeRelationMatrix.test.tsx`
- Modify: `packages/web/src/explore/PanoramaInspector.tsx`
- Modify: `packages/web/src/explore/PanoramaInspector.test.tsx`
- Modify: `packages/web/src/explore/panorama-inspector-model.ts`
- Modify: `packages/web/src/explore/panorama-inspector-model.test.ts`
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
- `singleBookRedirectTarget()` returns `/collections/<routeKey>/books/<bookKey>` without `?view=graph`; Explore index, `/graph`, and single-book Explore aliases reach that canonical target in one `replace` navigation.
- An externally supplied legacy `view=graph` is still removed with `replace`; no graph surface or toggle renders.
- A valid repeated `book` pair plus `relation=<edgeId>` on full-graph restores the exact relation inspector state.
- A stale edge, non-cross-book edge, wrong endpoint-book pair, duplicate book, or theme-ineligible endpoint is removed with `replace` and does not open another relation.
- Selecting a matrix cell opens the cell inspector with every matching edge and does not write `relation` or choose an edge.
- Selecting one relation action inside that inspector writes the canonical repeated-book relation URL for that exact `edge.id`; clearing it removes only `relation` and preserves the selected books.
- Back/forward navigation restores theme, chapter, and node state.
- Loader errors remain typed and render the existing error boundary.
- The loader requests every `collection.bookKeys` BookRuntime with the same abort signal, returns the exact Collection roster, and rejects a missing or mismatched roster member before rendering.
- The loader loads and returns `ViewIndex` with the same abort signal, then rejects any key, title, or `displayIndex` mismatch among `collection.bookKeys`, the returned `BookRuntime[]`, and `viewIndex.books` before building the model.
- A relation whose stored direction is opposite to Collection display order still links to repeated `book` parameters in `displayIndex`, then `bookKey`, order.

Also assert the page no longer renders `BookOutline`, `ThemeNodeGrid`, `BookKnowledgeCanvas`, or `MobileKnowledgeCanvas`.

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/pages/BookMapPage.test.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/pages/ExploreIndexPage.test.tsx packages/web/src/pages/GraphAliasPage.test.tsx packages/web/src/explore/explore-routing.test.ts packages/web/src/explore/KnowledgePanorama.test.tsx packages/web/src/explore/ThemeRelationMatrix.test.tsx packages/web/src/explore/PanoramaInspector.test.tsx packages/web/src/explore/panorama-inspector-model.test.ts packages/web/src/routes.test.tsx packages/web/src/e1-accessibility.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx
```

Expected: FAIL on the new page contract.

**Step 2: Expand the loader authority and replace the page implementation**

Keep the current loader validation and local-source probing. First load `collection.json`; then load every BookRuntime named by `collection.bookKeys`, `loadViewIndex(routeKey, signal)`, nodes, edges, and sources in one abortable `Promise.all`, using `Promise.all(collection.bookKeys.map((key) => loadBook(key, signal)))` for the roster. Reuse the active entry from that result instead of issuing a second active-book request. Return `bookRoster: readonly BookRuntime[]` and `viewIndex: ViewIndex` together with `book/nodes/edges/sources`.

Validate before rendering that each returned runtime's `key` equals the key used to request it; the roster key sequence and set exactly match `collection.bookKeys`; and `{ bookKey: runtime.key, title: runtime.title, displayIndex: runtime.displayIndex }` exactly matches `viewIndex.books` in its canonical order. Reject a missing, extra, duplicate, title-mismatched, or `displayIndex`-mismatched identity instead of repairing or reordering either authority. Preserve the complete roster even when the active book is first or last by `displayIndex`, and pass the validated `viewIndex` to the pure builder for authored-view links and final identity cross-checks. Do not fetch any Digest body: chapter rows still carry only portable Digest descriptors and `ChapterDigest` remains the expansion-time loader.

Replace only the presentation and URL state. Build the pure descriptor model once from loader data, pass the complete roster to it, and pass the result to the new components. Update `singleBookRedirectTarget()` and its comment so every producer emits the canonical query-free Book Map URL; BookMap's legacy cleanup remains compatibility-only.

Make `ExplorePage` the owner of canonical exact-relation URL state and pass resolved book/relation selection plus callbacks into `KnowledgePanorama`; do not leave a second competing exact-relation authority. Keep cell selection as local, non-canonical inspector state. Extend `PanoramaInspectorSelection` with distinct cell and exact-edge branches, render one localized action per edge in a multi-edge cell, and invoke the exact-edge callback only from that action. Never derive an edge by array position.

The chapter row remains the primary interaction. A visible localized full-node action opens details; do not turn every row click into an overlay.

**Step 3: Remove dead page-only imports and state**

Remove the old graph/cards toggle, outline drawer state, graph rendering, and obsolete helper functions only after the new tests pass. Do not delete shared components still used elsewhere.

**Step 4: Verify**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/pages/BookMapPage.test.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/pages/ExploreIndexPage.test.tsx packages/web/src/pages/GraphAliasPage.test.tsx packages/web/src/explore/explore-routing.test.ts packages/web/src/explore/KnowledgePanorama.test.tsx packages/web/src/explore/ThemeRelationMatrix.test.tsx packages/web/src/explore/PanoramaInspector.test.tsx packages/web/src/explore/panorama-inspector-model.test.ts packages/web/src/routes.test.tsx packages/web/src/e1-accessibility.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx
```

Expected: PASS.

**Step 5: Commit**

```fish
git add packages/web/src/pages/BookMapPage.tsx packages/web/src/pages/BookMapPage.test.tsx packages/web/src/pages/ExplorePage.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/pages/ExploreIndexPage.test.tsx packages/web/src/pages/GraphAliasPage.test.tsx packages/web/src/explore/explore-routing.ts packages/web/src/explore/explore-routing.test.ts packages/web/src/explore/KnowledgePanorama.tsx packages/web/src/explore/KnowledgePanorama.test.tsx packages/web/src/explore/ThemeRelationMatrix.tsx packages/web/src/explore/ThemeRelationMatrix.test.tsx packages/web/src/explore/PanoramaInspector.tsx packages/web/src/explore/PanoramaInspector.test.tsx packages/web/src/explore/panorama-inspector-model.ts packages/web/src/explore/panorama-inspector-model.test.ts packages/web/src/routes.test.tsx packages/web/src/e1-accessibility.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx
git commit -m "refactor(web): replace legacy book map with reading view"
```

## Task 5: Add an explicit non-modal desktop rail contract

**Files:**

- Create: `packages/web/src/components/collection-workspace-rail-context.tsx`
- Create: `packages/web/src/components/collection-workspace-rail-context.test.tsx`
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
- two StrictMode registrations cannot let one cleanup close another live rail state;
- the workspace is already in its rail-open layout state on the first frame in which the rail is visible; there is no passive-effect frame where the fixed rail overlays unshifted content;
- an open `placement="rail"` outside `CollectionWorkspaceRailProvider` throws the named invariant instead of mutating `document.body` or silently degrading;
- existing side/modal/popover/bottom-sheet contracts are unchanged.

Add a responsive test showing the caller uses `rail` at `min-width: 48rem` and switches to `bottom-sheet` below the `48rem` content-structure breakpoint. Prove `48rem–51.9375rem` still uses desktop rail semantics even though the shared shell is compact.

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/components/collection-workspace-rail-context.test.tsx packages/web/src/components/Overlay.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx
```

Expected: FAIL because `rail` is not supported.

**Step 2: Implement `rail` as a separate branch**

Do not add broad booleans such as `modal={false}` to every overlay. The placement must select its own semantics. Define this ownership API in `collection-workspace-rail-context.tsx`:

```ts
type CollectionWorkspaceRailContextValue = {
  readonly railOpen: boolean;
  registerRail(): () => void;
};

function CollectionWorkspaceRailProvider({ children }: { children: ReactNode }): ReactElement;
function useCollectionWorkspaceRail(): CollectionWorkspaceRailContextValue | null;
```

The provider owns a `Set<symbol>` of live registrations, derives reactive `railOpen` state from whether the set is non-empty, and returns an idempotent cleanup closure for each token. Do not expose the mutable set.

Split the layout so provider ownership and state consumption are structurally valid:

```tsx
export function CollectionWorkspaceLayout(): ReactElement {
  return (
    <CollectionWorkspaceRailProvider>
      <CollectionWorkspaceFrame />
    </CollectionWorkspaceRailProvider>
  );
}

function CollectionWorkspaceFrame(): ReactElement {
  const rail = useCollectionWorkspaceRail();
  if (rail === null) throw new Error("CollectionWorkspaceFrame requires CollectionWorkspaceRailProvider");
  // Existing loader/outlet/nav rendering lives here. Apply the class/data attribute from rail.railOpen.
}
```

`CollectionWorkspaceFrame` applies `collection-workspace--rail-open` plus `data-rail-open="true"` only while `rail.railOpen` is true; the attribute is absent, not `"false"`, otherwise. `Overlay` keeps its existing portal, consumes the same context through React, and calls `registerRail()` in `useLayoutEffect` only while `open && placement === "rail"`; its layout-effect cleanup removes the same token on close, unmount, or route replacement. Registration must complete before the browser paints the visible fixed rail so the workspace never renders one frame in its unshifted state. An open rail with no provider throws `Overlay placement="rail" requires CollectionWorkspaceRailProvider`. Other placements never require the provider.

Tests must render the exported layout wrapper, prove that the inner frame observes `false → true → false`, prove synchronously after render/React `act` (without `waitFor` or a passive-effect flush) that the visible rail and workspace class/data attribute coexist, and prove that two simultaneous registrations keep `railOpen=true` until both idempotent cleanup functions have run. Do not implement this with `querySelector`, a global body class, DOM custom events, a passive `useEffect` registration, or a second provider nested inside the frame.

**Step 3: Verify**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/components/collection-workspace-rail-context.test.tsx packages/web/src/components/Overlay.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx
```

Expected: PASS.

**Step 4: Commit**

```fish
git add packages/web/src/components/collection-workspace-rail-context.tsx packages/web/src/components/collection-workspace-rail-context.test.tsx packages/web/src/components/Overlay.tsx packages/web/src/components/Overlay.test.tsx packages/web/src/components/CollectionWorkspaceLayout.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx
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

- responsive placement (`rail` when `(min-width: 48rem)` matches, `bottom-sheet` otherwise; never use the `51.9375rem` shell-density query here);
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
- the rail/bottom-sheet switch occurs at the `48rem` content breakpoint; the `51.9375rem` shared-shell density breakpoint appears only in shell selectors and cannot select node-detail placement;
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
- a `50rem` viewport uses the compact shared shell together with the desktop non-modal rail;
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
- Create: `docs/acceptance/single-book-map-and-node-detail-rail.md`

**Step 1: Prove dead-code scope before deleting**

```fish
rg "BookOutline|ThemeNodeGrid|BookKnowledgeCanvas|MobileKnowledgeCanvas" packages/web/src
```

Delete a component only if no other production route uses it. Do not remove shared Canvas components merely because Book Map stopped using them.

**Step 2: Update stable usage documentation**

Document the new Book Map URL/query behavior and the desktop/mobile node-detail behavior. Do not add phase-specific shell transcripts.

**Step 3: Commit the tested implementation candidate**

Stage only cleanup and stable usage documentation. Do not create or stage acceptance evidence yet:

```fish
git add packages/web/src/pages/BookMapPage.test.tsx docs/product/running-the-app.md
git diff --cached --name-status
git commit -m "chore(web): retire legacy book map presentation"
git status --short
```

If dead files were removed, add their exact paths to the same `git add` before committing. Expected after the commit: `git status --short` prints nothing except unrelated pre-existing files identified before Task 1; no Plan 6 implementation file is dirty.

**Step 4: Capture the clean implementation identity and run the complete regression**

Capture the commit only after the implementation and stable docs are committed:

```fish
set plan6_tested_implementation (git rev-parse HEAD)
git status --short
```

Expected: the status has no Plan 6 changes. Run the regression without modifying tracked implementation files:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npm test
env NODE_OPTIONS=--no-experimental-webstorage npm run typecheck
env NODE_OPTIONS=--no-experimental-webstorage npm run lint
npm run build --workspace @bkg/web
npm run check:bundle --workspace @bkg/web
npm run test:e2e --workspace @bkg/web
npm run test:e2e:published --workspace @bkg/web
git status --short
```

Expected: all test/build commands PASS, and status still has no Plan 6 implementation changes. A test or build that rewrites tracked implementation or formal artifact files is a failure until those deterministic changes are reviewed, committed, and the clean implementation identity is recaptured before rerunning this step.

**Step 5: Complete manual browser checks and write evidence**

Perform the manual checks against `$plan6_tested_implementation`, then create `docs/acceptance/single-book-map-and-node-detail-rail.md`. Under `Build identity`, record the exact value printed by `git show --quiet --format=%H $plan6_tested_implementation` as `Tested implementation commit`. Record browser/version, viewport, input method or screen reader, observed result, and `PASS` status for every check below. Do not mark a row passing without performing it, do not describe the later evidence-only commit as the tested implementation, and do not use an untracked note or `.work` file as the record.

The document must contain these exact sections:

```markdown
# Single-Book Map and Node Detail Rail Acceptance

## Build identity

## Automated regression

## Manual accessibility and responsive checks

## Published artifact journey

## Residual issues
```

Under the manual section, record results for:

- 200% browser text zoom;
- keyboard-only Book Map, rail, and bottom sheet;
- screen-reader landmarks/names;
- desktop rail open while interacting with another theme/chapter;
- narrow-screen focus trap and restoration;
- long translated titles, summaries, and nine-book Collection navigation;
- no page-level horizontal overflow.

**Step 6: Commit acceptance evidence only**

The implementation worktree was clean when testing began; this commit must contain only the durable acceptance record:

```fish
git add docs/acceptance/single-book-map-and-node-detail-rail.md
git diff --cached --name-only
git commit -m "docs(web): record book map acceptance"
git diff --name-only HEAD^..HEAD
git show --quiet --format=%H HEAD^
```

Expected: the staged-name check and committed diff name only `docs/acceptance/single-book-map-and-node-detail-rail.md`, and the final SHA printed for `HEAD^` equals the `Tested implementation commit` recorded in that file. The evidence commit is intentionally one commit later than the implementation it documents.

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
- all automated and manual checks above are recorded as passing in `docs/acceptance/single-book-map-and-node-detail-rail.md` for the clean implementation commit immediately preceding the evidence-only commit;
- `git diff --name-only HEAD^..HEAD` names only the acceptance evidence file, and `HEAD^` equals its recorded `Tested implementation commit`;
- formal published artifacts were rebuilt before the published journey;
- Book Map never renders the legacy graph/cards toggle;
- desktop node details are non-modal and mobile node details remain modal;
- no data or display text is guessed from raw IDs.
