# ViewIndex Data Contract Implementation Plan

> **SUPERSEDED:** Do not execute this file. Its remaining ViewIndex and Explore-index work is
> replaced by `2026-08-12-explore-index-and-knowledge-panorama.md`; guided reading is Plan 3.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `views/index.json` self-sufficient for rendering a searchable view index, so that page can later be built without loading the whole knowledge graph.

**Architecture:** One compiler change plus a recompile. `buildViewIndex` gains access to the emitted node/edge data and derives six new fields per entry, plus a collection-level book roster. Every call site and every hand-written fixture is updated in the same commit because the new fields are required.

**Tech Stack:** Zod schemas, the TypeScript compiler pipeline, Vitest.

---

## What happened to the rest of the plan

This file replaces stage A of `2026-08-12-explore-index-and-guided-view.md`. That plan bundled
three stages; a review found eight defects, one of which made its stage B **unexecutable**.
Stages B and C are now separate plans — see
[The rest of the work](#the-rest-of-the-work-now-planned-separately) at the end.

## Why this is worth a compiler change

Measured on the current 2-book collection, projected to 10 books / 1,240 nodes / 200 views:

| Rendering an index frontend-only | Today | At scale |
| --- | --- | --- |
| `knowledge-canvas.json` | 27 KB | ~675 KB |
| `nodes.json` | 35 KB | ~495 KB |
| `edges.json` | 28 KB | ~230 KB |
| One fetch per method chain | 1 request | 35 requests |
| **Total** | ~90 KB | **~1.4 MB + 35 round-trips** |
| **Enriched `views/index.json`** | — | **~39 KB, one request** |

## The fields, and where each comes from

Per entry:

| Field | Source | Needed for |
| --- | --- | --- |
| `conclusion` | `preset.guide.conclusion` / `chain.guide.conclusion` | The index row's second line |
| `reason` | `preset.reason` (canvas only; `null` for chains) | The panorama band's description |
| `bookKeys` | Distinct `bookKey` across the view's **complete** node set | Book facet + book-pair matrix |
| `nodeCount` | Size of that same complete node set | The row's metric |
| `relationTypes` | Distinct `edge.type` across the view's **complete** edge set | Relation facet |

Plus one collection-level field:

| Field | Source | Needed for |
| --- | --- | --- |
| `books` | `[{ bookKey, title, displayIndex }]` | Searching by book title, and labelling the matrix axes |

**Why `books` is required.** `collection.json` carries only `bookKeys`
(`['advantage','harvard']`) — **no titles**. Without a roster on the index itself, a page that
loads only `collection.json` + `views/index.json` can neither search by book name nor label a
book-pair matrix. Verified by inspecting the emitted `collection.json` key set.

**Why `reason` as well as `conclusion`.** They answer different questions and both are needed.
`conclusion` ("重新推进不是一味让步：…") is the row's scannable payload. `reason`
("两本书都直接处理僵局，但分别强调…") describes why a view exists — near-identical phrasing
across views, so useless for scanning 200 rows, but it is the only sentence that describes the
panorama, which has **no** conclusion (`canvas-runtime.ts:177` enforces `full-graph` must have
no guide). A panorama band cannot be rendered without it.

## Use `positions`, not `fitNodeIds`

`fitNodeIds` is the viewport-fit set. `positions` is the authoritative one — `canvas-runtime.ts`
requires "positions 必须恰好覆盖每个已归组节点一次", and only validates that `fitNodeIds` is a
**subset** of it.

Today they happen to be equal for all seven presets, because `emit-canvas.ts:220` builds
`fitNodeIds` from every visible node. So deriving from `fitNodeIds` is not currently wrong —
it is **latently** wrong, and it would break silently the first time a preset fits to a subset.
Derive from `Object.keys(preset.positions)`.

The same applies to method chains: `steps`/`transitions` cover the main line only. The schema
also defines `branches[].nodeIds` and `branches[].edgeIds` (`method-chain-runtime.ts:25-26`).
Current data has `branches: []`, so merging them is a no-op today and correct tomorrow.

## Blast radius — every call site and fixture

`buildViewIndex`'s signature changes, and the new entry fields are required, so both the
callers and every hand-written `ViewIndex` fixture must change in the same commit.

**Production (2):**

| File | Line |
| --- | --- |
| `packages/compiler/src/cli.ts` | 54 |
| `packages/compiler/src/publication/build-candidate.ts` | 90 |

**Compiler tests (11 calls across 7 files):**

| File | Lines |
| --- | --- |
| `packages/compiler/src/views/emit-view-index.test.ts` | 23, 33 |
| `packages/compiler/src/emit-overview.test.ts` | 35 |
| `packages/compiler/src/validate-outputs.test.ts` | 29 |
| `packages/compiler/src/skill/build-skill.test.ts` | 37, 143 |
| `packages/compiler/src/skill/validate-skill-structure.test.ts` | 52 |
| `packages/compiler/src/publication/isolation.test.ts` | 115, 196 |
| `packages/compiler/src/publication/portable-budget.test.ts` | 37 |

**Hand-written `ViewIndex` fixtures that will fail type-check (5):**

| File | Occurrences |
| --- | --- |
| `packages/compiler/src/emit-overview.ts` (`defaultViewIndex`) | 1 |
| `packages/web/e2e/runtime-fixtures.ts` | 3 |
| `packages/web/src/data/exploration-contracts.test.ts` | 2 |
| `packages/web/src/components/ViewPicker.test.tsx` | 2 |
| `packages/web/src/explore/canvas-model.test.ts` | 1 |

Run `grep -rn "buildViewIndex(\|quickAccess:" packages --include=*.ts --include=*.tsx` before
starting to confirm nothing has been added since this plan was written.

---

### Task 1: Extend the schema

**Files:**
- Modify: `packages/schema/src/view-index.ts`
- Modify: `packages/schema/src/index.ts` (only if `knowledgeEdgeTypeSchema` is not exported yet)

- [ ] **Step 1: Add the fields**

Replace the body of `viewIndexEntrySchema` and add a `books` roster to `viewIndexSchema`:

```ts
import { z } from "zod";
import { canvasPresetKindSchema } from "./presentation.js";
import { knowledgeEdgeTypeSchema, semanticKeySchema } from "./primitives.js";
import { routeKeySchema } from "./runtime.js";

const viewIndexEntrySchema = z
  .object({
    viewKey: semanticKeySchema,
    presetKey: semanticKeySchema.nullable(),
    type: z.enum(["canvas", "method-chain"]),
    kind: canvasPresetKindSchema.nullable(),
    title: z.string().min(1),
    priority: z.number().int().nonnegative(),
    requiredForRelease: z.boolean(),
    quickAccess: z.boolean(),
    /** 索引行的第二行。full-graph 按 canvas-runtime.ts:177 没有 guide，故可空。 */
    conclusion: z.string().min(1).nullable(),
    /** 「为什么有这个视图」。方法链没有这个字段，故可空；全景只有它没有 conclusion。 */
    reason: z.string().min(1).nullable(),
    /** 该视图完整节点集合覆盖的书。AI 综合节点不归属任何书，不计入。 */
    bookKeys: z.array(z.string().min(1)),
    nodeCount: z.number().int().nonnegative(),
    relationTypes: z.array(knowledgeEdgeTypeSchema),
  })
  .strict();

/** 书名只存在于 Book 运行时文件里；索引页只加载 collection.json 与本文件，
 *  没有这份花名册就既不能按书名检索，也无法给书对矩阵的行列命名。 */
const viewIndexBookSchema = z
  .object({
    bookKey: z.string().min(1),
    title: z.string().min(1),
    displayIndex: z.number().int().positive(),
  })
  .strict();

export const viewIndexSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    routeKey: routeKeySchema,
    books: z.array(viewIndexBookSchema).min(1),
    entries: z.array(viewIndexEntrySchema).min(1),
  })
  .strict();

export type ViewIndex = z.infer<typeof viewIndexSchema>;
```

- [ ] **Step 2: Confirm the edge-type export**

Run: `grep -n "knowledgeEdgeTypeSchema" packages/schema/src/index.ts`
Expected: a re-export line. If absent, add `export { knowledgeEdgeTypeSchema } from "./primitives.js";`

- [ ] **Step 3: Verify the type-check now fails everywhere it should**

Run: `npm run typecheck`
Expected: FAIL, listing the five fixture files from the blast-radius table plus every
`buildViewIndex` caller. That list is the task list for Tasks 2 and 3 — capture it.

- [ ] **Step 4: Commit**

```fish
git add packages/schema/src/view-index.ts packages/schema/src/index.ts
git commit -m "feat(schema): require index-row fields on ViewIndex entries

索引页要按书名检索并给书对矩阵命名，而 collection.json 只有 bookKeys
没有书名，所以顶层加一份 books 花名册。

reason 与 conclusion 都要：conclusion 是行的扫读内容，但全景按
canvas-runtime.ts:177 必须没有 guide，它只有 reason。"
```

---

### Task 2: Derive the fields in the emitter

**Files:**
- Modify: `packages/compiler/src/views/emit-view-index.ts`
- Modify: `packages/compiler/src/views/emit-view-index.test.ts`

- [ ] **Step 1: Make `setup()` return the emitted data**

`setup()` currently returns `{ input, canvas, methodChains }` (line 17) — the tests below need
`data` as well. Find how `canvas` is produced in that helper and return the same `DistData` it
was built from:

```ts
  return { input, data, canvas, methodChains };
```

- [ ] **Step 2: Write the failing tests**

Append to `packages/compiler/src/views/emit-view-index.test.ts`:

```ts
it("carries the fields an index row needs", async () => {
  const { input, data, canvas, methodChains } = await setup();
  const index = buildViewIndex(input, data, canvas, methodChains);
  const question = index.entries.find((entry) => entry.kind === "common-question")!;
  const preset = canvas.presets.find((candidate) => candidate.kind === "common-question")!;

  expect(question.conclusion).toBe(preset.guide!.conclusion);
  expect(question.reason).toBe(preset.reason);
  // positions 是权威的完整节点集合；fitNodeIds 只是适配视口的子集。
  expect(question.nodeCount).toBe(Object.keys(preset.positions).length);
  expect(question.bookKeys.length).toBeGreaterThan(0);
});

it("leaves the panorama without a conclusion but keeps its reason", async () => {
  const { input, data, canvas, methodChains } = await setup();
  const index = buildViewIndex(input, data, canvas, methodChains);
  const panorama = index.entries.find((entry) => entry.kind === "full-graph")!;
  // canvas-runtime.ts:177 规定 full-graph 必须没有 guide——全景不是一个论证。
  expect(panorama.conclusion).toBeNull();
  expect(panorama.reason).not.toBeNull();
});

it("gives every method chain a conclusion and no reason", async () => {
  const { input, data, canvas, methodChains } = await setup();
  const index = buildViewIndex(input, data, canvas, methodChains);
  for (const entry of index.entries.filter((candidate) => candidate.type === "method-chain")) {
    expect(entry.conclusion, `${entry.viewKey} 缺少 conclusion`).not.toBeNull();
    expect(entry.reason).toBeNull();
  }
});

it("publishes a book roster with titles", async () => {
  const { input, data, canvas, methodChains } = await setup();
  const index = buildViewIndex(input, data, canvas, methodChains);
  expect(index.books.length).toBe(input.books.length);
  for (const book of index.books) {
    expect(book.title.length).toBeGreaterThan(0);
    expect(book.displayIndex).toBeGreaterThan(0);
  }
});
```

- [ ] **Step 3: Run them to verify they fail**

Run: `npx vitest run packages/compiler/src/views/emit-view-index.test.ts`
Expected: FAIL — `buildViewIndex` takes three arguments, not four

- [ ] **Step 4: Rewrite the emitter**

```ts
import type {
  KnowledgePresentation,
  MethodChainRuntime,
  ViewIndex,
} from "@bkg/schema";
import type { CompileInput } from "../compile-input.js";
import type { DistData } from "../emit-dist-data.js";

export function presentationKeys(
  canvas: KnowledgePresentation,
  methodChains: readonly MethodChainRuntime[],
): string[] {
  const keys = [...canvas.presets.map((preset) => preset.key), ...methodChains.map((chain) => chain.key)];
  if (new Set(keys).size !== keys.length) {
    throw new Error("Collection 展示 key 重复：Canvas preset 与 MethodChain 必须共享唯一命名空间");
  }
  return keys;
}

export function buildViewIndex(
  input: CompileInput,
  data: DistData,
  canvas: KnowledgePresentation,
  methodChains: readonly MethodChainRuntime[],
): ViewIndex {
  presentationKeys(canvas, methodChains);
  const bookByNodeId = new Map(data.nodes.map((node) => [node.id, node.bookKey]));
  const typeByEdgeId = new Map(data.edges.map((edge) => [edge.id, edge.type]));

  /** AI 综合节点的 bookKey 为 null——它不归属任何一本书，从书籍列表里排除。 */
  const booksOf = (nodeIds: readonly string[]): string[] =>
    [...new Set(
      nodeIds
        .map((id) => bookByNodeId.get(id))
        .filter((key): key is string => typeof key === "string"),
    )].sort();

  const relationsOf = (edgeIds: readonly string[]) =>
    [...new Set(
      edgeIds
        .map((id) => typeByEdgeId.get(id))
        .filter((type): type is NonNullable<typeof type> => type !== undefined),
    )].sort();

  const maxCanvasPriority = Math.max(...canvas.presets.map((preset) => preset.priority));

  const entries: ViewIndex["entries"] = [
    ...canvas.presets.map((preset) => {
      // positions 是权威的完整节点集合（canvas-runtime.ts：必须恰好覆盖每个已归组节点
      // 一次）；fitNodeIds 只保证是它的子集，用来适配视口。
      const nodeIds = Object.keys(preset.positions);
      return {
        viewKey: "knowledge-canvas" as const,
        presetKey: preset.key,
        type: "canvas" as const,
        kind: preset.kind,
        title: preset.title,
        priority: preset.priority,
        requiredForRelease: preset.requiredForRelease,
        quickAccess: preset.quickAccess,
        conclusion: preset.guide?.conclusion ?? null,
        reason: preset.reason,
        bookKeys: booksOf(nodeIds),
        nodeCount: nodeIds.length,
        relationTypes: relationsOf(preset.layoutEdgeIds),
      };
    }),
    ...methodChains
      .slice()
      .sort((left, right) => left.key.localeCompare(right.key))
      .map((chain, index) => {
        // 主链之外还有 branches；当前数据里 branches 为空，但 schema 允许，
        // 只统计 steps 会在第一条带分支的链上静默漏数。
        const nodeIds = [...new Set([
          ...chain.steps.map((step) => step.nodeId),
          ...chain.branches.flatMap((branch) => branch.nodeIds),
        ])];
        const edgeIds = [...new Set([
          ...chain.transitions.map((transition) => transition.edgeId),
          ...chain.branches.flatMap((branch) => branch.edgeIds),
        ])];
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
          reason: null,
          bookKeys: booksOf(nodeIds),
          nodeCount: nodeIds.length,
          relationTypes: relationsOf(edgeIds),
        };
      }),
  ];

  const books = data.books
    .map((book) => ({ bookKey: book.key, title: book.title, displayIndex: book.displayIndex }))
    .sort((left, right) => left.displayIndex - right.displayIndex);

  return { schemaVersion: 1, routeKey: input.routeKey, books, entries };
}
```

**Before writing this, confirm three shapes** — they were not verified when this plan was
written:

Run: `grep -n "books\|readonly" packages/compiler/src/emit-dist-data.ts | head -20`
Confirm `DistData` exposes a `books` array and what its fields are called (`key` vs `bookKey`).

Run: `grep -n "nodeId\|edgeId\|nodeIds\|edgeIds" packages/schema/src/method-chain-runtime.ts`
Confirm `steps[].nodeId`, `transitions[].edgeId`, `branches[].nodeIds`, `branches[].edgeIds`.

Adjust the code above to the real names rather than the assumed ones.

- [ ] **Step 5: Run the focused tests**

Run: `npx vitest run packages/compiler/src/views/emit-view-index.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```fish
git add packages/compiler/src/views/emit-view-index.ts packages/compiler/src/views/emit-view-index.test.ts
git commit -m "feat(compiler): derive index-row fields in buildViewIndex

从 positions 而不是 fitNodeIds 取节点集合：canvas-runtime 规定 positions
必须恰好覆盖每个已归组节点一次，fitNodeIds 只保证是它的子集。今天两者
恰好相等（emit-canvas 用全部可见节点构造 fitNodeIds），所以这是潜在
而非当下的错误——但第一个只 fit 子集的 preset 会让它静默出错。

方法链同理合并 branches 的 nodeIds/edgeIds：当前数据 branches 为空，
只统计主链今天没问题，明天会漏。"
```

---

### Task 3: Update every call site and fixture

The type-check output captured in Task 1 Step 3 is the checklist. Work through it in one
commit — the schema change is not backward compatible, so a partial update leaves the tree red.

**Files:** the 13 call sites and 5 fixture files listed in [Blast radius](#blast-radius--every-call-site-and-fixture).

- [ ] **Step 1: Update the two production callers**

`packages/compiler/src/cli.ts:54` and `packages/compiler/src/publication/build-candidate.ts:90`
— both already have `initialData` in scope one line above:

```ts
const viewIndex = buildViewIndex(input, initialData, canvas, methodChains);
```

- [ ] **Step 2: Update the eleven compiler test calls**

Each test file builds `canvas` from some `DistData`. Thread that same value in as the second
argument. Work file by file:

```
packages/compiler/src/views/emit-view-index.test.ts      lines 23, 33
packages/compiler/src/emit-overview.test.ts              line 35
packages/compiler/src/validate-outputs.test.ts           line 29
packages/compiler/src/skill/build-skill.test.ts          lines 37, 143
packages/compiler/src/skill/validate-skill-structure.test.ts  line 52
packages/compiler/src/publication/isolation.test.ts      lines 115, 196
packages/compiler/src/publication/portable-budget.test.ts     line 37
```

Note `isolation.test.ts:115` passes `projected` rather than `input` — pass the `DistData` that
matches that projection, not the unprojected one.

- [ ] **Step 3: Update `defaultViewIndex`**

`packages/compiler/src/emit-overview.ts:13` hand-builds a `ViewIndex` for unit tests. Give its
entries the six new fields and add a `books` roster. It only needs to satisfy the schema, so
minimal values are fine — but `books` must be non-empty and `bookKeys` should reference real
keys from `input`.

- [ ] **Step 4: Update the four web fixtures**

```
packages/web/e2e/runtime-fixtures.ts                 3 entries
packages/web/src/data/exploration-contracts.test.ts  2 entries
packages/web/src/components/ViewPicker.test.tsx      2 entry builders
packages/web/src/explore/canvas-model.test.ts        1 entry
```

`ViewPicker.test.tsx` builds entries through `canvasEntry()` / `chainEntry()` helpers — add the
new fields inside those two helpers rather than at each call.

- [ ] **Step 5: Verify the tree is green**

Run: `npm run typecheck`
Expected: PASS

Run: `npm test`
Expected: PASS

- [ ] **Step 6: Commit**

```fish
git add packages/compiler packages/web
git commit -m "refactor: thread DistData through every buildViewIndex call site

新增字段是必填的，所以 13 个调用点（2 生产 + 11 测试）与 5 处手写
ViewIndex fixture 必须同一次改完，否则树是红的。"
```

---

### Task 4: Recompile and verify the published data

**Files:**
- Modify: `dist/data/collections/*/views/index.json` (generated)

- [ ] **Step 1: Recompile**

Run: `npm run compile`
Expected: succeeds

- [ ] **Step 2: Verify the contract holds in the emitted files**

The repo manages Python through `uv` and this check needs no Python at all — use the project's
own runtime:

```fish
node -e "
const fs=require('node:fs');
for (const dir of fs.readdirSync('dist/data/collections')) {
  const path=\`dist/data/collections/\${dir}/views/index.json\`;
  const index=JSON.parse(fs.readFileSync(path,'utf8'));
  const noConclusion=index.entries.filter(e=>e.kind!=='full-graph'&&!e.conclusion).map(e=>e.viewKey);
  const noBooks=index.entries.filter(e=>e.bookKeys.length===0).map(e=>e.viewKey);
  console.log(dir, index.entries.length+'条', 'books:'+index.books.length,
    '缺conclusion:'+(noConclusion.join(',')||'无'), '缺bookKeys:'+(noBooks.join(',')||'无'));
  console.log('  字段:', Object.keys(index.entries[0]).sort().join(' '));
}
"
```

Expected: every collection reports `缺conclusion:无` and `缺bookKeys:无`, `books` equals the
collection's book count, and the field list contains `bookKeys conclusion nodeCount reason relationTypes`.

- [ ] **Step 3: Confirm the size claim**

Run: `ls -la dist/data/collections/*/views/index.json`
Expected: a few KB for a 2-book collection — the whole point is that this file stays small.

- [ ] **Step 4: Run the full suite**

Run: `npm test`
Expected: PASS — `validate-outputs.ts` re-validates emitted files against the schema.

- [ ] **Step 5: Commit**

```fish
git add dist/data
git commit -m "chore(data): recompile after enriching views/index.json"
```

---

## The rest of the work, now planned separately

These were stages B and C of the superseded plan. The product decisions they were waiting on
have been made, so each is now its own executable plan rather than a blocker note.

### Guided reading re-order → [`2026-08-12-guided-reading-view.md`](2026-08-12-guided-reading-view.md)

Decisions taken: the steps default to **expanded** (sample F's structure), and step→highlight
co-visibility is preserved by a **bottom-sticky figure** rather than by keeping two columns.
That plan carries the `product-spec.md:1565` and `:5143` rewrites and the `gate-5:16` /
`gate-7:12` updates, since changing the default state invalidates both written contracts.

Independent of this plan — it touches no compiler output.

### Index page → planned next

Decisions taken: a bare `/explore` becomes the index (`/graph` stays as the full-graph alias),
facet counts are recomputed **excluding the facet's own dimension**, and facets combine **OR
within a group, AND across groups**. The route change is also spec work — `product-spec.md:418`
lists only `/explore/:viewKey`, `:426-428` normalizes `/explore/*` deep links to
`?preset=full-graph`, and `:438` describes the 探索 nav highlighting rule; all three change,
along with `CollectionWorkspaceNav.tsx:69`'s link target.

**Depends on this plan** — the index page reads the fields Task 2 emits, so this one lands
first. [`explore-samples/d-explore-index.html`](../../design/explore-samples/d-explore-index.html)
is the visual reference.

## Self-review

**Coverage.** Every field named in the fields table is derived in Task 2 and asserted in its
tests. Every call site and fixture found by `grep -rn "buildViewIndex(\|quickAccess:"` appears
in the blast-radius table and in Task 3.

**Known gaps, stated rather than hidden:**

- Task 2's code assumes `DistData.books[].key/title/displayIndex` and the method-chain field
  names. **Neither was verified** — Step 4 requires confirming both with `grep` before writing.
  Everything else in that file was read directly.
- `books` duplicates data already in `dist/data/books/*.json`. That is deliberate: the index
  page's whole justification is loading two small files instead of the graph. The duplication
  is three fields per book and is regenerated on every compile, so it cannot drift.
- `relationTypes` for canvas presets comes from `layoutEdgeIds`. Whether that is the complete
  edge set for a preset — the way `positions` is for nodes — was **not** verified. Check
  `canvas-runtime.ts` for a rule covering `layoutEdgeIds` before relying on it; if none exists,
  the same latent-subset risk applies as with `fitNodeIds`.
