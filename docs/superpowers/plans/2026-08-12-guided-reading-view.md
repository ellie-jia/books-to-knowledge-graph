# Guided Reading View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Re-order the explore view page into the guided reading order settled by sample F — conclusion, then the four steps expanded, then the figure, then conditions and limitations — while keeping the step→highlight co-visibility that the current two-column layout provides.

**Architecture:** `ViewGuide` splits into three sibling components so `ExplorePage` can place the figure between the steps and the caveats; a parent cannot split one element it received. The two-column grid is replaced by a single reading column whose figure is bottom-sticky on desktop. The spec clauses and the two published gates that encode the old collapsed default are updated in the same commit that changes the behaviour.

**Tech Stack:** React 19, react-i18next, CSS `position: sticky`, Vitest + Testing Library, Playwright.

---

## Product decisions this plan implements

Confirmed before writing. Each overrides something currently written down, so each has a task that changes the written form too.

| Decision | What it overrides |
| --- | --- |
| **Steps default to expanded** (sample F's structure) | `product-spec.md:1565` 「页面默认显示 `summary` 和 `conclusion`，"如何理解这张图"展开后显示步骤、条件和限制」 and `:5143` 「UI 使用折叠的"如何理解这张图"区域」. Both gates click that button — `gate-5:16` and `gate-7:12`. |
| **The figure sticks to the viewport bottom on desktop** | `ExplorePage.tsx:277` documents that the two-column grid exists so a step click and its highlight are on screen together. Stacking without stickiness would silently drop that. |

### Why the figure stays visible here, when sample F collapses it

F puts the figure behind 「展开图版」 because its matrix has taken over as the primary
evidence. The rule is therefore per-view, not global — see
[`explore-refactor-sequence.md` §4](../../design/explore-refactor-sequence.md):

| View | Primary evidence | Figure |
| --- | --- | --- |
| Has a matrix (custom-grouped `multi-perspective`) | the matrix | collapsed |
| No matrix — the other 9 real views | canvas / method chain | **visible, sticky on desktop** |

The branch predicate is the runtime signature `kind === "semantic" && bookKey === null &&
parentGroupId === null` — not a hard-coded view list — so it stays correct as the data changes.

**This plan implements the visible branch only**, because the matrix component does not exist
yet. Task 2 Step 4's CSS comment marks where the collapse branch attaches. If the matrix
lands first, implement both branches here in one pass instead; the sequence doc treats that
as the preferred order and this single-branch version as the accepted cost of shipping the
re-order early.

## Why the guide must become three components

`ViewGuide` returns one `<section>` holding eyebrow, summary, conclusion, the disclosure
button, and — when expanded — steps plus conditions and limitations. `ExplorePage:243-250`
receives it as a single `guideElement`.

Sample F's order interleaves the figure:

```
一句话结论  →  四步走  →  图版  →  适用条件 / 局限
```

A parent cannot insert a child into the middle of an element it was handed, so the re-order is
not expressible without splitting. Three exported components, one responsibility each:

| Component | Renders | State |
| --- | --- | --- |
| `ViewGuideConclusion` | eyebrow, `conclusion`, `summary` | none |
| `ViewGuideSteps` | the ordered step list, always expanded | none |
| `ViewGuideCaveats` | conditions and limitations | none |

`activeStepKey` stays lifted in `ExplorePage` — it already drives `guideFocus` into the canvas —
so no state moves and the highlight wiring is untouched.

`ExplorePage.tsx:28` is the only importer of `ViewGuide`, so the split has exactly one call site.

## What must not break

| Contract | Where | How this plan keeps it |
| --- | --- | --- |
| `.view-guide-summary` carries the summary text | `gate-5:14`, `gate-7:13` | `ViewGuideConclusion` keeps the class |
| A step's highlighted nodes are visible after clicking it | `gate-5:20-21` | The sticky figure — this is the acceptance test |
| Selecting a step highlights only its declared nodes/edges | `product-spec.md:1567` | Untouched; `onSelectStep`/`guideFocus` unchanged |
| Controls stay ≥44×44 | `gate-3a`/`gate-3b` | Task 4 removes only the `.view-guide-disclosure` **selector** from the shared `min-height` rule at `styles.css:2786`, never the rule |

---

### Task 1: Split ViewGuide into three components

**Files:**
- Modify: `packages/web/src/explore/ViewGuide.tsx`
- Create: `packages/web/src/explore/ViewGuide.test.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`, `.../en-US/common.json`

- [ ] **Step 1: Write the failing test**

Create `packages/web/src/explore/ViewGuide.test.tsx`. The fixture below matches
`ViewGuideEvidenceModel` in `view-guide-model.ts` field for field:

```tsx
import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { i18nReady } from "../i18n/index.js";
import { ViewGuideCaveats, ViewGuideConclusion, ViewGuideSteps } from "./ViewGuide.js";
import type { ViewGuideEvidenceModel } from "./view-guide-model.js";

beforeAll(async () => {
  await i18nReady;
});

const SOURCE = { key: "advantage/s1", bookTitle: "优势谈判", chapterLabel: "第 12 章" };

const MODEL: ViewGuideEvidenceModel = {
  summary: "先判断停滞类型，再选择干预层级。",
  conclusion: "重新推进不等于让步。",
  steps: [
    {
      key: "diagnose",
      title: "先判断停滞层级",
      explanation: "僵局、困境和死胡同需要不同干预。",
      why: "错误分级会过早升级介入。",
      how: ["确认分歧是否只集中在某个议题"],
      nodes: [{ id: "n_1", title: "僵局与搁置术" }],
      edgeIds: [],
      sources: [SOURCE],
    },
  ],
  conditions: [{ text: "双方仍有继续谈判的意愿。", sources: [SOURCE] }],
  limitations: [{ text: "接近放弃时需要第三方。", sources: [SOURCE] }],
};

describe("ViewGuideConclusion", () => {
  it("keeps the summary class the published gates assert on", () => {
    const { container } = render(<ViewGuideConclusion model={MODEL} />);
    // gate-5:14 和 gate-7:13 定位的就是这个类。
    expect(container.querySelector(".view-guide-summary")).toHaveTextContent(MODEL.summary);
    expect(container.querySelector(".view-guide-conclusion")).toHaveTextContent(MODEL.conclusion);
  });
});

describe("ViewGuideSteps", () => {
  it("shows the steps without a disclosure", () => {
    render(<ViewGuideSteps model={MODEL} activeStepKey={null} onSelectStep={vi.fn()} onOpenNode={vi.fn()} />);
    // 四步走是这一页的主体，藏在折叠里等于把推理当脚注。
    expect(screen.getByRole("button", { name: /先判断停滞层级/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "如何理解这张图" })).toBeNull();
  });

  it("marks the active step pressed", () => {
    render(<ViewGuideSteps model={MODEL} activeStepKey="diagnose" onSelectStep={vi.fn()} onOpenNode={vi.fn()} />);
    expect(screen.getByRole("button", { name: /先判断停滞层级/ })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("ViewGuideCaveats", () => {
  it("renders conditions and limitations", () => {
    render(<ViewGuideCaveats model={MODEL} />);
    expect(screen.getByText("双方仍有继续谈判的意愿。")).toBeInTheDocument();
    expect(screen.getByText("接近放弃时需要第三方。")).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

```fish
npx vitest run packages/web/src/explore/ViewGuide.test.tsx
```

Expected: FAIL — `ViewGuideConclusion` is not exported from `./ViewGuide.js`

- [ ] **Step 3: Rewrite ViewGuide.tsx**

Replace the entire file:

```tsx
import { useTranslation } from "react-i18next";
import type { ViewGuideEvidenceModel } from "./view-guide-model.js";

type ModelProps = { readonly model: ViewGuideEvidenceModel };

/**
 * 导读拆成三个兄弟组件，因为版面要在「四步走」和「适用条件」之间插入图版，
 * 而父组件无法把一个 React element 从中间劈开。三者都不持有状态：
 * activeStepKey 仍由 ExplorePage 提起，它同时驱动画布的 guideFocus。
 */
export function ViewGuideConclusion({ model }: ModelProps) {
  const { t } = useTranslation();
  return (
    <section className="view-guide-conclusion-block" aria-label={t("common:viewGuide.label")}>
      <p className="view-guide-eyebrow">{t("common:viewGuide.eyebrow")}</p>
      <p className="view-guide-conclusion">{model.conclusion}</p>
      {/* summary 复述路径，四步走展开后信息重复，所以降为 conclusion 的次级说明。
          类名保留：gate-5:14 和 gate-7:13 定位它。 */}
      <p className="view-guide-summary">{model.summary}</p>
    </section>
  );
}

export type ViewGuideStepsProps = ModelProps & {
  readonly activeStepKey: string | null;
  readonly onSelectStep: (key: string | null) => void;
  readonly onOpenNode: (id: string) => void;
};

export function ViewGuideSteps({ model, activeStepKey, onSelectStep, onOpenNode }: ViewGuideStepsProps) {
  const { t } = useTranslation();
  return (
    <section className="view-guide-steps-block" aria-label={t("common:viewGuide.stepsLabel")}>
      <ol className="view-guide-steps">
        {model.steps.map((step) => {
          const active = activeStepKey === step.key;
          return (
            <li key={step.key} className={active ? "is-active" : undefined}>
              <button
                type="button"
                aria-pressed={active}
                className="view-guide-step-button"
                onClick={() => onSelectStep(active ? null : step.key)}
              >
                <span>{step.title}</span>
                <small>{step.explanation}</small>
              </button>
              <p>{step.why}</p>
              <ul>
                {step.how.map((action) => (
                  <li key={action}>{action}</li>
                ))}
              </ul>
              <div className="view-guide-evidence">
                {step.nodes.map((node) => (
                  <button type="button" key={node.id} onClick={() => onOpenNode(node.id)}>
                    {node.title}
                  </button>
                ))}
                <span>{step.sources.map((source) => `${source.bookTitle} · ${source.chapterLabel}`).join("；")}</span>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function ViewGuideCaveats({ model }: ModelProps) {
  const { t } = useTranslation();
  return (
    <div className="view-guide-caveats">
      <GuideStatements title={t("common:viewGuide.conditions")} statements={model.conditions} />
      <GuideStatements title={t("common:viewGuide.limitations")} statements={model.limitations} />
    </div>
  );
}

function GuideStatements({
  title,
  statements,
}: {
  readonly title: string;
  readonly statements: ViewGuideEvidenceModel["conditions"];
}) {
  return (
    <section className="view-guide-statements">
      <h3>{title}</h3>
      <ul>
        {statements.map((statement) => (
          <li key={statement.text}>{statement.text}</li>
        ))}
      </ul>
    </section>
  );
}
```

Compare against the current file before overwriting: the step `<li>` markup, the
`view-guide-evidence` block and `GuideStatements` are carried over verbatim. Only the wrapper,
the disclosure and the `expanded` state are gone.

- [ ] **Step 4: Add the new locale key**

In `packages/web/src/i18n/locales/zh-CN/common.json`, inside `viewGuide`:

```json
    "stepsLabel": "推理步骤",
```

In `packages/web/src/i18n/locales/en-US/common.json`, inside `viewGuide`:

```json
    "stepsLabel": "Reasoning steps",
```

Leave `expand` and `collapse` in place — Task 4 removes them once nothing references them, so
this diff stays reviewable.

- [ ] **Step 5: Run the tests**

```fish
npx vitest run packages/web/src/explore/ViewGuide.test.tsx
```

Expected: PASS, 4 tests

```fish
npm run typecheck
```

Expected: FAIL — `ExplorePage.tsx:28` still imports the removed `ViewGuide`. Task 2 fixes it.

- [ ] **Step 6: Commit**

```fish
git add packages/web/src/explore/ViewGuide.tsx packages/web/src/explore/ViewGuide.test.tsx packages/web/src/i18n/locales/zh-CN/common.json packages/web/src/i18n/locales/en-US/common.json
git commit -m "refactor(web): split ViewGuide into conclusion, steps and caveats

版面要在四步走和适用条件之间插入图版，而父组件无法把一个 React element
从中间劈开，所以拆成三个兄弟组件。三者都不持有状态——activeStepKey 仍由
ExplorePage 提起，它同时驱动画布的 guideFocus。

.view-guide-summary 类名保留：gate-5 和 gate-7 都定位它。"
```

---

### Task 2: Re-order ExplorePage and make the figure sticky

**Files:**
- Modify: `packages/web/src/pages/ExplorePage.tsx`
- Modify: `packages/web/src/pages/ExplorePage.test.tsx`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Write the failing order test**

Append to `packages/web/src/pages/ExplorePage.test.tsx`, inside the existing top-level
`describe`. It uses the file's own `renderAt` helper and `?preset=decision-authority` — the
fixture preset that carries a guide, since `full-graph` is built with `guide: null`.
`renderAt` returns the router rather than a render result, so query through `document`:

```tsx
  it("orders the page conclusion, steps, figure, caveats", async () => {
    renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=decision-authority`);
    await screen.findByTestId("page-explore");

    const order = [
      ...document.querySelectorAll(
        ".view-guide-conclusion-block, .view-guide-steps-block, .explore-figure, .view-guide-caveats",
      ),
    ].map((element) => element.className.split(" ")[0]);

    // 版面顺序即论证顺序：先给结论，再给推理，图版垫在后面作证据，最后才是边界。
    expect(order).toEqual([
      "view-guide-conclusion-block",
      "view-guide-steps-block",
      "explore-figure",
      "view-guide-caveats",
    ]);
  });

  it("shows the guide steps without a disclosure", async () => {
    renderAt(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=decision-authority`);
    await screen.findByTestId("page-explore");
    expect(screen.queryByRole("button", { name: "如何理解这张图" })).toBeNull();
    expect(screen.getByRole("button", { name: /步骤/ })).toBeInTheDocument();
  });
```

`querySelectorAll` returns document order, which is exactly what is being asserted.

- [ ] **Step 2: Run it to verify it fails**

```fish
npx vitest run packages/web/src/pages/ExplorePage.test.tsx
```

Expected: FAIL — the received order has no `explore-figure` and no split guide blocks

- [ ] **Step 3: Re-order the page**

In `packages/web/src/pages/ExplorePage.tsx`:

Change the import at line 28 to:

```tsx
import { ViewGuideCaveats, ViewGuideConclusion, ViewGuideSteps } from "../explore/ViewGuide.js";
```

Replace the `guideElement` block (lines 243-250):

```tsx
  const guideElement = guideModel ? (
    <ViewGuide
      model={guideModel}
      activeStepKey={activeGuideStepKey}
      onSelectStep={setActiveGuideStepKey}
      onOpenNode={handleOpenNode}
    />
  ) : null;
```

with:

```tsx
  const guideLead = guideModel ? (
    <>
      <ViewGuideConclusion model={guideModel} />
      <ViewGuideSteps
        model={guideModel}
        activeStepKey={activeGuideStepKey}
        onSelectStep={setActiveGuideStepKey}
        onOpenNode={handleOpenNode}
      />
    </>
  ) : null;

  const guideCaveats = guideModel ? <ViewGuideCaveats model={guideModel} /> : null;
```

Delete the `useGuideSplitLayout` constant and its four-line comment (lines 273-278) — the
co-visibility it describes now comes from the sticky rule in Step 4, and that comment moves
there.

Replace the layout branch:

```tsx
      {useGuideSplitLayout ? (
        <div className="explore-guide-canvas-grid">
          <div className="explore-guide-panel">{guideElement}</div>
          <div className="explore-canvas-panel">{mainContent}</div>
        </div>
      ) : (
        <>
          {guideElement}
          {mainContent}
        </>
      )}
```

with:

```tsx
      <div className="explore-reading-column">
        {guideLead}
        <div className="explore-figure">{mainContent}</div>
        {guideCaveats}
      </div>
```

`isDesktop` is still used to pick `KnowledgeCanvas` vs `MobileKnowledgeCanvas`, so the
`useMediaQuery` import stays.

- [ ] **Step 4: Replace the layout CSS**

In `packages/web/src/styles.css`, replace lines 2733-2764 — that span is exactly
`.explore-guide-canvas-grid`, `.explore-guide-panel`, `.explore-canvas-panel`,
`.explore-guide-panel .view-guide` and `.view-guide`, all five of which the split removes —
with:

```css
.explore-reading-column {
  display: grid;
  justify-items: center;
  gap: var(--space-4);
  margin: var(--space-4) auto;
  max-width: 72rem;
}

/* 正文保持 54rem 的行长，与拆分前 .view-guide 的宽度一致；图版可以更宽。 */
.view-guide-conclusion-block,
.view-guide-steps-block,
.view-guide-caveats {
  width: 100%;
  max-width: 54rem;
}

.explore-figure {
  width: 100%;
}

/* 双栏布局原本保证「点步骤 → 看到高亮节点」同屏。改成单栏阅读顺序后，由图版
   吸附在视口底部保住同一件事：读四步走时图版始终占着下半屏，点任意一步都能
   立刻看到高亮。窄屏不吸附——视口太矮，吸附会把正文挤没。

   样张 F 里图版是折叠的，因为那里矩阵才是主证据。现有 10 个视图没有一个有
   矩阵，画布就是唯一图版，折叠等于整页只剩文字。矩阵（P3）落地后在这里加
   分支：有矩阵的视图走折叠，其余保持常显。 */
@media (min-width: 64rem) {
  .explore-figure {
    position: sticky;
    bottom: var(--space-4);
  }

  /* 画布默认 clamp(28rem, 75vh, 48rem)，吸附时会盖住整屏；压到 46vh 才留得下
     上半屏的步骤。这里改画布自身高度而不是给外层加 max-height + overflow：
     后者会把 75vh 的画布塞进 46vh 的滚动框，高亮节点反而滚出可视区。 */
  .explore-figure .knowledge-canvas-flow {
    height: 46vh;
  }
}
```

- [ ] **Step 5: Run the tests**

```fish
npx vitest run packages/web/src/pages/ExplorePage.test.tsx
```

Expected: PASS

```fish
npm run typecheck
```

Expected: PASS

```fish
npm test
```

Expected: PASS

- [ ] **Step 6: Commit**

```fish
git add packages/web/src/pages/ExplorePage.tsx packages/web/src/pages/ExplorePage.test.tsx packages/web/src/styles.css
git commit -m "refactor(web): put the explore view page in guided reading order

结论 → 四步走 → 图版 → 适用条件/局限，四步走默认展开。推理是这一页的
主体，藏在折叠里等于把它当脚注。

双栏布局原本保证「点步骤 → 看到高亮节点」同屏；改成单栏后由图版吸附在
视口底部保住同一件事，并把画布高度从 75vh 压到 46vh 以腾出上半屏。
窄屏不吸附，视口太矮。"
```

---

### Task 3: Update the spec, the acceptance note and both gates

Task 2 changed behaviour that four documents encode. They change together, in one commit, so
the override is reviewable as a single decision.

**Files:**
- Modify: `docs/product/product-spec.md` (two clauses)
- Modify: `docs/acceptance/2026-08-06-gate-5.md`
- Modify: `packages/web/e2e/gate-5-published-reasoning.spec.ts`
- Modify: `packages/web/e2e/gate-7-generic-curation.spec.ts`

- [ ] **Step 1: Update §6.4 P1-A 固定合同 (`product-spec.md:1565`)**

Replace:

```
- 桌面端和移动端共用同一份运行时导读。页面默认显示 `summary` 和 `conclusion`，
  “如何理解这张图”展开后显示步骤、条件和限制；
```

with:

```
- 桌面端和移动端共用同一份运行时导读。页面按论证顺序排布：`conclusion` 在前，
  `steps` 默认展开，其后是当前视图的图版，最后是 `conditions` 和 `limitations`。
  `summary` 作为 `conclusion` 的次级说明同屏显示，不再单独占一层；
- 桌面端图版吸附在视口底部并压到约半屏高，保证选中任一导读步骤时其高亮节点
  仍在屏内；窄屏不吸附，改为常规文档流；
```

Leave the next bullet (选中导读步骤时仅高亮其声明的 `nodeIds` 和 `edgeIds`) unchanged — this
plan does not touch that behaviour.

- [ ] **Step 2: Update the P1-A scope bullet (`product-spec.md:5143`)**

Replace:

```
- UI 使用折叠的“如何理解这张图”区域，桌面和移动共用同一运行时数据；
```

with:

```
- UI 按论证顺序展开导读（结论 → 步骤 → 图版 → 条件与限制），桌面和移动共用同一运行时数据；
```

- [ ] **Step 3: Update the acceptance journey (`docs/acceptance/2026-08-06-gate-5.md:43`)**

Replace step 2:

```
2. 核对正式 summary 并展开“如何理解这张图”；
```

with:

```
2. 核对正式 summary，四步走默认已展开；
```

- [ ] **Step 4: Update gate-5**

In `packages/web/e2e/gate-5-published-reasoning.spec.ts`, delete line 16:

```ts
  await page.getByRole("button", { name: "如何理解这张图" }).click();
```

and add, directly after line 14:

```ts
  // 四步走默认展开，不再需要先点开折叠。
  await expect(page.locator(".view-guide-steps > li").first()).toBeVisible();
```

Everything else stays. Lines 17-21 — click a step, assert `aria-pressed`, assert **both**
highlighted `.canvas-node` elements are visible — are the acceptance test for the sticky
figure. Do not weaken them.

- [ ] **Step 5: Update gate-7**

In `packages/web/e2e/gate-7-generic-curation.spec.ts`, delete line 12:

```ts
  await page.getByRole("button", { name: /如何理解这张图|How to understand this view/ }).click();
```

Line 13's `.view-guide-summary` assertion stays and still passes — the summary was visible by
default before and still is.

- [ ] **Step 6: Run both gates**

```fish
npm run test:e2e --workspace @bkg/web -- gate-5-published-reasoning gate-7-generic-curation
```

Expected: PASS.

If `gate-5:20-21` fails, the sticky figure is not keeping the highlighted nodes on screen.
Tune `46vh` in the `.explore-figure .knowledge-canvas-flow` rule — **do not relax the
assertion**, it is the whole point of the sticky rule.

- [ ] **Step 7: Run the layout gates**

```fish
npm run test:e2e --workspace @bkg/web -- gate-3a gate-3b
```

Expected: PASS — no control changed size, but these are the gates that would catch it.

- [ ] **Step 8: Commit**

```fish
git add docs/product/product-spec.md docs/acceptance/2026-08-06-gate-5.md packages/web/e2e/gate-5-published-reasoning.spec.ts packages/web/e2e/gate-7-generic-curation.spec.ts
git commit -m "docs(spec): guided reading order replaces the collapsed guide default

§6.4 P1-A 原本规定页面默认只显示 summary 和 conclusion，步骤要点开
「如何理解这张图」才出现（另见 P1-A 范围条目「UI 使用折叠的…区域」）。
改为按论证顺序排布、步骤默认展开，并新增图版吸附条款，保证选中步骤时
高亮节点同屏。

gate-5 和 gate-7 相应删掉点击折叠按钮那一步。gate-5 点步骤后断言两个
高亮节点可见的两行保持不动——它们正是吸附是否有效的验收。"
```

---

### Task 4: Remove the retired disclosure strings and CSS

Kept separate so Task 1's and Task 2's diffs stayed reviewable.

**Files:**
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`, `.../en-US/common.json`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Confirm nothing references them**

```fish
grep -rn "viewGuide.expand\|viewGuide.collapse\|view-guide-disclosure\|view-guide-details" packages/ docs/
```

Expected: matches only in the two locale files and in `styles.css`. Any other hit — stop and
keep the key it needs.

- [ ] **Step 2: Delete the locale keys**

Remove `expand` and `collapse` from the `viewGuide` object in both locale files.

- [ ] **Step 3: Delete the dead CSS**

In `packages/web/src/styles.css`:

- Delete the `.view-guide-disclosure { padding: 0 var(--space-3); }` rule.
- Delete the `.view-guide-details { margin-top: var(--space-4); }` rule.
- In the shared rule that starts `.view-guide-disclosure,` remove **only that one selector
  line**, leaving `.view-guide-step-button, .view-guide-evidence button { min-height: var(--touch-target-min); … }`
  intact. That `min-height` is what keeps the step buttons passing the 44×44 gates.

- [ ] **Step 4: Run the suite**

```fish
npm test
```

Expected: PASS

```fish
npm run test:e2e --workspace @bkg/web -- gate-3a gate-3b gate-5-published-reasoning gate-7-generic-curation
```

Expected: PASS

- [ ] **Step 5: Commit**

```fish
git add packages/web/src/i18n/locales/zh-CN/common.json packages/web/src/i18n/locales/en-US/common.json packages/web/src/styles.css
git commit -m "chore(web): drop the retired guide disclosure string and styles"
```

---

## Self-review

**Verified against the code, not recalled:** the `ViewGuideEvidenceModel` field list, the
`renderAt(initialPath)` helper name, `decision-authority` being the fixture preset that carries
a guide, `i18nReady`'s export, `ExplorePage.tsx:28` being the sole `ViewGuide` importer, the
exact CSS span 2733-2764, `.knowledge-canvas-flow`'s `height: clamp(28rem, 75vh, 48rem)`, and
the exact text of both gates and both spec clauses.

**The riskiest step is the sticky height.** The canvas is already 75vh tall, so a naive
`max-height` + `overflow` wrapper would nest a tall canvas in a short scrollbox and push
highlighted nodes out of view — which is why Task 2 Step 4 overrides the canvas height
instead. `46vh` is a chosen starting value, not a measured one; Task 3 Step 6 is the real
check.

**Known gaps, stated rather than hidden:**

- `MethodChainView` has no height constraint, so on a long chain the sticky figure will simply
  not pin (a sticky element taller than its scroll area behaves as static). Method-chain views
  are not covered by either gate, so this needs an eyeball at `/explore/opening-moves` before
  calling the work done.
- Mobile keeps the same expanded-by-default guide because it shares these components, and the
  sticky rule is desktop-only. Whether a phone should re-collapse the steps is **not decided
  here**; if it reads badly on a 390px viewport that is a follow-up, not a silent revert.
- Task 3 edits files the published Playwright config builds from. If a gate fails for a
  stale-build reason rather than a real one, check `packages/web/scripts/prepare-published-e2e.ts`.
- `docs/design/explore-samples/f-multibook-matrix.html` remains the visual reference. This plan
  implements F's **order and stickiness** only — it does not port F's type scale or spacing,
  which the site-wide type scale work already covers.
