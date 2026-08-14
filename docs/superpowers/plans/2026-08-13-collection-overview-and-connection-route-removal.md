# Collection Overview and Connection Route Removal Implementation Plan

> **For Codex:** REQUIRED SUB-SKILL: Use `subagent-driven-development` only if the user explicitly asks for subagents; otherwise execute this plan inline, one task at a time.

**Goal:** Rebuild the multi-book Collection overview as the approved editorial bookshelf and relationship summary, and remove the standalone `/connections` Web surface without deleting the curated relationship data that powers the overview, panorama, guided views, and Collection Skill.

**Architecture:** Keep `collection.json`, BookRuntime, `nodes.json`, `edges.json`, and `views/overview.json` as the only runtime truth. Add a pure overview projection model that cross-validates those files and feeds two focused reading components: a vertical book shelf with inline theme summaries, and an expandable list of all curated cross-book relationships. Remove the old catalog route and its UI-only filtering model. The semantic `connections.yaml` authority, Compiler connection stage, schemas, and emitted relationship edges remain unchanged.

**Tech Stack:** TypeScript 5.7, React 19, React Router 7, i18next, Vitest/Testing Library, Playwright, CSS design tokens from `packages/web/src/styles.css` and `docs/design/design-system.html`.

---

## Execution boundary and prerequisites

Execute this plan after the following plans are present in the branch:

1. `2026-08-12-shared-page-shell-and-design-system.md`
2. `2026-08-12-explore-index-and-knowledge-panorama.md`
3. `2026-08-13-explore-demo-visual-convergence.md`
4. `2026-08-12-guided-reading-view.md`
5. `2026-08-12-collection-discovery-and-delivery-surfaces.md`

The normative visual composition is:

```text
docs/design/explore-samples/j-collection-overview-codex.html
SHA-256 e473594ad7df6ac2f0b1a5e4103645bfe4b799e1f4ed94cc9e06aa18eef632c2
```

The prototype is normative for typography, section order, vertical book sheets, theme chips, inline theme disclosure, relationship rows, rules, spacing, and responsive stacking. It is **not** normative for its remaining `recommended` flag or “推荐” UI. Product decisions made after the prototype override those two details:

- production shows relationships in `overview.connections` authority order;
- production does not read `recommendedConnectionKeys` to select, order, label, or hide relationships;
- the initial list shows four relationships, followed by `展开其余 N 条`; the expanded state shows all relationships and a `收起` control;
- no card or row displays a “推荐” badge;
- `recommendedConnectionKeys` remains in runtime schema v2 for compatibility and is ignored by this page; this plan does not migrate the schema or Compiler.

### Hard deletion boundary

Delete only the standalone Web catalog surface:

```text
/collections/:routeKey/connections
```

There is no redirect. After implementation, the old URL must render the existing `RouteErrorPage` inside `AppShell`.

Do **not** delete or rename any of these semantic contracts:

- `curation/collections/<routeKey>/connections.yaml`;
- the workflow `connections` semantic-curation stage;
- `CollectionOverview.connections` or `recommendedConnectionKeys`;
- cross-book `KnowledgeEdge` records;
- connection presentation targets;
- the panorama relationship matrix;
- relationship content in Collection Skill modules.

### Dirty-worktree safety

This worktree may contain uncommitted Plan 3/4 implementation work. Before execution, record the exact baseline:

```fish
cd /Users/yijing/projects/books-to-knowledge-graph/.worktrees/explore-ui-samples
git status --short
git log --oneline -12
```

Do not stage or rewrite unrelated files. Commit this plan separately before implementation:

```fish
git add docs/superpowers/plans/2026-08-13-collection-overview-and-connection-route-removal.md
git commit -m "docs: plan collection overview and connection route removal"
```

Expected: only the plan is included in that commit.

## Fixed product contract

### Multi-book overview reading order

The production overview uses this order:

1. eyebrow `概览`;
2. Collection name;
3. Collection description;
4. tally: book count, total theme count, total selected node count, cross-book relationship count;
5. degraded/source-maintenance status, only when present;
6. `书架` with one vertical sheet per book;
7. `这些书为什么放在一起` with all curated relationship rows;
8. a quiet link to the knowledge panorama for global matrix exploration.

Single-book Collections continue to redirect directly to the Book Map. They never render this multi-book overview.

### Book sheet contract

Each book sheet contains only runtime-derived content:

- stable `displayIndex` and `colorToken`;
- short `title`, with `fullTitle` exposed through the existing accessible tooltip behavior;
- `author`;
- counts for `themes.length`, `outline.length`, and `nodeIds.length`;
- `focusSummary`;
- all BookRuntime themes, in BookRuntime order;
- each theme's node count and full authored `summary`;
- a direct link to `/collections/:routeKey/books/:bookKey`.

Theme chips use a solid marker when any node in that theme participates in an `overview.connections[].nodeIds` relationship, and a hollow marker otherwise. This is a factual derived state, not a quality or completion judgment. Only one theme summary per book may be expanded at a time. Selecting an already open theme collapses it. Theme interaction never changes the URL.

The shelf is vertical and does not introduce a horizontal carousel. Nine books remain readable as nine stacked sheets.

### Relationship list contract

Every `overview.connections` entry is represented exactly once, in input order. Each row shows:

- translated semantic relation type;
- authored connection title;
- the two referenced node titles;
- the two participating short book titles;
- authored explanation;
- `查看专题视图` only when `target !== null`, using `exploreHref(routeKey, target)`;
- a plain no-target explanation when `target === null`, never a disabled or fabricated link.

The first four rows are visible initially. If more exist, `展开其余 N 条` reveals all and becomes `收起`. Zero relationships render an honest empty state and preserve the shelf and panorama link.

The page may show a factual coverage line derived as follows:

```text
connectedThemeCount = number of unique (bookKey, themeKey) themes whose nodeIds intersect connection nodeIds
connectedNodeCount  = number of unique nodeIds referenced by overview.connections
totalThemeCount     = sum of BookRuntime.themes.length
totalNodeCount      = sum of BookRuntime.nodeIds.length
```

Do not infer author agreement, importance, recommendation, completeness, or causality from those counts.

### Navigation contract

Multi-book workspace navigation becomes:

```text
概览 · 探索 · Collection Skill · 来源
```

No page may link to `/connections`. The overview relationship section expands locally and links individual relationships to their actual presentation target. Global exploration uses:

```text
/collections/:routeKey/explore/knowledge-canvas?preset=full-graph
```

## Task 1: Lock the product and visual contract

**Files:**

- Modify: `docs/product/product-spec.md`
- Create: `packages/web/src/collection-overview-product-contract.test.ts`

### Step 1: Write the failing product-contract test

Create a test that reads the product spec and approved prototype and asserts all of the following exact facts:

```ts
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SPEC = readFileSync("docs/product/product-spec.md", "utf8");
const PROTOTYPE = readFileSync(
  "docs/design/explore-samples/j-collection-overview-codex.html",
  "utf8",
);

describe("Collection overview product contract", () => {
  it("removes the standalone connection catalog route", () => {
    expect(SPEC).not.toContain("/collections/:collectionSlug--:shortId/connections");
    expect(SPEC).toContain("旧 `/connections` 深链不重定向，统一显示找不到页面");
    expect(SPEC).toContain("connections.yaml 仍是跨书关系的策展真源");
  });

  it("locks the overview interaction boundary", () => {
    expect(SPEC).toContain("书架按书籍纵向排列，不使用横向轮播");
    expect(SPEC).toContain("同一本书一次最多展开一个主题摘要");
    expect(SPEC).toContain("首屏展示前 4 条关系");
    expect(SPEC).toContain("不读取 recommendedConnectionKeys 决定概览呈现");
    expect(SPEC).toContain("target 为空时不得生成伪链接");
  });

  it("pins the approved visual source", () => {
    expect(createHash("sha256").update(PROTOTYPE).digest("hex")).toBe(
      "e473594ad7df6ac2f0b1a5e4103645bfe4b799e1f4ed94cc9e06aa18eef632c2",
    );
  });
});
```

### Step 2: Run the test to verify failure

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/collection-overview-product-contract.test.ts
```

Expected: FAIL because the product spec still defines `/connections`, the old recommended-card limit, the connection catalog, and the former navigation.

### Step 3: Update the product spec atomically

Update every normative Web-surface reference, including:

- route table and navigation diagram;
- workspace navigation order;
- §6.2 Collection overview purpose, wireframe, data projection, interactions, narrow-screen behavior, and empty state;
- §6.5, replacing “连接目录” with `书间关系呈现边界（无独立页面）`;
- any statement that says overview and catalog share a card or target implementation;
- acceptance journeys and UI route inventories that navigate to `/connections`;
- language implying `recommendedConnectionKeys` controls overview visibility.

§6.5 must explicitly say that relationship authoring and emitted runtime data remain, while the standalone catalog route is removed. Do not delete sections describing `connections.yaml`, Compiler validation, semantic relations, Canvas edges, or Skill projection.

Historical acceptance records under `docs/acceptance/` are historical evidence, not current product contract; do not rewrite them merely to remove old route strings.

### Step 4: Verify current-contract inventory

```fish
rg -n '/connections|连接目录|Connection Catalog|查看全部关联' docs/product/product-spec.md
```

Expected: only the explicit sentence that old `/connections` deep links render Not Found may remain. There must be no route-table row, navigation item, page specification, or acceptance journey for the deleted surface.

### Step 5: Run and commit

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/collection-overview-product-contract.test.ts
git add docs/product/product-spec.md packages/web/src/collection-overview-product-contract.test.ts
git commit -m "docs(web): define editorial collection overview"
```

Expected: PASS.

## Task 2: Build a strict pure overview model

**Files:**

- Create: `packages/web/src/overview/collection-overview-model.ts`
- Create: `packages/web/src/overview/collection-overview-model.test.ts`

### Step 1: Define complete output types in the test

The model API is fixed as:

```ts
export type CollectionOverviewModel = {
  readonly routeKey: string;
  readonly name: string;
  readonly description: string;
  readonly tally: {
    readonly bookCount: number;
    readonly themeCount: number;
    readonly nodeCount: number;
    readonly connectionCount: number;
    readonly connectedThemeCount: number;
    readonly connectedNodeCount: number;
  };
  readonly books: readonly OverviewBookModel[];
  readonly connections: readonly OverviewConnectionModel[];
};

export type OverviewBookModel = {
  readonly key: string;
  readonly displayIndex: number;
  readonly title: string;
  readonly fullTitle: string;
  readonly author: string;
  readonly colorToken: BookRuntime["colorToken"];
  readonly focusSummary: string;
  readonly chapterCount: number;
  readonly nodeCount: number;
  readonly href: string;
  readonly themes: readonly {
    readonly key: string;
    readonly title: string;
    readonly summary: string;
    readonly nodeCount: number;
    readonly isConnected: boolean;
  }[];
};

export type OverviewConnectionModel = {
  readonly key: string;
  readonly title: string;
  readonly type: CollectionOverview["connections"][number]["type"];
  readonly explanation: string;
  readonly bookTitles: readonly [string, string];
  readonly nodeTitles: readonly [string, string];
  readonly href: string | null;
};

export function buildCollectionOverviewModel(input: {
  readonly collection: Collection;
  readonly overview: CollectionOverview;
  readonly books: readonly BookRuntime[];
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
}): CollectionOverviewModel;
```

### Step 2: Write failing tests for deterministic projection

Cover:

1. books follow `collection.bookKeys`, not network response order;
2. each BookRuntime theme exactly matches one `overview.themeCoverage` item by `(bookKey, key)` and has equal title, summary, `nodeIds`, and node count;
3. extra, missing, duplicated, reordered-only, wrong-summary, and wrong-node theme coverage cases;
4. BookRuntime key set exactly equals `collection.bookKeys`;
5. book/node/edge references in every connection resolve;
6. each connection's `edgeId` identifies the same unordered node pair and same semantic relation type as the overview connection;
7. connection `bookKeys` exactly equal the node endpoints' books;
8. connection order is preserved even when `recommendedConnectionKeys` is reversed or empty;
9. theme `isConnected` and all tally formulas;
10. `target` uses `exploreHref`, while null target remains null;
11. nine books project as nine book models without truncation;
12. one-book input is rejected by the model because the loader owns the single-book redirect.

### Step 3: Verify red

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/overview/collection-overview-model.test.ts
```

Expected: FAIL because the module does not exist.

### Step 4: Implement the smallest strict model

Use maps keyed by book key, node ID, edge ID, and `(bookKey, themeKey)`. Throw descriptive errors at the first violated runtime invariant. Do not silently `continue`, fall back to raw keys, sort semantic arrays, infer missing summaries, or read `recommendedConnectionKeys`.

The book `href` is:

```ts
`/collections/${encodeURIComponent(collection.routeKey)}/books/${encodeURIComponent(book.key)}`
```

### Step 5: Run, typecheck, and commit

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/overview/collection-overview-model.test.ts
npm run typecheck
git add packages/web/src/overview/collection-overview-model.ts packages/web/src/overview/collection-overview-model.test.ts
git commit -m "feat(web): derive strict collection overview model"
```

Expected: PASS.

## Task 3: Implement the vertical book shelf

**Files:**

- Create: `packages/web/src/overview/OverviewBookShelf.tsx`
- Create: `packages/web/src/overview/OverviewBookShelf.test.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`

### Step 1: Write failing component tests

Cover:

- all nine book sheets are in DOM and source order;
- no carousel arrows, slider role, or horizontal shelf viewport exists;
- display index, short title, author, theme/chapter/node counts, focus summary, and Book Map link render;
- full title remains available to pointer and keyboard users without replacing the short visible title;
- all theme chips render in book order;
- connected and unconnected themes expose distinguishable text/accessible state in addition to solid/hollow dots;
- clicking one theme reveals its exact authored summary;
- clicking another theme in the same book replaces the first disclosure;
- clicking the open theme collapses it;
- books maintain independent disclosure state;
- keyboard activation works;
- there is no recommendation copy or badge.

### Step 2: Verify red

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/overview/OverviewBookShelf.test.tsx
```

Expected: FAIL because the component does not exist.

### Step 3: Implement semantic markup

Use one `<section>` per book and buttons for theme chips. Connect buttons to disclosure bodies with `aria-expanded` and `aria-controls`. Preserve visible focus and 44 × 44 CSS-pixel minimum target size without inflating the text itself.

Do not put the entire sheet inside a link. Interactive theme buttons and the Book Map link must be separate, valid interactive targets.

### Step 4: Add exact bilingual strings

Add only strings used by the new overview, including:

- `书架` / `Bookshelf`;
- counts for themes, chapters, and knowledge points;
- connected/unconnected theme state;
- `打开单书地图` / `Open book map`;
- expand/collapse theme summary labels.

Do not reuse connection-catalog copy.

### Step 5: Run and commit

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/overview/OverviewBookShelf.test.tsx packages/web/src/i18n/i18n.test.ts
npm run typecheck
git add packages/web/src/overview/OverviewBookShelf.tsx packages/web/src/overview/OverviewBookShelf.test.tsx packages/web/src/i18n/locales/zh-CN/common.json packages/web/src/i18n/locales/en-US/common.json
git commit -m "feat(web): add expandable overview bookshelf"
```

Expected: PASS.

## Task 4: Implement the complete relationship list

**Files:**

- Create: `packages/web/src/overview/OverviewConnectionList.tsx`
- Create: `packages/web/src/overview/OverviewConnectionList.test.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`

### Step 1: Write failing tests

Cover exactly 0, 1, 4, 5, and 12 relationships:

- 0 renders honest empty state and no expand button;
- 1 and 4 render every relationship and no expand button;
- 5 initially renders 4 and `展开其余 1 条`;
- 12 initially renders 4 and `展开其余 8 条`;
- expand renders all in authority order and changes control to `收起`;
- collapse returns to the first 4;
- each row shows relation label, book titles, node titles, and exact authored explanation;
- target links use the model's exact `href`;
- null target renders no anchor and no fake disabled button;
- `recommendedConnectionKeys` and recommendation labels are absent from component API and DOM.

### Step 2: Verify red

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/overview/OverviewConnectionList.test.tsx
```

Expected: FAIL because the component does not exist.

### Step 3: Implement

Use an ordered `<ol>`. The expand/collapse button must be after the list, retain focus, expose `aria-expanded`, and refer to the list by ID. Use existing `RELATION_TYPE_KEYS` for localized relation labels; do not duplicate a second mapping.

### Step 4: Run and commit

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/overview/OverviewConnectionList.test.tsx packages/web/src/i18n/i18n.test.ts
npm run typecheck
git add packages/web/src/overview/OverviewConnectionList.tsx packages/web/src/overview/OverviewConnectionList.test.tsx packages/web/src/i18n/locales/zh-CN/common.json packages/web/src/i18n/locales/en-US/common.json
git commit -m "feat(web): add complete overview relationship list"
```

Expected: PASS.

## Task 5: Recompose the Collection overview page

**Files:**

- Modify: `packages/web/src/pages/CollectionOverviewPage.tsx`
- Modify: `packages/web/src/pages/CollectionOverviewPage.test.tsx`
- Delete: `packages/web/src/components/BookShelf.tsx`
- Delete: `packages/web/src/components/BookShelf.test.tsx`
- Delete: `packages/web/src/components/BookSummaryCard.tsx`
- Delete: `packages/web/src/components/BookSummaryCard.test.tsx`
- Delete: `packages/web/src/components/ThemeCoverage.tsx`
- Delete: `packages/web/src/components/ThemeCoverage.test.tsx`
- Delete: `packages/web/src/components/ConnectionSummaryCard.tsx`
- Delete: `packages/web/src/components/ConnectionSummaryCard.test.tsx`
- Modify: `packages/web/src/explore/explore-routing.ts`
- Modify: `packages/web/src/explore/explore-routing.test.ts`

### Step 1: Replace obsolete page tests before implementation

Delete assertions for:

- horizontal shelf pagination;
- six-theme preview;
- three recommended connections;
- `recommendedConnectionKeys` ordering;
- `/connections` links;
- directory fallback copy.

Add tests for the fixed reading order, strict model integration, degraded status, full nine-book rendering, inline theme disclosure, four-row relationship preview, expansion/collapse, exact relationship target, null target, empty relationship state, panorama link, and single-book redirect.

The loader must call `buildCollectionOverviewModel` after fetching all runtime files. It must not maintain a second ad hoc validation loop.

### Step 2: Verify the new tests fail

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/pages/CollectionOverviewPage.test.tsx
```

Expected: FAIL against the old page.

### Step 3: Recompose the page

Render one `collection-overview-hero` header followed by the existing conditional `PageStatus`,
`OverviewBookShelf`, and `OverviewConnectionList`. The page component owns only this composition;
all derived values come from `buildCollectionOverviewModel` and all disclosure state stays inside the
two focused child components.

The knowledge-panorama link must use `graphAliasTarget(collection.routeKey)` so it stays aligned with the canonical `full-graph` contract.

Update `explore-routing.ts` comments: `exploreHref` is shared by overview relationship rows and other relationship consumers, not by a deleted catalog page.

### Step 4: Remove old components

Remove all four obsolete component/test pairs only after the new page passes. Verify they have no remaining imports:

```fish
rg -n 'BookShelf|BookSummaryCard|ThemeCoverage|ConnectionSummaryCard' packages/web/src
```

Expected: no matches.

### Step 5: Run and commit

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/pages/CollectionOverviewPage.test.tsx packages/web/src/overview/collection-overview-model.test.ts packages/web/src/overview/OverviewBookShelf.test.tsx packages/web/src/overview/OverviewConnectionList.test.tsx packages/web/src/explore/explore-routing.test.ts
npm run typecheck
git add packages/web/src/pages/CollectionOverviewPage.tsx packages/web/src/pages/CollectionOverviewPage.test.tsx packages/web/src/overview packages/web/src/explore/explore-routing.ts packages/web/src/explore/explore-routing.test.ts packages/web/src/components/BookShelf.tsx packages/web/src/components/BookShelf.test.tsx packages/web/src/components/BookSummaryCard.tsx packages/web/src/components/BookSummaryCard.test.tsx packages/web/src/components/ThemeCoverage.tsx packages/web/src/components/ThemeCoverage.test.tsx packages/web/src/components/ConnectionSummaryCard.tsx packages/web/src/components/ConnectionSummaryCard.test.tsx
git commit -m "refactor(web): rebuild collection overview reading flow"
```

Expected: PASS and deleted files are staged as deletions.

## Task 6: Delete the `/connections` route and catalog implementation

**Files:**

- Modify: `packages/web/src/routes.tsx`
- Modify: `packages/web/src/routes.test.tsx`
- Modify: `packages/web/src/components/CollectionWorkspaceNav.tsx`
- Modify: `packages/web/src/components/CollectionWorkspaceNav.test.tsx`
- Modify: `packages/web/src/components/CollectionWorkspaceLayout.test.tsx`
- Modify: `packages/web/src/components/collection-breadcrumb-model.test.ts`
- Modify: `packages/web/src/components/AppBar.test.tsx`
- Delete: `packages/web/src/pages/ConnectionCatalogPage.tsx`
- Delete: `packages/web/src/pages/ConnectionCatalogPage.test.tsx`
- Delete: `packages/web/src/connections/ConnectionCatalogCard.tsx`
- Delete: `packages/web/src/connections/ConnectionCatalogCard.test.tsx`
- Delete: `packages/web/src/connections/connection-catalog-model.ts`
- Delete: `packages/web/src/connections/connection-catalog-model.test.ts`
- Modify: `packages/web/src/i18n/locales/zh-CN/navigation.json`
- Modify: `packages/web/src/i18n/locales/en-US/navigation.json`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`

### Step 1: Write route and navigation failures first

Update route tests to require:

- no `collections/:routeKey/connections` route object;
- multi-book nav order `概览, 探索, Collection Skill, 来源`;
- no “书间关联”/“Connections” nav link;
- direct navigation to `/collections/test-collection--abc123/connections` renders `RouteErrorPage` and retains AppShell brand/nav chrome;
- the old path does not redirect to overview, panorama, or Explore index;
- `/connections?type=...&book=...` also renders Not Found;
- breadcrumb model no longer treats `/connections` as a valid top-level workspace page.

### Step 2: Verify red

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/routes.test.tsx packages/web/src/components/CollectionWorkspaceNav.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx packages/web/src/components/collection-breadcrumb-model.test.ts packages/web/src/components/AppBar.test.tsx
```

Expected: FAIL while the route and nav link exist.

### Step 3: Remove route, files, and copy

Remove the child route entirely; do not add `<Navigate>`. Delete the catalog implementation and its tests. Remove only catalog-specific locale keys:

- `navigation:page.connections`;
- the `connectionCatalog` namespace;
- former `viewAllConnections` and directory-fallback strings.

Keep relationship labels and new overview relationship strings.

### Step 4: Prove deletion is complete

```fish
rg -n 'ConnectionCatalog|connection-catalog|page-connections|/connections|navigation:page.connections' packages/web/src
```

Expected: only explicit Not Found regression-test URLs may remain. There are no production imports, route definitions, links, locale lookups, or CSS class references.

### Step 5: Run and commit

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/routes.test.tsx packages/web/src/components/CollectionWorkspaceNav.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx packages/web/src/components/collection-breadcrumb-model.test.ts packages/web/src/components/AppBar.test.tsx packages/web/src/i18n/i18n.test.ts
npm run typecheck
git add packages/web/src/routes.tsx packages/web/src/routes.test.tsx packages/web/src/components/CollectionWorkspaceNav.tsx packages/web/src/components/CollectionWorkspaceNav.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx packages/web/src/components/collection-breadcrumb-model.test.ts packages/web/src/components/AppBar.test.tsx packages/web/src/pages/ConnectionCatalogPage.tsx packages/web/src/pages/ConnectionCatalogPage.test.tsx packages/web/src/connections packages/web/src/i18n/locales/zh-CN/navigation.json packages/web/src/i18n/locales/en-US/navigation.json packages/web/src/i18n/locales/zh-CN/common.json packages/web/src/i18n/locales/en-US/common.json
git commit -m "refactor(web): remove connection catalog route"
```

Expected: PASS.

## Task 7: Converge the overview visual system to the approved prototype

**Files:**

- Modify: `packages/web/src/styles.css`
- Create: `packages/web/src/overview/overview-visual-contract.test.ts`

### Step 1: Add a failing CSS contract test

The test must parse the relevant CSS rules and assert token use and structure, not merely search for class names. Lock these decisions:

- overview uses the same `--page-gutter`, `--measure-wide`, serif display, sans body, mono metadata, `--ink`, `--ink-2`, `--green`, `--rule`, and spacing tokens as the approved Explore surfaces;
- hero standfirst uses the same editorial body family/size/line-height as the prototype;
- book sheets and relationship rows are square-cornered editorial surfaces, not rounded dashboard cards;
- theme chips are compact text controls with solid/hollow markers;
- the shelf is a one-column flow at every width;
- wide layout remains one reading column, not a carousel;
- narrow layout at the shared 48rem content breakpoint keeps 44 × 44 controls and does not overflow at 320 CSS px;
- focus-visible styles exist for theme chips, Book Map links, relationship target links, and expand/collapse;
- reduced-motion disables nonessential transitions;
- forced-colors keeps borders, dots, and current disclosure visible.

### Step 2: Verify red

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/overview/overview-visual-contract.test.ts
```

Expected: FAIL against old overview styles.

### Step 3: Replace exact old CSS blocks

Delete obsolete selectors for:

- `.book-summary-*`;
- `.book-shelf-*`;
- `.theme-coverage-*`;
- `.connection-summary-*`;
- `.connection-catalog-*`;
- old `.overview-preview-*` rules no longer used.

Do not delete `.source-quote-*`, panorama, guided-reading, Book Map, Skill, Source Browser, or shared shell rules.

Add one contiguous, commented Collection overview block. Do not append competing overrides at the end of the file.

### Step 4: Run CSS contract, lint, and build

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/overview/overview-visual-contract.test.ts packages/web/src/design-tokens.test.ts
npm run lint
npm run build
npm run check:bundle --workspace @bkg/web
```

Expected: PASS. The Vite manifest contains no `ConnectionCatalogPage` lazy chunk.

### Step 5: Commit

```fish
git add packages/web/src/styles.css packages/web/src/overview/overview-visual-contract.test.ts
git commit -m "style(web): converge collection overview with prototype"
```

## Task 8: Migrate accessibility and browser gates

**Files:**

- Modify: `packages/web/src/e2-accessibility.test.tsx`
- Modify: `packages/web/e2e/runtime-fixtures.ts`
- Modify: `packages/web/e2e/gate-3b-layout.spec.ts`
- Modify: `packages/web/e2e/gate-7-generic-curation.spec.ts`
- Create: `packages/web/e2e/collection-overview-layout.spec.ts`
- Create: `packages/web/e2e/collection-overview-published.spec.ts`
- Modify: `packages/web/playwright.config.ts`
- Modify: `packages/web/playwright.published.config.ts`
- Modify: `packages/web/src/build/published-e2e-contract.test.ts`

### Step 1: Remove catalog journeys without weakening coverage

In `e2-accessibility.test.tsx`, remove the catalog route audit and replace it with expanded overview audits:

- initial state;
- one theme disclosure open;
- all relationships expanded;
- null-target relationship;
- zero-relationship overview;
- 320 CSS-pixel layout semantics.

In Gate 3b, delete `CONNECTIONS_PATH` and its layout journey. Do not replace it with a redirect assertion. Add the old-path Not Found assertion to the new overview layout spec.

In Gate 7 generic curation, replace `/connections` with the Collection overview. Assert the authored relationship title is present, then follow its exact target to the guided view. This preserves the important generic-curation proof without preserving the removed page.

### Step 2: Add deterministic dev layout fixtures

Extend `runtime-fixtures.ts` with a nine-book overview fixture containing:

- nine BookRuntime records;
- at least two themes per book;
- twelve relationships;
- one null target;
- truthful nodes and edges satisfying the strict model.

The fixture is for Playwright route interception only. Do not advertise it as a manually navigable Vite route.

### Step 3: Implement real-browser layout coverage

`collection-overview-layout.spec.ts` must run in the default Vite configuration with fixture routes and cover:

- 1440 × 900 wide view;
- 768 × 1024 compact-shell view;
- 320 × 800 narrow view;
- nine books without a shelf horizontal scrollbar;
- no page-level horizontal overflow;
- all interactive controls at least 44 × 44 CSS px;
- theme disclosure focus behavior;
- relationship expansion/collapse;
- old `/connections` path shows Not Found;
- explicit `test.describe` blocks using `reducedMotion: "reduce"` and `forcedColors: "active"`.

200% text zoom remains a documented manual browser check because Playwright viewport scale/deviceScaleFactor/CSS zoom do not reproduce native browser text-only zoom.

### Step 4: Add published formal smoke

`collection-overview-published.spec.ts` must not intercept runtime, Skill, or source requests. Against the formally published negotiation Collection, assert:

- editorial hero and two book sheets;
- at least one theme disclosure with exact authored summary text;
- relationship rows expand and preserve authority order;
- an available target opens its real guided view;
- `/connections` returns the localized Not Found page;
- workspace nav contains no connection-catalog item.

Add the spec to published `testMatch` and default `testIgnore`, then lock both lists in `published-e2e-contract.test.ts`.

### Step 5: Run targeted E2E

```fish
npm run test:e2e --workspace @bkg/web -- collection-overview-layout.spec.ts gate-3b-layout.spec.ts
npm run test:e2e:published --workspace @bkg/web -- collection-overview-published.spec.ts gate-7-generic-curation.spec.ts
```

Expected: PASS.

### Step 6: Commit

```fish
git add packages/web/src/e2-accessibility.test.tsx packages/web/e2e/runtime-fixtures.ts packages/web/e2e/gate-3b-layout.spec.ts packages/web/e2e/gate-7-generic-curation.spec.ts packages/web/e2e/collection-overview-layout.spec.ts packages/web/e2e/collection-overview-published.spec.ts packages/web/playwright.config.ts packages/web/playwright.published.config.ts packages/web/src/build/published-e2e-contract.test.ts
git commit -m "test(web): cover editorial overview and removed route"
```

## Task 9: Complete repository-wide cleanup and regression

**Files:**

- Modify only files found by the audits below that still encode the deleted Web route or old overview UI. Do not change historical acceptance records or semantic connection contracts.

### Step 1: Audit production references

```fish
rg -n 'ConnectionCatalog|connection-catalog|page-connections|navigation:page.connections|to=.*connections|path: "connections"' packages/web
```

Expected: no production matches. Explicit old-path Not Found tests are allowed.

```fish
rg -n '/connections|连接目录|查看全部关联' docs/product packages/web/src packages/web/e2e
```

Expected: only product-contract and test statements asserting that the old route is absent/Not Found may remain.

### Step 2: Prove semantic relationship contracts remain

```fish
test -f curation/collections/negotiation-strategy--a13f2c/connections.yaml
rg -n 'connections.yaml|CollectionOverview.*connections|overview.connections|semantic.*connections' packages/schema packages/compiler docs/product/product-spec.md
```

Expected: the curation file exists and schema/compiler/product semantic references remain. If the exact negotiation route differs in the current authority tree, use `rg --files curation/collections | rg '/connections.yaml$'` and verify at least the formal multi-book Collections retain theirs; do not create or delete authority data in this plan.

### Step 3: Run full deterministic regression

```fish
env NODE_OPTIONS=--no-experimental-webstorage npm test
npm run typecheck
npm run lint
npm run build
npm run check:bundle --workspace @bkg/web
npm run test:e2e --workspace @bkg/web
npm run test:e2e:published --workspace @bkg/web
git diff --check HEAD~9..HEAD
```

Expected: all commands PASS. Published preparation rebuilds and republishes current authority data before the static server starts.

### Step 4: Manual visual acceptance

Open the formally published two-book negotiation overview and compare against the approved prototype at:

```text
docs/design/explore-samples/j-collection-overview-codex.html
```

Record screenshots at 1440 × 900, 768 × 1024, and 320 × 800. Verify:

- same editorial hierarchy, type roles, rules, and spacing rhythm;
- vertical book sheets, not cards in a carousel;
- no recommendation badge;
- full-title tooltip remains usable;
- only one theme summary per book is open;
- relationship list expands and collapses without jumping focus;
- native 200% text zoom does not clip content or controls;
- no `/connections` navigation or link exists;
- directly entering the old path shows Not Found and keeps the shell.

### Step 5: Final scope audit

```fish
git status --short
git log --oneline -10
git diff --name-only HEAD~9..HEAD
```

Expected: no uncommitted implementation files, eight implementation commits after the plan commit, and no changes to schema/compiler connection semantics, formal curation YAML, Book Map behavior, guided-view data contracts, or unrelated pages.

## Definition of done

- The multi-book Collection overview matches the approved editorial prototype composition.
- All books and themes are visible; nine books are a vertical reading flow, not a horizontal carousel.
- Theme summaries are the exact BookRuntime authored summaries and expand inline one at a time per book.
- Every curated relationship is reachable from the overview after local expansion.
- Relationship rows preserve authority order and real target/null-target semantics.
- `recommendedConnectionKeys` no longer controls overview display and no recommendation label appears.
- `/connections` is absent from the route table, navigation, production links, bundles, locales, and page code.
- Old `/connections` URLs render Not Found with no redirect.
- `connections.yaml`, cross-book edges, panorama matrix, guided views, and Skill relationship content remain intact.
- Unit, accessibility, layout, published E2E, typecheck, lint, build, bundle policy, and diff checks pass.
