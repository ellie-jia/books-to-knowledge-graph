# Explore Index and Guided View Implementation Plan (Phase 3+4) — SUPERSEDED

> **SUPERSEDED:** Do not execute this file. Its remaining ViewIndex and Explore-index work is
> replaced by `2026-08-12-explore-index-and-knowledge-panorama.md`; guided reading is Plan 3.

> **This plan is superseded and must not be executed.** A review found eight defects; one
> makes stage B unexecutable — re-ordering the guide contradicts `product-spec.md:1564-1565`
> and breaks `gate-5-published-reasoning.spec.ts:16`, which clicks the very disclosure the
> task removes.
>
> - Stage A is replaced by [`2026-08-12-view-index-data-contract.md`](2026-08-12-view-index-data-contract.md),
>   with all 13 call sites and 5 fixtures enumerated, `positions` instead of `fitNodeIds`,
>   and the `books` roster plus `reason` that the index page actually needs.
> - Stage B is replaced by [`2026-08-12-guided-reading-view.md`](2026-08-12-guided-reading-view.md),
>   which resolves the contradiction by changing the spec and both gates rather than
>   working around them.
> - Stage C (the index page) is planned separately, after the data contract lands.
>
> Kept for the reasoning it records, not as instructions.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split the explore page into two surfaces — `/explore` becomes a searchable index for *finding* a view, `/explore/<view>` becomes a guided reading page for *reading* one — and give the index the compiled data it needs to render without pulling the whole graph.

**Architecture:** Three independently mergeable stages. **A** enriches `views/index.json` in the compiler so an index row needs one 39 KB file instead of ~1.4 MB of graph data. **B** re-orders the existing explore view page into the guided-reading block order (all blocks already render; only their arrangement changes). **C** adds the `/explore` index route and repoints the workspace nav at it. A and B touch different files and may run in parallel; C depends on A.

**Tech Stack:** Zod schemas, the TypeScript compiler pipeline, React 19, react-i18next, React Router data routes, Vitest + Testing Library, Playwright.

---

## Why these two phases are one plan

They share exactly one decision, and making it twice would guarantee rework:

> **What lives at `/explore` versus `/explore/<view>`?**

This plan fixes it once:

| Route | Job | Contents |
| --- | --- | --- |
| `/explore` | **找视图** | Search, faceted filters with counts, the book-pair matrix, and the panorama as its own separate band |
| `/explore/<view>` | **读视图** | Guided reading order: 卷首 → 轻量切换器 → 一句话结论 → 四步走 → 图版 → 适用条件/局限 |

The consequence for stage B: the view page keeps only a **lightweight** switcher (recent and sibling views), not the full picker. Building the full picker in B and then extracting it in C is the rework this plan exists to avoid.

## Routing is additive — verified

- The workspace nav's 探索 link currently points at **`/graph`** (`CollectionWorkspaceNav.tsx:69`), an alias page that redirects to the full-graph preset.
- **`/explore` has no route today.** `routes.tsx` declares `explore/:viewKey` and `graph`; a bare `/explore` falls through to the `path: "*"` catch-all error page.
- So stage C **adds** `/explore`. `explore/:viewKey` is untouched.

**One product-visible change to confirm before shipping C:** repointing the nav means clicking 探索 goes to an index instead of straight into the full-graph canvas. That is the intended end state (panorama is an entry point, not the default workspace), but it changes every user's first impression, so it should land as its own reviewable commit — task 6 keeps it separate for that reason.

## Stage dependencies

```
A (compiler + data)          B (view page re-order)
  │                            │
  │  可并行——A 动 compiler，       │  依赖 phase 1/2 的设计系统
  │  B 动 ExplorePage             │  不依赖 A
  ↓                            ↓
C (index page + route)  ←──────┘
  依赖 A 提供的字段
```

## Prerequisite

Phase 1 (`2026-08-11-explore-page-design-system.md`) and phase 2
(`2026-08-12-site-wide-type-scale.md`) should be merged first. Stage B reuses their type
scale tokens directly; stages A and C do not strictly require them but will look
inconsistent without them.

## The four fields stage A adds, and why each

Measured on the current 2-book collection, then projected to 10 books / 1,240 nodes / 200 views:

| Rendering the index frontend-only | Today | At scale |
| --- | --- | --- |
| `knowledge-canvas.json` | 27 KB | ~675 KB |
| `nodes.json` (to derive which books a view spans) | 35 KB | ~495 KB |
| `edges.json` (to derive relation-type facets) | 28 KB | ~230 KB |
| One fetch per method chain (for its preview) | 1 request | 35 requests |
| **Total** | ~90 KB | **~1.4 MB + 35 round-trips** |
| **Enriched `views/index.json` instead** | — | **~39 KB, one request** |

| Field | Source | Used by |
| --- | --- | --- |
| `conclusion` | `preset.guide.conclusion` / `chain.guide.conclusion` | The index row's second line |
| `bookKeys` | Distinct `bookKey` across the view's nodes | Book facet + the book-pair matrix |
| `nodeCount` | `fitNodeIds.length` / distinct step nodes | The row's right-hand metric |
| `relationTypes` | Distinct `edge.type` across the view's edges | Relation-type facet |

**Why `conclusion` and not `reason`.** Both exist. `reason` says *why this view exists*
(「两本书都直接处理僵局，但分别强调…」) and its phrasing is near-identical across views —
at 200 rows the same 「两本书…」 prefix repeats 200 times and carries no scanning signal.
`conclusion` says *what the answer is* (「重新推进不是一味让步：先诊断停滞程度…」), is
distinctive per row, and often answers the reader's question without opening the view at all.
`reason` stays where it is, feeding the view page's own switcher.

**`conclusion` is nullable, and only for the panorama.** `canvas-runtime.ts:177` enforces
`full-graph 必须没有 guide`, so the full-graph entry has no conclusion by schema rule — which
is correct, a panorama is not an argument. Every other canvas preset and every method chain
has one (`method-chain-runtime.ts:61` types `guide` as non-nullable). The panorama does not
appear in the index list anyway; stage C renders it as its own band using `reason`.

---

### Task 1: Enrich the ViewIndex schema and emitter

**Files:**
- Modify: `packages/schema/src/view-index.ts`
- Modify: `packages/compiler/src/views/emit-view-index.ts`
- Modify: `packages/compiler/src/views/emit-view-index.test.ts`
- Modify: `packages/compiler/src/cli.ts:54`
- Modify: `packages/compiler/src/publication/build-candidate.ts:90`

- [ ] **Step 1: Write the failing emitter test**

Append to `packages/compiler/src/views/emit-view-index.test.ts`, reusing whatever fixture
builders that file already defines (run `rg -n "function .*[Ff]ixture|const .*preset" packages/compiler/src/views/emit-view-index.test.ts` first):

```ts
it("carries the fields an index row needs", () => {
  const index = buildViewIndex(input, distData, canvas, methodChains);
  const question = index.entries.find((entry) => entry.kind === "common-question")!;

  // 索引行的第二行——这是让 200 行可扫读的东西
  expect(question.conclusion).toBe(canvas.presets.find((p) => p.kind === "common-question")!.guide!.conclusion);
  expect(question.nodeCount).toBeGreaterThan(0);
  expect(question.bookKeys.length).toBeGreaterThan(0);
  expect(question.relationTypes.length).toBeGreaterThan(0);
});

it("leaves the panorama without a conclusion", () => {
  const index = buildViewIndex(input, distData, canvas, methodChains);
  const panorama = index.entries.find((entry) => entry.kind === "full-graph")!;
  // canvas-runtime.ts:177 规定 full-graph 必须没有 guide——全景不是一个论证。
  expect(panorama.conclusion).toBeNull();
  expect(panorama.bookKeys.length).toBeGreaterThan(0);
});

it("gives every method chain a conclusion", () => {
  const index = buildViewIndex(input, distData, canvas, methodChains);
  for (const entry of index.entries.filter((candidate) => candidate.type === "method-chain")) {
    expect(entry.conclusion, `${entry.viewKey} 缺少 conclusion`).not.toBeNull();
  }
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run packages/compiler/src/views/emit-view-index.test.ts`
Expected: FAIL — `buildViewIndex` takes three arguments, not four

- [ ] **Step 3: Extend the schema**

In `packages/schema/src/view-index.ts`, add four fields to `viewIndexEntrySchema` and import
the edge-type union:

```ts
import { canvasPresetKindSchema } from "./presentation.js";
import { knowledgeEdgeTypeSchema, semanticKeySchema } from "./primitives.js";
```

```ts
    quickAccess: z.boolean(),
    /** 索引行的第二行。full-graph 按 canvas-runtime.ts:177 没有 guide，故可空。 */
    conclusion: z.string().min(1).nullable(),
    /** 这个视图跨了哪几本书——书籍分面与书对矩阵都从它算。 */
    bookKeys: z.array(z.string().min(1)),
    nodeCount: z.number().int().nonnegative(),
    /** 该视图内出现过的关系类型，供关系分面使用。 */
    relationTypes: z.array(knowledgeEdgeTypeSchema),
```

Confirm `knowledgeEdgeTypeSchema` is exported from `packages/schema/src/index.ts`; if not,
add it there.

- [ ] **Step 4: Extend the emitter**

`packages/compiler/src/views/emit-view-index.ts` needs node and edge data to derive
`bookKeys` and `relationTypes`. Both call sites already have `initialData` in scope one line
earlier, so widen the signature rather than re-deriving anything:

```ts
import type { DistData } from "../emit-dist-data.js";

export function buildViewIndex(
  input: CompileInput,
  data: DistData,
  canvas: KnowledgePresentation,
  methodChains: readonly MethodChainRuntime[],
): ViewIndex {
  presentationKeys(canvas, methodChains);
  const bookByNodeId = new Map(data.nodes.map((node) => [node.id, node.bookKey]));
  const edgeById = new Map(data.edges.map((edge) => [edge.id, edge]));

  /** AI 综合节点的 bookKey 为 null——它不归属任何一本书，从书籍列表里排除。 */
  const booksOf = (nodeIds: readonly string[]): string[] =>
    [...new Set(nodeIds.map((id) => bookByNodeId.get(id)).filter((key): key is string => typeof key === "string"))].sort();

  const relationsOf = (edgeIds: readonly string[]) =>
    [...new Set(edgeIds.map((id) => edgeById.get(id)?.type).filter((type): type is NonNullable<typeof type> => type !== undefined))].sort();

  const maxCanvasPriority = Math.max(...canvas.presets.map((preset) => preset.priority));
  const entries: ViewIndex["entries"] = [
    ...canvas.presets.map((preset) => ({
      viewKey: "knowledge-canvas" as const,
      presetKey: preset.key,
      type: "canvas" as const,
      kind: preset.kind,
      title: preset.title,
      priority: preset.priority,
      requiredForRelease: preset.requiredForRelease,
      quickAccess: preset.quickAccess,
      conclusion: preset.guide?.conclusion ?? null,
      bookKeys: booksOf(preset.fitNodeIds),
      nodeCount: preset.fitNodeIds.length,
      relationTypes: relationsOf(preset.layoutEdgeIds),
    })),
    ...methodChains
      .slice()
      .sort((left, right) => left.key.localeCompare(right.key))
      .map((chain, index) => {
        const nodeIds = [...new Set(chain.steps.map((step) => step.nodeId))];
        return {
          viewKey: chain.key,
          presetKey: null,
          type: "method-chain" as const,
          kind: null,
          title: chain.title,
          priority: maxCanvasPriority + index + 1,
          requiredForRelease: chain.requiredForRelease,
          quickAccess: false,
          conclusion: chain.guide.conclusion,
          bookKeys: booksOf(nodeIds),
          nodeCount: nodeIds.length,
          relationTypes: relationsOf(chain.transitions.map((transition) => transition.edgeId)),
        };
      }),
  ];
  return { schemaVersion: 1, routeKey: input.routeKey, entries };
}
```

Verify the two field names against the real runtime types before writing them —
run `rg -n "steps:|transitions:|nodeId|edgeId" packages/schema/src/method-chain-runtime.ts`
and adjust `step.nodeId` / `transition.edgeId` to whatever that schema actually calls them.

- [ ] **Step 5: Update both call sites**

`packages/compiler/src/cli.ts:54` and `packages/compiler/src/publication/build-candidate.ts:90`:

```ts
const viewIndex = buildViewIndex(input, initialData, canvas, methodChains);
```

- [ ] **Step 6: Run the tests**

Run: `npx vitest run packages/compiler/src/views/emit-view-index.test.ts`
Expected: PASS

Run: `npm test`
Expected: PASS

Run: `npm run typecheck`
Expected: PASS

- [ ] **Step 7: Commit**

```fish
git add packages/schema/src/view-index.ts packages/compiler/src/views/emit-view-index.ts \
        packages/compiler/src/views/emit-view-index.test.ts packages/compiler/src/cli.ts \
        packages/compiler/src/publication/build-candidate.ts
git commit -m "feat(compiler): carry index-row fields in views/index.json

索引页每行要显示一句话结论、涉及书籍、节点数和关系类型，这四样现在
分散在 knowledge-canvas.json、nodes.json、edges.json 和各方法链文件里。
纯前端推导在 2 本书时约 90KB，10 本书 200 视图时约 1.4MB 外加 35 次
往返——用整套图谱数据渲染一个列表，这否定了索引页要解决的问题。
扩充后的 index.json 约 39KB。

用 conclusion 而不是 reason：reason 说的是'为什么有这个视图'，句式在
各视图间高度雷同（都以'两本书…'开头），200 行里重复 200 次没有扫读
价值；conclusion 说的是答案，每条都不同，而且常常一眼就够了。

full-graph 的 conclusion 为 null——canvas-runtime.ts:177 规定它必须没有
guide，全景不是一个论证。"
```

---

### Task 2: Recompile and verify the published data

The compiler change does not reach the browser until the data is regenerated.

**Files:**
- Modify: `dist/data/collections/*/views/index.json` (generated)

- [ ] **Step 1: Recompile**

Run: `npm run compile`
Expected: succeeds

- [ ] **Step 2: Verify the new fields landed**

Run:

```fish
python3 -c "
import json, glob
for path in glob.glob('dist/data/collections/*/views/index.json'):
    entries = json.load(open(path))['entries']
    missing = [e['viewKey'] for e in entries if e.get('kind') != 'full-graph' and not e.get('conclusion')]
    print(path, len(entries), '条; 缺 conclusion:', missing or '无')
    print('  字段:', sorted(entries[0].keys()))
"
```

Expected: every collection reports `缺 conclusion: 无`, and the field list includes
`bookKeys`, `conclusion`, `nodeCount`, `relationTypes`.

- [ ] **Step 3: Check the size claim holds**

Run: `ls -la dist/data/collections/*/views/index.json`
Expected: still small — a 2-book collection's index should be a few KB, not tens.

- [ ] **Step 4: Run the full suite**

Run: `npm test`
Expected: PASS — `validate-outputs.ts` re-validates the emitted files against the schema.

- [ ] **Step 5: Commit**

```fish
git add dist/data
git commit -m "chore(data): recompile after enriching views/index.json"
```

---

### Task 3: Re-order the explore view page into guided reading order

Every block this task arranges **already renders** — `ViewGuide.tsx` emits `summary`,
`conclusion`, steps, conditions and limitations today. They are just collapsed inside one
`<details>` in a narrow side panel. Nothing new is fetched and no new component is created.

**Files:**
- Modify: `packages/web/src/pages/ExplorePage.tsx:280-302`
- Modify: `packages/web/src/explore/ViewGuide.tsx`
- Modify: `packages/web/src/pages/ExplorePage.test.tsx`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Write the failing order test**

Append to `packages/web/src/pages/ExplorePage.test.tsx`, reusing that file's existing render
helper (run `rg -n "function render|renderExplore" packages/web/src/pages/ExplorePage.test.tsx` first):

```tsx
it("puts the conclusion above the steps and the figure below them", async () => {
  const { container } = renderExplorePage();
  await screen.findByTestId("page-explore");

  const order = [...container.querySelectorAll("[data-explore-block]")]
    .map((element) => element.getAttribute("data-explore-block"));

  // 论证顺序即版面顺序：先给结论，再给推理，最后才给证据。
  expect(order).toEqual(["switcher", "conclusion", "steps", "figure", "caveats"]);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run packages/web/src/pages/ExplorePage.test.tsx`
Expected: FAIL — `[]` received, because no element carries `data-explore-block` yet

- [ ] **Step 3: Split ViewGuide into ordered blocks**

`ViewGuide` currently renders eyebrow, summary, conclusion, a `<details>` disclosure holding
the steps, and the conditions/limitations sections — all inside one `<section>`. Split it so
the page can interleave the figure:

- Export the conclusion as its own block: `<section data-explore-block="conclusion">` holding
  the eyebrow and `model.conclusion`, styled with `font-size: var(--font-size-lede)` and a
  `2px solid var(--text-strong)` left rule.
- Export the steps as `<section data-explore-block="steps">`, **expanded by default** rather
  than inside a `<details>`. The steps are the argument; hiding them behind a disclosure is
  what made the guide feel like a footnote.
- Export conditions and limitations together as `<section data-explore-block="caveats">`, laid
  out as two columns above `44rem` and stacked below.

Keep `model.summary` inside the conclusion block as secondary text — it restates the path and
is redundant once the steps are expanded, so it should not get its own level.

- [ ] **Step 4: Re-order the page and mark the blocks**

In `packages/web/src/pages/ExplorePage.tsx`, replace the `useGuideSplitLayout` two-column
branch (lines 280–302) with a single ordered column. The lightweight switcher replaces the
full `ViewPicker`:

```tsx
  return (
    <div data-testid="page-explore">
      <h1 className="visually-hidden">{t("navigation:page.explore")}</h1>

      <div data-explore-block="switcher">
        <ViewPicker
          entries={data.viewIndex.entries}
          activeViewKey={viewKey!}
          activePresetKey={isCanvasView ? (effectivePresetKey ?? null) : null}
          previewByPresetKey={previewByPresetKey}
          onSelectCanvas={handleSelectCanvasPreset}
          onSelectMethodChain={handleSelectMethodChain}
        />
      </div>

      {guideElement}
      <div data-explore-block="figure">{mainContent}</div>
      {caveatsElement}

      {openNode ? ( /* …NodeDetails unchanged… */ ) : null}
    </div>
  );
```

`guideElement` now yields the `conclusion` and `steps` blocks; `caveatsElement` is the new
conditions/limitations section. Delete the `useGuideSplitLayout` constant and the
`.explore-guide-canvas-grid` / `.explore-guide-panel` / `.explore-canvas-panel` rules — the
two-column layout is what this task replaces.

**Do not** rebuild `ViewPicker` here. Stage C reduces it to a compact switcher; leaving it
as-is for now keeps this task to one concern.

- [ ] **Step 5: Run the tests**

Run: `npx vitest run packages/web/src/pages/ExplorePage.test.tsx`
Expected: PASS

Run: `npm test`
Expected: PASS

- [ ] **Step 6: Run both layout gates**

Run: `npm run test:e2e --workspace @bkg/web -- gate-3a-layout gate-3b-layout`
Expected: PASS

- [ ] **Step 7: Verify by eye**

Run: `npm run dev --workspace @bkg/web`, open a question-exploration view.
Expected: conclusion reads first at 21px; the four steps are visible without clicking
anything; the figure sits below them; conditions and limitations close the page.

- [ ] **Step 8: Commit**

```fish
git add packages/web/src/pages/ExplorePage.tsx packages/web/src/explore/ViewGuide.tsx \
        packages/web/src/pages/ExplorePage.test.tsx packages/web/src/styles.css
git commit -m "refactor(web): put the explore view page in guided reading order

版面顺序改成论证顺序：先结论、再推理、最后证据。四步走从 <details>
里放出来默认展开——推理是这一页的主体，藏在折叠里等于把它当脚注。

所有块此前就在渲染，只是挤在画布旁边的窄栏里，所以这次没有新数据、
没有新组件。"
```

---

### Task 4: Build the index page — search and rows

**Files:**
- Create: `packages/web/src/pages/ExploreIndexPage.tsx`
- Create: `packages/web/src/pages/ExploreIndexPage.test.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Add the locale strings**

`zh-CN/common.json`:

```json
  "exploreIndex": {
    "searchLabel": "检索",
    "searchPlaceholder": "搜索问题、概念或书名",
    "resultCount": "{{shown}} / {{total}} 个视图",
    "empty": "没有匹配的视图，试试更短的词",
    "panoramaBand": "完整全景图",
    "nodeCount": "{{count}} 节点"
  }
```

`en-US/common.json`:

```json
  "exploreIndex": {
    "searchLabel": "Search",
    "searchPlaceholder": "Search questions, concepts, or book titles",
    "resultCount": "{{shown}} / {{total}} views",
    "empty": "No matching views — try a shorter term",
    "panoramaBand": "Full panorama",
    "nodeCount": "{{count}} nodes"
  }
```

- [ ] **Step 2: Write the failing test**

Create `packages/web/src/pages/ExploreIndexPage.test.tsx`:

```tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeAll, describe, expect, it } from "vitest";
import { i18nReady } from "../i18n/index.js";
import { ExploreIndexList } from "./ExploreIndexPage.js";

beforeAll(async () => {
  await i18nReady;
});

const ENTRIES = [
  {
    viewKey: "knowledge-canvas", presetKey: "full-graph", type: "canvas" as const,
    kind: "full-graph" as const, title: "完整全景", priority: 0,
    requiredForRelease: true, quickAccess: true,
    conclusion: null, bookKeys: ["a", "b"], nodeCount: 87, relationTypes: [],
  },
  {
    viewKey: "knowledge-canvas", presetKey: "restart", type: "canvas" as const,
    kind: "common-question" as const, title: "如何让停滞的谈判重新推进？", priority: 1,
    requiredForRelease: true, quickAccess: true,
    conclusion: "重新推进不是一味让步：先诊断停滞程度。", bookKeys: ["a", "b"],
    nodeCount: 8, relationTypes: ["diverges" as const],
  },
  {
    viewKey: "power", presetKey: null, type: "method-chain" as const, kind: null,
    title: "谈判力量来自哪里？", priority: 2, requiredForRelease: true, quickAccess: false,
    conclusion: "力量不是单一资源。", bookKeys: ["a"], nodeCount: 5,
    relationTypes: ["knowledge_to_action" as const],
  },
];

describe("ExploreIndexList", () => {
  it("shows each view's conclusion as the scannable second line", () => {
    render(<MemoryRouter><ExploreIndexList entries={ENTRIES} routeKey="c--1" /></MemoryRouter>);
    expect(screen.getByText("重新推进不是一味让步：先诊断停滞程度。")).toBeInTheDocument();
  });

  it("keeps the panorama out of the searchable list", () => {
    // 全景不是 200 个视图里的一个，它不参与检索也不需要筛选。
    render(<MemoryRouter><ExploreIndexList entries={ENTRIES} routeKey="c--1" /></MemoryRouter>);
    expect(screen.queryByRole("link", { name: /完整全景/ })).toBeNull();
  });

  it("filters by title, conclusion and book title", async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><ExploreIndexList entries={ENTRIES} routeKey="c--1" /></MemoryRouter>);
    await user.type(screen.getByLabelText("检索"), "力量");
    expect(screen.getByText("谈判力量来自哪里？")).toBeInTheDocument();
    expect(screen.queryByText("如何让停滞的谈判重新推进？")).toBeNull();
  });

  it("reports how many of the total are showing", async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><ExploreIndexList entries={ENTRIES} routeKey="c--1" /></MemoryRouter>);
    await user.type(screen.getByLabelText("检索"), "力量");
    expect(screen.getByText("1 / 2 个视图")).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `npx vitest run packages/web/src/pages/ExploreIndexPage.test.tsx`
Expected: FAIL — cannot resolve `./ExploreIndexPage.js`

- [ ] **Step 4: Implement the list**

Create `packages/web/src/pages/ExploreIndexPage.tsx` exporting `ExploreIndexList`. Rules that
came out of the sample and must hold:

- The panorama entry (`kind === "full-graph"`) is filtered out of the list. It gets its own
  band above, rendered by the page shell in task 6.
- Each row is **one line**: title in `--font-size-item`, conclusion in `--font-size-meta`
  `--text-muted`, truncated with `text-overflow: ellipsis`. At 200 rows this shows twice as
  much as a two-line layout. Below `52rem` the row stacks to two lines.
- The search box is the first control, labelled with `exploreIndex.searchLabel`, matching
  against title + conclusion + the titles of `bookKeys`.
- The result count always shows `shown / total`.
- Every row is a `<Link>` to `/collections/{routeKey}/explore/{viewKey}` with
  `?preset={presetKey}` when `presetKey` is non-null.
- Rows keep `min-height: var(--touch-target-min)`.

- [ ] **Step 5: Run the tests**

Run: `npx vitest run packages/web/src/pages/ExploreIndexPage.test.tsx`
Expected: PASS, 4 tests

Run: `npm test`
Expected: PASS

- [ ] **Step 6: Commit**

```fish
git add packages/web/src/pages/ExploreIndexPage.tsx packages/web/src/pages/ExploreIndexPage.test.tsx \
        packages/web/src/i18n/locales/zh-CN/common.json packages/web/src/i18n/locales/en-US/common.json \
        packages/web/src/styles.css
git commit -m "feat(web): add the explore index list with search

每行一行：标题 + 一句话结论同处一行，弱色截断。200 行时这比两行布局
多看一倍内容。检索是第一控件，匹配标题、结论和书名。

全景不进列表——它不参与检索也不需要筛选，和'跨书主题 140'并排做成
同级分面是分类错误。"
```

---

### Task 5: Add facets and the book-pair matrix

**Files:**
- Modify: `packages/web/src/pages/ExploreIndexPage.tsx`
- Modify: `packages/web/src/pages/ExploreIndexPage.test.tsx`
- Modify: `packages/web/src/i18n/locales/{zh-CN,en-US}/common.json`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Write the failing tests**

Append to `packages/web/src/pages/ExploreIndexPage.test.tsx`:

```tsx
describe("ExploreIndexList facets", () => {
  it("labels every facet with its count", async () => {
    render(<MemoryRouter><ExploreIndexList entries={ENTRIES} routeKey="c--1" /></MemoryRouter>);
    // 没有计数的分面在 200 条时是盲选——你不知道点下去剩 3 条还是 130 条。
    expect(screen.getByRole("button", { name: /问题探索\s*1/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /方法路径\s*1/ })).toBeInTheDocument();
  });

  it("narrows the list when a facet is pressed", async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><ExploreIndexList entries={ENTRIES} routeKey="c--1" /></MemoryRouter>);
    await user.click(screen.getByRole("button", { name: /方法路径/ }));
    expect(screen.getByText("谈判力量来自哪里？")).toBeInTheDocument();
    expect(screen.queryByText("如何让停滞的谈判重新推进？")).toBeNull();
  });

  it("counts cross-book views per book pair in the matrix", () => {
    render(<MemoryRouter><ExploreIndexList entries={ENTRIES} routeKey="c--1" /></MemoryRouter>);
    // 一个视图的 bookKeys 有 n 本，就贡献 C(n,2) 个书对。
    expect(screen.getByRole("cell", { name: "1" })).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run packages/web/src/pages/ExploreIndexPage.test.tsx`
Expected: FAIL — no facet buttons exist

- [ ] **Step 3: Implement facets and the matrix**

- Facets over `kind` (问题探索 / 多视角对照 / 跨书主题 / 方法路径) and over `relationTypes`,
  each rendered as a toggle carrying its own count. Counts are computed against the entries
  **before** the current filter, so a count never reads zero for a visible option.
- Unselected facets carry no fill and no border — only an underline on hover. Selected facets
  are solid. Nine bordered chips side by side is a noisy stripe; this is the phase 1
  `.ds-filter` treatment.
- The book-pair matrix is an `n × n` table over `collection.bookKeys`, each cell holding the
  number of entries whose `bookKeys` contain both books. Clicking a cell sets the book filter
  to that pair. Render it inside a `<details>` — it is a secondary navigation aid.
- All facet and matrix state goes into `useSearchParams`, matching how the rest of this app
  stores view state, so a filtered index is a shareable URL.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run packages/web/src/pages/ExploreIndexPage.test.tsx`
Expected: PASS

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```fish
git add packages/web/src/pages/ExploreIndexPage.tsx packages/web/src/pages/ExploreIndexPage.test.tsx \
        packages/web/src/i18n/locales/zh-CN/common.json packages/web/src/i18n/locales/en-US/common.json \
        packages/web/src/styles.css
git commit -m "feat(web): add faceted filters and the book-pair matrix to the explore index

分面一律带计数。书对矩阵把 C(n,2) 变成可扫读的网格——140 个跨书主题
横着铺卡片是不可能扫读的。筛选状态进 URL，和这个 app 其余视图状态
一致，所以筛过的索引是可分享的链接。"
```

---

### Task 6: Route the index at `/explore` and repoint the nav

Kept separate because it changes what clicking 探索 does for every user.

**Files:**
- Modify: `packages/web/src/routes.tsx`
- Modify: `packages/web/src/components/CollectionWorkspaceNav.tsx:69` (the link) and `:50-51` (the active-state test)
- Modify: `packages/web/src/routes.test.tsx`
- Modify: `packages/web/src/pages/ExploreIndexPage.tsx` (add the loader and page shell)

- [ ] **Step 1: Write the failing route test**

Append to `packages/web/src/routes.test.tsx`, following that file's existing router-render helper:

```tsx
it("renders the index at bare /explore", async () => {
  renderAt(`/collections/${ROUTE_KEY}/explore`);
  // 此前裸 /explore 没有路由，会落到 path:"*" 的错误页。
  expect(await screen.findByTestId("page-explore-index")).toBeInTheDocument();
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run packages/web/src/routes.test.tsx`
Expected: FAIL — the catch-all error page renders instead

- [ ] **Step 3: Add the route**

In `packages/web/src/routes.tsx`, add a sibling **before** `explore/:viewKey` inside the
`collections/:routeKey` children:

```tsx
          {
            path: "explore",
            errorElement: <RouteErrorPage />,
            HydrateFallback: RouteHydrateFallback,
            lazy: async () => {
              const { ExploreIndexPage, loader } = await import("./pages/ExploreIndexPage.js");
              return { Component: ExploreIndexPage, loader };
            },
          },
```

Give `ExploreIndexPage` a loader that fetches **only** `collection.json` and
`views/index.json` — that is the whole point of task 1. Render `data-testid="page-explore-index"`,
the panorama band (using the full-graph entry's `reason`, linking to
`/explore/knowledge-canvas?preset=full-graph`), then `<ExploreIndexList/>`.

- [ ] **Step 4: Repoint the workspace nav**

`packages/web/src/components/CollectionWorkspaceNav.tsx:69` currently links to `${base}/graph`.
Change it to `${base}/explore`. Then widen `explorationIsCurrent` at lines 50–51 — note the
current test uses `${base}/explore/` **with a trailing slash**, so it would not match the bare
index path:

```tsx
  const explorationIsCurrent = location.pathname.startsWith(`${base}/explore`)
    || location.pathname === `${base}/graph`;
```

Leave the `/graph` route in place — it is an existing alias and external links may use it.

- [ ] **Step 5: Run the tests**

Run: `npx vitest run packages/web/src/routes.test.tsx packages/web/src/components/CollectionWorkspaceNav.test.tsx`
Expected: PASS

Run: `npm test`
Expected: PASS

- [ ] **Step 6: Verify the loader really is light**

Run: `npm run dev --workspace @bkg/web`, open `/collections/<routeKey>/explore`, and check the
Network panel.
Expected: `collection.json` and `views/index.json` only. **No `nodes.json`, no `edges.json`,
no `knowledge-canvas.json`.** If any of those appear, the loader is pulling graph data the
index does not need and task 1's whole justification is void.

- [ ] **Step 7: Run both layout gates**

Run: `npm run test:e2e --workspace @bkg/web -- gate-3a-layout gate-3b-layout`
Expected: PASS

- [ ] **Step 8: Commit**

```fish
git add packages/web/src/routes.tsx packages/web/src/components/CollectionWorkspaceNav.tsx \
        packages/web/src/routes.test.tsx packages/web/src/pages/ExploreIndexPage.tsx
git commit -m "feat(web): route the explore index at /explore and repoint the nav

裸 /explore 此前没有路由，会落到 catch-all 错误页；现在是索引页。
explore/:viewKey 一行未改，/graph 别名保留。

导航的'探索'从 /graph（直接进全景）改指 /explore（先看索引）。这是
有意的语义改变——全景是入口和地图，不是默认工作区——所以单独成一个
提交，方便单独 review 或回滚。

索引页的 loader 只取 collection.json 与 views/index.json。"
```

---

## Self-review

**Coverage.** Stage A is tasks 1–2, stage B is task 3, stage C is tasks 4–6. The routing
decision that motivated combining the phases is settled in the table at the top and consumed
by task 3 (lightweight switcher) and task 6 (nav repoint).

**Known gaps, stated rather than hidden:**

- Task 1's emitter code references `chain.steps[].nodeId` and `chain.transitions[].edgeId`.
  Those field names were **not** verified against `method-chain-runtime.ts` — step 4 instructs
  the implementer to check and adjust. Everything else in that file was read directly.
- Task 3 deletes the two-column guide/canvas layout. That layout was added deliberately so a
  guide step and the highlight it produces are visible together (see the comment at
  `ExplorePage.tsx:274`). Stacking them means clicking a step scrolls the figure out of view.
  This plan accepts that trade because the figure moves below the steps rather than beside
  them, but if the step→highlight interaction feels broken in task 3 step 7, the fix is a
  sticky figure, not a return to two columns.
- Task 5 asserts the matrix with `getByRole("cell", { name: "1" })`, which is fragile if more
  than one cell holds `1`. With the three-entry fixture only one pair qualifies; if the fixture
  grows, switch to a `data-testid` keyed by the pair.
- The index page does not paginate. Sample D showed 25 rows per section with an explicit
  "show the rest" control; this plan renders all rows. If a real 200-view collection feels
  slow, add sectioned reveal — do not add pagination, which breaks scanning.
- `ViewPicker` is left untouched. Task 3 wraps it in the switcher block and task 6 makes the
  index its replacement for browsing, but reducing it to a compact recent/sibling switcher is
  follow-up work this plan does not cover.
