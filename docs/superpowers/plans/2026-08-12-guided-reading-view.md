# Guided Explore Reading Views Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the remaining graph-first guided Explore pages with three evidence-backed reading experiences: question solving, cross-book themes, and method paths.

**Architecture:** Keep `ViewGuideRuntime`, authored Canvas presets, `MethodChainRuntime`, nodes, edges, and sources as the only data truths. Add pure projection models that turn those contracts into a shared editorial reading shell; questions retain their authored Canvas as an interactive figure, while cross-book themes and MethodChains use a common linear path renderer whose order and connectors come only from authored guide steps and explicit runtime transitions. No browser code generates conclusions, relations, steps, or evidence.

**Tech Stack:** React 19, React Router 7 data routes, TypeScript, Zod-validated runtime data, react-i18next, the repository CSS design-token system, Vitest/Testing Library, axe, Playwright, Vite.

---

## Prerequisites and scope

Execute this plan only after all three of these plans have landed and their full regressions pass:

1. `2026-08-12-shared-page-shell-and-design-system.md`
2. `2026-08-12-explore-index-and-knowledge-panorama.md`
3. `2026-08-13-explore-demo-visual-convergence.md`

Before Task 1, commit this plan file by itself. Task 9 intentionally audits the eight implementation
commits after that plan commit; beginning with an uncommitted plan would make the documented commit
range false. Record `git status --short` immediately after the plan commit as the worktree baseline.
The implementation may begin with unrelated pre-existing changes, but no task may stage, amend, or
discard them, and the final status must equal that recorded baseline rather than assuming the whole
worktree was initially clean.

This is **Plan 3** of the Explore refactor. Plan 2 owns `/explore`, the knowledge panorama,
ViewIndex v2, node backlinks, and the removal of the page-wide `ViewPicker`. This plan owns only
the nested guided surfaces:

| Runtime target | Category | Renderer after this plan |
| --- | --- | --- |
| Canvas `kind=common-question` or `multi-perspective` | 问题探索 | `QuestionReadingView` + authored Canvas figure |
| Canvas `kind=local-bridge` or `layered` | 跨书主题 | `GuidedPathView` in bridge mode |
| `MethodChainRuntime` | 方法路径 | `GuidedPathView` in method mode |

Out of scope:

- rebuilding authored Canvas layouts or changing ELK coordinates;
- adding a second relation, node, source, guide, or method-order contract;
- the knowledge-panorama matrix and topic-index filtering from Plan 2;
- synthesis-support detail interaction, which remains a later enhancement;
- personalized recommendations, execution checklists, or Agent-generated answers in the browser;
- changing formal curation or republishing Collection data.

## Normative visual sources

The implementation must reproduce the composition, reading order, hierarchy, density, line work,
sticky behavior, and responsive collapse of these approved prototypes while consuming real runtime
data:

- question: `docs/design/explore-samples/h-question-solving-codex.html`
  (`sha256:1a700e50d0ff073cac1b1a09dc41e71f24896e7e3e9e029fd6b7da3af0ebfbe0`)
- method path: `docs/design/explore-samples/k-method-chain-codex.html`
  (`sha256:d209e6150db3ab1529dfe5dac4f1798acd7943b8186704997e7ce1750eba0847`)
- cross-book theme: `docs/design/explore-samples/l-cross-book-bridge-codex.html`
  (`sha256:29056aef072c22d86bf88df4a73bd0f9ec536e62b04f1de61919e16a9cba3ece`)
- shared visual rules: `docs/design/design-system.html`
  (`sha256:82cd3324472dc12e4f91ba3215cba933fea039a3e7cce8e21e101f4c02404492`)
  and `docs/design/design-system.css`.

These are visual sources of truth, not loose inspiration. An implementation that preserves the
data and interaction semantics but rearranges the page into cards, columns, a dashboard, or another
reading hierarchy fails acceptance. Prototype-only explanation blocks such as “这一版改了什么”,
fake data, inline token declarations, and duplicate navigation markup are not copied. The shared
shell from Plan 1 remains responsible for the application bar, locale switcher, workspace nav, and
breadcrumb. Guided pages do not render the Plan 2 knowledge-panorama/topic-view mode selector;
workspace navigation and breadcrumb already provide the escape route.

## Fixed product decisions

### One shared reading order

All three categories use the same top-level order:

```text
category / coverage → title → purpose → books
→ one-sentence conclusion → summary
→ core explanation
→ applicability / limitations
```

All three pages use one centered reading measure (`--content-max-width`) within the shared
`--page-max-width` shell. The question figure alone may break the reading measure to `60rem`; path
pages never become multi-column. Section boundaries are 1px/2px rules and typographic hierarchy,
not rounded dashboard cards, gradients, shadows, or large filled panels.

### Exact shared header and verdict composition

The header renders, in this exact order:

1. eyebrow: category, category-specific coverage count, book count, and optional “核心视图”;
2. one `h1` containing the authored view title;
3. purpose: plain standfirst for a question; `目标` label plus purpose for cross-book/method;
4. method-only role shape such as `判断 → 方法 → 行动`; omit the entire row for question and for
   cross-book views with no role shape;
5. numbered book roster using text and book color together;
6. verdict section: micro-label, lede conclusion with 2px ink rule, then summary.

Coverage is not one generic step count. Match the approved prototypes exactly:

- question: unique Canvas member count from `Object.keys(preset.positions).length`;
- cross-book: unique non-synthesis node count across `guide.steps`, optional context-node count, then
  book count;
- method: runtime main-chain step count, then book count.

Never use `fitNodeIds.length` for Canvas membership: `fitNodeIds` controls the viewport and may be a
strict subset of the authored preset. Render “核心视图” only when `requiredForRelease` is true.

Do not render a local “切换视图” control. Do not repeat Collection name inside content; it already
appears in the shell/breadcrumb.

The core explanation differs because the runtime truth differs:

- a question is an argument explained by guide steps and evidenced by an authored Canvas;
- a cross-book theme is an authored guide sequence connecting selected knowledge from books;
- a MethodChain is an explicit ordered method whose truth is `steps/transitions/branches/phases`.

### Question interaction

- Every guide step always shows number, title, and explanation.
- “为什么 / 怎么做 / 依据” is a native `<details>` disclosure per step and is collapsed initially.
- Clicking the step heading toggles that step's `aria-pressed` state and highlights only its
  declared `nodeIds` and `edgeIds` in the existing Canvas.
- The figure is in normal document flow on narrow screens.
- At `>=64rem`, while the reader is within the steps/figure region and before the figure reaches its
  natural position, the figure docks to the viewport bottom. It may be collapsed by the user while
  docked. It never covers the conclusion or caveats and is never docked under reduced motion merely
  to animate into place.
- Clicking a Canvas node continues to open the existing URL-backed `NodeDetails` overlay.
- The question body matches the prototype's single reading column: header → verdict → step list →
  figure → caveats. Steps and figure are wrapped in one full-width read-pair region solely so the
  docked figure remains bounded to that region.
- The step list is one ruled stack, not separate cards. Every row has a square number, title,
  one-line explanation, and a lower-level native disclosure.
- The authored figure has a compact heading, metadata, Canvas, legend, and any in-Canvas
  selected-relation summary inside one 2px-radius sheet. URL-backed node details remain the existing
  page overlay. It does not inherit the panorama inspector or matrix.

### Cross-book theme interaction

- The visible order is the authored `guide.steps` order. The browser must not infer a sequence from
  Canvas position, node similarity, or edge direction.
- A connector explanation appears only when an edge explicitly referenced by the current or next
  guide step connects a node in the current step to a node in the immediately following guide step.
- All such explicit edges are shown, sorted by edge ID. If none exists, no connector or substitute
  prose is invented.
- Nodes positioned in the Canvas but absent from every guide step appear in “关联上下文”. They are
  clearly labeled as context, not a core step. Synthesis nodes are omitted from context because the
  guide conclusion already represents the synthesis.
- The old React Flow Canvas is not rendered by default on this page; its positions remain the
  authoritative membership boundary used by the projection.
- Cross-book themes and MethodChains use the same visual path template. The bridge adds a short
  “如何理解这组关联” disclaimer before the ordered path and may append “关联上下文”; the method
  page omits both when there is no corresponding runtime data.

### Method path interaction

- Main order, roles, phases, entry nodes, transitions, and branches come only from
  `MethodChainRuntime`.
- `guide.steps` supplies explanatory prose and evidence but cannot reorder or skip the chain; the
  existing compiler/browser contract continues to enforce full ordered coverage.
- Each visible path block may contain one or more adjacent main-chain nodes when one guide step
  explains them together. Each node retains its own role, entry state, and phase membership, so a
  grouped block that crosses a phase boundary renders both phases at the corresponding nodes.
- Every adjacent runtime main transition is retained, including transitions whose two endpoints
  are grouped into the same visible guide block. Transition cards use the exact referenced
  `KnowledgeEdge.type` and `.explanation`; cross-book status is derived from the endpoint nodes'
  `bookKey`s.
- Phases remain visible and expanded. Branches remain native collapsed disclosures and preserve
  the runtime `when`, node order, and explicit branch edges.
- The ordered path is a single vertical rule with numbered circles. Every visible block places its
  title/role first, then numbered book/node identity, explanation, always-visible actions, evidence
  disclosure, explicit transition card, and branches. Transition cards interrupt the rule between
  the exact source and target steps; they are not detached into a relation panel.

### Evidence and source navigation

- Every guide source shows book title and chapter label from the resolved `SourceSpan`.
- Its link is built from the already-validated runtime identity:
  `/collections/<routeKey>/sources?book=<bookKey>&chapter=<chapterKey>&source=<sourceKey>`.
- No component guesses a book or chapter from an ID.
- Source quotes may be displayed only from `SourceSpan.quote`; full local paragraphs remain in the
  source reader.

## Design-system contract

`packages/web/src/styles.css` remains the only production token source. Guided components must not
copy the prototype `:root` block or introduce local font-size/color aliases.

| Semantic role | Required production token / font |
| --- | --- |
| Page title | `--font-size-display`, `--font-serif`, weight 600 |
| Section title | `--font-size-title`, `--font-serif`, weight 600 |
| One-sentence conclusion | `--font-size-lede`, `--font-serif`, weight 500 |
| Subsection / path-step heading | `--font-size-subtitle` or `--font-size-item`, `--font-serif` |
| Reading prose | `--font-size-prose`, `--font-serif`, `--line-height-prose` |
| Controls | `--font-size-ui`, `--font-sans` |
| Secondary explanation | `--font-size-meta`, `--font-sans` |
| Category, role, count, evidence label | `--font-size-micro`, monospace stack, `--tracking-label` |
| Node/source micro-metadata | `--font-size-nano`, monospace stack |

Additional rules:

- reading blocks use `--content-max-width`; figures may expand to `--page-max-width`;
- spacing uses only `--space-1` through `--space-8`;
- colors use only the shared surface, text, border, focus, relation, and `--book-1..6` tokens;
- every interactive target has both width and height of at least `--touch-target-min`;
- book identity always includes the compiler-provided number/title; color is supplementary;
- no literal `font-size`, hex color, local radius, or shadow is allowed in guided rules; Task 6 adds
  shared `--radius-sheet: 2px` and `--figure-max-width: 60rem` root tokens because these values recur
  across the approved page system; media queries may use only the exact structural `48rem` and
  docking `64rem` breakpoints because CSS custom properties are unavailable in media conditions;
- the structural breakpoint stays `48rem`; the figure docking enhancement begins at `64rem` and
  does not change content structure;
- forced colors must preserve borders, focus, pressed state, and disclosure state;
- at 200% text zoom the page must not create horizontal viewport overflow.

### Visual convergence execution contract

The normative prototypes must be read as code before implementation, not reconstructed from their
screenshots or from memory. Before Task 3, inspect the exact structural and visual rules with:

```fish
rg -n "eyebrow|standfirst|verdict|steps|stepblock|stepmore|figure|path|stepnode|hopcard|branch|caveats|ctx" \
  docs/design/explore-samples/h-question-solving-codex.html \
  docs/design/explore-samples/k-method-chain-codex.html \
  docs/design/explore-samples/l-cross-book-bridge-codex.html
```

Use this mapping as the implementation boundary. A row may gain only the semantics needed for real
runtime data or accessibility; it may not be replaced by a visually different component family.

| Prototype role / selector | Production owner | Required production selector |
| --- | --- | --- |
| `.eyebrow`, page `h1`, `.standfirst`, `.goal`, `.shape` | `GuidedHeader` | `.guided-label`, `.guided-header h1`, `.guided-header-standfirst`, `.guided-header-goal`, `.guided-role-shape` |
| `.verdict-label`, `.verdict-text`, `.verdict-sub` | `GuidedVerdict` | `.guided-verdict-label`, `.guided-verdict-text`, `.guided-verdict-summary` |
| question `.steps`, `.stepblock`, `.stephead`, `.stepmore` | `QuestionStepList` | `.guided-step-list`, `.guided-step`, `.guided-step-heading`, `.guided-step-title`, `.guided-step-disclosure` |
| question `.figure`, `.fighead`, `.legend` | `GuidedFigure` | `.guided-figure`, `.guided-figure-heading`, `.guided-figure-legend` |
| path `.path`, `.stepnode`, `.stepnum`, `.stepbtn` | `GuidedPathView` | `.guided-path`, `.guided-path-step`, `.guided-path-number`, `.guided-path-title` |
| connector `.hop`, `.hopcard`, `.hoptype`, `.hopwhy` | `GuidedPathTransition` | `.guided-transition`, `.guided-transition-card`, `.guided-transition-type`, `.guided-transition-explanation` |
| `.branch`, `.ctx`, `.nodecard` | branch/context components | `.guided-branch`, `.guided-context`, `.guided-context-node` |
| `.caveats` | `GuidedCaveats` | `.guided-caveats` |

Guided pages are **normal reading surfaces**, not panorama expert-density surfaces. They must retain
the root reading values (`--font-size-prose`, `--font-size-meta`, and `--line-height-prose`) and must
not apply `.mode-expert`, copy the panorama's local token overrides, or redefine those three
properties on `.guided-reading`. Only the embedded authored Canvas keeps its existing dense Canvas
styles. This distinction is part of the visual contract: Plan 2's matrix is scanned; Plan 3's guide
is read.

For every mapped selector, preserve the prototype's:

- element order and one-column reading flow;
- serif/sans/mono role, token-resolved size, weight, line height, and color role;
- rule thickness, square/2px sheet treatment, number-marker geometry, and disclosure hierarchy;
- internal and inter-section spacing relationships;
- desktop sticky behavior and the exact mobile collapse order.

“Uses design tokens” is necessary but not sufficient. The implementation fails visual acceptance
if it chooses a different valid token, adds an extra wrapper that changes spacing, substitutes a
card treatment for a ruled row, or lets a later selector override the mapped rule. Task 6 locks the
selector declarations; Task 8 verifies the final browser-computed values and screenshots.

---

### Task 1: Record the guided-reading product and design contract

**Files:**
- Modify: `docs/product/product-spec.md`
- Modify: `packages/web/src/explore/explore-surfaces-product-contract.test.ts`
- Create: `packages/web/src/explore/guided-visual-contract.test.ts`

- [ ] **Step 1: Write failing product-contract assertions**

Append to `packages/web/src/explore/explore-surfaces-product-contract.test.ts`:

```ts
it("locks the three guided reading categories and their truth sources", () => {
  expect(spec).toContain("问题探索使用 guide 步骤与 authored Canvas 图版");
  expect(spec).toContain("跨书主题按 guide.steps 的声明顺序阅读");
  expect(spec).toContain("方法路径的顺序、角色、阶段、转换与分支只来自 MethodChainRuntime");
  expect(spec).toContain("浏览器不得从位置、相似度或边方向生成新的阅读顺序");
});

it("locks the guided reading type roles", () => {
  expect(spec).toContain("专题阅读页使用共享十级字阶");
  expect(spec).toContain("页面标题使用 display，结论使用 lede，正文使用 prose");
});

it("locks the normative guided layouts", () => {
  expect(spec).toContain("Guided visual source of truth: h-question-solving-codex.html");
  expect(spec).toContain("question: one ruled step stack followed by the authored figure");
  expect(spec).toContain("cross-book and method: one shared vertical path template");
  expect(spec).toContain("guided pages do not render a local Explore mode switch");
  expect(spec).toContain("guided pages use normal reading density, not panorama expert density");
  expect(spec).toContain("prototype selector roles map one-to-one to guided production components");
});
```

Create `guided-visual-contract.test.ts` using `createHash("sha256")`. Resolve all four files from
`import.meta.url`, verify the exact hashes in “Normative visual sources”, and assert every prototype
contains its expected structural landmarks:

```ts
const landmarks = {
  question: ["readpair", "steps-block", "figure", "caveats"],
  method: ["goal", "shape", "path", "caveats"],
  crossBook: ["bridge-guide-title", "path", "contextsec", "caveats"],
} as const;
```

- [ ] **Step 2: Run the contract test**

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/explore-surfaces-product-contract.test.ts packages/web/src/explore/guided-visual-contract.test.ts
```

Expected: FAIL because the new clauses are absent.

- [ ] **Step 3: Update the product specification**

Replace the old P1-A sentence that makes the whole guide one disclosure. In §§4.3, 6.4, 6.6.2,
P1 acceptance, and decision 84, add the fixed decisions from this plan verbatim. Explicitly state:

```text
问题探索使用 guide 步骤与 authored Canvas 图版；跨书主题按 guide.steps 的声明顺序阅读；
方法路径的顺序、角色、阶段、转换与分支只来自 MethodChainRuntime。浏览器不得从位置、
相似度或边方向生成新的阅读顺序。

专题阅读页使用共享十级字阶：页面标题使用 display，结论使用 lede，正文使用 prose；
控件、元数据和标签分别使用 ui、meta、micro/nano，不得新增页面局部字号。

Guided visual source of truth: h-question-solving-codex.html。question: one ruled step stack
followed by the authored figure。cross-book and method: one shared vertical path template。
guided pages do not render a local Explore mode switch。guided pages use normal reading density,
not panorama expert density。prototype selector roles map one-to-one to guided production
components；使用设计 token 不能替代对最终计算样式和原型构图的验证。
```

Preserve the existing guarantees that guide refs are evidence-backed, Canvas is graph truth, and
MethodChain is method-order truth.

- [ ] **Step 4: Run and commit**

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/explore-surfaces-product-contract.test.ts packages/web/src/explore/guided-visual-contract.test.ts
```

Expected: PASS.

Commit:

```fish
git add docs/product/product-spec.md packages/web/src/explore/explore-surfaces-product-contract.test.ts packages/web/src/explore/guided-visual-contract.test.ts
git commit -m "docs(product): define guided explore reading surfaces"
```

---

### Task 2: Build one resolved evidence model for all guided views

**Files:**
- Modify: `packages/web/src/explore/view-guide-model.ts`
- Create: `packages/web/src/explore/view-guide-model.test.ts`
- Create: `packages/web/src/explore/guided-reading-model.ts`
- Create: `packages/web/src/explore/guided-reading-model.test.ts`

- [ ] **Step 1: Write failing source-resolution tests**

Add tests proving that every projected source contains `bookTitle`, `chapterLabel`, `quote`, and a
safe URL whose query values are encoded. Use a route `fixture--a13f2c` and source key
`book-a/chapter 1` and assert:

```ts
expect(step.sources[0]).toEqual({
  key: "book-a/chapter 1",
  bookKey: "book-a",
  bookTitle: "第一本书",
  chapterKey: "ch01",
  chapterLabel: "第一章",
  quote: "原文摘录",
  href: "/collections/fixture--a13f2c/sources?book=book-a&chapter=ch01&source=book-a%2Fchapter+1",
});
```

Also assert a missing book, source, or node throws a precise data-contract error.

- [ ] **Step 2: Extend `buildViewGuideEvidenceModel`**

Change its context to include `routeKey`, preserve resolved node summaries and book identity, and
return this exact public shape:

```ts
export type GuidedBookRef = {
  readonly key: string;
  readonly title: string;
  readonly displayIndex: number;
  readonly colorToken: BookRuntime["colorToken"];
};

export type GuidedSourceRef = {
  readonly key: string;
  readonly bookKey: string;
  readonly bookTitle: string;
  readonly chapterKey: string;
  readonly chapterLabel: string;
  readonly quote: string;
  readonly href: string;
};

export type GuidedNodeRef = {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly book: GuidedBookRef | null;
};
```

Use `URLSearchParams`, not manual string concatenation:

```ts
function sourceHref(routeKey: string, source: SourceSpan): string {
  const query = new URLSearchParams({
    book: source.bookKey,
    chapter: source.chapterKey,
    source: source.key,
  });
  return `/collections/${encodeURIComponent(routeKey)}/sources?${query.toString()}`;
}
```

- [ ] **Step 3: Write the failing guided model tests**

Cover all branches:

```ts
it("classifies common-question and multi-perspective as question");
it("classifies local-bridge and layered as cross-book");
it("keeps a question Canvas as its figure");
it("orders a cross-book path by guide steps, never positions");
it("shows only explicit adjacent guide edges as connectors");
it("keeps unused non-synthesis Canvas nodes as context");
it("builds the roster exactly from entry.bookKeys and booksByKey");
it("rejects a missing roster, context, or branch book");
it("resolves exactly one Canvas entry by presetKey and one MethodChain entry by viewKey");
it("rejects zero or duplicate matching ViewIndex entries");
it("preserves per-node phases when one guide block crosses a phase boundary");
it("preserves internal and outgoing runtime transitions for a grouped method block");
it("attaches top-level runtime branches to their exact main-chain origin nodes");
it("recursively preserves a branch whose origin is another branch node");
it("rejects an unknown or cyclic branch origin graph");
it("marks every runtime transition's cross-book identity from endpoint books");
it("derives a method role shape by collapsing only adjacent equal roles");
it("keeps role shape empty for questions and cross-book themes");
```

The “never positions” fixture must reverse every `positions` x/y value while keeping guide order
unchanged; expected path order must remain unchanged.

- [ ] **Step 4: Implement the pure projection model**

Create these discriminated types in `guided-reading-model.ts`:

```ts
export type GuidedReadingCategory = "question" | "cross-book" | "method";

type GuidedCoverage<C extends GuidedReadingCategory> =
  C extends "question"
    ? { readonly kind: "question"; readonly nodeCount: number }
    : C extends "cross-book"
      ? { readonly kind: "cross-book"; readonly coreNodeCount: number; readonly contextNodeCount: number }
      : { readonly kind: "method"; readonly stepCount: number };

export type GuidedReadingBase<C extends GuidedReadingCategory = GuidedReadingCategory> = {
  readonly category: C;
  readonly title: string;
  readonly purpose: string;
  readonly requiredForRelease: boolean;
  readonly coverage: GuidedCoverage<C>;
  readonly books: readonly GuidedBookRef[];
  readonly conclusion: string;
  readonly summary: string;
  /** Method-only visual overview; empty for question and cross-book. */
  readonly roleShape: readonly { readonly role: MethodChainRole; readonly count: number }[];
  readonly conditions: ViewGuideEvidenceModel["conditions"];
  readonly limitations: ViewGuideEvidenceModel["limitations"];
};

export type QuestionReadingModel = GuidedReadingBase<"question"> & {
  readonly category: "question";
  readonly steps: ViewGuideEvidenceModel["steps"];
  readonly figurePreset: CanvasRuntimePreset;
};

export type PathTransition = {
  readonly edgeId: string;
  readonly fromNodeId: string;
  readonly toNodeId: string;
  readonly type: KnowledgeEdge["type"];
  readonly explanation: string;
  readonly fromNodeTitle: string;
  readonly toNodeTitle: string;
  readonly fromBook: GuidedBookRef | null;
  readonly toBook: GuidedBookRef | null;
  readonly crossBook: boolean;
};

export type MethodPathNode = {
  readonly node: GuidedNodeRef;
  readonly role: MethodChainRole;
  readonly isEntry: boolean;
  readonly phase: { readonly key: string; readonly title: string } | null;
  /** Includes transitions to another node in this block and to the next block. */
  readonly transitionsAfter: readonly PathTransition[];
  readonly branches: readonly GuidedMethodBranch[];
};

export type GuidedMethodBranch = {
  readonly when: string;
  readonly fromNode: GuidedNodeRef;
  readonly steps: readonly GuidedMethodBranchStep[];
};

export type GuidedMethodBranchStep = {
  readonly node: GuidedNodeRef;
  /** null only for the first node because runtime branch edgeIds start between nodeIds[0] and nodeIds[1]. */
  readonly incomingTransition: PathTransition | null;
  /** A runtime branch may originate from another branch node; preserve that tree recursively. */
  readonly branches: readonly GuidedMethodBranch[];
};

export type GuidedPathBlock = ViewGuideEvidenceModel["steps"][number] & {
  readonly index: number;
  /** Empty for a Canvas bridge; lossless, in-chain order for a MethodChain block. */
  readonly methodNodes: readonly MethodPathNode[];
  /** Canvas bridge connectors only; MethodChain connectors live after their exact method node. */
  readonly transitionsAfter: readonly PathTransition[];
};

export type PathReadingModel = (GuidedReadingBase<"cross-book"> | GuidedReadingBase<"method">) & {
  readonly blocks: readonly GuidedPathBlock[];
  readonly contextNodes: readonly GuidedNodeRef[];
};
```

Export exactly two builders:

```ts
export function buildCanvasGuidedReadingModel(args: {
  entry: ViewIndex["entries"][number];
  preset: CanvasRuntimePreset;
  guide: ViewGuideEvidenceModel;
  nodesById: ReadonlyMap<string, KnowledgeNode>;
  edgesById: ReadonlyMap<string, KnowledgeEdge>;
  booksByKey: ReadonlyMap<string, BookRuntime>;
}): QuestionReadingModel | PathReadingModel;

export function buildMethodGuidedReadingModel(args: {
  entry: ViewIndex["entries"][number];
  chain: MethodChainRuntime;
  chainModel: MethodChainModel;
  guide: ViewGuideEvidenceModel;
  booksByKey: ReadonlyMap<string, BookRuntime>;
}): PathReadingModel;

export function resolveGuidedEntry(
  viewIndex: ViewIndex,
  target:
    | { readonly type: "canvas"; readonly presetKey: string }
    | { readonly type: "method-chain"; readonly viewKey: string },
): ViewIndex["entries"][number];
```

`resolveGuidedEntry` filters by both `type` and the target key and requires exactly one match. It
throws for zero or multiple matches; callers never use a non-null assertion or an undefined
`activeEntry` variable.

Map shared fields without fallback prose: Canvas models use `entry.title`, `entry.reason`,
`entry.requiredForRelease`, and the resolved guide's conclusion/summary/conditions/limitations;
Method models use `chain.title`, `chain.goal`, `chain.requiredForRelease`, and those same resolved
guide fields. Classify only `common-question`/`multi-perspective` as `question` and
`local-bridge`/`layered` as `cross-book`; throw for any other Canvas kind passed to this builder.
The full-graph branch never calls it.

Both builders construct `books` by resolving every `entry.bookKeys` member through `booksByKey`,
then sorting by `displayIndex` and `key`. They use the same map for guide, context, main-chain, and
branch nodes and throw when any non-synthesis node's book is missing. They must not infer the roster
from guide coverage because guides need not mention every context or branch node.

They also construct the category-specific `coverage` value. Questions count all authored Canvas
members with `Object.keys(preset.positions).length`; bridges deduplicate the non-synthesis node IDs
across all guide blocks and report the separately projected context count; methods use
`chain.steps.length`. Assert these values in the model tests, including a question fixture where
`fitNodeIds` is a strict subset of `positions`.

Set `roleShape: []` in `buildCanvasGuidedReadingModel`. In
`buildMethodGuidedReadingModel`, walk the main-chain nodes in runtime order and collapse only
adjacent identical roles; `{ judgment, judgment, method, judgment }` becomes
`[{ role: "judgment", count: 2 }, { role: "method", count: 1 }, { role: "judgment", count: 1 }]`.
This is a header projection, not a second method-order truth.

For Canvas transitions, inspect the deduplicated union of the current and next guide steps'
`edgeIds`; include an edge only when one endpoint is in the current step and the other is in the
next step. For MethodChains, map each main-chain node to exactly one guide block. For every runtime
main transition, attach its resolved edge to the exact `MethodPathNode.transitionsAfter` belonging
to `fromNodeId`, whether `toNodeId` is inside the same guide block or the next block. Resolve phase
membership independently for every node, so one guide block may visibly cross phase boundaries.
Throw when a main-chain node maps to zero or multiple guide blocks; this is a browser integrity
defense in addition to compiler validation.

Build a declaration-order `branchesByOriginNodeId` map from `chain.branches`. Attach branches whose
origin is a main-chain node to that node's `MethodPathNode.branches`; while projecting each branch
step, recursively attach branches whose origin is that branch node. Preserve `chain.branches` order
within every origin bucket. Use a DFS `visiting` set keyed by branch array index and throw a
data-contract error for an origin outside the main/branch node inventory or for a cycle. Do not
flatten nested branches into the main path and do not silently drop an unreachable branch.

- [ ] **Step 5: Run and commit**

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/view-guide-model.test.ts packages/web/src/explore/guided-reading-model.test.ts
npm run typecheck
```

Expected: PASS.

Commit:

```fish
git add packages/web/src/explore/view-guide-model.ts packages/web/src/explore/view-guide-model.test.ts packages/web/src/explore/guided-reading-model.ts packages/web/src/explore/guided-reading-model.test.ts
git commit -m "feat(web): project guided views into reading models"
```

---

### Task 3: Add shared editorial reading primitives

**Files:**
- Create: `packages/web/src/explore/GuidedReadingHeader.tsx`
- Create: `packages/web/src/explore/GuidedReadingHeader.test.tsx`
- Create: `packages/web/src/explore/GuidedEvidence.tsx`
- Create: `packages/web/src/explore/GuidedEvidence.test.tsx`
- Create: `packages/web/src/explore/GuidedCaveats.tsx`
- Create: `packages/web/src/explore/GuidedCaveats.test.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`

- [ ] **Step 1: Write failing component tests**

Lock these semantics:

- one visible `h1`, category-specific coverage eyebrow, optional “核心视图”, purpose, optional
  method role shape, numbered book roster, conclusion, and summary in the prototype's exact order;
- question coverage uses Canvas `positions`, bridge coverage shows unique core nodes plus non-zero
  context count, and method coverage shows runtime main-chain steps; no branch uses `fitNodeIds` as
  membership;
- questions render purpose as a standfirst; cross-book and method render a visible `目标` label;
- only method renders `roleShape`; no empty shape container is emitted;
- book roster uses text and number in addition to color;
- the question section heading remains correct for both the formal three-step multi-perspective
  guide and the four-step common-question guide;
- evidence disclosure is collapsed initially and its `<summary>` has a descriptive accessible name;
- source links use the model's exact `href` and quote text;
- conditions and limitations each render as a labeled section with source links;
- all controls are native button/link/summary elements.
- no `ExploreModeSwitch`, “切换视图”, local breadcrumb, app bar, or prototype explanation note is
  rendered by these content primitives.

- [ ] **Step 2: Implement the header**

`GuidedReadingHeader` receives only `GuidedReadingBase`. It formats `model.coverage` by its
discriminant and renders the optional core label from `requiredForRelease`; it never receives a
generic count argument. Render this semantic structure; conditional branches must remove absent
rows rather than leaving empty boxes:

```ts
import { Fragment } from "react";

const coverageLabel = (() => {
  switch (model.coverage.kind) {
    case "question":
      return t("common:guided.nodeCount", { count: model.coverage.nodeCount });
    case "cross-book": {
      const core = t("common:guided.coreNodeCount", { count: model.coverage.coreNodeCount });
      return model.coverage.contextNodeCount > 0
        ? `${core} · ${t("common:guided.contextCount", { count: model.coverage.contextNodeCount })}`
        : core;
    }
    case "method":
      return t("common:guided.stepCount", { count: model.coverage.stepCount });
  }
})();
```

```tsx
<header className="guided-header">
  <p className="guided-header-eyebrow">
    {categoryLabel} · {coverageLabel} · {bookCountLabel}
    {model.requiredForRelease ? ` · ${t("common:guided.coreView")}` : ""}
  </p>
  <h1>{model.title}</h1>
  {model.category === "question" ? (
    <p className="guided-header-standfirst">{model.purpose}</p>
  ) : (
    <p className="guided-header-goal">
      <strong>{t("common:guided.goalLabel")}</strong>{model.purpose}
    </p>
  )}
  {model.roleShape.length > 0 ? (
    <p className="guided-role-shape" aria-label={t("common:guided.roleShapeLabel")}>
      {model.roleShape.map((item, index) => (
        <Fragment key={`${item.role}-${index}`}>
          {index > 0 ? <span aria-hidden="true">→</span> : null}
          <span>{t(`common:guided.role.${item.role}`)}{item.count > 1 ? ` ×${item.count}` : ""}</span>
        </Fragment>
      ))}
    </p>
  ) : null}
  <ul className="guided-book-list" aria-label={t("common:guided.booksLabel")}>
    {model.books.map((book) => (
      <li key={book.key} data-book-token={book.colorToken}>
        <span className="guided-book-number">{book.displayIndex}</span>{book.title}
      </li>
    ))}
  </ul>
  <section className="guided-verdict" aria-labelledby="guided-verdict-label">
    <p id="guided-verdict-label" className="guided-label">{t("common:guided.conclusionLabel")}</p>
    <p className="guided-verdict-text">{model.conclusion}</p>
    <p className="guided-verdict-summary">{model.summary}</p>
  </section>
</header>
```

`guided-verdict` remains inside the header component for reuse but is a sibling visual section
after the identity block: no surrounding rounded card and no background fill. Its conclusion uses
the prototype's 2px inline ink rule; its summary is a lower-contrast paragraph directly below.

- [ ] **Step 3: Implement evidence and caveats**

Export two layers from `GuidedEvidence.tsx`:

```ts
export type GuidedEvidenceBodyProps = {
  readonly why: string;
  readonly how?: readonly string[];
  readonly nodes: readonly GuidedNodeRef[];
  readonly sources: readonly GuidedSourceRef[];
};

export function GuidedEvidenceBody(props: GuidedEvidenceBodyProps): JSX.Element;

export function GuidedEvidenceDisclosure(
  props: GuidedEvidenceBodyProps & { readonly label: string },
): JSX.Element;
```

`GuidedEvidenceBody` renders “为什么有效”, then the optional “怎么做” list, then “这个知识点 /
依据”, matching the question prototype's reading order. `GuidedEvidenceDisclosure` owns the native
`<details className="guided-evidence">` and wraps that body. The question page passes `how`, so all
four parts are inside one disclosure. The path page renders its `how` list always visible, then calls
the disclosure without `how`; it does not copy evidence DOM. Source links use
`<Link to={source.href}>`.

`GuidedCaveats` renders conditions and limitations in two columns at desktop and one column below
48rem. Each statement includes its source links; do not flatten all sources into one unassociated
list.

- [ ] **Step 4: Add complete locale keys**

Add the same key set to Chinese and English:

```json
"guided": {
  "categoryQuestion": "问题探索",
  "categoryCrossBook": "跨书主题",
  "categoryMethod": "方法路径",
  "goalLabel": "目标",
  "roleShapeLabel": "方法路径结构",
  "role": { "principle": "原理", "judgment": "判断", "method": "方法", "action": "行动" },
  "booksLabel": "涉及书籍",
  "bookCount": "{{count}} 本书",
  "stepCount": "{{count}} 步",
  "nodeCount": "{{count}} 个知识点",
  "coreNodeCount": "{{count}} 个核心知识点",
  "contextCount": "{{count}} 个关联上下文",
  "coreView": "核心视图",
  "conclusionLabel": "一句话结论",
  "stepsHeading": "核心解释",
  "questionStepHint": "选择一步，在图版中高亮它引用的知识点",
  "figureTitle": "这些步骤落在哪些知识点上",
  "figureMeta": "{{nodeCount}} 个节点 · {{edgeCount}} 条关系 · {{supportCount}} 个结论依据",
  "figureActiveMeta": "第 {{step}} 步 · 高亮 {{nodeCount}} 个节点",
  "collapseFigure": "收起图版",
  "expandFigure": "展开图版",
  "pathHeading": "方法步骤",
  "bridgeHeading": "如何理解这组关联",
  "bridgeIntro": "以下顺序解释书中观点如何组合，不代表必须依次执行的工作流。",
  "howLabel": "怎么做",
  "questionEvidenceDisclosure": "为什么、怎么做、知识点与依据",
  "pathEvidenceDisclosure": "为什么有效、知识点与依据",
  "whyLabel": "为什么有效",
  "nodeLabel": "知识点",
  "sourcesLabel": "依据",
  "transitionLabel": "为什么接下来是「{{title}}」",
  "bridgeTransitionLabel": "两个观点如何连接",
  "crossBookTransition": "跨书 · {{from}} → {{to}}",
  "contextHeading": "关联上下文",
  "contextIntro": "这些知识点属于该主题的扩展范围，不是核心论证的一部分。",
  "entryLabel": "入口",
  "phaseLabel": "阶段：{{title}}",
  "branchWhen": "如果 {{when}}",
  "conditions": "什么时候适用",
  "limitations": "局限"
}
```

Use natural English values in `en-US/common.json`; do not copy the Chinese values.
`stepsHeading` is deliberately count-neutral because valid question guides have different step
counts. The question eyebrow intentionally reports Canvas member coverage instead; the visible
ordered list itself communicates the authored guide-step count.

- [ ] **Step 5: Run and commit**

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/GuidedReadingHeader.test.tsx packages/web/src/explore/GuidedEvidence.test.tsx packages/web/src/explore/GuidedCaveats.test.tsx
npm run typecheck
```

Expected: PASS.

Commit:

```fish
git add packages/web/src/explore/GuidedReadingHeader.tsx packages/web/src/explore/GuidedReadingHeader.test.tsx packages/web/src/explore/GuidedEvidence.tsx packages/web/src/explore/GuidedEvidence.test.tsx packages/web/src/explore/GuidedCaveats.tsx packages/web/src/explore/GuidedCaveats.test.tsx packages/web/src/i18n/locales/zh-CN/common.json packages/web/src/i18n/locales/en-US/common.json
git commit -m "feat(web): add guided reading primitives"
```

---

### Task 4: Implement the question-solving view and docked figure

**Files:**
- Create: `packages/web/src/explore/QuestionReadingView.tsx`
- Create: `packages/web/src/explore/QuestionReadingView.test.tsx`
- Create: `packages/web/src/explore/DockedGuidedFigure.tsx`
- Create: `packages/web/src/explore/DockedGuidedFigure.test.tsx`
- Modify: `packages/web/src/explore/KnowledgeCanvas.tsx`
- Modify: `packages/web/src/explore/MobileKnowledgeCanvas.tsx`

- [ ] **Step 1: Write failing reading-order and interaction tests**

Assert DOM order is exactly header → steps → figure → caveats. Assert:

- `QuestionReadingView` has `.guided-reading.guided-reading--question`, one centered reading column,
  and a `.guided-question-readpair` that contains only the steps section and figure slot;
- the steps section has a 2px ink heading rule and one shared 1px ruled stack; individual steps
  have no card radius, outer gap, gradient, or shadow class;
- step detail is closed initially;
- activating a step updates the component-owned state and sets only that button's
  `aria-pressed=true`;
- activating the same step again clears the component-owned state without a parent callback;
- desktop and mobile figures receive the active step's exact node and edge sets;
- while a guide step is active, both Canvas variants emphasize exactly its declared node/edge IDs,
  replacing rather than unioning the preset baseline; clearing the step restores normal Canvas
  focus behavior;
- activating a guide step while relation focus or support-link expansion is already selected
  temporarily suppresses those visual effects, then restores them when the step is cleared;
- a three-step `multi-perspective` model renders the count-neutral section heading rather than
  “四步走”;
- an `ariaLabel` creates exactly one labeled `region` on each Canvas root;
- the figure collapse button appears only in docked desktop state;
- collapsing the docked figure preserves a visible heading and expand button;
- selecting a guide step while the docked figure is collapsed automatically expands it so the new
  highlight is visible;
- the figure never docks while the reader is still in the header/verdict region, after the steps
  region has passed the docking line, or once its natural-position sentinel enters the viewport;
- mobile never enters docked state.
- the figure heading, metadata, Canvas root, legend, and any in-Canvas selected-relation summary
  remain inside the same `.guided-figure` sheet; URL-backed `NodeDetails` remains the existing page
  overlay. The figure has no inspector, matrix, or panorama mode switch.

Mock `matchMedia`, `IntersectionObserver`, and `ResizeObserver` in the dock tests; do not use timers
to approximate layout.

- [ ] **Step 2: Implement the dock state as a focused hook inside the component**

`DockedGuidedFigure` owns a placeholder, a natural-position sentinel, and expanded state. Its
contract is (import `type ReactNode` and `type RefObject` from React):

```ts
export type DockedGuidedFigureProps = {
  readonly title: string;
  readonly meta: string;
  /** A non-null change reveals a collapsed docked figure. */
  readonly revealKey: string | null;
  readonly activationRegionRef: RefObject<HTMLElement | null>;
  readonly boundaryRef: RefObject<HTMLDivElement | null>;
  readonly children: ReactNode;
};
```

At `min-width:64rem`, observe the sentinel, activation region, and boundary. Measure the expanded
figure with `ResizeObserver`, read the docking gap from root `--space-4`, and calculate
`dockTop = window.innerHeight - expandedFigureHeight - gap`. Dock only when all of these are true:

```ts
sentinelRect.top > window.innerHeight &&
stepsRect.top < dockTop &&
stepsRect.bottom + gap > dockTop &&
pairRect.top < window.innerHeight &&
pairRect.bottom > dockTop
```

Recompute from observer callbacks plus a passive scroll listener; do not approximate geometry with
timers. Give the placeholder the expanded figure's block size before applying fixed positioning.
When a non-null `revealKey` changes, set the docked figure to expanded before the next measurement.
Remove observers, listeners, and inline placeholder size on unmount or breakpoint change. The
component adds only state classes: `.is-docked` and `.is-collapsed`; animation is CSS and disabled
under `prefers-reduced-motion: reduce`. Reduced motion changes animation only, not reading order or
docking eligibility.

- [ ] **Step 3: Implement `QuestionReadingView`**

Use this complete public contract; the component owns `activeStepKey` with `useState` and does not
accept or emit `onSelectStep`:

```ts
export type QuestionReadingViewProps = {
  readonly model: QuestionReadingModel;
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly books: readonly BookRuntime[];
  readonly onOpenNode: (nodeId: string) => void;
};
```

Render `GuidedReadingHeader`, an ordered step list, `DockedGuidedFigure`, and `GuidedCaveats`.
Each step's always-visible button contains number, title, and explanation; its disclosure contains
why, how, resolved nodes, and sources by calling `GuidedEvidenceDisclosure` with `how`. Keep node
buttons wired to `onOpenNode`.

Use this exact page skeleton:

```tsx
<article className="guided-reading guided-reading--question">
  <GuidedReadingHeader model={model} />
  <div ref={readPairRef} className="guided-question-readpair">
    <section ref={stepsRef} className="guided-question-steps" aria-labelledby="guided-question-steps-title">
      <div className="guided-section-heading">
        <h2 id="guided-question-steps-title">{t("common:guided.stepsHeading")}</h2>
        <p>{t("common:guided.questionStepHint")}</p>
      </div>
      <ol className="guided-step-list">
        {model.steps.map((step, index) => (
          <li key={step.key} className="guided-step">
            <button type="button" aria-pressed={step.key === activeStepKey} onClick={() => toggleStep(step.key)}>
              <span className="guided-step-number">{index + 1}</span>
              <span className="guided-step-title">{step.title}</span>
              <span className="guided-step-explanation">{step.explanation}</span>
            </button>
            <GuidedEvidenceDisclosure
              label={t("common:guided.questionEvidenceDisclosure")}
              why={step.why}
              how={step.how}
              nodes={step.nodes}
              sources={step.sources}
            />
          </li>
        ))}
      </ol>
    </section>
    <DockedGuidedFigure
      title={t("common:guided.figureTitle")}
      meta={active
        ? t("common:guided.figureActiveMeta", { step: activeIndex + 1, nodeCount: active.nodes.length })
        : t("common:guided.figureMeta", {
            nodeCount: model.coverage.nodeCount,
            edgeCount: model.figurePreset.layoutEdgeIds.length,
            supportCount: model.figurePreset.supportLinks.length,
          })}
      revealKey={activeStepKey}
      activationRegionRef={stepsRef}
      boundaryRef={readPairRef}
    >
      {canvasElement}
    </DockedGuidedFigure>
  </div>
  <GuidedCaveats conditions={model.conditions} limitations={model.limitations} />
</article>
```

Create `readPairRef` with `useRef<HTMLDivElement | null>(null)` and `stepsRef` with
`useRef<HTMLElement | null>(null)`. Define `toggleStep` as the local state toggle described in Step
1, derive `activeIndex`, and define `canvasElement` as the exact desktop/mobile branch described
immediately below. The list row button contains the number, title, and explanation; the native
evidence disclosure follows it inside the same `<li>`.

Pass the existing Canvas exactly the active guide focus:

```ts
const active = model.steps.find((step) => step.key === activeStepKey);
const guideFocus = active
  ? { nodeIds: new Set(active.nodes.map((node) => node.id)), edgeIds: new Set(active.edgeIds) }
  : undefined;
```

Use the existing `useMediaQuery("(min-width: 48rem)")` inside `QuestionReadingView`: desktop renders
`KnowledgeCanvas`; narrower screens render `MobileKnowledgeCanvas`. Pass `model.figurePreset`,
`nodes`, `edges`, `books`, `onOpenNode`, and the same `guideFocus` to either variant.
`KnowledgeCanvas` already renders `CanvasLegend`; add the same numbered/text book legend immediately
after `MobileKnowledgeCanvas` in the mobile branch so both figure variants satisfy the figure
contract without duplicating the desktop legend.

Add the same optional `guideFocus` and `ariaLabel` props to `KnowledgeCanvas` and
`MobileKnowledgeCanvas`. When `guideFocus` is defined, it has visual precedence over the Canvas's
preset baseline and filter state:

```ts
const focusResult = guideFocus
  ? {
      emphasizedNodeIds: new Set(guideFocus.nodeIds),
      emphasizedEdgeIds: new Set(guideFocus.edgeIds),
    }
  : applyCanvasFocus(nodes, edges, presetCore, focus);
```

Do not union guide IDs with `model.focusNodeIds` or `model.highlightEdgeIds`, and do not let
`dimNonFocus=false` brighten undeclared nodes while a step is active. Canvas filter controls may
retain their local selection while guide focus is active, but guide focus wins visually; clearing
the step immediately restores that retained filter result. In `KnowledgeCanvas`, derive
`effectiveRelation = guideFocus ? null : focus.relation` and
`supportFocusActive = guideFocus ? false : supportExpanded && effectiveRelation === null &&
displaySupportLinks.length > 0`; use `effectiveRelation` for edge hiding/layering. This prevents a
retained relation filter from hiding declared guide edges and prevents non-guide support links from
remaining visible. Apply the same guide-first precedence to mobile relation/support dimming. Put
`role="region"` and `aria-label` on the existing Canvas root only when `ariaLabel` is supplied; do
not wrap either Canvas in a second landmark and do not put `aria-label` on a roleless `<div>`.

- [ ] **Step 4: Run and commit**

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/QuestionReadingView.test.tsx packages/web/src/explore/DockedGuidedFigure.test.tsx packages/web/src/explore/KnowledgeCanvas.test.tsx packages/web/src/explore/MobileKnowledgeCanvas.test.tsx
npm run typecheck
```

Expected: PASS.

Commit:

```fish
git add packages/web/src/explore/QuestionReadingView.tsx packages/web/src/explore/QuestionReadingView.test.tsx packages/web/src/explore/DockedGuidedFigure.tsx packages/web/src/explore/DockedGuidedFigure.test.tsx packages/web/src/explore/KnowledgeCanvas.tsx packages/web/src/explore/MobileKnowledgeCanvas.tsx
git commit -m "feat(web): add question-solving reading view"
```

---

### Task 5: Add one path reader for Canvas bridges and MethodChains

**Files:**
- Create: `packages/web/src/explore/GuidedPathView.tsx`
- Create: `packages/web/src/explore/GuidedPathView.test.tsx`
- Modify: `packages/web/src/explore/method-chain-model.ts`
- Modify: `packages/web/src/explore/method-chain-model.test.ts`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Write failing path tests**

Cover bridge and method modes separately:

```ts
it("labels a bridge sequence as explanation, not workflow");
it("shows an explicit cross-book connector with type and explanation");
it("does not render a connector when no explicit adjacent edge exists");
it("shows guide-excluded Canvas nodes as associated context");
it("shows method roles, entry state and phase headings in chain order");
it("renders every phase boundary inside a grouped guide block");
it("renders an internal transition immediately after its from-node");
it("keeps branches collapsed and preserves their runtime order");
it("renders a nested branch disclosure under its exact parent branch node");
it("opens nodes and sources without changing path order");
it("uses the same single-column path skeleton for bridge and method modes");
it("shows bridge intro and context only when the model carries them");
it("renders no card grid, role columns, canvas, or local mode switch");
```

Include a guide step with two adjacent chain nodes to prove the reader supports grouped narration
without duplicating the guide prose.

- [ ] **Step 2: Implement the path renderer**

`GuidedPathView` receives `PathReadingModel` and `onOpenNode`. It renders:

1. `GuidedReadingHeader`;
2. category-specific section heading and bridge disclaimer;
3. one numbered `.guided-path-block` per model block;
4. for MethodChain blocks, one ordered `.guided-method-node` subsection per `methodNodes` member,
   with that node's role, entry state, and phase heading; when adjacent nodes inside the same guide
   block cross a phase boundary, render both phase headings at their corresponding node boundaries;
5. always-visible explanation and “怎么做” actions;
6. `GuidedEvidenceDisclosure` without `how` (the actions already appeared in step 5);
7. for MethodChains, every explicit `.guided-transition` immediately after its
   `MethodPathNode.fromNodeId`, including transitions whose target remains inside the same guide
   block; for Canvas bridges, block-level transition cards after the source block;
8. native branch disclosures recursively under their exact origin node, including an origin inside
   another branch; each nested disclosure remains collapsed initially and keeps runtime order;
9. context nodes only for cross-book mode;
10. `GuidedCaveats`.

The outer DOM is fixed as
`article.guided-reading.guided-reading--<category> > GuidedReadingHeader +
section.guided-path-section + section.guided-context? + GuidedCaveats`. The path section contains
one heading/intro block followed by `ol.guided-path`; map `model.blocks` directly to its `li`
children using items 3–8 above. `section.guided-context` renders only for cross-book mode with a
non-empty `contextNodes` array and contains the fixed heading/introduction plus one ruled row per
context node. Do not introduce a second presentation model for either section.

The visual template must match both prototypes: one vertical 2px rule, 32px numbered circles,
square 2px-radius badges, left-rule transition explanations, and no enclosing step cards.

The vertical rule and numbered circles are CSS decoration with `aria-hidden=true`; screen-reader
order is the ordered list itself. Relation type text comes from `relationTypeLabel`, never a raw
enum.

Pass `t("common:guided.pathEvidenceDisclosure")` to every path disclosure; question and path
disclosures intentionally have different accessible names because only the question disclosure
contains the “怎么做” content.

- [ ] **Step 3: Keep the old renderer buildable until the route migrates**

Keep `MethodChainView.tsx` and its tests unchanged in this commit. Keep `roleColumns` in
`method-chain-model.ts` until Task 7 migrates the only production call site and deletes the old
renderer atomically. `GuidedPathView` consumes the ordered `steps` representation, so no new code
depends on `roleColumns`.

- [ ] **Step 4: Run and commit**

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/GuidedPathView.test.tsx packages/web/src/explore/method-chain-model.test.ts
npm run typecheck
```

Expected: PASS. The old and new renderers coexist for one commit; only the old one is routed.

Commit:

```fish
git add packages/web/src/explore/GuidedPathView.tsx packages/web/src/explore/GuidedPathView.test.tsx packages/web/src/explore/method-chain-model.ts packages/web/src/explore/method-chain-model.test.ts
git commit -m "refactor(web): render guided topics as evidence paths"
```

---

### Task 6: Apply the design system without local type or color drift

**Files:**
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/design-tokens.test.ts`

- [ ] **Step 1: Write exact semantic-role tests**

Add `--font-mono` to the root token contract, matching `docs/design/design-system.css`, then add
assertions using the existing `fontSizeOf` helper:

```ts
expect(fontSizeOf(".guided-header h1")).toBe("var(--font-size-display)");
expect(fontSizeOf(".guided-header-standfirst")).toBe("var(--font-size-lede)");
expect(fontSizeOf(".guided-header-goal")).toBe("var(--font-size-prose)");
expect(fontSizeOf(".guided-verdict-text")).toBe("var(--font-size-lede)");
expect(fontSizeOf(".guided-section-title")).toBe("var(--font-size-title)");
expect(fontSizeOf(".guided-path-title")).toBe("var(--font-size-subtitle)");
expect(fontSizeOf(".guided-step-title")).toBe("var(--font-size-item)");
expect(fontSizeOf(".guided-reading-prose")).toBe("var(--font-size-prose)");
expect(fontSizeOf(".guided-step-explanation")).toBe("var(--font-size-meta)");
expect(fontSizeOf(".guided-label")).toBe("var(--font-size-micro)");
expect(fontSizeOf(".guided-source-meta")).toBe("var(--font-size-nano)");
expect(tokenValue("--font-mono")).not.toBeNull();
expect(tokenValue("--radius-sheet")).toBe("2px");
expect(tokenValue("--figure-max-width")).toBe("60rem");
```

Move the existing `rulesForSelectorPrefix` helper out of the `explore page adopts the scale`
`describe` block to file scope so both the existing Explore contract and the guided contract use the
same parser. Continue using the existing `rulesForExactSelectors` helper for exact selectors; do
not introduce an undefined `rulesForSelector` helper.

Also assert every guided button/summary rule contains both
`min-width: var(--touch-target-min)` and `min-height: var(--touch-target-min)` where the target is
not already wider through full-row layout.

Add the complete guided-region contract here, after the selectors exist. Every new selector in this
plan must begin with `.guided-`; collecting that one namespace prevents evidence, role-shape,
method-node, branch, and future nested rules from escaping the audit:

```ts
const GUIDED_REGION = rulesForSelectorPrefix(".guided-");

it("uses no local size or color literals in guided reading", () => {
  expect(GUIDED_REGION.match(/font-size:\s*[\d.]+(px|rem)/g) ?? []).toHaveLength(0);
  expect(GUIDED_REGION).not.toMatch(/#[0-9a-f]{3,8}\b/i);
});

it("locks the prototype composition rather than a card dashboard", () => {
  expect(rulesForExactSelectors([".guided-reading"])).toContain("display: grid");
  expect(rulesForExactSelectors([".guided-question-readpair"])).toContain("max-width: var(--page-max-width)");
  expect(rulesForExactSelectors([".guided-question-steps"])).toContain("max-width: var(--content-max-width)");
  expect(rulesForExactSelectors([".guided-figure"])).toContain("max-width: var(--figure-max-width)");
  expect(rulesForExactSelectors([".guided-step-list"])).toContain("gap: 1px");
  expect(rulesForExactSelectors([".guided-path"])).not.toContain("grid-template-columns");
});

it("keeps guided prose at reading density", () => {
  const reading = rulesForExactSelectors([".guided-reading"]);
  expect(reading).not.toMatch(/--font-size-(prose|meta)|--line-height-prose/);
  expect(GUIDED_REGION).not.toContain("mode-expert");
});
```

- [ ] **Step 2: Inventory obsolete Explore styles without breaking the routed renderer**

Identify the complete blocks for `.explore-guide-canvas-grid`, `.explore-guide-panel`,
`.explore-canvas-panel`, `.view-guide*`, and `.method-chain*`. Use:

```fish
rg -n "explore-guide|view-guide|method-chain" packages/web/src/styles.css
```

Record the matching ranges in the Task 7 migration notes, but do not delete them in Task 6:
`ViewGuide` and `MethodChainView` remain production-routed for one more commit. Task 6 must leave
both old and new renderers styled and buildable.

- [ ] **Step 3: Add token-only guided styles**

Implement the prototypes with these selectors and roles:

```css
:root {
  --font-mono: "SF Mono", ui-monospace, "JetBrains Mono", Menlo, monospace;
  --radius-sheet: 2px;
  --figure-max-width: 60rem;
}

.guided-reading { max-width: var(--page-max-width); margin-inline: auto; padding: var(--space-6); display: grid; justify-items: center; gap: var(--space-6); }
.guided-reading > * { width: 100%; max-width: var(--content-max-width); margin-inline: auto; }
.guided-header h1 { font-family: var(--font-serif); font-size: var(--font-size-display); font-weight: 600; line-height: 1.3; color: var(--text-strong); }
.guided-header-standfirst { font-family: var(--font-serif); font-size: var(--font-size-lede); line-height: var(--line-height-prose); }
.guided-header-goal { font-family: var(--font-serif); font-size: var(--font-size-prose); line-height: var(--line-height-prose); }
.guided-verdict-text { font-family: var(--font-serif); font-size: var(--font-size-lede); font-weight: 500; line-height: var(--line-height-prose); }
.guided-section-title { font-family: var(--font-serif); font-size: var(--font-size-title); font-weight: 600; line-height: 1.35; }
.guided-path-title { font-family: var(--font-serif); font-size: var(--font-size-subtitle); font-weight: 600; line-height: 1.35; }
.guided-step-title { font-family: var(--font-serif); font-size: var(--font-size-item); font-weight: 600; line-height: 1.35; }
.guided-reading-prose { font-family: var(--font-serif); font-size: var(--font-size-prose); line-height: var(--line-height-prose); }
.guided-step-explanation { font-size: var(--font-size-meta); line-height: var(--line-height-ui); }
.guided-label { font-family: var(--font-mono); font-size: var(--font-size-micro); letter-spacing: var(--tracking-label); }
.guided-source-meta { font-family: var(--font-mono); font-size: var(--font-size-nano); letter-spacing: var(--tracking-label); }
.guided-question-readpair { max-width: var(--page-max-width); }
.guided-question-steps { max-width: var(--content-max-width); margin: 0 auto var(--space-6); }
.guided-figure { max-width: var(--figure-max-width); margin-inline: auto; border: 1px solid var(--border-strong); border-radius: var(--radius-sheet); background: var(--surface); }
.guided-step-list { display: grid; gap: 1px; border: 1px solid var(--border); background: var(--border); }
.guided-path { position: relative; max-width: var(--content-max-width); margin-inline: auto; }
```

Complete the remaining layout, border, surface, book-token, pressed, disclosure, docked figure,
context, branch, and caveat rules using only existing tokens. Match the prototypes' square rows,
2px rule, 32px path circles, compact evidence disclosures, 2px-radius sheets, and one-column path.
Do not replace them with rounded cards, shadows, gradients, or multi-column role groups. Do not copy
the raw prototype values when the production token already expresses the same role.
At `<48rem`, reduce outer padding, stack caveats, and keep the path single-column. At `>=64rem`,
enable only the docked-figure enhancement.

Add forced-colors and reduced-motion blocks. In forced colors, use system colors
`Canvas`, `CanvasText`, `ButtonText`, and `Highlight`; these are the only allowed literal color
keywords in the guided region.

- [ ] **Step 4: Run the closed design-system contract**

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/design-tokens.test.ts
```

Expected: PASS with no literal guided font sizes or hex colors.

- [ ] **Step 5: Commit**

```fish
git add packages/web/src/styles.css packages/web/src/design-tokens.test.ts
git commit -m "refactor(web): align guided reading with design tokens"
```

---

### Task 7: Route all guided runtime targets through the new readers

**Files:**
- Modify: `packages/web/src/pages/ExplorePage.tsx`
- Modify: `packages/web/src/pages/ExplorePage.test.tsx`
- Modify: `packages/web/src/routes.test.tsx`
- Modify: `packages/web/src/e2-accessibility.test.tsx`
- Modify: `packages/web/src/data/exploration-contracts.ts`
- Modify: `packages/web/src/data/exploration-contracts.test.ts`
- Modify: `packages/web/src/explore/method-chain-model.ts`
- Modify: `packages/web/src/explore/method-chain-model.test.ts`
- Delete: `packages/web/src/explore/MethodChainView.tsx`
- Delete: `packages/web/src/explore/MethodChainView.test.tsx`
- Delete: `packages/web/src/explore/ViewGuide.tsx`

- [ ] **Step 1: Write failing integration tests**

Using the existing loaders/fixtures, assert:

- `common-question` renders `QuestionReadingView` and not `GuidedPathView`;
- `multi-perspective` follows the same question branch;
- `local-bridge` and `layered` render `GuidedPathView` in cross-book mode and no React Flow;
- MethodChain renders `GuidedPathView` in method mode and no old role columns;
- every nested guided route retains the Plan 1 breadcrumb and Explore `aria-current=location`;
- switching locale translates UI chrome without replacing authored content;
- `?node=` still opens/closes `NodeDetails` with the existing push/replace contract;
- invalid guide/node/edge/source references fail in the loader before rendering.

- [ ] **Step 2: Migrate `ExplorePage` atomically**

Keep the existing loader, data maps, URL node state, and redirect behavior. Replace only the
presentation branch. Preserve the Plan 2 panorama branch before any guided builder, then use this
total branch structure after the redirect return:

```tsx
const mainContent = (() => {
  if (isCanvasView && activePreset?.kind === "full-graph") {
    return (
      <KnowledgePanorama
        routeKey={data.routeKey}
        books={data.books}
        nodes={data.nodes}
        edges={data.edges}
        preset={activePreset}
        onOpenNode={handleOpenNode}
      />
    );
  }

  if (isCanvasView && activePreset?.guide) {
    const guide = buildViewGuideEvidenceModel(activePreset.guide, {
      routeKey: data.routeKey,
      nodesById: nodeById,
      sourcesByKey: sourceBySpanKey,
      booksByKey: bookByKey,
    });
    const entry = resolveGuidedEntry(data.viewIndex, {
      type: "canvas",
      presetKey: activePreset.key,
    });
    const readingModel = buildCanvasGuidedReadingModel({
      entry,
      preset: activePreset,
      guide,
      nodesById: nodeById,
      edgesById: edgeById,
      booksByKey: bookByKey,
    });
    return readingModel.category === "question" ? (
      <QuestionReadingView
        model={readingModel}
        nodes={data.nodes}
        edges={data.edges}
        books={data.books}
        onOpenNode={handleOpenNode}
      />
    ) : (
      <GuidedPathView model={readingModel} onOpenNode={handleOpenNode} />
    );
  }

  if (data.chain && methodChainModel) {
    const guide = buildViewGuideEvidenceModel(data.chain.guide, {
      routeKey: data.routeKey,
      nodesById: nodeById,
      sourcesByKey: sourceBySpanKey,
      booksByKey: bookByKey,
    });
    const entry = resolveGuidedEntry(data.viewIndex, {
      type: "method-chain",
      viewKey: data.chain.key,
    });
    const readingModel = buildMethodGuidedReadingModel({
      entry,
      chain: data.chain,
      chainModel: methodChainModel,
      guide,
      booksByKey: bookByKey,
    });
    return <GuidedPathView model={readingModel} onOpenNode={handleOpenNode} />;
  }

  throw new Error(`Explore guided target has no renderable runtime: ${viewKey ?? "unknown"}`);
})();
```

Do not move the panorama through `buildViewGuideEvidenceModel`: a valid `full-graph` preset has
`guide: null`. The explicit `activePreset?.guide`, `data.chain && methodChainModel`, and final throw
are required type/data guards, not non-null assertions. `resolveGuidedEntry` is the only way to
obtain an entry; do not use `.find(...)!`. A missing or duplicate ViewIndex match is a contract
failure, not a fallback to another view.

Render `QuestionReadingView` for `category === "question"`, otherwise `GuidedPathView`. Remove
`activeGuideStepKey` from `ExplorePage`; `QuestionReadingView` owns that local presentation state.
Remove all `ViewGuide` and `MethodChainView` imports. Do not reintroduce `ViewPicker`; Plan 2's
`/explore` index is the only sibling-view switcher.

Delete `MethodChainView.tsx`, its test, and the now-unreferenced `ViewGuide.tsx` in this same atomic
migration. Remove `roleColumns` from
`method-chain-model.ts` and its tests now that no production or test caller consumes the desktop
column projection. In this same commit, delete the Task 6-inventoried `.explore-guide-canvas-grid`,
`.explore-guide-panel`, `.explore-canvas-panel`, `.view-guide*`, and `.method-chain*` style blocks.
After the route migration, run
`rg -n "explore-guide|view-guide|method-chain" packages/web/src/styles.css` and expect no retired
selector matches.

- [ ] **Step 3: Preserve full cross-file validation**

Update `validateMethodChainContract` only where the new projection needs stronger guarantees. Its
input remains the complete runtime context; do not make validation optional. Add tests that:

- reject a guide main-chain mapping that is missing, duplicated, or reordered;
- require main step IDs and entry IDs to be unique, and require every entry ID to belong to the
  main-chain step set;
- require exactly `steps.length - 1` main transitions and require transition `i` to connect
  `steps[i]` to `steps[i + 1]`;
- require phase keys to be unique and, when phases are non-empty, require their node IDs to cover
  every main step exactly once;
- require branch node IDs to be globally unique and disjoint from main steps;
- require every branch origin to belong to either the main chain or the branch-node inventory;
- accept a nested branch originating from a branch node, but reject a cyclic branch-origin graph.

Use the same declaration-order/DFS rules as Task 2, so loader validation and projection cannot
disagree about which branch tree is renderable.

- [ ] **Step 4: Migrate independent fixtures and accessibility assertions**

Update `routes.test.tsx` and `e2-accessibility.test.tsx` fixtures with valid authored guides,
ViewIndex entries, themes, nodes, edges, and sources. Replace assertions for `ViewPicker`,
`.method-chain-columns`, and collapsed whole-guide disclosure with assertions for the new reading
landmarks and per-step evidence disclosures. Any fixture with non-empty `phases` must cover every
main-chain node exactly once; specifically, extend the existing accessibility fixture's
`phase-a: [n_a1]` data with a second phase covering `n_b1` rather than leaving a partial phase map.
Run axe against question, bridge, and method routes.

- [ ] **Step 5: Run and commit**

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/pages/ExplorePage.test.tsx packages/web/src/routes.test.tsx packages/web/src/e2-accessibility.test.tsx packages/web/src/data/exploration-contracts.test.ts
npm run typecheck
npm run lint
```

Expected: PASS.

Commit:

```fish
git add packages/web/src/pages/ExplorePage.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/routes.test.tsx packages/web/src/e2-accessibility.test.tsx packages/web/src/data/exploration-contracts.ts packages/web/src/data/exploration-contracts.test.ts packages/web/src/explore/MethodChainView.tsx packages/web/src/explore/MethodChainView.test.tsx packages/web/src/explore/ViewGuide.tsx packages/web/src/explore/method-chain-model.ts packages/web/src/explore/method-chain-model.test.ts packages/web/src/styles.css
git commit -m "feat(web): route guided topics through reading views"
```

---

### Task 8: Migrate browser gates and verify the published product

**Files:**
- Create: `packages/web/e2e/guided-reading-layout.spec.ts`
- Create: `packages/web/e2e/guided-reading-surfaces-published.spec.ts`
- Create: `packages/web/e2e/guided-reading-layout.spec.ts-snapshots/question-desktop-chromium-darwin.png`
- Create: `packages/web/e2e/guided-reading-layout.spec.ts-snapshots/question-mobile-chromium-darwin.png`
- Create: `packages/web/e2e/guided-reading-layout.spec.ts-snapshots/cross-book-desktop-chromium-darwin.png`
- Create: `packages/web/e2e/guided-reading-layout.spec.ts-snapshots/cross-book-mobile-chromium-darwin.png`
- Create: `packages/web/e2e/guided-reading-layout.spec.ts-snapshots/method-desktop-chromium-darwin.png`
- Create: `packages/web/e2e/guided-reading-layout.spec.ts-snapshots/method-mobile-chromium-darwin.png`
- Modify: `packages/web/e2e/runtime-fixtures.ts`
- Modify: `packages/web/e2e/gate-3b-layout.spec.ts`
- Modify: `packages/web/e2e/gate-5-published-reasoning.spec.ts`
- Modify: `packages/web/e2e/gate-7-generic-curation.spec.ts`
- Modify: `packages/web/e2e/shared-shell.spec.ts`
- Modify: `packages/web/e2e/published-shell.spec.ts`
- Modify: `packages/web/playwright.config.ts`
- Modify: `packages/web/playwright.published.config.ts`
- Modify: `packages/web/src/build/published-e2e-contract.test.ts`
- Modify: `docs/acceptance/2026-08-06-gate-5.md`

- [ ] **Step 1: Lock development/published test separation**

Update `published-e2e-contract.test.ts` first. Assert all four conditions:

```ts
expect(developmentConfig).toContain('"guided-reading-surfaces-published.spec.ts"');
expect(publishedConfig).toContain('"guided-reading-surfaces-published.spec.ts"');
expect(publishedConfig).not.toContain('"guided-reading-layout.spec.ts"');
expect(publishedSpec).not.toMatch(/page\.route|route\.fulfill|registerE2RuntimeFixtures/);
```

The first assertion applies to `testIgnore`; the second applies to `testMatch`. Run the contract
test and expect FAIL until both Playwright configs and the published spec exist.

- [ ] **Step 2: Add fixture-driven development layout journeys**

`guided-reading-layout.spec.ts` calls `registerE2RuntimeFixtures(page)` before navigation and uses
only `E2_ROUTE_KEY` URLs. It owns responsive geometry, docking, forced-colors, reduced-motion, and
touch-target checks; it never assumes formal authority data exists on the Vite server.

First make `E2_METHOD_CHAIN` valid for Task 7's exact phase contract. Replace its partial phase list
with two declaration-order phases:

```ts
phases: [
  { key: "phase-a", title: "评估僵局", nodeIds: ["n_a1"] },
  { key: "phase-b", title: "回到利益", nodeIds: ["n_b1"] },
],
```

Keep its existing main-origin branch; Task 2/5 unit fixtures own the separate nested-branch case.

Cover question, bridge, and method routes at 320, 768, 1280, and 2000 CSS-pixel widths. Add
`test.describe` blocks with `test.use({ forcedColors: "active" })` and
`test.use({ reducedMotion: "reduce" })`; these are not Playwright projects.

Before screenshot assertions, add a browser-computed typography contract. It must inspect rendered
elements rather than only source declarations, so later cascade rules cannot silently select a
different valid token:

```ts
async function expectComputedToken(
  locator: Locator,
  property: "fontSize" | "lineHeight" | "fontFamily" | "color",
  token: string,
) {
  const actual = await locator.evaluate((element, key) =>
    getComputedStyle(element)[key as keyof CSSStyleDeclaration] as string, property);
  const expected = await locator.evaluate((element, name) =>
    getComputedStyle(element).getPropertyValue(name).trim(), token);
  expect(actual).toBe(expected);
}

await expectComputedToken(page.locator(".guided-header h1"), "fontSize", "--font-size-display");
await expectComputedToken(page.locator(".guided-verdict-text"), "fontSize", "--font-size-lede");
await expectComputedToken(page.locator(".guided-reading-prose").first(), "fontSize", "--font-size-prose");
await expectComputedToken(page.locator(".guided-step-explanation").first(), "fontSize", "--font-size-meta");
await expectComputedToken(page.locator(".guided-label").first(), "fontSize", "--font-size-micro");
await expect(page.locator("article.guided-reading")).not.toHaveClass(/mode-expert/);
```

Add equivalent computed checks for the serif/sans/mono family roles and prose line height. Run
them for all three categories at desktop and once at `390×844`; responsive rules may rearrange
content but must not silently change semantic type roles. The helper compares final computed values
with the root token resolved on that same element, not with hard-coded pixels.

In addition to the geometry assertions, lock the approved visual composition with six named
screenshots. Use a `1440×1000` viewport for the three desktop captures and `390×844` for the three
mobile captures—one desktop and one mobile baseline for each category:

```ts
await expect(page.locator("article.guided-reading")).toHaveScreenshot(
  "question-desktop.png",
  { animations: "disabled", caret: "hide" },
);
```

Repeat for `question-mobile.png`, `cross-book-desktop.png`, `cross-book-mobile.png`,
`method-desktop.png`, and `method-mobile.png`. Screenshot the guided-reading article, not the
browser viewport, so unrelated shell height does not make the baseline unstable. Disable animations
and wait for `document.fonts.ready`, the route heading, and all runtime data before capture. Do not
mask any guided-reading content.

Put the six assertions in a dedicated `test.describe("guided visual baselines", ...)` and guard
that describe with `test.skip(process.platform !== "darwin", "approved baselines are macOS-only")`.
The configured project is named `chromium`, so passing the base names above to `toHaveScreenshot`
produces the exact `-chromium-darwin.png` files listed in “Files”. Keep all responsive geometry,
docking, touch, forced-colors, and reduced-motion tests outside this skipped describe so they run on
every supported platform.

Before accepting the initial baselines, open each screenshot beside its normative prototype and
check this exact matrix:

| Baseline | Normative prototype | Required recognizable composition |
| --- | --- | --- |
| question desktop/mobile | `h-question-solving-codex.html` | editorial header, verdict rule, one ruled step stack, bounded authored figure, caveats |
| cross-book desktop/mobile | `l-cross-book-bridge-codex.html` | bridge explanation, single vertical numbered path, inline connectors, context only when present |
| method desktop/mobile | `k-method-chain-codex.html` | target and role shape, single vertical numbered path, inline transitions and collapsed branches |

The snapshots are not permission to reproduce prototype-only notes, duplicate navigation, or fake
data. They lock spacing, hierarchy, measure, rule/badge treatment, and one-column composition using
real fixture data and production tokens. Updating a snapshot requires a deliberate visual-contract
change in this plan or `product-spec.md`; never update it merely to make a failing test green.

On macOS, generate the six initial files only after completing the side-by-side review:

```fish
npm run test:e2e --workspace @bkg/web -- guided-reading-layout.spec.ts --update-snapshots
```

Then immediately rerun the same spec without `--update-snapshots` and expect PASS. On other
platforms, do not create or update visual baselines; the macOS-only describe is skipped while all
non-screenshot acceptance still runs.

- [ ] **Step 3: Add real published guided journeys**

`guided-reading-surfaces-published.spec.ts` uses the formally published negotiation Collection,
does not call `page.route`, and covers:

1. open `/explore`, enter search `停滞`, select the localized “问题探索” category through the UI,
   and assert the resulting repeated query parameter is `kind=question` (the UI does not expose a
   `common-question` facet);
2. open “如何让停滞的谈判重新推进？” and verify visible category, title, purpose, books,
   conclusion, summary, and the count-neutral question-section heading;
3. activate one step, fetch the published preset JSON with `page.request.get`, and verify that the
   Canvas emphasizes exactly that step's declared `nodeIds` and `edgeIds`, not merely at least one
   matching node;
4. open one declared node, verify NodeDetails, then use browser Back to remove `?node=` and return
   to the same locally pressed guide step without adding a duplicate close-navigation entry;
5. open that step's evidence, follow one real source link, assert its exact book/chapter/source
   query identity, then call `page.goBack()` and verify the same question route returns; the pressed
   state is intentionally local and is not expected to survive leaving the route;
6. call `page.goBack()` once more, verify `/explore` restored the captured `q` and `kind`
   parameters, then clear those filters through the UI so the other categories are visible;
7. open “从重建动力到掌控流程” and verify bridge path, explicit connector explanation, context,
   and no `.react-flow`; return to `/explore` with Back;
8. open “从困境诊断到双方体面收场” and verify path order, every transition explanation,
   role/entry metadata, and branch disclosure when formal data includes a branch;
9. switch locale and verify UI chrome only while authored content remains unchanged.

Selectors must use roles, labels, and stable `data-testid` values—not Chinese-only CSS text where a
localized accessible name exists.

- [ ] **Step 4: Migrate existing gates and configs**

- Gate 5 and Gate 7 no longer click the whole-guide “如何理解这张图” disclosure. They open a
  per-step evidence disclosure.
- Gate 3b moves Canvas geometry assertions to a real question preset and replaces old
  MethodChain-column assertions with ordered-path assertions.
- shared-shell and published-shell expect the nested breadcrumb and Explore
  `aria-current=location` on all three categories.
- Add `guided-reading-surfaces-published.spec.ts` to `playwright.config.ts:testIgnore` and
  `playwright.published.config.ts:testMatch`. Do not add `guided-reading-layout.spec.ts` to the
  published match.

- [ ] **Step 5: Add automated responsive acceptance at normal browser zoom**

At 320px at the browser's normal text zoom, assert:

- no viewport horizontal overflow;
- one visible `h1` and logical heading order;
- every button/link/summary target is at least 44×44 CSS pixels;
- caveats stack and evidence remains readable;
- the figure never docks on mobile;
- the method and bridge paths stay in one readable column.

At desktop width, activate a question step while its figure is docked and assert both the pressed
step and at least one highlighted Canvas node are in the viewport. Collapse the figure and assert
the expand control remains visible.

Run the six normal-color screenshot assertions in the dedicated macOS-only Chromium describe.
Forced-colors and reduced-motion journeys remain semantic/geometry assertions because their native
painting can vary across browser revisions.

- [ ] **Step 6: Run native 200% text zoom as a documented manual Gate**

Playwright does not expose native browser text zoom, and viewport, `deviceScaleFactor`, CSS
`zoom`, and page transforms are not equivalent. Keep this acceptance manual, matching Plan 2.

Build and publish in one terminal:

```fish
npm run prepare:e2e:published --workspace @bkg/web
npm run serve:published --workspace @bkg/web
```

In a real Chrome window no wider than 1440 physical pixels, use the browser menu to set Zoom to
200%. Do not use DevTools CSS zoom. Open these exact URLs:

```text
http://127.0.0.1:4173/collections/negotiation-strategy--a13f2c/explore/knowledge-canvas?preset=restart-stalled-negotiation
http://127.0.0.1:4173/collections/negotiation-strategy--a13f2c/explore/knowledge-canvas?preset=stalemate-process-bridge
http://127.0.0.1:4173/collections/negotiation-strategy--a13f2c/explore/stalemate-to-audience
```

For all three routes, verify no horizontal page scrolling, no clipped title/control/source link,
readable evidence disclosures, and one-column caveats. On the question route only, verify the
figure remains in normal document flow and has no `.is-docked` state. On the bridge and method
routes, verify there is no guided figure or React Flow surface and the path remains one readable
column. Record date, Chrome version, physical window size, route, 200% setting, and pass/fail
observation in `docs/acceptance/2026-08-06-gate-5.md`.

- [ ] **Step 7: Rebuild, publish, and run the automated suites**

Run from the repository root:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npm run test:e2e --workspace @bkg/web -- guided-reading-layout.spec.ts gate-3b-layout.spec.ts shared-shell.spec.ts
env NODE_OPTIONS=--no-experimental-webstorage npm run test:e2e:published --workspace @bkg/web
```

`test:e2e:published` must execute the existing build → all-route publish → static server sequence
before Playwright. Expected: all selected development and published journeys PASS.

- [ ] **Step 8: Update acceptance and commit**

Record observations for question, cross-book, and method journeys in
`docs/acceptance/2026-08-06-gate-5.md`, including the exact formal route and source link followed.

Commit:

```fish
git add packages/web/e2e/guided-reading-layout.spec.ts packages/web/e2e/guided-reading-layout.spec.ts-snapshots packages/web/e2e/guided-reading-surfaces-published.spec.ts packages/web/e2e/runtime-fixtures.ts packages/web/e2e/gate-3b-layout.spec.ts packages/web/e2e/gate-5-published-reasoning.spec.ts packages/web/e2e/gate-7-generic-curation.spec.ts packages/web/e2e/shared-shell.spec.ts packages/web/e2e/published-shell.spec.ts packages/web/playwright.config.ts packages/web/playwright.published.config.ts packages/web/src/build/published-e2e-contract.test.ts docs/acceptance/2026-08-06-gate-5.md
git commit -m "test(web): verify guided reading in published output"
```

---

### Task 9: Run the whole-branch regression and audit the story

**Files:**
- Modify only files required by a failing in-scope regression; amend the commit that introduced the
  behavior instead of adding a generic fix commit.

- [ ] **Step 1: Run all automated checks**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npm test
npm run typecheck
npm run lint
npm run build
uv run --directory parser pytest
env NODE_OPTIONS=--no-experimental-webstorage npm run test:e2e --workspace @bkg/web
env NODE_OPTIONS=--no-experimental-webstorage npm run test:e2e:published --workspace @bkg/web
```

Expected: every command PASS.

- [ ] **Step 2: Audit design-system and obsolete code boundaries**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/design-tokens.test.ts
rg -n "ViewPicker|ViewGuide|MethodChainView|explore-guide-canvas-grid|method-chain-columns" packages/web/src/explore packages/web/src/pages/ExplorePage.tsx packages/web/src/styles.css
```

Expected:

- the structured `.guided-` namespace test reports no literal guided font sizes or hex colors;
- no imports/usages of retired `ViewPicker`, `ViewGuide`, or `MethodChainView`;
- no old split-grid or role-column selectors;
- existing Canvas implementation fallbacks and root token declarations do not create noisy false
  positives because the literal-value audit is scoped by parsed CSS selectors rather than a
  repository-wide text search.

- [ ] **Step 3: Check the complete commit range**

This plan creates eight commits after the already-committed plan file:

```fish
git diff --check HEAD~8..HEAD
git log --oneline --reverse HEAD~8..HEAD
git status --short
```

Expected: no whitespace errors; eight Conventional Commit subjects forming the documented story;
`git status --short` exactly matches the baseline recorded immediately after the plan commit. If
the baseline was empty, the worktree is clean; otherwise only those exact pre-existing paths and
states remain. Do not include, stage, amend, discard, or rename unrelated Plan 2 work or prototype
generators.

## Definition of done

- `/explore` and full-graph panorama behavior from Plan 2 are unchanged.
- Questions read as conclusion → guide steps → authored figure → boundaries.
- Cross-book themes read as authored guide paths with only explicit edge explanations and clearly
  separated context nodes.
- Method paths preserve runtime steps, roles, phases, transitions, branches, and evidence.
- Every source reference links to the exact source reader identity.
- The browser creates no new knowledge, edge, order, conclusion, or evidence truth.
- The old whole-guide disclosure, page-wide ViewPicker, desktop role columns, and graph-first guided
  layout are gone.
- All three guided categories are immediately recognizable as their normative prototypes: the
  question page uses the editorial verdict/ruled-step/figure composition, while cross-book and
  method pages share the single numbered-path composition without becoming dashboards or card
  grids.
- Six reviewed screenshot baselines lock desktop and mobile hierarchy, spacing, reading measure,
  rules, badges, and one-column behavior; prototype-only notes, fake data, and duplicate navigation
  never enter production.
- Typography uses the shared semantic type tokens exactly; no guided local sizes or raw colors
  exist.
- Touch, mobile, forced-colors, reduced-motion, keyboard, axe, and published-product automation
  passes; native 200% browser text zoom passes the documented real-Chrome manual Gate with evidence
  recorded in the Gate 5 acceptance file.
- Full Node/TypeScript/Python/build/development-E2E/published-E2E regression is green.
