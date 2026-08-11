# Explore Page Design System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Land the converged design system's token layer and apply it to the explore page, so the remaining pages have a foundation to migrate onto.

**Architecture:** Token additions go into `styles.css:root` first as a zero-visual-change commit, guarded by a contract test that reads the stylesheet. The compiler owns the deterministic six-colour cycle while the frontend consumes each Book's authoritative `colorToken`; a new `BookBadge` makes the stable book number the primary identity. The explore page's own surfaces (ViewPicker, ViewGuide, canvas legend) then adopt the type scale and the legend moves out of the canvas overlay. Every interactive control keeps `min-height: var(--touch-target-min)` because Playwright gates enforce it.

**Tech Stack:** React 19, react-i18next, Vitest + Testing Library + jsdom, Playwright, plain CSS custom properties.

---

## Scope

**In this plan (phase 1 — explore page):** token layer, book colour palette + cycling, number-primary book identity, type scale adoption on explore surfaces, legend relocation, canvas wheel behaviour.

**Deferred to separate plans** — these are features, not refactors, and each needs its own plan:

| Deferred | Why separate |
| --- | --- |
| ViewPicker → searchable index | New page + new IA. See `docs/design/explore-samples/d-explore-index.html` |
| Panorama aggregate layer (LOD) | New canvas rendering mode. See `e-canvas-at-scale.html` |
| Matrix representation | New component + needs a dimension source. See `f-multibook-matrix.html` |
| Other pages (overview / sources / skill / book map) | Migrate after phase 1 proves the token layer |
| `crossBookTheme` compiler entity | Parked by the user |

## Blast radius

Verified by tracing each touched file to its consumers — several tasks reach beyond
the explore page because they edit shared code.

| Task | Pages affected | Why |
| --- | --- | --- |
| 1 token layer | **none** | purely additive, no consumer |
| 2 book colours | 概览 · 书间关联 · 探索 · 单书地图 | Palette values feed `BookSummaryCard` (via `BookShelf` and `ConnectionCatalogPage`), `ThemeCoverage`, `CanvasNode`, `CanvasGroup`, `CanvasControls`. This task also reaches **outside the web package** — it changes `emit-dist-data.ts`, `product-spec.md`, and requires a data recompile (see below). |
| 3 BookBadge | 探索 · 单书地图 | only wired into `CanvasLegend` this phase |
| 4 legend | 探索 · 单书地图 | `BookKnowledgeCanvas` wraps `KnowledgeCanvas`; mobile has no legend so the mobile viewport is untouched |
| 5 wheel | 探索 · 单书地图 | same wrapper; mobile uses `MobileKnowledgeCanvas` and is untouched |
| 6 type scale | 探索 only | `ViewPicker` and `ViewGuide` render nowhere else |

**Not affected by any task:** 来源页 (`BookPicker` uses only `displayIndex` + `title`,
no colour) and the Collection Skill page.

**Task 2 needs a data recompile.** `colorToken` is baked into `dist/data/books/*.json`
(verified: `dist/data/books/advantage.json` contains `"colorToken":"book-1"`). Changing
`emit-dist-data.ts` alone leaves the frontend reading stale tokens, so the change would
appear to do nothing. Task 2 Step 6 runs the compiler before the visual check.

**Gate mapping:** `gate-3a-layout` guards the book map and the source browser;
`gate-3b-layout` guards the explore canvas. Tasks 4 and 5 change the book map, so both
gates must run — not just `gate-3b`.

## Constraints that shape every task

1. **44×44 touch targets are enforced by Playwright.** `packages/web/e2e/gate-3b-layout.spec.ts` asserts every navigation/view/focus/node control on the explore page has a bounding box ≥ 44×44, and `--touch-target-min` appears 37 times in `styles.css`. The design-system samples used ~26px controls and **would fail this gate**. Visual compactness must come from type size and padding, never from dropping `min-height: var(--touch-target-min)`.
2. **The frontend must not reassign book colours.** `styles.css:29` cites 规格 §7.3: `displayIndex` and `colorToken` come from Book data. The compiler therefore emits the repeating sequence `book-1`…`book-6`; React components render the supplied `colorToken` verbatim. This supports an unbounded number of books without enumerating arbitrary `book-N` CSS selectors or computing modulo in React.
3. **Both locales, always.** Every user-visible string needs `zh-CN` and `en-US` entries under `packages/web/src/i18n/locales/`.
4. **Task 1 must produce no visual change.** If a screenshot differs after Task 1, something was wired up that shouldn't have been.

## File structure

| File | Responsibility |
| --- | --- |
| `docs/product/product-spec.md` | Authoritative palette and compiler-owned six-colour cycling contract. |
| `packages/compiler/src/emit-dist-data.ts` | Assign stable `displayIndex` and deterministic repeating `colorToken` values. |
| `packages/compiler/src/emit-dist-data.test.ts` | Lock the colour cycle at the sixth/seventh-book boundary. |
| `packages/web/src/styles.css` | All visual tokens and rules. This plan adds a token block and edits the existing palette/Explore regions rather than restructuring. |
| `packages/web/src/design-tokens.test.ts` | **New.** Contract test reading `styles.css`, asserting the token set exists and the type scale is complete. Follows the existing file-reading test pattern of `vite-static-roots.test.ts`. |
| `packages/web/src/components/BookBadge.tsx` | **New.** Number-primary book identity chip. One responsibility: render `第 N 本` with the Book's supplied colour token. |
| `packages/web/src/components/BookBadge.test.tsx` | **New.** Visible identity, authoritative colour token, and accessible name. |
| `packages/web/src/components/ThemeCoverage.tsx` | Use each entry's authoritative `colorToken` instead of deriving a class from `displayIndex`. |
| `packages/web/src/components/ThemeCoverage.test.tsx` | Prove display index and colour token remain independent inputs. |
| `packages/web/src/pages/CollectionOverviewPage.tsx` | Pass Book colour tokens into theme-coverage entries. |
| `packages/web/src/explore/CanvasLegend.tsx` | Legend content; loses its floating position, gains `BookBadge`. |
| `packages/web/src/explore/CanvasLegend.test.tsx` | Test number-primary legend content independently from placement. |
| `packages/web/src/explore/KnowledgeCanvas.tsx` | Canvas props; wheel behaviour and legend placement. |
| `packages/web/src/explore/KnowledgeCanvas.test.tsx` | Lock Legend ownership and the exact React Flow interaction props. |
| `packages/web/e2e/gate-3b-layout.spec.ts` | Exercise ordinary wheel page scrolling and modifier-wheel canvas zoom in a browser. |
| `packages/web/src/i18n/locales/{zh-CN,en-US}/common.json` | New localized accessible names for the badge. |

---

### Task 1: Add the token layer

**Files:**
- Modify: `packages/web/src/styles.css:78` (end of the `:root` block, after `--font-sans`)
- Create: `packages/web/src/design-tokens.test.ts`

- [ ] **Step 1: Write the failing contract test**

Create `packages/web/src/design-tokens.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * styles.css 是唯一的令牌来源。这份契约测试防止两件已经发生过的事：
 * 字号没有令牌（散出 23 个字面量），以及近似色被起两个名字。
 */
const CSS = readFileSync(fileURLToPath(new URL("./styles.css", import.meta.url)), "utf8");

function tokenValue(name: string): string | null {
  const match = CSS.match(new RegExp(`^\\s*${name}:\\s*([^;]+);`, "m"));
  return match ? match[1]!.trim() : null;
}

describe("design tokens", () => {
  it("defines the full ten-step type scale", () => {
    const scale = [
      "--font-size-display",
      "--font-size-title",
      "--font-size-lede",
      "--font-size-subtitle",
      "--font-size-item",
      "--font-size-prose",
      "--font-size-ui",
      "--font-size-meta",
      "--font-size-micro",
      "--font-size-nano",
    ];
    for (const token of scale) {
      expect(tokenValue(token), `${token} 未定义`).not.toBeNull();
    }
  });

  it("defines an ink level darker than --text for headings", () => {
    expect(tokenValue("--text-strong")).toBe("#1b2620");
  });

  it("defines a sunk surface distinguishable from --canvas", () => {
    expect(tokenValue("--surface-sunk")).toBe("#eaf2e8");
  });

  it("keeps the touch target contract", () => {
    expect(tokenValue("--touch-target-min")).toBe("44px");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run packages/web/src/design-tokens.test.ts`
Expected: FAIL — `--font-size-display 未定义`

- [ ] **Step 3: Add the tokens**

In `packages/web/src/styles.css`, immediately after the `--font-sans: …;` declaration and before `color-scheme: light;`, insert:

```css
  /* ── 字阶：10 级，按角色而非数值命名 ─────────────────────────
     此前一个字号令牌都没有，是「缺少排版层级」的直接原因。
     新增字号前先确认现有 10 级都不合适。 */
  --font-size-display: clamp(28px, 3.6vw, 40px);
  --font-size-title: 24px;
  --font-size-lede: 21px;
  --font-size-subtitle: 20px;
  --font-size-item: 17px;
  --font-size-prose: 16px;
  --font-size-ui: 14px;
  --font-size-meta: 13px;
  --font-size-micro: 11.5px;
  --font-size-nano: 10px;

  --line-height-prose: 1.85;
  --line-height-ui: 1.6;

  /* CJK 上等宽字距别超过 .1em，再大会散开 */
  --tracking-label: 0.1em;

  /* 实测 on --canvas #f4faf3：--text 7.73:1、--text-muted 5.33:1，两级都达标，
     但最深只到 7.73 —— 标题与正文几乎同色，字号再大也压不出层级。补一级 14.74:1。 */
  --text-strong: #1b2620;

  /* --surface-soft (#f8fcf7) 与 --canvas 的对比只有 1.02:1，肉眼不可辨，
     绑不住吸附工具条这类需要边界的区域。补一层 1.08:1 的。 */
  --surface-sunk: #eaf2e8;
  --surface-sunk-strong: #e2ece0;

  /* 现有 --space-3 是 16px，中间没有 12px 这一级；补 12px 会让既有引用错位，
     所以只在末尾加两级。 */
  --space-7: 64px;
  --space-8: 96px;
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run packages/web/src/design-tokens.test.ts`
Expected: PASS, 4 tests

- [ ] **Step 5: Verify nothing rendered changed**

Run: `npm test`
Expected: PASS — the full suite, unchanged. No rule consumes the new tokens yet, so no component test can shift.

- [ ] **Step 6: Commit**

```fish
git add packages/web/src/styles.css packages/web/src/design-tokens.test.ts
git commit -m "feat(web): add the design system token layer

纯新增：10 级字阶、一级更深的油墨、一层可辨识的下沉色、两级间距。
没有消费者，渲染结果不变。design-tokens.test.ts 锁住契约，防止字号
再次散成字面量。"
```

---

### Task 2: Retune book colours and make the data layer cycle past six

**Files:**
- Modify: `docs/product/product-spec.md` (the book palette table and Book identity contract)
- Modify: `packages/compiler/src/emit-dist-data.ts:277-295`
- Modify: `packages/compiler/src/emit-dist-data.test.ts`
- Modify: `packages/web/src/styles.css:30-47`
- Modify: `packages/web/src/design-tokens.test.ts`
- Modify: `packages/web/src/components/ThemeCoverage.tsx`
- Modify: `packages/web/src/components/ThemeCoverage.test.tsx` (main 已创建，含 3 个用例)
- Modify: `packages/web/src/pages/CollectionOverviewPage.tsx:69-82`

- [ ] **Step 1: Write the failing compiler and component tests**

Add `bookColorToken` to the existing import from `./emit-dist-data.js`, then append to
`packages/compiler/src/emit-dist-data.test.ts`:

```ts
it("cycles the authoritative colour token after the sixth book", () => {
  expect([1, 2, 3, 4, 5, 6, 7, 8, 12, 13].map(bookColorToken)).toEqual([
    "book-1", "book-2", "book-3", "book-4", "book-5", "book-6",
    "book-1", "book-2", "book-6", "book-1",
  ]);
});
```

**Append** a new `describe` block to `packages/web/src/components/ThemeCoverage.test.tsx`.
Do not recreate the file — main added it with three existing cases and a local `entry()`
helper. Note the component requires `bookKeys`, `ThemeCoverageEntry` requires `summary`,
and the existing `entry()` helper does not yet carry `colorToken`, so this case builds its
own fixture:

```tsx
describe("ThemeCoverage colour identity", () => {
  it("uses the Book colour token rather than deriving it from displayIndex", () => {
    const groups: ThemeCoverageGroup[] = [
      {
        title: "共同主题",
        entries: [
          { bookKey: "seventh", displayIndex: 7, colorToken: "book-1", nodeCount: 2, summary: "说明。补充说明。" },
        ],
      },
    ];
    const { container } = render(
      <MemoryRouter>
        <ThemeCoverage groups={groups} bookKeys={["seventh"]} />
      </MemoryRouter>,
    );
    // 第 7 本循环回第 1 本的色：类名必须来自 colorToken，而不是 displayIndex。
    expect(container.querySelector(".theme-coverage-book--book-1")).not.toBeNull();
    expect(container.querySelector(".theme-coverage-book--book-7")).toBeNull();
  });
});
```

`render`, `MemoryRouter`, `describe`, `expect`, `it`, `ThemeCoverage` and
`ThemeCoverageGroup` are already imported at the top of that file.

Append to `packages/web/src/design-tokens.test.ts`:

```ts
describe("book colours", () => {
  it("keeps six base colours with the retuned values", () => {
    expect(tokenValue("--book-1")).toBe("#9a5d18");
    expect(tokenValue("--book-6")).toBe("#5f4a86");
  });

  it("keeps exactly the six compiler-emitted base tokens", () => {
    for (let index = 1; index <= 6; index += 1) {
      expect(tokenValue(`--book-${index}`)).not.toBeNull();
    }
    expect(tokenValue("--book-7")).toBeNull();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run packages/compiler/src/emit-dist-data.test.ts packages/web/src/components/ThemeCoverage.test.tsx packages/web/src/design-tokens.test.ts`
Expected: FAIL because `bookColorToken` is not exported, `ThemeCoverageEntry` has no
`colorToken`, and the palette still contains the old values.

- [ ] **Step 3: Move the colour cycle into the compiler**

In `packages/compiler/src/emit-dist-data.ts`, add this helper immediately before
`buildDistData` and use it when building each Book:

```ts
const BOOK_COLOUR_COUNT = 6;

export function bookColorToken(displayIndex: number): `book-${number}` {
  return `book-${((displayIndex - 1) % BOOK_COLOUR_COUNT) + 1}` as const;
}
```

```ts
const displayIndex = index + 1;
const colorToken = bookColorToken(displayIndex);
```

Return the local `displayIndex` variable instead of recalculating `index + 1`. The compiler
now remains the sole owner of the mapping, and book 7 can safely reuse `book-1` without any
frontend modulo or arbitrary selector ceiling.

- [ ] **Step 4: Make ThemeCoverage consume the Book token**

Add the field to `ThemeCoverageEntry` and render it verbatim:

```ts
export type ThemeCoverageEntry = {
  readonly bookKey: string;
  readonly displayIndex: number;
  readonly colorToken: string;
  readonly nodeCount: number;
};
```

```tsx
<span className={`theme-coverage-book theme-coverage-book--${entry.colorToken}`}>
```

In `CollectionOverviewPage.tsx`, construct the entry with the Book's token:

```ts
const entry: ThemeCoverageEntry = {
  bookKey: book.key,
  displayIndex: book.displayIndex,
  colorToken: book.colorToken,
  nodeCount: theme.nodeCount,
};
```

- [ ] **Step 5: Retune the six CSS values and synchronize the product spec**

Replace the six `--book-N` / `--book-N-text` / `--book-N-soft` triples in `styles.css`
with the following values. Do not add `book-7` selectors: compiled Book data cycles through
these six authoritative tokens.

```css
  /* 等明度、按色相区分；数字仍是主身份，颜色只作辅助。 */
  --book-1: #9a5d18;  --book-1-text: #7d4b13;  --book-1-soft: #f7efe4;
  --book-2: #2f6b4a;  --book-2-text: #25563b;  --book-2-soft: #e7f1ea;
  --book-3: #2f6288;  --book-3-text: #264f6d;  --book-3-soft: #e7eff5;
  --book-4: #a8453f;  --book-4-text: #873732;  --book-4-soft: #f8eae9;
  --book-5: #1c6f6c;  --book-5-text: #165957;  --book-5-soft: #e5f1f0;
  --book-6: #5f4a86;  --book-6-text: #4c3b6b;  --book-6-soft: #eeeaf4;
```

Update the six rows in `docs/product/product-spec.md` to these base/soft values and add
after the table:

```md
Compiler 按 `displayIndex` 确定 `colorToken`：第 1–6 本依次使用 `book-1`–`book-6`，
第 7 本起按六色循环复用。`displayIndex` 不循环，始终是 Collection 内稳定的书籍主标识；
前端必须消费 Book 数据中的 `colorToken`，不得根据 `displayIndex` 重新计算颜色。
```

- [ ] **Step 6: Run focused and full regression tests**

Run: `npx vitest run packages/compiler/src/emit-dist-data.test.ts packages/web/src/components/ThemeCoverage.test.tsx packages/web/src/design-tokens.test.ts`
Expected: PASS; `design-tokens.test.ts` reports 6 tests.

Run: `npm test`
Expected: PASS.

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 7: Recompile the published data**

`colorToken` is baked into `dist/data/books/*.json`, so the compiler change does not
reach the browser until the data is regenerated.

Run: `npm run compile`
Expected: succeeds; `grep -o '"colorToken":"[^"]*"' dist/data/books/*.json` shows only
`book-1`…`book-6` values.

- [ ] **Step 8: Verify the shared-page palette by eye**

Run: `npm run dev --workspace @bkg/web`
Open the Collection overview, connections, Explore canvas, and a single-book map. Expected:
the six hues have comparable visual weight; book number remains the primary identity; labels,
nodes, groups, focus options, and theme coverage all use the same Book-supplied colour.

- [ ] **Step 9: Commit**

```fish
git add docs/product/product-spec.md packages/compiler/src/emit-dist-data.ts \
        packages/compiler/src/emit-dist-data.test.ts packages/web/src/styles.css \
        packages/web/src/design-tokens.test.ts packages/web/src/components/ThemeCoverage.tsx \
        packages/web/src/components/ThemeCoverage.test.tsx packages/web/src/pages/CollectionOverviewPage.tsx
git commit -m "fix: make book colour cycling a data-layer contract

The compiler now cycles the six authoritative colour tokens while displayIndex remains
unbounded and stable. Web components consume colorToken verbatim, and the retuned palette
is synchronized with the product specification."
```

---

### Task 3: Make the book number the primary identity

**Files:**
- Create: `packages/web/src/components/BookBadge.tsx`
- Create: `packages/web/src/components/BookBadge.test.tsx`
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`

- [ ] **Step 1: Add the locale strings**

In `zh-CN/common.json`, add under the existing top-level object:

```json
  "bookBadge": {
    "label": "第 {{index}} 本",
    "labelWithTitle": "第 {{index}} 本 · {{title}}"
  }
```

In `en-US/common.json`:

```json
  "bookBadge": {
    "label": "Book {{index}}",
    "labelWithTitle": "Book {{index}} · {{title}}"
  }
```

- [ ] **Step 2: Write the failing test**

Create `packages/web/src/components/BookBadge.test.tsx`:

```tsx
import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { i18nReady } from "../i18n/index.js";
import { BookBadge } from "./BookBadge.js";

beforeAll(async () => {
  await i18nReady;
});

describe("BookBadge", () => {
  it("shows the display index as the visible identity", () => {
    render(<BookBadge displayIndex={7} colorToken="book-1" title="决断力" />);
    expect(screen.getByText("7")).toBeInTheDocument();
  });

  it("carries book and title in the accessible name", () => {
    render(<BookBadge displayIndex={2} colorToken="book-2" title="影响力" />);
    expect(screen.getByLabelText("第 2 本 · 影响力")).toBeInTheDocument();
  });

  it("uses the authoritative colour token supplied by Book data", () => {
    const { container } = render(<BookBadge displayIndex={7} colorToken="book-1" title="决断力" />);
    expect(container.querySelector(".book-badge--book-1")).not.toBeNull();
    expect(container.querySelector(".book-badge--book-7")).toBeNull();
  });

  it("omits the title from the accessible name when there is none", () => {
    render(<BookBadge displayIndex={3} colorToken="book-3" title={null} />);
    expect(screen.getByLabelText("第 3 本")).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx vitest run packages/web/src/components/BookBadge.test.tsx`
Expected: FAIL — cannot resolve `./BookBadge.js`

- [ ] **Step 4: Implement the component**

Create `packages/web/src/components/BookBadge.tsx`:

```tsx
import { useTranslation } from "react-i18next";

export type BookBadgeProps = {
  readonly displayIndex: number;
  readonly colorToken: string;
  readonly title: string | null;
};

/**
 * 书籍身份的主标识是数字，颜色是辅助。调色板只有 6 个，Compiler 会循环复用，
 * 组件只消费 Book.colorToken（规格 §5.1：颜色不承担唯一语义）。
 */
export function BookBadge({ displayIndex, colorToken, title }: BookBadgeProps) {
  const { t } = useTranslation();
  const label =
    title === null
      ? t("common:bookBadge.label", { index: displayIndex })
      : t("common:bookBadge.labelWithTitle", { index: displayIndex, title });
  return (
    <span className={`book-badge book-badge--${colorToken}`} aria-label={label} role="img">
      <span aria-hidden="true">{displayIndex}</span>
    </span>
  );
}
```

- [ ] **Step 5: Add the styles**

Append to `packages/web/src/styles.css`:

```css
/* 数字徽章：书籍身份的主标识。色条只是辅助，色彩身份来自 Book.colorToken。 */
.book-badge {
  display: inline-grid;
  place-items: center;
  width: 20px;
  height: 20px;
  flex: none;
  font-family: var(--font-sans);
  font-size: var(--font-size-nano);
  font-weight: 600;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border-strong);
  border-bottom-width: 3px;
}
.book-badge--book-1 { border-bottom-color: var(--book-1); }
.book-badge--book-2 { border-bottom-color: var(--book-2); }
.book-badge--book-3 { border-bottom-color: var(--book-3); }
.book-badge--book-4 { border-bottom-color: var(--book-4); }
.book-badge--book-5 { border-bottom-color: var(--book-5); }
.book-badge--book-6 { border-bottom-color: var(--book-6); }
```

Note: the badge is non-interactive (`role="img"`), so the 44px touch-target contract does not apply. Never wrap it in a bare clickable element without giving that element `min-height: var(--touch-target-min)`.

- [ ] **Step 6: Run the tests**

Run: `npx vitest run packages/web/src/components/BookBadge.test.tsx`
Expected: PASS, 4 tests

- [ ] **Step 7: Commit**

```fish
git add packages/web/src/components/BookBadge.tsx packages/web/src/components/BookBadge.test.tsx \
        packages/web/src/styles.css packages/web/src/i18n/locales/zh-CN/common.json \
        packages/web/src/i18n/locales/en-US/common.json
git commit -m "feat(web): add BookBadge with number-primary book identity

调色板只有 6 个色、第 7 本起循环，所以颜色不能单独承担身份。数字是
可见的主标识，色条降为辅助，无障碍名同时带上书号与书名。"
```

---

### Task 4: Move the legend out of the canvas overlay

**Files:**
- Modify: `packages/web/src/explore/CanvasLegend.tsx`
- Modify: `packages/web/src/explore/CanvasLegend.test.tsx` (create if absent)
- Modify: `packages/web/src/explore/KnowledgeCanvas.tsx`
- Modify: `packages/web/src/explore/KnowledgeCanvas.test.tsx`
- Modify: `packages/web/src/styles.css` (the complete `.canvas-legend-float` region)

- [ ] **Step 1: Write the failing test**

Create or extend `packages/web/src/explore/CanvasLegend.test.tsx`:

```tsx
import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { i18nReady } from "../i18n/index.js";
import { CanvasLegend } from "./CanvasLegend.js";

beforeAll(async () => {
  await i18nReady;
});

const BOOKS = [
  { bookKey: "advantage", displayIndex: 1, title: "优势谈判", colorToken: "book-1" },
  { bookKey: "harvard", displayIndex: 2, title: "哈佛商学院谈判课", colorToken: "book-2" },
];

describe("CanvasLegend", () => {
  it("identifies each book by its number badge", () => {
    render(<CanvasLegend books={BOOKS} />);
    expect(screen.getByLabelText("第 1 本 · 优势谈判")).toBeInTheDocument();
    expect(screen.getByLabelText("第 2 本 · 哈佛商学院谈判课")).toBeInTheDocument();
  });

});
```

Append this integration test to the existing `KnowledgeCanvas.test.tsx`, using its real
`renderCanvas()` helper:

```tsx
it("renders the legend caption after, not inside, the canvas frame", () => {
  const { container } = renderCanvas();
  const flow = container.querySelector(".knowledge-canvas-flow");
  const caption = container.querySelector(".canvas-legend-caption");
  expect(flow).not.toBeNull();
  expect(caption).not.toBeNull();
  expect(flow).not.toContainElement(caption);
  expect(flow?.nextElementSibling).toBe(caption);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run packages/web/src/explore/CanvasLegend.test.tsx packages/web/src/explore/KnowledgeCanvas.test.tsx`
Expected: FAIL — the caption is absent because `.canvas-legend-float` is still nested in
`.knowledge-canvas-flow`.

- [ ] **Step 3: Update the component**

In `packages/web/src/explore/CanvasLegend.tsx`, import `BookBadge` and replace the book
list item's colour-swatch markup. Keep `<details className="canvas-legend" open>` unchanged;
that class owns the disclosure semantics and its existing base styles.

```tsx
import { BookBadge } from "../components/BookBadge.js";
```

```tsx
<li key={book.bookKey} className="canvas-legend-book">
  <BookBadge displayIndex={book.displayIndex} colorToken={book.colorToken} title={book.title} />
  <span className="canvas-legend-book-title">{book.title}</span>
</li>
```

- [ ] **Step 4: Replace the floating styles with caption styles**

In `packages/web/src/styles.css`, delete the **entire** floating override region from
`.canvas-legend-float {` through `.canvas-legend-float summary:hover { ... }`, including
all descendant rules. Replace that region with:

```css
/* 图例排在图注位置，不再浮在画布上：低频信息不该占高价值的画布空间，
   而且浮层在全景视图下正好盖住右侧两列节点。 */
.canvas-legend-caption {
  margin-top: var(--space-3);
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
  color: var(--text-muted);
}

.canvas-legend-caption .canvas-legend {
  margin: 0;
  font-size: var(--font-size-micro);
}
```

- [ ] **Step 5: Move the render site below the canvas**

In `packages/web/src/explore/KnowledgeCanvas.tsx`, remove the `.canvas-legend-float`
wrapper from inside `.knowledge-canvas-flow`. Immediately after the closing tag of
`.knowledge-canvas-flow`, render:

```tsx
<div className="canvas-legend-caption">
  <CanvasLegend books={canvasBooks} />
</div>
```

This exact sibling relationship is the integration contract asserted in Step 1.

- [ ] **Step 6: Run the tests**

Run: `npx vitest run packages/web/src/explore/`
Expected: PASS

Run: `npm test`
Expected: PASS

- [ ] **Step 7: Verify both gates**

`BookKnowledgeCanvas` is a thin wrapper around `KnowledgeCanvas`, so the single-book
map renders this legend too. That page is guarded by `gate-3a`, not `gate-3b`.

Run: `npm run test:e2e --workspace @bkg/web -- gate-3a-layout gate-3b-layout`
Expected: PASS — no horizontal overflow, touch targets still ≥ 44×44, on both the
explore page and the book map.

- [ ] **Step 8: Commit**

```fish
git add packages/web/src/explore/CanvasLegend.tsx packages/web/src/explore/CanvasLegend.test.tsx \
        packages/web/src/explore/KnowledgeCanvas.tsx packages/web/src/explore/KnowledgeCanvas.test.tsx \
        packages/web/src/styles.css
git commit -m "fix(web): move the canvas legend from overlay to caption

.canvas-legend-float 固定在画布右上角，全景视图下正好盖住右侧两列节点。
图例是低频信息，改排到图注位置，并用 BookBadge 让书籍身份靠数字而非颜色。"
```

---

### Task 5: Stop the canvas from swallowing page scroll

**Files:**
- Modify: `packages/web/src/explore/KnowledgeCanvas.tsx` (the `<ReactFlow>` props; locate with `rg -n "zoomOnScroll"`)
- Modify: `packages/web/src/explore/KnowledgeCanvas.test.tsx`
- Modify: `packages/web/e2e/gate-3b-layout.spec.ts`

- [ ] **Step 1: Write the failing test**

Extend the existing hoisted React Flow mock state in
`packages/web/src/explore/KnowledgeCanvas.test.tsx`:

```tsx
const { fitViewMock, reactFlowPropsMock } = vi.hoisted(() => ({
  fitViewMock: vi.fn(),
  reactFlowPropsMock: vi.fn(),
}));
```

Inside the mocked `ReactFlow` component, call `reactFlowPropsMock(props)` before returning.
Clear it in `beforeEach`, then add:

```tsx
it("lets an ordinary wheel scroll the page and reserves canvas zoom for a modifier", () => {
  renderCanvas();
  expect(reactFlowPropsMock).toHaveBeenCalled();
  const props = reactFlowPropsMock.mock.lastCall?.[0];
  expect(props).toMatchObject({
    panOnScroll: false,
    zoomOnScroll: false,
    preventScrolling: false,
    zoomActivationKeyCode: ["Meta", "Control"],
  });
});
```

Also add a real browser regression inside the desktop-only branch of
`packages/web/e2e/gate-3b-layout.spec.ts`:

```ts
test("wheel scrolls the page while Control-wheel zooms the canvas", async ({ page }) => {
  await registerE2RuntimeFixtures(page);
  await page.goto(CANVAS_PATH);
  const pane = page.locator(".react-flow__pane");
  await expect(pane).toBeVisible();
  await pane.hover();

  const pageScrollBefore = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(pageScrollBefore);

  await pane.hover();
  const viewport = page.locator(".react-flow__viewport");
  const transformBefore = await viewport.getAttribute("style");
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -200);
  await page.keyboard.up("Control");
  await expect.poll(() => viewport.getAttribute("style")).not.toBe(transformBefore);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run packages/web/src/explore/KnowledgeCanvas.test.tsx`
Expected: FAIL — the captured props still have `panOnScroll` and `zoomOnScroll` enabled.

Run: `npm run test:e2e --workspace @bkg/web -- gate-3b-layout`
Expected: FAIL — ordinary wheel input over the pane does not increase `window.scrollY`.

- [ ] **Step 3: Change the props**

In `packages/web/src/explore/KnowledgeCanvas.tsx`, on the `<ReactFlow>` element replace:

```tsx
          panOnScroll
          zoomOnScroll
```

with:

```tsx
          panOnScroll={false}
          zoomOnScroll={false}
          preventScrolling={false}
          zoomActivationKeyCode={["Meta", "Control"]}
```

`preventScrolling={false}` is required because React Flow defaults it to `true`; merely
disabling `zoomOnScroll` does not release ordinary wheel events to the page. Supporting both
modifier names avoids hard-coding macOS-only `Meta` behaviour.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run packages/web/src/explore/KnowledgeCanvas.test.tsx`
Expected: PASS

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Verify both gates**

This prop change reaches the single-book map as well, via `BookKnowledgeCanvas`.

Run: `npm run test:e2e --workspace @bkg/web -- gate-3a-layout gate-3b-layout`
Expected: PASS, including the real wheel/page-scroll and modifier-zoom assertions.

- [ ] **Step 6: Verify by hand on both pages**

Run: `npm run dev --workspace @bkg/web`
Open `/collections/<routeKey>/explore/knowledge-canvas?preset=full-graph` **and**
`/collections/<routeKey>/books/<bookKey>`.
Expected: on both, the wheel scrolls the page; holding ⌘ (or Ctrl) zooms the canvas.

- [ ] **Step 7: Commit**

```fish
git add packages/web/src/explore/KnowledgeCanvas.tsx packages/web/src/explore/KnowledgeCanvas.test.tsx \
        packages/web/e2e/gate-3b-layout.spec.ts
git commit -m "fix(web): require a modifier key to zoom the knowledge canvas

panOnScroll 与 zoomOnScroll 同时开着，鼠标在画布上滚动永远不翻页，也没有
任何提示，而探索页本身很长。改成 Ctrl/⌘ + 滚轮才缩放。"
```

---

### Task 6: Apply the type scale to the explore page surfaces

**Files:**
- Modify: `packages/web/src/styles.css` (the `.view-picker*` region at 275–430, and the `.view-guide*` region)
- Modify: `packages/web/src/design-tokens.test.ts`

- [ ] **Step 1: Write the failing test**

Append to `packages/web/src/design-tokens.test.ts`:

```ts
describe("explore page adopts the scale", () => {
  function rulesForSelectorPrefix(prefix: string): string {
    const rules = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((match) => match[1]!.split(",").some((selector) => selector.trim().startsWith(prefix)))
      .map((match) => match[0]);
    expect(rules, `${prefix} 规则不存在`).not.toHaveLength(0);
    return rules.join("\n");
  }

  const VIEW_PICKER_REGION = rulesForSelectorPrefix(".view-picker");
  const VIEW_GUIDE_REGION = rulesForSelectorPrefix(".view-guide");
  const EXPLORE_REGIONS = `${VIEW_PICKER_REGION}\n${VIEW_GUIDE_REGION}`;

  it("uses no literal font sizes in explore page rules", () => {
    const literals = EXPLORE_REGIONS.match(/font-size:\s*[\d.]+(px|rem)/g) ?? [];
    expect(literals, `仍有字面量字号：${literals.join(", ")}`).toHaveLength(0);
  });

  it("keeps the touch-target floor on explore controls", () => {
    expect(VIEW_PICKER_REGION).toMatch(/min-height:\s*var\(--touch-target-min\)/);
    expect(VIEW_GUIDE_REGION).toMatch(/min-height:\s*var\(--touch-target-min\)/);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run packages/web/src/design-tokens.test.ts`
Expected: FAIL — lists the literal font sizes still present

- [ ] **Step 3: Replace literals with scale tokens**

In the `.view-picker*` and `.view-guide*` regions, map every `font-size` literal onto the scale. Use this mapping — do not invent new sizes:

| Role | Token |
| --- | --- |
| View card title | `var(--font-size-item)` |
| View card preview / category label | `var(--font-size-meta)` |
| Recent chip, counts, eyebrow | `var(--font-size-micro)` |
| Guide step body | `var(--font-size-prose)` with `line-height: var(--line-height-prose)` |
| Guide heading | `var(--font-size-title)` |

Give guide and section headings `color: var(--text-strong)` — that is the level that was missing, and without it a larger font alone will not read as a heading.

**Do not remove any `min-height: var(--touch-target-min)`.** `.view-picker-overview` (line ~290) and `.view-picker-category summary` (line ~316) both carry it and both are asserted by `gate-3b-layout.spec.ts`.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run packages/web/src/design-tokens.test.ts`
Expected: PASS, 8 tests

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Verify both layout gates**

Run: `npm run test:e2e --workspace @bkg/web -- gate-3a-layout gate-3b-layout`
Expected: PASS. If a touch-target assertion fails, a `min-height` was dropped in Step 3 — restore it rather than relaxing the test.

- [ ] **Step 6: Verify the hierarchy by eye**

Run: `npm run dev --workspace @bkg/web`
Open the explore page. Expected: view card titles, previews and metadata read as three distinct levels; the guide heading is visibly darker than its body text.

- [ ] **Step 7: Commit**

```fish
git add packages/web/src/styles.css packages/web/src/design-tokens.test.ts
git commit -m "refactor(web): put explore page surfaces on the type scale

ViewPicker 与 ViewGuide 的字号改用 --font-size-*，标题改用 --text-strong。
此前标题、描述、元数据几乎同字重同字号，只靠位置区分。
契约测试禁止这两个区域再出现字面量字号；44px 触控下限保持不变。"
```

---

## Self-review

**Spec coverage.** Checklist item 0 → Task 1. Item 1 → Tasks 2 and 3. Item 2 → Task 6. Item 3 → Task 4. Item 4 → Task 5. Items 5, 6, 7, 8 are listed as deferred with reasons above.

**Known follow-ups, stated rather than hidden:**

- The design system's `.ds-filter` and the samples' compact controls conflict with the 44×44 gate. This plan keeps `--touch-target-min` everywhere and takes compactness from type size only. `docs/design/design-system.css` should be amended to say so — do that when the next plan touches it.
- `--book-N-text` and `--book-N-soft` values in Task 2 are derived from the retuned base colours. The automated contract locks the mapping; Task 2's shared-page visual pass checks labels, theme coverage, Canvas nodes/groups, focus options, and the legend on their real surfaces.
- Line numbers cited here are from the `explore-ui-samples` worktree snapshot reviewed on 2026-08-11. Grep before editing because earlier tasks in this same plan shift `styles.css`.
