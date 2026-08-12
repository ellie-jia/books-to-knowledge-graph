# Explore Index and Knowledge Panorama Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the current all-in-one Explore picker with two clear discovery surfaces: a searchable `/explore` topic-view index and a scalable, matrix-based `/graph` knowledge panorama.

**Architecture:** Upgrade `views/index.json` to a self-sufficient schema-v2 discovery index, then build two React surfaces on top of authoritative runtime data. The topic index loads only Collection metadata plus ViewIndex; the panorama loads the existing `full-graph` preset and derives books, themes, nodes, and cross-theme relations without creating a second graph truth. Existing guided Canvas presets and MethodChains keep their current renderer until Plan 3.

**Tech Stack:** TypeScript, Zod, React 19, React Router 7 data routes, react-i18next, CSS design tokens, Vitest/Testing Library, Playwright, Vite.

---

## Prerequisite and scope boundary

Execute this plan after `2026-08-12-shared-page-shell-and-design-system.md` is implemented and
merged into this worktree. Before Task 1, the plan file itself must already be committed so the
final clean-worktree check is meaningful.

This is **Plan 2** of the page refactor:

| In this plan | Deferred to Plan 3 |
| --- | --- |
| `/explore` searchable topic index | Guided question reading layout |
| `/graph` / `full-graph` book-theme panorama | MethodChain reading layout |
| Book rail for 1–N books | Cross-book bridge reading layout |
| Two-book theme relation matrix | Guide step/canvas coordination redesign |
| Theme and node detail | Support/convergence detail interaction |
| Topic-view backlinks in node detail | Rebuilding authored preset diagrams |

The panorama deliberately does **not** render the old full node-edge graph, relationship-focus
controls, or synthesis support-link projection. The matrix represents compiled cross-theme
`KnowledgeEdge`s. Existing authored Canvas presets continue to use `KnowledgeCanvas` or
`MobileKnowledgeCanvas`; this plan changes only `full-graph`.

## Fixed product decisions

### Routes and modes

| URL | Surface |
| --- | --- |
| `/collections/:routeKey/explore` | Topic-view index |
| `/collections/:routeKey/graph` | Replace redirect to canonical full-graph URL |
| `/collections/:routeKey/explore/knowledge-canvas?preset=full-graph` | Knowledge panorama |
| `/collections/:routeKey/explore/knowledge-canvas?preset=<authored>` | Existing authored Canvas until Plan 3 |
| `/collections/:routeKey/explore/:methodChainKey` | Existing MethodChain until Plan 3 |

The workspace “探索” link points to `/explore`, not `/graph`. Both the index and panorama belong
to that workspace area. `ExploreModeSwitch` links between “知识全景” and “专题视图”; it is not
rendered inside a guided view because the application bar and breadcrumb already provide escape
routes.

### Topic filtering

- Search matches normalized title, conclusion, reason, category label, and involved book titles.
- Multiple book choices use **union** semantics.
- Multiple type choices use **union** semantics.
- Search, book facet, and type facet combine with **intersection** semantics.
- `full-graph` never appears in the topic list.
- Each non-empty category shows five results initially, followed by “展开其余 X 个”; expanded
  categories show “收起”. Expansion is local presentation state and is not written to the URL.
- Search and facet selections use repeated query keys (`q`, `kind`, `book`) so back, forward, and
  copied links reproduce the result set.

### Panorama book selection

- Books are sorted by `displayIndex`, then `bookKey`.
- One-book Collections never reach this page; existing single-book redirect remains authoritative.
- Multi-book Collections select the first two books by default.
- At least one and at most two books are selected.
- Clicking an unselected book when one is selected adds it as the comparison book.
- Clicking an unselected book when two are selected replaces the second selection and preserves
  the first as the comparison anchor.
- Clicking a selected book when two are selected removes it; clicking the sole selected book is a
  no-op.
- More than four books use a horizontal rail with previous/next controls and a visible
  “显示 X–Y / N 本” range. The list remains touch-scrollable and keyboard-scrollable.
- A one-book selection shows its themes and a prompt to select a comparison book. A two-book
  selection shows both theme lists and the matrix, even when the pair has zero cross-book edges.

### Matrix derivation

The matrix is a projection of the existing `full-graph` preset and `edges.json`:

1. A book container is a `groups[].kind === "book"` group.
2. A theme group is a `kind === "semantic"` group whose `parentGroupId` points at that book
   container. Its title and node membership are cross-checked against `BookRuntime.themes` by
   `(bookKey, group.key)`; the required summary comes from that matching BookRuntime theme because
   formal full-graph groups do not carry summaries.
3. A matrix cell contains every `KnowledgeEdge` whose endpoints belong to its row and column
   themes. Duplicate relation types collapse to one label, sorted lexicographically by relation key.
4. The book with more themes is the row axis; ties use `displayIndex`, then `bookKey`.
5. Clicking a non-empty cell opens a relation list. Clicking a theme opens its summary and nodes.
6. Clicking a node opens the existing `NodeDetails`, including source links, semantic relations,
   and new topic-view backlinks derived from `ViewIndex.entries[].nodeIds`.

No aggregate theme edge is written to runtime data. The matrix remains a deterministic view model.

## Runtime contract: ViewIndex schema version 2

`views/index.json` becomes sufficient for `/explore` without fetching nodes, edges, Canvas, or
each MethodChain.

```ts
type ViewIndexV2 = {
  schemaVersion: 2;
  routeKey: string;
  books: Array<{
    bookKey: string;
    title: string;
    displayIndex: number;
  }>;
  totalNodeCount: number;
  entries: Array<{
    viewKey: string;
    presetKey: string | null;
    type: "canvas" | "method-chain";
    kind: CanvasPresetKind | null;
    title: string;
    priority: number;
    requiredForRelease: boolean;
    quickAccess: boolean;
    conclusion: string | null;
    reason: string;
    bookKeys: string[];
    nodeIds: string[];
    nodeCount: number;
    relationTypes: KnowledgeEdgeType[];
  }>;
};
```

Derivation rules are fixed:

- Canvas node IDs: sorted keys of `preset.positions`, never `fitNodeIds`.
- Canvas edge IDs: `preset.layoutEdgeIds`.
- MethodChain node IDs: union of `steps[].nodeId` and `branches[].nodeIds`.
- MethodChain edge IDs: union of `transitions[].edgeId` and `branches[].edgeIds`.
- `bookKeys`: node ownership from `nodes.json`; synthesis nodes with `bookKey === null` are omitted.
- `nodeCount`: exactly `nodeIds.length`.
- `totalNodeCount`: exactly `nodes.json.length`; this is the denominator in “覆盖 X / Y 个知识点”.
- `relationTypes`: unique types of the complete edge set.
- `conclusion`: guide conclusion; `null` only for `full-graph`.
- `reason`: Canvas preset reason or MethodChain `goal`; every entry has one scannable purpose.
- Every array is deduplicated and sorted by stable key, never input traversal accident.

The new required shape advances `COMPILER_PUBLICATION_VERSION` from `1.7.0` to `1.8.0`; an old
schema-v1 index is rejected, not silently migrated in the browser.

---

### Task 1: Record the product contract and retire the obsolete split plan

**Files:**
- Modify: `docs/product/product-spec.md`
- Modify: `docs/superpowers/plans/2026-08-12-view-index-data-contract.md`
- Modify: `docs/superpowers/plans/2026-08-12-explore-index-and-guided-view.md`
- Create: `packages/web/src/explore/explore-surfaces-product-contract.test.ts`

- [ ] **Step 1: Write the route and UX contract into the product spec**

Update §§4.3, 4.4, 6.4, 6.6, the P1 acceptance list, and decisions 31/35 so they state:

```text
/explore is the topic-view index; /graph remains the full-graph alias.
full-graph uses the book/theme panorama and relation matrix.
authored Canvas presets remain node diagrams.
filters use union within a facet and intersection across facets.
the panorama supports 1–N books but compares at most two at a time.
```

Remove statements that require every `full-graph` view to be rendered by React Flow. Preserve the
contract that `full-graph` covers every compiled node and KnowledgeEdge; only its renderer changes.

- [ ] **Step 2: Mark the two older implementation plans as superseded**

Add this immediately below each old plan title:

```markdown
> **SUPERSEDED:** Do not execute this file. Its remaining ViewIndex and Explore-index work is
> replaced by `2026-08-12-explore-index-and-knowledge-panorama.md`; guided reading is Plan 3.
```

- [ ] **Step 3: Add a product-contract test**

Create `packages/web/src/explore/explore-surfaces-product-contract.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const spec = readFileSync("docs/product/product-spec.md", "utf8");

describe("explore discovery product contract", () => {
  it("locks the index, panorama, and filter semantics", () => {
    for (const token of [
      "/collections/:collectionSlug--:shortId/explore` | 专题视图索引",
      "同一筛选维度内取并集",
      "不同筛选维度之间取交集",
      "最多同时选择两本书",
      "full-graph 使用书籍—主题矩阵",
    ]) expect(spec).toContain(token);
  });
});
```

- [ ] **Step 4: Run the contract test**

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/explore-surfaces-product-contract.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```fish
git add docs/product/product-spec.md docs/superpowers/plans/2026-08-12-view-index-data-contract.md docs/superpowers/plans/2026-08-12-explore-index-and-guided-view.md packages/web/src/explore/explore-surfaces-product-contract.test.ts
git commit -m "docs(product): define explore index and panorama surfaces"
```

### Task 2: Upgrade ViewIndex atomically

**Files:**
- Modify: `packages/schema/src/view-index.ts`
- Create: `packages/schema/src/view-index.test.ts`
- Modify: `packages/compiler/src/views/emit-view-index.ts`
- Modify: `packages/compiler/src/views/emit-view-index.test.ts`
- Modify: `packages/compiler/src/cli.ts`
- Modify: `packages/compiler/src/publication/build-candidate.ts`
- Modify: `packages/compiler/src/emit-overview.ts`
- Modify: `packages/compiler/src/emit-overview.test.ts`
- Modify: `packages/compiler/src/synthesis-nodes.test.ts`
- Modify: `packages/compiler/src/emit-dist-data.ts`
- Modify: `packages/compiler/src/emit-dist-data.test.ts`
- Modify: `packages/compiler/src/p1a-formal-guides.test.ts`
- Modify: `packages/compiler/src/validate-outputs.test.ts`
- Modify: `packages/compiler/src/skill/build-skill.test.ts`
- Modify: `packages/compiler/src/skill/validate-skill-structure.test.ts`
- Modify: `packages/compiler/src/publication/isolation.test.ts`
- Modify: `packages/compiler/src/publication/portable-budget.test.ts`
- Modify: `packages/web/e2e/runtime-fixtures.ts`
- Modify: `packages/web/src/components/ViewPicker.test.tsx`
- Modify: `packages/web/src/data/exploration-contracts.test.ts`
- Modify: `packages/web/src/e2-accessibility.test.tsx`
- Modify: `packages/web/src/pages/ExplorePage.test.tsx`
- Modify: `packages/web/src/pages/GraphAliasPage.test.tsx`
- Modify: `packages/web/src/routes.test.tsx`

- [ ] **Step 1: Generate and save the migration inventory**

Run:

```fish
rg -l 'buildViewIndex\(|buildOverview\(|quickAccess:' packages --glob '*.ts' --glob '*.tsx' | sort
```

Expected: the output includes both production callers, every `buildOverview` caller including
`packages/compiler/src/synthesis-nodes.test.ts`, compiler tests, `emit-overview.ts`, Web runtime
fixtures, ViewPicker tests, exploration-contract tests, and any files added after this plan. Every
returned file containing a constructed ViewIndex or calling `buildOverview` belongs in this task;
do not suppress a type error with casts.

- [ ] **Step 2: Write failing schema tests**

Add `packages/schema/src/view-index.test.ts` with this complete minimal fixture and its boundary
tests:

```ts
import { describe, expect, it } from "vitest";
import { viewIndexSchema } from "./view-index.js";

const entry = {
  viewKey: "knowledge-canvas",
  presetKey: "full-graph",
  type: "canvas" as const,
  kind: "full-graph" as const,
  title: "知识全景",
  priority: 0,
  requiredForRelease: true,
  quickAccess: true,
  conclusion: null,
  reason: "查看完整策展切片。",
  bookKeys: ["book-a"],
  nodeIds: ["n_1"],
  nodeCount: 1,
  relationTypes: ["supports"] as const,
};
const validV2 = {
  schemaVersion: 2 as const,
  routeKey: "fixture--f00001",
  books: [{ bookKey: "book-a", title: "示例书", displayIndex: 1 }],
  totalNodeCount: 1,
  entries: [entry],
};

describe("viewIndexSchema v2", () => {
  it("rejects old, empty, negative, and inconsistent shapes", () => {
expect(() => viewIndexSchema.parse({ ...validV2, schemaVersion: 1 })).toThrow();
expect(() => viewIndexSchema.parse({ ...validV2, books: [] })).toThrow();
expect(() => viewIndexSchema.parse({ ...validV2, books: [validV2.books[0], validV2.books[0]] })).toThrow();
expect(() => viewIndexSchema.parse({ ...validV2, totalNodeCount: -1 })).toThrow();
expect(() => viewIndexSchema.parse({ ...validV2, entries: [{ ...entry, nodeCount: 2, nodeIds: ["n_1"] }] })).toThrow();
expect(() => viewIndexSchema.parse({ ...validV2, entries: [{ ...entry, bookKeys: ["missing-book"] }] })).toThrow();
expect(() => viewIndexSchema.parse({
  ...validV2,
  totalNodeCount: 1,
  entries: [{ ...entry, nodeIds: ["n_1", "n_2"], nodeCount: 2 }],
})).toThrow();
  });

  it("accepts the exact v2 shape", () => {
expect(viewIndexSchema.parse(validV2)).toEqual(validV2);
  });
});
```

Add a schema `superRefine` requiring `nodeCount === nodeIds.length`, unique `bookKeys`, unique
`nodeIds`, unique `relationTypes`, unique book keys in the roster, `conclusion === null` exactly for
the `full-graph` entry, and non-null conclusion for every other entry. Also require Canvas entries
to use `viewKey="knowledge-canvas"` with non-null `presetKey`/`kind`, MethodChain entries to use
null `presetKey`/`kind`, unique canonical target identities, and exactly one full-graph target.
Require every `entries[].bookKeys` value to exist in top-level `books`, and every
`entry.nodeCount <= totalNodeCount`.

- [ ] **Step 3: Write failing emitter tests**

Change the test setup to return `data`, call
`buildViewIndex(data, canvas, methodChains)`, and assert:

```ts
const question = index.entries.find((entry) => entry.kind === "common-question")!;
const preset = canvas.presets.find((entry) => entry.kind === "common-question")!;
expect(question.nodeIds).toEqual(Object.keys(preset.positions).sort());
expect(question.nodeCount).toBe(question.nodeIds.length);
expect(question.conclusion).toBe(preset.guide!.conclusion);
expect(question.reason).toBe(preset.reason);
expect(question.bookKeys).toEqual([...question.bookKeys].sort());
expect(index.books.map((book) => book.displayIndex)).toEqual([1, 2]);
expect(index.totalNodeCount).toBe(data.nodes.length);
```

Also mutate `fitNodeIds` to a strict subset and prove `nodeIds` remains complete; add a
MethodChain branch fixture and prove branch nodes/edges contribute to its metadata. Assert every
MethodChain entry uses `chain.goal` as `reason` and `chain.guide.conclusion` as `conclusion`.

- [ ] **Step 4: Run the tests and observe the intended failure**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/schema/src/view-index.test.ts packages/compiler/src/views/emit-view-index.test.ts
```

Expected: FAIL because schema v2 fields and the new data-first emitter signature do not exist.

- [ ] **Step 5: Implement schema v2 and deterministic derivation**

Change `buildViewIndex` to this signature so `validateOutputs` can independently reconstruct the
canonical index without a hidden `CompileInput` dependency:

```ts
export function buildViewIndex(
  data: DistData,
  canvas: KnowledgePresentation,
  methodChains: readonly MethodChainRuntime[],
): ViewIndex;
```

Use `data.collection.routeKey`, `Map`s of `data.nodes` and `data.edges`, reject every missing ID,
derive the fields exactly as specified above, return `schemaVersion: 2`, and obtain the book roster
from `data.books`. Sort entries by `priority`, then `type`, `viewKey`, and nullable `presetKey` so
output is byte-stable.

- [ ] **Step 6: Migrate every caller and fixture**

Pass `data` at every `buildViewIndex` call. Convert all handwritten indexes to schema v2 with real
values from their fixture. Delete `emit-overview.ts`'s synthetic `defaultViewIndex`; make
`buildOverview(input, data, viewIndex)` require the real compiled index and migrate every test and
caller, including `synthesis-nodes.test.ts`. Do not use empty fake book titles or `as ViewIndex`.

- [ ] **Step 7: Advance the publication version and fingerprint test**

Set:

```ts
export const COMPILER_PUBLICATION_VERSION = "1.8.0";
```

Update exact-version assertions and add a `computePublicationFingerprint` test proving `1.7.0`
and `1.8.0` produce different fingerprints.

- [ ] **Step 8: Run the atomic migration suite**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/schema/src/view-index.test.ts packages/compiler/src/views/emit-view-index.test.ts packages/compiler/src/emit-overview.test.ts packages/compiler/src/synthesis-nodes.test.ts packages/compiler/src/validate-outputs.test.ts packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/skill/validate-skill-structure.test.ts packages/compiler/src/publication/isolation.test.ts packages/compiler/src/publication/portable-budget.test.ts packages/compiler/src/emit-dist-data.test.ts packages/web/src/data/exploration-contracts.test.ts packages/web/src/components/ViewPicker.test.tsx packages/web/src/routes.test.tsx
npm run typecheck
```

Expected: all tests PASS and typecheck exits 0.

- [ ] **Step 9: Commit**

Stage the complete migration atomically, then run:

```fish
git add packages/schema/src/view-index.ts packages/schema/src/view-index.test.ts packages/compiler/src/views/emit-view-index.ts packages/compiler/src/views/emit-view-index.test.ts packages/compiler/src/cli.ts packages/compiler/src/publication/build-candidate.ts packages/compiler/src/emit-overview.ts packages/compiler/src/emit-overview.test.ts packages/compiler/src/synthesis-nodes.test.ts packages/compiler/src/emit-dist-data.ts packages/compiler/src/emit-dist-data.test.ts packages/compiler/src/p1a-formal-guides.test.ts packages/compiler/src/validate-outputs.test.ts packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/skill/validate-skill-structure.test.ts packages/compiler/src/publication/isolation.test.ts packages/compiler/src/publication/portable-budget.test.ts packages/web/e2e/runtime-fixtures.ts packages/web/src/components/ViewPicker.test.tsx packages/web/src/data/exploration-contracts.test.ts packages/web/src/e2-accessibility.test.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/pages/GraphAliasPage.test.tsx packages/web/src/routes.test.tsx
git commit -m "feat(compiler): publish searchable ViewIndex metadata"
```

### Task 3: Cross-validate ViewIndex against runtime truth

**Files:**
- Modify: `packages/web/src/data/exploration-contracts.ts`
- Modify: `packages/web/src/data/exploration-contracts.test.ts`
- Modify: `packages/compiler/src/validate-outputs.ts`
- Modify: `packages/compiler/src/validate-outputs.test.ts`
- Modify: `packages/web/src/pages/ExplorePage.tsx`
- Modify: `packages/web/src/pages/ExplorePage.test.tsx`

- [ ] **Step 1: Add tamper tests**

For a Canvas entry, independently alter `nodeIds`, `nodeCount`, `bookKeys`, and `relationTypes`.
Alter top-level `totalNodeCount` independently. Then alter every remaining discovery field one at a
time: `viewKey`, `presetKey`, `type`, `kind`, `title`, `reason`, `conclusion`, `priority`,
`requiredForRelease`, and `quickAccess`. Add duplicate-entry, missing-entry, and extra-entry cases.
For a MethodChain entry, alter both its node inventory and metadata. Add a path-identity case with
two otherwise-valid MethodChain entries: request `first-chain`, return the valid JSON for
`second-chain`, and prove validation rejects it as `views/first-chain.json` rather than silently
validating the second entry. Assert the validators reject each file with a message naming
`views/index.json` or the requested `views/<expectedViewKey>.json` and the affected entry.

- [ ] **Step 2: Verify the tests fail**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/data/exploration-contracts.test.ts packages/compiler/src/validate-outputs.test.ts
```

Expected: FAIL because validators currently check only entry existence.

- [ ] **Step 3: Rebuild and deep-compare the canonical compiler index**

In `validateOutputs`, require `canvas`, `methodChains`, and `viewIndex` together. Call
`buildViewIndex(data, canvas, methodChains)` and compare its canonical JSON to the parsed supplied
index byte-for-byte. This validates the complete entry inventory and every field instead of
maintaining a second partial derivation. A duplicate target is also rejected by ViewIndex v2's
`superRefine`, using the identity key
`canvas:<presetKey>` or `method-chain:<viewKey>`; require exactly one `full-graph` entry.

- [ ] **Step 4: Cross-check the browser's available runtime slice**

`validateExplorationDataset` has all Canvas presets, so rebuild the canonical top-level book roster,
`totalNodeCount`, and each Canvas entry from the preset, `nodes.json`, `edges.json`, and
`BookRuntime[]`, then deep-compare the complete Canvas entry inventory. MethodChain JSON is lazy:
change `validateMethodChainContract` to require the URL/file identity as `expectedViewKey`, plus
`knowledgePresentation` and the complete `viewIndex` in addition to the loaded chain, nodes, edges,
and sources. Form the diagnostic path from `expectedViewKey`, first require
`chain.key === expectedViewKey`, and only then locate exactly one MethodChain entry whose `viewKey`
equals `expectedViewKey`; reject zero or multiple matches. This prevents valid JSON copied from a
different MethodChain file from being accepted at the requested URL.

Recompute the matching entry's priority as
`max(Canvas priorities) + 1 + indexOf(expectedViewKey)` in the lexicographically sorted
MethodChain-key inventory from the complete ViewIndex, then derive and deep-compare every other
canonical field from the loaded chain and runtime dataset. This makes a tampered priority
mechanically rejectable without pretending that `MethodChainRuntime` owns priority. Add tests for
zero/multiple entries, a priority inconsistent with the Canvas maximum or MethodChain ordering, and
the case where `views/first-chain.json` contains a fully valid `second-chain` whose own ViewIndex
entry also exists. Do not claim the browser can discover a MethodChain file omitted from ViewIndex;
the compiler's reconstruction from all authored files remains that publication boundary.

Update the production call in `ExplorePage.tsx` exactly to:

```ts
validateMethodChainContract(chain, {
  expectedViewKey: viewKey,
  nodes,
  edges,
  sources,
  knowledgePresentation,
  viewIndex,
});
```

The full context and `expectedViewKey` are required, not optional. The validator, rather than the
caller, binds the fetched file to its URL identity and resolves the one matching entry, so neither
the path check nor the zero/multiple-match contract can be bypassed.

- [ ] **Step 5: Run the focused and output suites**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/data/exploration-contracts.test.ts packages/compiler/src/validate-outputs.test.ts packages/web/src/pages/ExplorePage.test.tsx
```

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/web/src/data/exploration-contracts.ts packages/web/src/data/exploration-contracts.test.ts packages/compiler/src/validate-outputs.ts packages/compiler/src/validate-outputs.test.ts packages/web/src/pages/ExplorePage.tsx packages/web/src/pages/ExplorePage.test.tsx
git commit -m "fix(runtime): verify ViewIndex discovery metadata"
```

### Task 4: Build pure topic-index and panorama models

**Files:**
- Create: `packages/web/src/explore/explore-index-model.ts`
- Create: `packages/web/src/explore/explore-index-model.test.ts`
- Create: `packages/web/src/explore/knowledge-panorama-model.ts`
- Create: `packages/web/src/explore/knowledge-panorama-model.test.ts`

- [ ] **Step 1: Write topic-index model tests**

Define and test:

```ts
export type ExploreCategory = "question" | "cross-book" | "method";
export type ExploreCategorySearchTerms = Readonly<Record<ExploreCategory, readonly string[]>>;
export type ExploreIndexFilters = {
  readonly query: string;
  readonly kinds: ReadonlySet<ExploreCategory>;
  readonly bookKeys: ReadonlySet<string>;
};
export type ExploreIndexItem = {
  readonly key: string;
  readonly category: ExploreCategory;
  readonly title: string;
  readonly conclusion: string;
  readonly reason: string;
  readonly bookKeys: readonly string[];
  readonly bookTitles: readonly string[];
  readonly nodeIds: readonly string[];
  readonly nodeCount: number;
  readonly relationTypes: readonly KnowledgeEdgeType[];
  readonly priority: number;
  readonly href: string;
};

export function exploreEntryKey(entry: ViewIndex["entries"][number]): string;
export function classifyExploreEntry(entry: ViewIndex["entries"][number]): ExploreCategory | null;
export function filterExploreEntries(
  index: ViewIndex,
  filters: ExploreIndexFilters,
  categorySearchTerms: ExploreCategorySearchTerms,
): readonly ExploreIndexItem[];
export function groupExploreEntries(items: readonly ExploreIndexItem[]): Readonly<Record<ExploreCategory, readonly ExploreIndexItem[]>>;
export function coveredNodeCount(items: readonly ExploreIndexItem[]): number;
export function exploreEntryHref(routeKey: string, entry: ViewIndex["entries"][number]): string;
```

Lock the classification table exactly:

```ts
full-graph -> null
common-question -> question
layered | multi-perspective | local-bridge -> cross-book
method-chain -> method
```

Tests must prove: full-graph exclusion; NFKC/case/whitespace-normalized search; Chinese category
terms such as `问题探索`; English terms such as `method path`; book union; kind union; cross-facet
intersection; stable priority ordering; unique-node coverage; and correct Canvas versus MethodChain
URLs. The component passes translated category synonyms into the pure model; the model does not
import i18n.

Define the canonical key once and reuse it everywhere that an entry becomes a list item or React
key:

```ts
export function exploreEntryKey(entry: ViewIndex["entries"][number]): string {
  return entry.type === "canvas"
    ? `canvas:${entry.presetKey}`
    : `method-chain:${entry.viewKey}`;
}
```

Set `ExploreIndexItem.key = exploreEntryKey(entry)`. For equal priorities, sort by this canonical
key. Add a test containing two Canvas entries (both necessarily
`viewKey="knowledge-canvas"`) and one MethodChain and assert all three item keys are unique.

- [ ] **Step 2: Write panorama model tests with nine books**

Define and test:

```ts
export type PanoramaBook = {
  readonly key: string;
  readonly title: string;
  readonly displayIndex: number;
  readonly colorToken: string;
  readonly themeCount: number;
};
export type PanoramaTheme = {
  readonly id: string;
  readonly key: string;
  readonly bookKey: string;
  readonly title: string;
  readonly summary: string;
  readonly nodeIds: readonly string[];
};
export type PanoramaRelationCell = {
  readonly rowThemeId: string;
  readonly columnThemeId: string;
  readonly edgeIds: readonly string[];
  readonly relationTypes: readonly KnowledgeEdgeType[];
};
export type PanoramaMatrix = {
  readonly rowBook: PanoramaBook;
  readonly columnBook: PanoramaBook;
  readonly rowThemes: readonly PanoramaTheme[];
  readonly columnThemes: readonly PanoramaTheme[];
  readonly cells: readonly PanoramaRelationCell[];
};
export type KnowledgePanoramaModel = {
  readonly books: readonly PanoramaBook[];
  readonly selectedBookKeys: readonly string[];
  readonly selectedThemes: Readonly<Record<string, readonly PanoramaTheme[]>>;
  readonly matrix: PanoramaMatrix | null;
};

export function defaultPanoramaSelection(books: readonly BookRuntime[]): readonly string[];
export function updatePanoramaSelection(current: readonly string[], clickedBookKey: string): readonly string[];
export function buildPanoramaModel(input: {
  readonly books: readonly BookRuntime[];
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly preset: CanvasRuntimePreset;
  readonly selectedBookKeys: readonly string[];
}): KnowledgePanoramaModel;
```

The nine-book fixture must prove the default `[book-1, book-2]`, max-two behavior, stable axis
orientation, semantic child-group extraction, a multi-type cell, an empty pair, relation IDs in
each cell, and exclusion of context/convergence groups. Give a full-graph semantic group no
`summary`, put the required summary in its matching `BookRuntime.themes` entry, and assert the model
returns that BookRuntime summary. Add rejection cases for missing/duplicate `(bookKey, themeKey)`,
title mismatch, and unequal sorted node IDs. Define every theme ID exactly as
`theme:${bookKey}:${themeKey}`. Include the same `themeKey` in two different books and prove the two
IDs remain distinct; use those composite IDs in matrix row/column references and accessible DOM IDs.

- [ ] **Step 3: Run tests to verify missing-module failures**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/explore-index-model.test.ts packages/web/src/explore/knowledge-panorama-model.test.ts
```

Expected: FAIL because both modules are absent.

- [ ] **Step 4: Implement only pure deterministic functions**

Do not import React, routing hooks, DOM APIs, or i18n into either model. Return display-ready IDs,
counts, and relation arrays, but leave translated labels to components.

- [ ] **Step 5: Run and commit**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/explore-index-model.test.ts packages/web/src/explore/knowledge-panorama-model.test.ts
git add packages/web/src/explore/explore-index-model.ts packages/web/src/explore/explore-index-model.test.ts packages/web/src/explore/knowledge-panorama-model.ts packages/web/src/explore/knowledge-panorama-model.test.ts
git commit -m "feat(web): derive explore index and panorama models"
```

Expected: tests PASS; commit succeeds.

### Task 5: Add the topic-view index route

**Files:**
- Create: `packages/web/src/components/ExploreModeSwitch.tsx`
- Create: `packages/web/src/components/ExploreModeSwitch.test.tsx`
- Create: `packages/web/src/pages/ExploreIndexPage.tsx`
- Create: `packages/web/src/pages/ExploreIndexPage.test.tsx`
- Modify: `packages/web/src/routes.tsx`
- Modify: `packages/web/src/routes.test.tsx`
- Modify: `packages/web/src/components/CollectionWorkspaceNav.tsx`
- Modify: `packages/web/src/components/AppBar.test.tsx`
- Modify: `packages/web/src/components/AppShell.tsx`
- Modify: `packages/web/src/components/AppShell.test.tsx`
- Modify: `packages/web/src/components/CollectionWorkspaceLayout.test.tsx`
- Modify: `packages/web/src/components/collection-breadcrumb-model.ts`
- Modify: `packages/web/src/components/collection-breadcrumb-model.test.ts`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`

- [ ] **Step 1: Write route and loader tests**

Add tests proving:

- `/collections/:routeKey/explore` lazy-loads `ExploreIndexPage`;
- a single-book Collection replace-navigates to its Book Map;
- the loader fetches only `collection.json` and `views/index.json`;
- schema or route-key mismatch fails through the route error boundary;
- `ViewIndex.books` keys must exactly equal the `collection.bookKeys` set; missing, extra, and
  duplicate roster keys fail before the component renders;
- workspace Explore links to `/explore` and is `aria-current="page"` there;
- `/graph` and nested guided views give Explore `aria-current="location"`;
- `resolveExploreShellState` returns nested/null-title for full-graph and nested/authored-title for
  guided views;
- a guided breadcrumb's Explore parent points to `/explore`, while panorama remains breadcrumb-free.

Migrate the existing full-graph assertion in `CollectionWorkspaceLayout.test.tsx` from
`aria-current="page"` to `aria-current="location"`; retain `page` only for the new bare `/explore`
route. This is part of the same route-semantics change, not a later cleanup.

- [ ] **Step 2: Write interaction tests**

Use a ViewIndex with six cross-book entries, six question entries, six method entries, and nine
books. Assert:

```ts
expect(screen.getAllByRole("link", { name: /跨书/ })).toHaveLength(5);
await user.click(screen.getByRole("button", { name: "展开其余 1 个" }));
expect(screen.getAllByRole("link", { name: /跨书/ })).toHaveLength(6);
await user.click(screen.getByRole("button", { name: "收起" }));
```

Also test URL-backed search, book union, type union, cross-facet intersection, result count, unique
knowledge-point coverage, reset, empty state, and keyboard focus after reset.

- [ ] **Step 3: Verify failures**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/pages/ExploreIndexPage.test.tsx packages/web/src/components/ExploreModeSwitch.test.tsx packages/web/src/routes.test.tsx packages/web/src/components/AppBar.test.tsx packages/web/src/components/AppShell.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx packages/web/src/components/collection-breadcrumb-model.test.ts
```

Expected: FAIL because the page, route, and switch do not exist.

- [ ] **Step 4: Implement the route and page**

Add the exact child route before `explore/:viewKey`:

```ts
{
  id: "explore-index",
  path: "explore",
  errorElement: <RouteErrorPage />,
  HydrateFallback: RouteHydrateFallback,
  lazy: async () => {
    const { ExploreIndexPage, loader } = await import("./pages/ExploreIndexPage.js");
    return { Component: ExploreIndexPage, loader };
  },
},
```

Implement `ExploreModeSwitch` as two real links. Render the index intro, sticky search/facet block,
counts, grouped semantic lists, expansion controls, and empty state. Use `useSearchParams` with
repeated `kind`/`book` keys; discard unknown values with a replace navigation. Build an
`ExploreCategorySearchTerms` object from the current locale's translated category label and common
synonyms, then pass it to `filterExploreEntries`; do not hard-code localized search vocabulary in
the pure model. Before returning loader data, sort `collection.bookKeys` and
`viewIndex.books.map(book => book.bookKey)` and require byte-equal arrays; include the route key in
the thrown error. Schema v2 already rejects duplicate roster keys, so this comparison proves exact
membership without masking duplicates through a Set.

- [ ] **Step 5: Update shell route semantics**

Change the workspace Explore destination to exact `/explore`. Update
`resolveExploreShellState` in `collection-breadcrumb-model.ts` so canonical full-graph returns
`{ isNested: true, detailTitle: null }`, while authored Canvas and MethodChain views return
`{ isNested: true, detailTitle: authoredTitle }`. Bare `/explore` has no `id="explore"` detail match and is
therefore the only Explore route marked `aria-current="page"`; panorama and guided pages are
`aria-current="location"`. Change `buildCollectionBreadcrumbItems` so an authored view's parent
link is `${base}/explore`, never `${base}/graph`. Keep panorama breadcrumb-free because its
`detailTitle` is null. AppShell remains the single consumer of the resolver and passes
`exploreIsNested` through AppBar; do not reparse presets in the navigation component.

- [ ] **Step 6: Add Chinese and English strings**

Add translation keys for mode labels, intro copy, search label/placeholder, facet labels, result
counts, category labels, expand/collapse, reset, and empty state. No visible Chinese string may be
hard-coded in the component.

- [ ] **Step 7: Run and commit**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/pages/ExploreIndexPage.test.tsx packages/web/src/components/ExploreModeSwitch.test.tsx packages/web/src/routes.test.tsx packages/web/src/components/AppBar.test.tsx packages/web/src/components/AppShell.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx packages/web/src/components/collection-breadcrumb-model.test.ts packages/web/src/i18n/i18n.test.ts
git add packages/web/src/components/ExploreModeSwitch.tsx packages/web/src/components/ExploreModeSwitch.test.tsx packages/web/src/pages/ExploreIndexPage.tsx packages/web/src/pages/ExploreIndexPage.test.tsx packages/web/src/routes.tsx packages/web/src/routes.test.tsx packages/web/src/components/CollectionWorkspaceNav.tsx packages/web/src/components/AppBar.test.tsx packages/web/src/components/AppShell.tsx packages/web/src/components/AppShell.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx packages/web/src/components/collection-breadcrumb-model.ts packages/web/src/components/collection-breadcrumb-model.test.ts packages/web/src/i18n/locales/zh-CN/common.json packages/web/src/i18n/locales/en-US/common.json
git commit -m "feat(web): add searchable topic-view index"
```

Expected: all tests PASS.

### Task 6: Replace full-graph with the knowledge panorama

**Files:**
- Create: `packages/web/src/explore/KnowledgePanorama.tsx`
- Create: `packages/web/src/explore/KnowledgePanorama.test.tsx`
- Create: `packages/web/src/explore/PanoramaBookRail.tsx`
- Create: `packages/web/src/explore/PanoramaBookRail.test.tsx`
- Create: `packages/web/src/explore/ThemeRelationMatrix.tsx`
- Create: `packages/web/src/explore/ThemeRelationMatrix.test.tsx`
- Create: `packages/web/src/explore/ThemeDetails.tsx`
- Create: `packages/web/src/explore/ThemeDetails.test.tsx`
- Modify: `packages/web/src/pages/ExplorePage.tsx`
- Modify: `packages/web/src/pages/ExplorePage.test.tsx`
- Modify: `packages/web/src/routes.test.tsx`
- Delete: `packages/web/src/components/ViewPicker.tsx`
- Delete: `packages/web/src/components/ViewPicker.test.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`

- [ ] **Step 1: Write component tests**

Cover:

- default first-two book selection;
- nine books expose horizontal range and previous/next controls;
- a third selection replaces comparison book, not anchor book;
- one selected book hides the matrix and shows the comparison prompt;
- a zero-edge pair renders an empty matrix, not an error;
- axis labels and every non-empty cell have accessible names;
- a cell with two relation types lists both and opens the exact relations;
- theme activation shows summary and nodes;
- node activation calls `onOpenNode`;
- touch rail remains a native horizontal scroll region.

- [ ] **Step 2: Write ExplorePage branch tests**

Assert `preset=full-graph` renders `KnowledgePanorama` and no `.react-flow`; an authored Canvas
preset still renders the existing Canvas; a MethodChain still renders `MethodChainView`; neither
guided branch renders the old `ViewPicker`.

Atomically migrate the independent runtime literals in `ExplorePage.test.tsx` and
`routes.test.tsx`: replace `themes: []` with BookRuntime themes whose keys, titles, summaries, and
sorted node IDs exactly match the files' `theme-a`/`theme-b` full-graph semantic groups. Change the
full-graph route assertions from `knowledge-canvas`/React Flow to `knowledge-panorama`; retain
`knowledge-canvas` only for an authored preset. Rewrite any test that used `ViewPicker` to switch
views so it follows the new `/explore` links or navigates to the canonical authored URL, and assert
the removed picker is absent. These fixture and assertion changes must land in this task with the
new branch so no intermediate commit contains a full-graph model that its tests cannot load.

- [ ] **Step 3: Verify failures**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/KnowledgePanorama.test.tsx packages/web/src/explore/PanoramaBookRail.test.tsx packages/web/src/explore/ThemeRelationMatrix.test.tsx packages/web/src/explore/ThemeDetails.test.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/routes.test.tsx
```

Expected: FAIL because panorama components are absent and ExplorePage still renders ViewPicker.

- [ ] **Step 4: Implement the panorama branch**

In `ExplorePage`, branch on `activePreset.kind === "full-graph"`. Render:

```tsx
<ExploreModeSwitch routeKey={data.routeKey} active="panorama" />
<KnowledgePanorama
  books={data.books}
  nodes={data.nodes}
  edges={data.edges}
  preset={activePreset}
  onOpenNode={handleOpenNode}
/>
```

For every other Canvas preset, retain existing guide and Canvas behavior. Remove the page-level
`ViewPicker`, delete the now-unreferenced component and test, and let Task 8 delete its obsolete CSS.
Plan 3 uses the pure `classifyExploreEntry` helper rather than reviving a page-wide picker.

- [ ] **Step 5: Implement semantic detail interactions**

Use buttons for books, themes, cells, and nodes. Theme details must render the required summary
resolved from the matching `BookRuntime.themes` entry and its node cards. A missing or inconsistent
BookRuntime theme is a dataset error from the model, never an empty-state fallback or invented
prose. Relation details list relation type, both node titles, and the authored edge explanation.

- [ ] **Step 6: Run and commit**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/KnowledgePanorama.test.tsx packages/web/src/explore/PanoramaBookRail.test.tsx packages/web/src/explore/ThemeRelationMatrix.test.tsx packages/web/src/explore/ThemeDetails.test.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/routes.test.tsx
git add packages/web/src/explore/KnowledgePanorama.tsx packages/web/src/explore/KnowledgePanorama.test.tsx packages/web/src/explore/PanoramaBookRail.tsx packages/web/src/explore/PanoramaBookRail.test.tsx packages/web/src/explore/ThemeRelationMatrix.tsx packages/web/src/explore/ThemeRelationMatrix.test.tsx packages/web/src/explore/ThemeDetails.tsx packages/web/src/explore/ThemeDetails.test.tsx packages/web/src/pages/ExplorePage.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/routes.test.tsx packages/web/src/components/ViewPicker.tsx packages/web/src/components/ViewPicker.test.tsx packages/web/src/i18n/locales/zh-CN/common.json packages/web/src/i18n/locales/en-US/common.json
git commit -m "feat(web): render matrix-based knowledge panorama"
```

Expected: all tests PASS.

### Task 7: Add topic-view backlinks to node details

**Files:**
- Create: `packages/web/src/explore/node-view-references.ts`
- Create: `packages/web/src/explore/node-view-references.test.ts`
- Modify: `packages/web/src/components/NodeDetails.tsx`
- Modify: `packages/web/src/components/NodeDetails.test.tsx`
- Modify: `packages/web/src/pages/ExplorePage.tsx`
- Modify: `packages/web/src/pages/ExplorePage.test.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`

- [ ] **Step 1: Write the backlink-model tests**

Define:

```ts
export type NodeViewReference = {
  readonly key: string;
  readonly title: string;
  readonly category: ExploreCategory;
  readonly href: string;
};

export function buildNodeViewReferences(
  routeKey: string,
  nodeId: string,
  index: ViewIndex,
): readonly NodeViewReference[];
```

Assert it excludes full-graph, includes Canvas and MethodChain entries whose `nodeIds` contain the
node, sorts by priority and then canonical key, and returns `[]` when no topic uses the node. Set
`NodeViewReference.key = exploreEntryKey(entry)` by importing the Task-4 helper rather than defining
a second identity rule. Include one node referenced by two Canvas presets plus one MethodChain and
assert all three backlink keys are unique even though both Canvas entries share
`viewKey="knowledge-canvas"`.

- [ ] **Step 2: Write NodeDetails tests**

Add an optional `viewReferences` prop. Assert the section renders actual links and translated type
labels when non-empty, renders “尚无专题视图使用这个知识点” when explicitly passed `[]`, and is
entirely absent when the prop is omitted by BookMapPage.

- [ ] **Step 3: Verify failures**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/node-view-references.test.ts packages/web/src/components/NodeDetails.test.tsx packages/web/src/pages/ExplorePage.test.tsx
```

Expected: FAIL because backlink support does not exist.

- [ ] **Step 4: Implement and wire the backlinks**

Compute references in `ExplorePage` from the already-loaded ViewIndex and pass them only to its
`NodeDetails`. Do not fetch individual views. BookMapPage retains current rendering until its own
page-refactor plan.

- [ ] **Step 5: Run and commit**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/node-view-references.test.ts packages/web/src/components/NodeDetails.test.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/pages/BookMapPage.test.tsx
git add packages/web/src/explore/node-view-references.ts packages/web/src/explore/node-view-references.test.ts packages/web/src/components/NodeDetails.tsx packages/web/src/components/NodeDetails.test.tsx packages/web/src/pages/ExplorePage.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/i18n/locales/zh-CN/common.json packages/web/src/i18n/locales/en-US/common.json
git commit -m "feat(web): link knowledge nodes to topic views"
```

Expected: all tests PASS.

### Task 8: Apply the design system and responsive behavior

**Files:**
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/design-tokens.test.ts`
- Modify: `packages/web/src/e2-accessibility.test.tsx`
- Create: `packages/web/e2e/explore-surfaces-layout.spec.ts`
- Modify: `packages/web/e2e/runtime-fixtures.ts`
- Modify: `packages/web/e2e/gate-3b-layout.spec.ts`
- Modify: `packages/web/e2e/shared-shell.spec.ts`

- [ ] **Step 1: Write CSS contract tests**

Assert the new selectors use the Plan-1 token families rather than raw page-local font sizes and
colors. Lock these responsive behaviors:

```text
book rail: overflow-x auto, scroll-snap-type x proximity
topic filters: sticky below shared appbar
matrix: overflow-x auto with sticky row labels
all interactive targets: min-inline-size and min-block-size >= 44px
focus-visible: non-color outline
reduced motion: scroll behavior auto
forced colors: borders and current state remain visible
obsolete ViewPicker selectors: absent
```

- [ ] **Step 2: Add axe coverage and migrate its independent runtime fixture**

Render index default/search/empty states, panorama default/theme detail/relation detail/node detail,
and both locales. Assert no axe violations and no duplicate landmark or heading IDs.

`e2-accessibility.test.tsx` owns a separate data literal and does not consume
`runtime-fixtures.ts`. Give each of its books a required theme matching that file's full-graph
semantic group key/title/node IDs and provide a valid summary. Split the old loop that expected all
five presets to render `knowledge-canvas`: full-graph must wait for `knowledge-panorama`, while the
four authored presets continue to wait for `knowledge-canvas`. Replace every accessibility journey
that operated the removed `ViewPicker` with direct canonical navigation or a link from `/explore`.

- [ ] **Step 3: Add browser layout journeys**

First make the shared two-book fixture valid for the Task-4 model. Change `e2Book` to accept a
runtime theme and create these exact themes:

```ts
const E2_THEME_A = {
  key: "theme-a",
  title: "主题 A",
  summary: "主题 A 汇集示例书 A 中用于验证全景矩阵的两个知识点。",
  nodeIds: ["n_a1", "n_a2"],
};
const E2_THEME_B = {
  key: "theme-b",
  title: "主题 B",
  summary: "主题 B 汇集示例书 B 中用于验证跨书关系的两个知识点。",
  nodeIds: ["n_b1", "n_b2"],
};
```

Set `E2_BOOKS[0].themes=[E2_THEME_A]`, `E2_BOOKS[1].themes=[E2_THEME_B]`, and project both into
`E2_OVERVIEW.themeCoverage` with `bookKey`, `nodeCount: 2`, and identical title/summary/nodeIds.
Keep the full-graph groups' keys, titles, and node IDs byte-equal to these runtime themes. Task 2
has already migrated `E2_VIEW_INDEX` to v2; use the same fixture for both `/explore` and panorama.

Use `registerE2RuntimeFixtures(page)`, not CSS fakes, to test 320, 768, 1280, and 2000 CSS-pixel
viewports. Assert no
page-level horizontal overflow; the book rail and matrix themselves may scroll. Include
two explicit `test.describe` blocks with `test.use({ contextOptions: { reducedMotion: "reduce" } })`
and `test.use({ contextOptions: { forcedColors: "active" } })`, matching Gate 3b; these are not
Playwright projects. Native 200% browser zoom remains an explicit real-browser manual check because
CSS zoom or a resized viewport is not equivalent.

Migrate the existing browser gates in the same task:

- in `gate-3b-layout.spec.ts`, define `PANORAMA_PATH` with `preset=full-graph` and
  `AUTHORED_CANVAS_PATH` with the fixture's real `preset=common-question`. Run full-graph
  shell/overflow and panorama book/theme/cell touch-target assertions against
  `knowledge-panorama`. Move Canvas node/dialog touch targets, React Flow geometry, wheel zoom, edge
  layering, relation-focus, fit-view, reduced-motion overlay, and forced-color node-focus assertions
  to `AUTHORED_CANVAS_PATH`;
- in `shared-shell.spec.ts`, keep full-graph as the shell route but wait for
  `knowledge-panorama` and remove all React Flow/ViewPicker assumptions.

Neither existing spec may use full-graph as evidence that React Flow rendered. This migration is
required before the default full Playwright suite can pass.

- [ ] **Step 4: Verify failures**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/design-tokens.test.ts packages/web/src/e2-accessibility.test.tsx
npm run test:e2e --workspace @bkg/web -- explore-surfaces-layout.spec.ts gate-3b-layout.spec.ts shared-shell.spec.ts
```

Expected: FAIL until the styles and fixture routes exist.

- [ ] **Step 5: Implement the CSS**

Translate the approved prototype at
`docs/design/explore-samples/g-knowledge-panorama-codex.html` into component-scoped classes. Do not
copy its inline `<style>` wholesale and do not add a second token system. Preserve the prototype’s
typographic hierarchy, dark selected mode tile, white theme surfaces, book colors, sticky filters,
compact list rows, horizontal book rail, and matrix scroll behavior.

- [ ] **Step 6: Run and commit**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/design-tokens.test.ts packages/web/src/e2-accessibility.test.tsx
npm run test:e2e --workspace @bkg/web -- explore-surfaces-layout.spec.ts gate-3b-layout.spec.ts shared-shell.spec.ts
git add packages/web/src/styles.css packages/web/src/design-tokens.test.ts packages/web/src/e2-accessibility.test.tsx packages/web/e2e/explore-surfaces-layout.spec.ts packages/web/e2e/runtime-fixtures.ts packages/web/e2e/gate-3b-layout.spec.ts packages/web/e2e/shared-shell.spec.ts
git commit -m "feat(web): style responsive explore discovery surfaces"
```

Expected: all checks PASS.

### Task 9: Verify real publication and update formal artifacts

**Files:**
- Create: `packages/web/e2e/explore-surfaces-published.spec.ts`
- Modify: `packages/web/playwright.config.ts`
- Modify: `packages/web/playwright.published.config.ts`
- Modify: `packages/web/src/build/published-e2e-contract.test.ts`
- Modify: `packages/web/e2e/published-shell.spec.ts`
- Modify: `.agents/skills/negotiation-strategy/**` only when the all-route publish changes tracked files
- Modify: `.agents/skills/regenerative-growing/**` only when the all-route publish changes tracked files

- [ ] **Step 1: Add the published-config contract test**

Assert `playwright.published.config.ts` includes `explore-surfaces-published.spec.ts`, the default
config excludes it, and the published webServer still runs `prepare:e2e:published` before
`serve:published` with `reuseExistingServer: false`.

- [ ] **Step 2: Write a no-mock published journey**

Against `negotiation-strategy--a13f2c`, assert these exact formal targets by accessible text rather
than selecting the first/nth theme, cell, or node:

1. `/explore` shows the topic index and no React Flow bundle is needed to render the list.
2. Searching “停滞” leaves the expected question.
3. Selecting both formal books uses union semantics.
4. Opening the question reaches its real preset URL.
5. `/graph` replace-redirects to full-graph and renders the two-book theme matrix.
6. Opening the formal theme `僵局处理与让步设计` shows its non-empty
   `BookRuntime.themes[].summary`, proving the page does not depend on absent full-graph group
   summaries.
7. Open the matrix cell joining `僵局处理与让步设计` and `流程之力：改变互动`; assert the
   relation details contain the authored explanation mentioning `制宪会议案例`.
8. Close the relation details, reopen `僵局处理与让步设计`, and from its theme details open the
   node `困境与动力重建`; assert it has at least one real local source link and a topic-view
   backlink named `如何让停滞的谈判重新推进？`. This node is present in the formal
   common-question preset, so the backlink assertion does not depend on arbitrary theme ordering.
9. Browser Back/Forward restores both mode and query filters.

Do not call `page.route`, `route.fulfill`, or write fixture JSON in this spec.

Also migrate the existing `published-shell.spec.ts`. Keep `/graph` as the alias/shell check, but
assert that it replace-redirects to full-graph and renders `knowledge-panorama` without React Flow.
For the existing production React Flow/edge checks, fetch the published ViewIndex, choose its
deterministic first `common-question` authored entry by `(priority, presetKey)`, navigate to that real
preset, and assert `knowledge-canvas`. Fetch that preset's published Canvas runtime and validate its
declared edge IDs/path geometry rather than retaining full-graph's old fixed edge count. Relation
focus and ViewPicker assumptions that only made sense on full-graph are removed here; relation-focus
geometry remains covered against an authored fixture in `gate-3b-layout.spec.ts`.

- [ ] **Step 3: Verify the published test is initially unselected**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/build/published-e2e-contract.test.ts
```

Expected: FAIL until the config selects the new spec.

- [ ] **Step 4: Add the spec to the published config and run it**

```fish
npm run test:e2e:published --workspace @bkg/web -- --grep "Explore discovery surfaces"
```

Expected: the command rebuilds Web, publishes all authority routes, starts root `dist/`, and the
journey PASSes.

Then run both affected published specs without a grep:

```fish
npm run test:e2e:published --workspace @bkg/web -- published-shell.spec.ts explore-surfaces-published.spec.ts
```

Expected: both the migrated legacy gate and the new journey PASS against the freshly rebuilt and
published root `dist/`.

- [ ] **Step 5: Audit publication side effects**

```fish
git status --short
diff -ru .agents/skills/negotiation-strategy dist/skills/negotiation-strategy--a13f2c
diff -ru .agents/skills/regenerative-growing dist/skills/regenerative-growing--477e79
```

Expected: both diffs are empty. Stage only actual tracked Skill changes produced by the successful
all-route publication; `dist/` remains ignored.

- [ ] **Step 6: Commit**

```fish
git add packages/web/e2e/explore-surfaces-published.spec.ts packages/web/e2e/published-shell.spec.ts packages/web/playwright.config.ts packages/web/playwright.published.config.ts packages/web/src/build/published-e2e-contract.test.ts
git add .agents/skills/negotiation-strategy .agents/skills/regenerative-growing
git commit -m "test(web): verify published explore discovery journeys"
```

### Task 10: Run the whole-branch gate

**Files:**
- Modify only files required to correct a failure introduced by Tasks 1–9; fold each correction
  into its owning commit before the final result is handed off.

- [ ] **Step 1: Run focused Web and compiler regression**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/schema/src/view-index.test.ts packages/compiler/src/views/emit-view-index.test.ts packages/compiler/src/validate-outputs.test.ts packages/web/src/data/exploration-contracts.test.ts packages/web/src/explore/explore-index-model.test.ts packages/web/src/explore/knowledge-panorama-model.test.ts packages/web/src/pages/ExploreIndexPage.test.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/components/NodeDetails.test.tsx packages/web/src/routes.test.tsx packages/web/src/e2-accessibility.test.tsx
```

Expected: PASS.

- [ ] **Step 2: Run repository gates**

```fish
npm run typecheck
npm run lint
env NODE_OPTIONS=--no-experimental-webstorage npm test
npm run build
npm run check:bundle --workspace @bkg/web
uv run --directory parser pytest
npm run test:e2e --workspace @bkg/web
npm run test:e2e:published --workspace @bkg/web
```

Expected: every command exits 0. `check:bundle` confirms React Flow remains lazy and does not enter
the initial index chunk.

- [ ] **Step 3: Inspect the committed range and worktree**

This plan produces nine implementation commits after the already-committed plan file. Run:

```fish
git diff --check HEAD~9..HEAD
git log --oneline --reverse HEAD~9..HEAD
git status --short
```

Expected: no whitespace errors; the log tells the product/data/model/index/panorama/backlink/style/
published-test story in order; status is empty.

- [ ] **Step 4: Manual visual acceptance**

Run:

```fish
npm run serve:published --workspace @bkg/web
```

Open these URLs in a real browser:

```text
http://127.0.0.1:4173/collections/negotiation-strategy--a13f2c/explore
http://127.0.0.1:4173/collections/negotiation-strategy--a13f2c/graph
```

Confirm the approved prototype hierarchy, real two-book data, topic filtering, matrix scroll,
theme/node/relation details, language switching, browser history, keyboard operation, 200% zoom,
and native horizontal touch scrolling.

## Definition of done

- `/explore` is a first-class searchable topic index with URL-backed union-within/intersection-across filters.
- `/graph` renders a matrix-based knowledge panorama from authoritative full-graph groups and edges.
- Collections with nine books remain navigable without page-level overflow.
- The first two books are selected by default; the selection never exceeds two.
- Theme and relation details contain only authored runtime content.
- Node details retain sources/relations and show exact topic-view backlinks.
- Authored Canvas and MethodChain pages still work and no longer carry the old all-page picker.
- ViewIndex v2 is deterministic, cross-validated, versioned, and sufficient for the index page.
- Published E2E tests exercise current root `dist/`, not Vite dev or stale output.
- Typecheck, lint, Node tests, Parser tests, build, bundle check, dev E2E, published E2E, and diff hygiene pass.
