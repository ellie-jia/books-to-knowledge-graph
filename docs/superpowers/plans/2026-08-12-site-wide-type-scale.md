# Site-Wide Type Scale Implementation Plan (Phase 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put every remaining page on the type scale that phase 1 introduced, so the product stops being half-migrated and `/collections` — the page the original review complained about — finally gets a readable hierarchy.

**Architecture:** One page per task. Each task converts that page's CSS region from literal `font-size` values to `--font-size-*` tokens, promotes its headings to `--text-strong`, and locks the region with a one-line assertion added to the contract test phase 1 created. A shared region-scanning helper lands in task 1 so tasks 2–7 are each a single assertion plus a CSS edit. Task 8 closes the door globally with an allowlist for the three kinds of `font-size` that legitimately are not typography.

**Tech Stack:** Plain CSS custom properties, Vitest (node environment for the contract test, jsdom for component tests), Playwright for the layout gates.

---

## Prerequisite

**Phase 1 Tasks 1, 4 and 6 must all be merged first.**

| Phase 1 task | Why this plan needs it |
| --- | --- |
| Task 1 (token layer) | Supplies `--font-size-*`, `--text-strong`, `--line-height-*`, and the `design-tokens.test.ts` this plan extends. |
| Task 4 (legend) | Rewrites the `.canvas-legend-float` block. Task 7 here converts `.canvas-legend-column h3`, which sits outside that block — running them out of order makes the two edits collide. |
| Task 6 (explore type scale) | Converts `.view-picker*` and `.view-guide*`. Task 8's global rule fails while those regions still hold literals. |

Phase 1 Tasks 2 (book colours), 3 (BookBadge) and 5 (wheel) are genuinely independent and
may land in any order relative to this plan.

## Scope

**In:** `/collections`, 概览, 书间关联, 来源, Collection Skill, 单书地图, and the shared
primitives those pages share (breadcrumb, node card, node details, relation list).

**Out:** the explore page's own surfaces — `.view-picker*` and `.view-guide*` (phase 1
Task 6), and the `.canvas-legend-float*` block specifically (phase 1 Task 4 replaces it
wholesale). Note the exclusion is `.canvas-legend-float*`, **not** all of `.canvas-legend*`:
`.canvas-legend-column h3` is a standalone rule outside that block and would otherwise fall
between the two plans. Task 7 picks it up. Also out: any information-architecture change. This plan
only changes typography. If a page's structure is wrong, that is a separate plan.

## This plan is NOT zero-visual-change

Phase 1 Task 1 was purely additive. This one is not — it deliberately changes text sizes.
Two effects to expect and accept:

- Metadata shrinks. `0.75rem` (12px) becomes `--font-size-micro` (11.5px); `0.9rem` (14.4px)
  becomes `--font-size-ui` (14px). Small, intentional.
- Headings darken. They move from `--text` (7.73:1) to `--text-strong` (14.74:1). This is
  the change that actually creates hierarchy — size alone never did, because heading and
  body were the same colour.

## The rem → token mapping

Every conversion in this plan uses this table. Do not invent new sizes; if a value seems to
need one, the answer is almost always the nearest step.

| Current | px @16 | Token | px |
| --- | --- | --- | --- |
| `0.7rem` | 11.2 | `--font-size-micro` | 11.5 |
| `0.75rem` | 12 | `--font-size-micro` | 11.5 |
| `0.78rem` | 12.5 | `--font-size-meta` | 13 |
| `0.8rem` | 12.8 | `--font-size-meta` | 13 |
| `0.8125rem` | 13 | `--font-size-meta` | 13 |
| `0.82rem` | 13.1 | `--font-size-meta` | 13 |
| `0.85rem` | 13.6 | `--font-size-ui` | 14 |
| `0.875rem` | 14 | `--font-size-ui` | 14 |
| `0.9rem` | 14.4 | `--font-size-ui` | 14 |
| `0.95rem` | 15.2 | `--font-size-prose` | 16 |
| `1rem` | 16 | `--font-size-prose` | 16 |
| `1.05rem` | 16.8 | `--font-size-item` | 17 |
| `1.25rem` | 20 | `--font-size-subtitle` | 20 |
| `0.8em` | 12.8 | `--font-size-meta` | 13 |
| `0.9em` | 14.4 | `--font-size-ui` | 14 |

**About the two `em` rows.** `em` is relative to the parent's computed size, so swapping it
for an absolute token only preserves the rendered size if the parent is at the 16px root.
Both `em` sites qualify — verified: `.method-chain-step` (the parent of the two
`.method-chain-*` rules) declares no `font-size`, and `.skill-unavailable-badge` sits in
`SkillDocument.tsx` under an equally unstyled parent. If a future `em` rule appears under a
resized parent, convert it deliberately rather than by this table.

## Three kinds of font-size that must NOT be migrated

Verified in the codebase. A naive "replace every literal" pass breaks all three.

| Selector | Why it stays |
| --- | --- |
| `.chapter-reader--font-small` / `-medium` / `-large` | **A user-facing setting, not typography.** `ChapterReader.tsx:20` holds `useState<"small" \| "medium" \| "large">` with localized labels. These three literals *are* the reading-size feature. Migrating them collapses the control. |
| `.book-shelf-arrow` (1.6rem), `.overlay-close` (1.5rem), `.canvas-viewport-controls button` (1.15rem) | Icon glyph sizes, not text. A type scale has no opinion about how big a `›` should be. **Only the button itself** — `.canvas-viewport-controls button::after` renders `content: attr(data-tooltip)`, which is localized text from `t("common:canvas.zoomIn")`. It is typography and Task 7 converts it. This is exactly why the allowlist must match selectors exactly rather than by substring. |
| `.canvas-edge-label text`, `.canvas-legend-label-sample` (0.7rem) | SVG text inside the canvas figure, sized against the canvas coordinate system rather than the page. |

Task 8 encodes exactly this list as an allowlist so the rule is enforced, not remembered.

## Blast radius

| Task | Page | Selectors converted |
| --- | --- | --- |
| 1 | `/collections` | `.collection-card-name`, `.collection-card-description`, `.collection-card-stats`, `.collection-card-books` |
| 2 | shared primitives | `.collection-breadcrumb ol`, `.node-summary`, `.node-provenance`, `.node-book-index`, `.ai-mark`, `.node-details-*`, `.relation-*`, `.app-language-notice`, `.book-full-title-tooltip` |
| 3 | 概览 | `.overview-section-*`, `.theme-coverage-*`, `.book-summary-*` |
| 4 | 书间关联 | `.connection-summary-card--compact` descendants |
| 5 | 来源 | `.chapter-reader-toolbar`, `.source-book-picker-*`, `.source-mobile-context*`, `.source-quote-disabled-reason` |
| 6 | Collection Skill | `.skill-action-primary`, `.skill-capability-card*`, `.skill-delivery-*`, `.skill-section-heading > span`, `.skill-source-*` |
| 7 | 单书地图 + MethodChain + 画布余量 | `.book-map-view-toggle-hint`, `.mobile-track-heading`, `.knowledge-canvas-node-count`, `.canvas-node-*`, `.canvas-group-title`, `.canvas-center-subject`, `.canvas-relation-*`, `.method-chain-*`, canvas viewport tooltip |
| 8 | all | none — adds the global guard |

Task 2 touches components that render on 探索 and 单书地图 as well, so its verification runs
both layout gates. Every other task is single-page.

## Constraints

1. **Never drop `min-height: var(--touch-target-min)`.** `gate-3a-layout` and `gate-3b-layout`
   assert ≥44×44 bounding boxes on controls across the book map, source browser and explore
   canvas. Shrinking a label is fine; shrinking its hit area is not.
2. **`--text-muted` is at its floor.** `#626963` is 5.33:1 on `--canvas`. Metadata may get
   smaller but must not get lighter.
3. **No structural edits.** If converting a rule tempts you to restructure the markup, stop
   and note it — that belongs to a later plan.

## File structure

| File | Responsibility |
| --- | --- |
| `packages/web/src/styles.css` | All rules. This plan edits one page region per task and adds nothing new. |
| `packages/web/src/design-tokens.test.ts` | Extended in task 1 with a region scanner; one assertion added per task after that. |

---

### Task 1: Region scanner + `/collections`

`/collections` is four selectors — a small proof of the pattern, and the page the original
review used as its example of "four kinds of information at the same weight".

**Files:**
- Modify: `packages/web/src/design-tokens.test.ts`
- Modify: `packages/web/src/styles.css` (the `.collection-card*` region)

- [ ] **Step 1: Add the region scanner and a failing assertion**

Append to `packages/web/src/design-tokens.test.ts`:

```ts
type CssRule = { readonly selector: string; readonly body: string };

/**
 * 三个都不能省：
 *  1. 先去注释——否则注释里的 font-size 会误报
 *  2. 逗号选择器拆成单个——否则白名单没法做精确匹配
 *  3. 单位要含 em——现有 CSS 里就有三处 0.8em/0.9em，只匹配 px|rem 会永远发现不了
 */
const LITERAL_FONT_SIZE = /font-size:\s*[\d.]+(?:px|rem|em)/g;

function cssRules(): CssRule[] {
  const withoutComments = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: CssRule[] = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(withoutComments)) !== null) {
    const body = match[2]!;
    for (const selector of match[1]!.split(",")) {
      const trimmed = selector.trim();
      if (trimmed !== "" && !trimmed.startsWith("@")) out.push({ selector: trimmed, body });
    }
  }
  return out;
}

/** 某一组选择器前缀下，还残留的字面量字号。 */
function literalFontSizes(prefixes: readonly string[]): string[] {
  return cssRules()
    .filter((rule) => prefixes.some((prefix) => rule.selector.includes(prefix)))
    .flatMap((rule) => rule.body.match(LITERAL_FONT_SIZE) ?? []);
}

/** 取某个精确选择器的 font-size 声明值。 */
function fontSizeOf(selector: string): string | null {
  const rule = cssRules().find((candidate) => candidate.selector === selector);
  return rule?.body.match(/font-size:\s*([^;]+);/)?.[1]?.trim() ?? null;
}

describe("collection list page uses the type scale", () => {
  it("has no literal font sizes", () => {
    const literals = literalFontSizes([".collection-card"]);
    expect(literals, `仍有字面量：${literals.join(", ")}`).toHaveLength(0);
  });

  it("gives the four card elements four distinct levels", () => {
    // 光断言"没有字面量"是不够的——四个元素全用同一个令牌也能通过。
    // 原始评审的第一条就是这四种信息分不出层级，所以这里断言具体令牌。
    expect(fontSizeOf(".collection-card-name")).toBe("var(--font-size-subtitle)");
    expect(fontSizeOf(".collection-card-description")).toBe("var(--font-size-ui)");
    expect(fontSizeOf(".collection-card-stats")).toBe("var(--font-size-meta)");
    expect(fontSizeOf(".collection-card-books")).toBe("var(--font-size-micro)");
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run packages/web/src/design-tokens.test.ts`
Expected: both tests FAIL — the first lists the literals, the second reports
`.collection-card-description` as `null` because it has no rule of its own yet.

- [ ] **Step 3: Convert the region**

Run `rg -n "collection-card" packages/web/src/styles.css` to locate the region. Two facts
about its current state matter:

- `.collection-card-stats` and `.collection-card-books` **share one rule** (`0.875rem`), so
  they must be split, not edited in place.
- `.collection-card-description` **has no rule at all** — it inherits. `CollectionCard.tsx`
  does render that class (line 41), so the rule has to be created.

Replace the existing `.collection-card-name` rule and the shared
`.collection-card-stats, .collection-card-books` rule with these four:

```css
.collection-card-name {
  font-size: var(--font-size-subtitle);   /* was 1.25rem */
  font-weight: 600;
  color: var(--text-strong);              /* 新增：标题此前与正文同色，字号再大也压不出层级 */
}

.collection-card-description {
  font-size: var(--font-size-ui);         /* 新建规则：此前没有，靠继承 */
  color: var(--text);
}

.collection-card-stats {
  font-size: var(--font-size-meta);       /* was 0.875rem，与 books 共用一条规则 */
  color: var(--text-muted);
}

.collection-card-books {
  font-size: var(--font-size-micro);      /* 同上；书名行是四级里最弱的一层 */
  color: var(--text-muted);
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run packages/web/src/design-tokens.test.ts`
Expected: PASS

Run: `npm test`
Expected: PASS — component tests query by role and text, not by size.

- [ ] **Step 5: Verify the hierarchy by eye**

Run: `npm run dev --workspace @bkg/web`
Open `/collections`.
Expected: title, description, stat line and book list read as four distinct levels;
the title is visibly darker than the description.

- [ ] **Step 6: Commit**

```fish
git add packages/web/src/styles.css packages/web/src/design-tokens.test.ts
git commit -m "refactor(web): put the collection list on the type scale

标题、描述、统计行、书名行此前字重字号几乎一样，只靠位置区分——这是最初
UI 评审的第一条。标题改用 --text-strong（14.74:1）：没有这一级，标题与正文
同色，字号再大也压不出层级。

同时给 design-tokens.test.ts 加了按选择器前缀扫描区域的助手，
后续每个页面只需追加一行断言。"
```

---

### Task 2: Shared primitives

These render on several pages, so they move once and every page benefits.

**Files:**
- Modify: `packages/web/src/design-tokens.test.ts`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Add the failing assertion**

Append to `packages/web/src/design-tokens.test.ts`:

```ts
describe("shared primitives use the type scale", () => {
  it("has no literal font sizes", () => {
    const literals = literalFontSizes([
      ".collection-breadcrumb",
      ".node-summary",
      ".node-provenance",
      ".node-book-index",
      ".ai-mark",
      ".node-details-",
      ".relation-",
      ".app-language-notice",
      ".book-full-title-tooltip",
    ]);
    expect(literals, `仍有字面量：${literals.join(", ")}`).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run packages/web/src/design-tokens.test.ts`
Expected: FAIL, listing roughly ten literals

- [ ] **Step 3: Convert each rule using the mapping table**

Apply the rem → token table. The full set in this region:

| Selector | From | To |
| --- | --- | --- |
| `.collection-breadcrumb ol` | `0.875rem` | `var(--font-size-ui)` |
| `.node-summary` | `0.875rem` | `var(--font-size-ui)` |
| `.node-provenance` | `0.75rem` | `var(--font-size-micro)` |
| `.node-book-index` | `0.75rem` | `var(--font-size-micro)` |
| `.ai-mark` | `0.75rem` | `var(--font-size-micro)` |
| `.node-details-meta` | `0.875rem` | `var(--font-size-ui)` |
| `.node-details-title-source`, `.node-details-summary-disclaimer` | `0.75rem` | `var(--font-size-micro)` |  ← 共用一条规则
| `.relation-explanation` | `0.875rem` | `var(--font-size-ui)` |
| `.relation-meta` | `0.75rem` | `var(--font-size-micro)` |
| `.relation-other-book` | `0.75rem` | `var(--font-size-micro)` |
| `.app-language-notice` | `0.875rem` | `var(--font-size-ui)` |
| `.book-full-title-tooltip` | `0.875rem` | `var(--font-size-ui)` |

Leave `.overlay-close` alone — it is an icon glyph, and task 8 allowlists it.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run packages/web/src/design-tokens.test.ts`
Expected: PASS

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Run both layout gates**

`NodeDetails` and the relation list render on 探索 and 单书地图, which are guarded by
different specs.

Run: `npm run test:e2e --workspace @bkg/web -- gate-3a-layout gate-3b-layout`
Expected: PASS

- [ ] **Step 6: Commit**

```fish
git add packages/web/src/styles.css packages/web/src/design-tokens.test.ts
git commit -m "refactor(web): put shared primitives on the type scale

面包屑、节点卡、节点详情、关系列表在多个页面共用，一次改完各页都受益。
图标字形（.overlay-close）不动——字阶对箭头该多大没有意见。"
```

---

### Task 3: Overview page

**Files:**
- Modify: `packages/web/src/design-tokens.test.ts`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Add the failing assertion**

```ts
describe("overview page uses the type scale", () => {
  it("has no literal font sizes outside the icon allowlist", () => {
    const literals = literalFontSizes([".overview-section", ".theme-coverage", ".book-summary"]);
    expect(literals, `仍有字面量：${literals.join(", ")}`).toHaveLength(0);
  });
});
```

Note `.book-shelf-arrow` is deliberately not in the prefix list — it is an icon.

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run packages/web/src/design-tokens.test.ts`
Expected: FAIL, listing six literals

- [ ] **Step 3: Convert**

| Selector | From | To |
| --- | --- | --- |
| `.overview-section-heading p` | `0.9rem` | `var(--font-size-ui)` |
| `.overview-section-link` | `0.9rem` | `var(--font-size-ui)` |
| `.theme-coverage-book` | `0.8125rem` | `var(--font-size-meta)` |
| `.theme-coverage-count` | `0.875rem` | `var(--font-size-ui)` |
| `.book-summary-label` | `0.75rem` | `var(--font-size-micro)` |
| `.book-summary-card [data-testid="book-summary-node-count"]` | `0.85rem` | `var(--font-size-ui)` |

Then give the section headings `color: var(--text-strong)` — grep for
`.overview-section-heading` and apply it to the heading element, not to the `p` beneath it.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run packages/web/src/design-tokens.test.ts && npm test`
Expected: PASS

- [ ] **Step 5: Verify by eye**

Run: `npm run dev --workspace @bkg/web`, open a collection's 概览.
Expected: section headings clearly dominant; theme coverage rows read as metadata.

- [ ] **Step 6: Commit**

```fish
git add packages/web/src/styles.css packages/web/src/design-tokens.test.ts
git commit -m "refactor(web): put the overview page on the type scale"
```

---

### Task 4: Connection catalog page

**Files:**
- Modify: `packages/web/src/design-tokens.test.ts`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Add the failing assertion**

```ts
describe("connection catalog uses the type scale", () => {
  it("has no literal font sizes", () => {
    const literals = literalFontSizes([".connection-summary"]);
    expect(literals, `仍有字面量：${literals.join(", ")}`).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run packages/web/src/design-tokens.test.ts`
Expected: FAIL — two literals

- [ ] **Step 3: Convert**

| Selector | From | To |
| --- | --- | --- |
| `.connection-summary-card--compact [data-testid="connection-summary-explanation"]` | `0.9rem` | `var(--font-size-ui)` |
| `.connection-summary-card--compact [data-testid="connection-summary-meta"]` | `0.78rem` | `var(--font-size-meta)` |

- [ ] **Step 4: Run the tests**

Run: `npx vitest run packages/web/src/design-tokens.test.ts && npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```fish
git add packages/web/src/styles.css packages/web/src/design-tokens.test.ts
git commit -m "refactor(web): put the connection catalog on the type scale"
```

---

### Task 5: Source browser page

**The one task with a trap.** `.chapter-reader--font-{small,medium,large}` is the reading
size control, not typography. Converting it would collapse three user-selectable sizes into
one token and silently kill the feature.

**Files:**
- Modify: `packages/web/src/design-tokens.test.ts`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Add the failing assertion, excluding the reader control**

```ts
describe("source browser uses the type scale", () => {
  it("has no literal font sizes outside the reader size control", () => {
    const literals = cssRules()
      .filter((rule) =>
        [".chapter-reader-toolbar", ".source-book-picker", ".source-mobile-context", ".source-quote"]
          .some((prefix) => rule.selector.includes(prefix)))
      .flatMap((rule) => rule.body.match(LITERAL_FONT_SIZE) ?? []);
    expect(literals, `仍有字面量：${literals.join(", ")}`).toHaveLength(0);
  });

  it("keeps three distinct reader sizes as a user setting", () => {
    // ChapterReader.tsx 的 useState<"small"|"medium"|"large"> 就是靠这三个类实现的，
    // 它们是功能不是排版，不能收敛成一个令牌。
    const sizes = [".chapter-reader--font-small", ".chapter-reader--font-medium", ".chapter-reader--font-large"]
      .map((selector) => cssRules().find((rule) => rule.selector.includes(selector))?.body ?? "")
      .map((body) => body.match(/font-size:\s*([\d.]+rem)/)?.[1] ?? null);
    expect(new Set(sizes).size).toBe(3);
    expect(sizes).not.toContain(null);
  });
});
```

- [ ] **Step 2: Run it to verify the first fails and the second passes**

Run: `npx vitest run packages/web/src/design-tokens.test.ts`
Expected: first test FAILS listing eight literals; second test PASSES already.

- [ ] **Step 3: Convert only the non-control rules**

| Selector | From | To |
| --- | --- | --- |
| `.chapter-reader-toolbar` | `0.8rem` | `var(--font-size-meta)` |
| `.source-book-picker--mobile > span` | `0.8rem` | `var(--font-size-meta)` |
| `.source-book-picker--searchable label` | `0.8rem` | `var(--font-size-meta)` |
| `.source-mobile-context span` | `0.85rem` | `var(--font-size-ui)` |
| `.source-mobile-context-action` | `0.8rem` | `var(--font-size-meta)` |
| `.source-mobile-context-chapter` | `0.85rem` | `var(--font-size-ui)` |
| `.source-quote-meta`, `.source-quote-disabled-reason` | `0.75rem` | `var(--font-size-micro)` |  ← 共用一条规则

Do not touch `.chapter-reader--font-small`, `-medium`, `-large`.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run packages/web/src/design-tokens.test.ts && npm test`
Expected: PASS, both tests

- [ ] **Step 5: Verify the reader control still works**

Run: `npm run dev --workspace @bkg/web`, open a collection's 来源, pick a chapter.
Expected: the 小/中/大 control still produces three visibly different body sizes.

- [ ] **Step 6: Run gate-3a**

`gate-3a-layout` covers the source browser's outline and chapter controls.

Run: `npm run test:e2e --workspace @bkg/web -- gate-3a-layout`
Expected: PASS

- [ ] **Step 7: Commit**

```fish
git add packages/web/src/styles.css packages/web/src/design-tokens.test.ts
git commit -m "refactor(web): put the source browser on the type scale

.chapter-reader--font-{small,medium,large} 保持字面量不动——那三个类是
ChapterReader 的用户可调正文字号（useState<'small'|'medium'|'large'>），
是功能不是排版，收敛成令牌会把这个控件废掉。加了一条测试锁住'三档必须
互不相同'。"
```

---

### Task 6: Collection Skill page

**Files:**
- Modify: `packages/web/src/design-tokens.test.ts`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Add the failing assertion**

```ts
describe("skill page uses the type scale", () => {
  it("has no literal font sizes", () => {
    const literals = literalFontSizes([".skill-"]);
    expect(literals, `仍有字面量：${literals.join(", ")}`).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run packages/web/src/design-tokens.test.ts`
Expected: FAIL — twelve literals after comma-separated selectors are counted independently

- [ ] **Step 3: Convert**

| Selector | From | To |
| --- | --- | --- |
| `.skill-action-primary` | `0.9rem` | `var(--font-size-ui)` |
| `.skill-capability-index`, `.skill-capability-card > span:last-child` | `0.75rem` | `var(--font-size-micro)` |  ← 共用一条规则
| `.skill-capability-card strong` | `0.95rem` | `var(--font-size-prose)` |  ← 15.2px 距 16 更近（1.2 vs 0.8），按就近取整规则定为 prose，不再二选一
| `.skill-delivery-description` | `1.05rem` | `var(--font-size-item)` |
| `.skill-delivery-eyebrow` | `0.75rem` | `var(--font-size-micro)` |
| `.skill-delivery-meta dt` | `0.75rem` | `var(--font-size-micro)` |
| `.skill-delivery-file-count`, `.skill-section-heading > span` | `0.82rem` | `var(--font-size-meta)` |  ← 共用一条规则
| `.skill-source-file-count` | `0.75rem` | `var(--font-size-micro)` |
| `.skill-source-files > summary small` | `0.8rem` | `var(--font-size-meta)` |
| `.skill-unavailable-badge` | `0.8em` | `var(--font-size-meta)` |  ← em，此前被 px\|rem 的正则漏掉

- [ ] **Step 4: Run the tests**

Run: `npx vitest run packages/web/src/design-tokens.test.ts && npm test`
Expected: PASS

- [ ] **Step 5: Verify the Skill page by eye**

Run: `npm run dev --workspace @bkg/web`, open a collection's Collection Skill 页.
Expected: the capability card's `<strong>` label reads as the card's primary line against
its 11.5px metadata; the delivery description sits one step above body; the unavailable
badge is legible but clearly secondary. If the `<strong>` at 16px looks too heavy beside
the card title, that is a signal to revisit the card's own heading size — **not** to
downgrade this token, which the mapping table fixes at `--font-size-prose`.

- [ ] **Step 6: Commit**

```fish
git add packages/web/src/styles.css packages/web/src/design-tokens.test.ts
git commit -m "refactor(web): put the Collection Skill page on the type scale

含 .skill-unavailable-badge 的 0.8em——它此前被只匹配 px|rem 的正则漏掉。"
```

---

### Task 7: Book map, method chain, and remaining canvas chrome

**Files:**
- Modify: `packages/web/src/design-tokens.test.ts`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Add the failing assertion**

```ts
describe("book map and canvas chrome use the type scale", () => {
  it("has no literal font sizes outside the SVG and icon allowlist", () => {
    const literals = cssRules()
      .filter((rule) =>
        [".book-map-", ".mobile-track-", ".knowledge-canvas-node-count", ".canvas-node-",
         ".canvas-group-title", ".canvas-center-subject", ".canvas-relation-",
         ".canvas-legend-column", ".method-chain-", ".canvas-viewport-controls button::after"]
          .some((prefix) => rule.selector.includes(prefix)))
      .flatMap((rule) => rule.body.match(LITERAL_FONT_SIZE) ?? []);
    expect(literals, `仍有字面量：${literals.join(", ")}`).toHaveLength(0);
  });
});
```

`.canvas-edge-label text` and `.canvas-viewport-controls button` (the button itself) are
excluded — SVG text and an icon glyph. But `.canvas-viewport-controls button::after` **is**
included: it renders `content: attr(data-tooltip)`, i.e. localized label text.

`.method-chain-*` belongs here too. It is the 方法路径 representation on the explore page,
which phase 1 Task 6 does not cover (that task owns only `.view-picker*` and `.view-guide*`),
so without this it would fall between the two plans exactly as `.canvas-legend-column h3` did. `.canvas-legend-column h3` **is** included: it sits at
`styles.css:2308`, outside the `.canvas-legend-float` block that phase 1 Task 4 rewrites,
so neither plan would otherwise own it.

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run packages/web/src/design-tokens.test.ts`
Expected: FAIL — seventeen literals, including the two `em` MethodChain rules

- [ ] **Step 3: Convert**

| Selector | From | To |
| --- | --- | --- |
| `.book-map-view-toggle-hint` | `0.75rem` | `var(--font-size-micro)` |
| `.mobile-track-heading` | `1.25rem` | `var(--font-size-subtitle)` |
| `.knowledge-canvas-node-count` | `0.85rem` | `var(--font-size-ui)` |
| `.canvas-node-summary` | `0.85rem` | `var(--font-size-ui)` |
| `.canvas-node-provenance` | `0.75rem` | `var(--font-size-micro)` |
| `.canvas-group-title` | `0.75rem` | `var(--font-size-micro)` |
| `.canvas-center-subject` | `0.9rem` | `var(--font-size-ui)` |
| `.canvas-relation-table` | `0.9rem` | `var(--font-size-ui)` |
| `.canvas-relation-table th` | `0.8rem` | `var(--font-size-meta)` |
| `.canvas-relation-line-kind` | `0.8rem` | `var(--font-size-meta)` |
| `.canvas-relation-details-meta span` | `0.8rem` | `var(--font-size-meta)` |
| `.canvas-relation-details-endpoints > div > span` | `0.75rem` | `var(--font-size-micro)` |
| `.canvas-relation-list summary h2` | `1rem` | `var(--font-size-prose)` |
| `.canvas-legend-column h3` | `0.85rem` | `var(--font-size-ui)` |
| `.canvas-viewport-controls button::after` | `0.75rem` | `var(--font-size-micro)` |  ← tooltip 文本，不是图标
| `.method-chain-step-entry` | `0.8em` | `var(--font-size-meta)` |  ← em
| `.method-chain-transition-note` | `0.9em` | `var(--font-size-ui)` |  ← em

- [ ] **Step 4: Run the tests**

Run: `npx vitest run packages/web/src/design-tokens.test.ts && npm test`
Expected: PASS

- [ ] **Step 5: Run both layout gates**

Canvas node text sizing affects both the explore canvas and the book map.

Run: `npm run test:e2e --workspace @bkg/web -- gate-3a-layout gate-3b-layout`
Expected: PASS. A node-touch-target failure here means a node shrank below 44×44 — restore
the node's `min-height`, do not relax the assertion.

- [ ] **Step 6: Commit**

```fish
git add packages/web/src/styles.css packages/web/src/design-tokens.test.ts
git commit -m "refactor(web): put the book map and canvas chrome on the type scale"
```

---

### Task 8: Close the door globally

Seven per-region assertions do not stop someone adding a literal to a brand-new selector. This
task replaces them with one global rule plus an explicit allowlist.

**Files:**
- Modify: `packages/web/src/design-tokens.test.ts`

- [ ] **Step 1: Add the global assertion**

Append to `packages/web/src/design-tokens.test.ts`:

```ts
/**
 * 只有三类 font-size 允许是字面量，其余一律用 --font-size-*：
 *  1. 用户可调的阅读字号——那是功能，不是排版
 *  2. 图标字形——字阶对箭头该多大没有意见
 *  3. 画布里的 SVG 文本——它按画布坐标系缩放，不按页面
 * 新增例外前请先确认它真的属于这三类之一。
 */
const LITERAL_FONT_SIZE_ALLOWLIST: ReadonlySet<string> = new Set([
  ".chapter-reader--font-small",
  ".chapter-reader--font-medium",
  ".chapter-reader--font-large",
  ".book-shelf-arrow",
  ".overlay-close",
  ".canvas-viewport-controls button",
  ".canvas-edge-label text",
  ".canvas-legend-label-sample",
]);

describe("type scale is closed", () => {
  it("allows literal font sizes only in the allowlist", () => {
    // 精确匹配，不用 includes：substring 白名单里的
    // ".canvas-viewport-controls button" 会连 "…button::after" 一起放行，
    // 而那个伪元素渲染的是 tooltip 文本，属于排版。
    const offenders = cssRules()
      .filter((rule) => new RegExp(LITERAL_FONT_SIZE.source).test(rule.body))
      .map((rule) => rule.selector)
      .filter((selector) => !LITERAL_FONT_SIZE_ALLOWLIST.has(selector));
    expect(offenders, `这些选择器仍用字面量字号：\n${[...new Set(offenders)].join("\n")}`).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run it**

Run: `npx vitest run packages/web/src/design-tokens.test.ts`
Expected: PASS if tasks 1–7 are complete and phase 1 Task 6 has landed. If it fails, the
message lists exactly which selectors are left — convert them with the mapping table, or add
them to the allowlist only if they genuinely fall into one of the three categories.

- [ ] **Step 3: Delete the now-redundant per-region assertions**

Remove the seven `describe` blocks added by tasks 1–7 that only assert "no literals in region
X". Keep the source browser's `keeps three distinct reader sizes` test — it guards a
behaviour the global rule cannot express.

- [ ] **Step 4: Run the full suite**

Run: `npm test`
Expected: PASS

Run: `npm run typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```fish
git add packages/web/src/design-tokens.test.ts
git commit -m "test(web): close the type scale with an allowlist

按页面写的七条断言拦不住新选择器。改成一条全局规则 + 显式白名单：
只有用户可调阅读字号、图标字形、画布 SVG 文本三类允许用字面量。
保留'三档阅读字号必须互不相同'那条——全局规则表达不了这个行为。"
```

---

## Self-review

**Coverage.** **69** individual selectors carry a literal `font-size`. Tasks 1–7 convert 61
of them; task 8's allowlist names the 8 that stay. Verified with a scanner that strips
comments, splits comma-separated selectors, and matches `px|rem|em` — the earlier count of
"62 covered" was produced by a check that shared the plan's own blind spot (it only matched
`px|rem`, so it could never have found the three `em` rules it was supposed to validate).

**Known gaps, stated rather than hidden:**

- The rem → token mapping rounds. `0.75rem` (12px) → 11.5px and `0.9rem` (14.4px) → 14px are
  both slight shrinks. Intentional, but it means task-by-task screenshots will differ; that
  is the point of the "not zero-visual-change" section.
- `0.95rem` (15.2px) → `--font-size-prose` (16px) is the one conversion that grows text.
  It affects only `.skill-capability-card strong`. The token is **fixed** at `prose` by the
  nearest-step rule; task 6's visual check confirms it rather than re-deciding it.
- Several conversion rows cover two selectors that share one CSS rule
  (`.node-details-title-source` + `-summary-disclaimer`, `.source-quote-meta` +
  `-disabled-reason`, `.skill-delivery-file-count` + `.skill-section-heading > span`,
  `.skill-capability-index` + `.skill-capability-card > span:last-child`). Editing the shared
  rule once satisfies both.
- Line heights are not touched. Several rules pair a literal `font-size` with a literal
  `line-height`; this plan leaves the latter alone so each task stays reviewable. A follow-up
  should put `--line-height-*` through the same treatment.
- The prerequisite is now hard: phase 1 Tasks 1, 4 and 6 must be merged before this plan
  starts. The earlier "temporarily allowlist the explore selectors" escape hatch is removed —
  a `TODO` in an allowlist is a permanent exception in practice.
