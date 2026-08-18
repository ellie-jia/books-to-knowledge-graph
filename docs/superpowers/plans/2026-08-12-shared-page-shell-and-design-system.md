# Shared Page Shell and Design System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the formal Web application's split header/navigation chrome with the approved single-row application bar, nested-page breadcrumb, shared 80rem page width, responsive locale control, and design-system-aligned shell without changing any page's business content.

**Architecture:** `AppShell` remains the only eager route shell. A new `AppBar` owns the brand link, Collection workspace navigation, and locale control; a pure breadcrumb model converts current route data into either no trail or a two-level nested trail. Route-page data is consumed through small structural types so the eager shell does not import lazy page modules or React Flow. All visual rules remain in `packages/web/src/styles.css` and use the existing closed type scale.

**Tech Stack:** React 19, React Router 7 data routes, TypeScript 5.7, i18next/react-i18next, Vitest + Testing Library + vitest-axe, Playwright, Vite 5.

---

## Execution preflight

This plan file is part of the implementation story, not disposable working state. Commit it before
starting Task 1:

```fish
git add docs/superpowers/plans/2026-08-12-shared-page-shell-and-design-system.md
git commit -m "docs(plan): define the shared application shell rollout"
```

The repository currently allows Node `>=20`, while Node 26 exposes experimental Web Storage on the
Node global. Vitest's fixed-jsdom bootstrap reaches that getter before the Web tests run unless the
feature is disabled. Every Vitest command in this plan therefore uses the fish-compatible
`env NODE_OPTIONS=--no-experimental-webstorage` prefix. Verify the baseline before Task 1:

```fish
node --version
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/routes.test.tsx packages/web/src/pages/BookMapPage.test.tsx
```

Expected on the current Node 26 worktree: the existing two suites pass before any implementation
change. The final `npm test` command uses the same prefix. This is an execution parameter for the
Node 26 test runner only; it does not change browser behavior or production code. Do not omit it
and do not expect a missing-module red test before this baseline is applied.

---

## Fixed scope and non-goals

This plan implements only the shared shell shown by the Codex prototypes:

- `docs/design/explore-samples/j-collection-overview-codex.html`
- `docs/design/explore-samples/g-knowledge-panorama-codex.html`
- `docs/design/explore-samples/i-book-map-codex.html`
- `docs/design/explore-samples/h-question-solving-codex.html`
- `docs/design/explore-samples/k-method-chain-codex.html`
- `docs/design/explore-samples/l-cross-book-bridge-codex.html`

It does **not** migrate Collection overview content, Book Map content, Knowledge Panorama, topic search/filtering, question reasoning, MethodChain rendering, cross-book topic rendering, graph visualization, or node/source detail UI. Those belong to Plans 2–4.

The formal application already has real `zh-CN`/`en-US` i18n. The locale control in this plan is functional, persists `bkg.locale`, updates `<html lang>`, and keeps the existing content-language notice. It must not be a decorative prototype control.

## Locked shell behavior

1. The sticky application bar contains, in one visual row:
   - a brand link to `/collections`;
   - the current Collection's available workspace destinations;
   - the `zh-CN`/`en-US` locale control.
2. The brand link replaces the separate visible `Collections` navigation item. Its accessible label explicitly says it returns to all Collections.
3. The Collection list has no workspace navigation and no breadcrumb.
4. Workspace top-level pages have no breadcrumb: Overview, Connections, the canonical Knowledge Panorama (`full-graph`), Collection Skill, and Sources. `defaultCanvasPresetKey` is not the shell hierarchy authority and may point at a guided preset.
5. Breadcrumbs appear only below a workspace destination:
   - multi-book Book Map: `Overview › <book short title>`;
   - every Canvas preset except canonical `full-graph`, or any MethodChain: `Explore › <view title>`.
6. On a nested Book Map, Overview uses `aria-current="location"`; on a guided Explore detail, Explore uses `aria-current="location"`. Exact top-level destinations use `aria-current="page"`.
7. The page, app-bar inner row, and breadcrumb inner row share `--page-max-width: 80rem`.
8. At narrow widths the brand contracts to `BKG`, locale labels contract to `中 / EN`, and the workspace destinations scroll horizontally inside their own middle column. The document itself must not overflow at 320 CSS px.
9. All visible navigation and locale controls retain the 44×44 CSS px touch-target floor.

The prototypes were produced across several iterations and K/L still retain an older Collection-name breadcrumb segment. This locked behavior is authoritative: the formal implementation uses `Explore › view title`, matching the final “breadcrumb only below a workspace destination” decision, and does not preserve the redundant Collection-name segment.

---

### Task 1: Update the product shell contract before implementation

**Files:**
- Modify: `docs/product/product-spec.md`

- [ ] **Step 1: Replace the obsolete route-shell statements in §4.3**

Replace the statements that require a visible `Collections` item and a persistent Collection-name breadcrumb with this contract:

```markdown
全局品牌链接、Collection 工作区入口和语言选择器位于同一条 sticky application bar。
品牌链接是返回 `/collections` 的全局入口，不再额外显示一个重复的 `Collections` 文本 tab。
Collection 工作区入口仍只包含概览、书间关联、探索、Collection Skill 和来源；不可用入口继续按
运行时合同隐藏。

面包屑只表达工作区入口之下的层级，不重复 application bar 已经表达的信息：Collection 概览、
书间关联、canonical `full-graph` 知识全景、Collection Skill 和来源不显示面包屑；多书
Collection 的单书地图显示“概览 › <策展短书名>”；除 `full-graph` 外的 Canvas 预设和
MethodChain 显示“探索 › <视图标题>”。`defaultCanvasPresetKey` 只控制未指定 preset 时加载
哪个视图，不决定 shell 层级。
嵌套页面让所属工作区入口使用 `aria-current="location"`，精确顶层页面使用
`aria-current="page"`。
```

- [ ] **Step 2: Replace §5.2 Desktop Shell with the approved one-row structure**

Use this wireframe and accompanying text:

````markdown
### 5.2 Shared application shell

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│ BOOKS TO KNOWLEDGE GRAPH │ 概览 书间关联 探索 Collection Skill 来源 │ 中文 / EN │
├─────────────────────────────────────────────────────────────────────────────┤
│ 探索 › 从困境诊断到双方体面收场                                  （按需） │
├─────────────────────────────────────────────────────────────────────────────┤
│                            当前页面内容                                     │
└─────────────────────────────────────────────────────────────────────────────┘
```

- application bar sticky 在视口顶部，内部宽度、面包屑和页面内容统一为 `80rem`；
- Collection 列表只显示品牌入口和语言选择器；Collection 子路由才显示工作区入口；
- 面包屑不是第二条全局导航，只在单书地图和专题阅读页等嵌套页面出现；
- 品牌入口、工作区入口和语言选择器在视觉上保持一行；空间不足时只允许中间的工作区入口横向滚动；
- 品牌入口窄屏显示 `BKG`，语言入口窄屏显示 `中 / EN`，可访问名称仍保留完整含义。
````

- [ ] **Step 3: Update §5.3 and §5.4**

Record that the mobile workspace navigation scrolls horizontally rather than wrapping into a second
header row, and that the locale selector is a two-button single-choice group rather than a native
select. Preserve the existing preference priority, `localStorage`, `<html lang>`, content-language
notice, and translation-key rules. Add this explicit breakpoint contract:

```markdown
Shared application shell 使用独立的 density breakpoint：视口小于 `52rem`（CSS 写作
`max-width: 51.9375rem`）时，品牌和语言标签收缩、工作区入口间距缩小。它只改变壳层密度，
不改变页面内容结构；页面内容继续使用既有 `48rem` 移动端/桌面端断点。因此
`48rem–51.9375rem` 区间是“桌面内容 + 紧凑壳层”的有意组合，不是未定义状态。
```

- [ ] **Step 4: Verify the documentation diff**

Run:

```fish
git diff --check -- docs/product/product-spec.md
rg -n "80rem|aria-current=\"location\"|工作区入口横向滚动|中 / EN|51\.9375rem|48rem–51\.9375rem" docs/product/product-spec.md
```

Expected: `git diff --check` exits 0 and all six fixed shell tokens are found, including the
independent shell-density and page-content breakpoint ranges.

- [ ] **Step 5: Commit the contract**

```fish
git add docs/product/product-spec.md
git commit -m "docs(product): define the shared application shell"
```

---

### Task 2: Add a pure nested-breadcrumb model

**Files:**
- Modify: `packages/web/src/explore/explore-routing.ts`
- Modify: `packages/web/src/explore/explore-routing.test.ts`
- Create: `packages/web/src/components/collection-breadcrumb-model.ts`
- Create: `packages/web/src/components/collection-breadcrumb-model.test.ts`

- [ ] **Step 1: Write failing tests for every breadcrumb branch**

Create `collection-breadcrumb-model.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  buildCollectionBreadcrumbItems,
  resolveExploreShellState,
} from "./collection-breadcrumb-model.js";

const workspace = {
  routeKey: "negotiation-strategy--a13f2c",
  singleBookKey: null,
  isMultiBook: true,
};

describe("buildCollectionBreadcrumbItems", () => {
  it.each(["", "/connections", "/skill", "/sources"])(
    "omits the trail on the top-level suffix %s",
    (suffix) => {
      expect(buildCollectionBreadcrumbItems({
        ...workspace,
        pathname: `/collections/${workspace.routeKey}${suffix}`,
        bookTitle: null,
        exploreDetailTitle: null,
        overviewLabel: "概览",
        exploreLabel: "探索",
        bookFallbackLabel: "单书知识地图",
      })).toEqual([]);
    },
  );

  it("returns Overview and the curated short book title for a multi-book Book Map", () => {
    expect(buildCollectionBreadcrumbItems({
      ...workspace,
      pathname: `/collections/${workspace.routeKey}/books/advantage`,
      bookTitle: "优势谈判",
      exploreDetailTitle: null,
      overviewLabel: "概览",
      exploreLabel: "探索",
      bookFallbackLabel: "单书知识地图",
    })).toEqual([
      { label: "概览", to: `/collections/${workspace.routeKey}` },
      { label: "优势谈判", to: null },
    ]);
  });

  it("returns Explore and the authored view title for a guided detail", () => {
    expect(buildCollectionBreadcrumbItems({
      ...workspace,
      pathname: `/collections/${workspace.routeKey}/explore/knowledge-canvas`,
      bookTitle: null,
      exploreDetailTitle: "如何让停滞的谈判重新推进？",
      overviewLabel: "概览",
      exploreLabel: "探索",
      bookFallbackLabel: "单书知识地图",
    })).toEqual([
      { label: "探索", to: `/collections/${workspace.routeKey}/graph` },
      { label: "如何让停滞的谈判重新推进？", to: null },
    ]);
  });

  it("omits a breadcrumb for the single-book canonical Book Map", () => {
    expect(buildCollectionBreadcrumbItems({
      routeKey: "single-book--f00009",
      singleBookKey: "advantage",
      isMultiBook: false,
      pathname: "/collections/single-book--f00009/books/advantage",
      bookTitle: "优势谈判",
      exploreDetailTitle: null,
      overviewLabel: "概览",
      exploreLabel: "探索",
      bookFallbackLabel: "单书知识地图",
    })).toEqual([]);
  });
});

describe("resolveExploreShellState", () => {
  const data = {
    kind: "dataset" as const,
    collection: { defaultCanvasPresetKey: "decision-authority" },
    knowledgePresentation: {
      presets: [
        { key: "full-graph", title: "知识全景" },
        { key: "decision-authority", title: "决策权专题" },
        { key: "restart-stalled-negotiation", title: "如何让停滞的谈判重新推进？" },
      ],
    },
    viewIndex: {
      entries: [
        { type: "canvas", presetKey: "full-graph" },
        { type: "canvas", presetKey: "decision-authority" },
        { type: "canvas", presetKey: "restart-stalled-negotiation" },
      ],
    },
    chain: null,
  };

  it("treats canonical full-graph as the Explore top level even when the collection default differs", () => {
    expect(resolveExploreShellState(data, "knowledge-canvas", "?preset=full-graph"))
      .toEqual({ isNested: false, detailTitle: null });
  });

  it.each(["", "?preset=decision-authority", "?preset=missing"])(
    "resolves %s to the guided default before URL normalization",
    (search) => {
      expect(resolveExploreShellState(data, "knowledge-canvas", search))
        .toEqual({ isNested: true, detailTitle: "决策权专题" });
    },
  );

  it("does not treat a presentation-only key as valid when ViewIndex rejects it", () => {
    const presentationOnly = {
      ...data,
      knowledgePresentation: {
        presets: [...data.knowledgePresentation.presets, { key: "stale", title: "陈旧视图" }],
      },
    };
    expect(resolveExploreShellState(presentationOnly, "knowledge-canvas", "?preset=stale"))
      .toEqual({ isNested: true, detailTitle: "决策权专题" });
  });

  it("returns the authored title for another non-panorama Canvas preset", () => {
    expect(resolveExploreShellState(data, "knowledge-canvas", "?preset=restart-stalled-negotiation"))
      .toEqual({ isNested: true, detailTitle: "如何让停滞的谈判重新推进？" });
  });

  it("returns the MethodChain title", () => {
    expect(resolveExploreShellState(
      { ...data, chain: { title: "从困境诊断到双方体面收场" } },
      "stalemate-to-audience",
      "",
    )).toEqual({ isNested: true, detailTitle: "从困境诊断到双方体面收场" });
  });

  it("does not invent detail state for redirects", () => {
    expect(resolveExploreShellState({ kind: "redirect", targetPath: "/graph" }, "knowledge-canvas", ""))
      .toEqual({ isNested: false, detailTitle: null });
  });
});
```

- [ ] **Step 2: Run the tests and verify the module is missing**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/components/collection-breadcrumb-model.test.ts
```

Expected: FAIL because `collection-breadcrumb-model.js` does not exist.

- [ ] **Step 3: Add one canonical Explore-top-level predicate**

In `explore-routing.ts`, keep `graphAliasTarget()` fixed to `full-graph` and add:

```ts
export const KNOWLEDGE_PANORAMA_PRESET_KEY = "full-graph";

export function isKnowledgePanoramaPreset(presetKey: string | null): boolean {
  return presetKey === KNOWLEDGE_PANORAMA_PRESET_KEY;
}
```

Update `graphAliasTarget()` to interpolate `KNOWLEDGE_PANORAMA_PRESET_KEY`. In
`explore-routing.test.ts`, retain the existing `defaultCanvasPresetKey="decision-authority"`
regression and add direct true/false tests for the predicate. The shell resolver imports this
predicate and becomes the only source of breadcrumb title plus nested navigation state; no component
may reproduce a private `"full-graph"` comparison.

- [ ] **Step 4: Implement the pure model**

Create `collection-breadcrumb-model.ts`:

```ts
import { isKnowledgePanoramaPreset } from "../explore/explore-routing.js";

export type CollectionBreadcrumbItem = {
  readonly label: string;
  readonly to: string | null;
};

type BreadcrumbInput = {
  readonly routeKey: string;
  readonly singleBookKey: string | null;
  readonly isMultiBook: boolean;
  readonly pathname: string;
  readonly bookTitle: string | null;
  readonly exploreDetailTitle: string | null;
  readonly overviewLabel: string;
  readonly exploreLabel: string;
  readonly bookFallbackLabel: string;
};

export function buildCollectionBreadcrumbItems(input: BreadcrumbInput): readonly CollectionBreadcrumbItem[] {
  const base = `/collections/${encodeURIComponent(input.routeKey)}`;
  const pathname = input.pathname.replace(/\/$/, "");
  const canonicalSingleBookPath = input.singleBookKey === null
    ? null
    : `${base}/books/${encodeURIComponent(input.singleBookKey)}`;

  if (!input.isMultiBook && pathname === canonicalSingleBookPath) return [];

  if (input.isMultiBook && pathname.startsWith(`${base}/books/`)) {
    return [
      { label: input.overviewLabel, to: base },
      { label: input.bookTitle ?? input.bookFallbackLabel, to: null },
    ];
  }

  if (input.exploreDetailTitle !== null) {
    return [
      { label: input.exploreLabel, to: `${base}/graph` },
      { label: input.exploreDetailTitle, to: null },
    ];
  }

  return [];
}

type ExploreDataset = {
  readonly kind: "dataset";
  readonly collection: { readonly defaultCanvasPresetKey: string };
  readonly knowledgePresentation: {
    readonly presets: readonly { readonly key: string; readonly title: string }[];
  };
  readonly viewIndex: {
    readonly entries: readonly { readonly type: string; readonly presetKey: string | null }[];
  };
  readonly chain: { readonly title: string } | null;
};

export type ExploreMatchData = ExploreDataset | { readonly kind: "redirect"; readonly targetPath: string };

export type ExploreShellState = {
  readonly isNested: boolean;
  readonly detailTitle: string | null;
};

const TOP_LEVEL_EXPLORE_STATE: ExploreShellState = { isNested: false, detailTitle: null };

export function resolveExploreShellState(
  data: ExploreMatchData | undefined,
  viewKey: string | undefined,
  search: string,
): ExploreShellState {
  if (data?.kind !== "dataset") return TOP_LEVEL_EXPLORE_STATE;
  if (data.chain !== null) return { isNested: true, detailTitle: data.chain.title };
  if (viewKey !== "knowledge-canvas") return TOP_LEVEL_EXPLORE_STATE;

  const requestedPresetKey = new URLSearchParams(search).get("preset");
  const requestedPresetExists = requestedPresetKey !== null
    && data.viewIndex.entries.some(
      (entry) => entry.type === "canvas" && entry.presetKey === requestedPresetKey,
    );
  const effectivePresetKey = requestedPresetExists
    ? requestedPresetKey
    : data.collection.defaultCanvasPresetKey;
  if (isKnowledgePanoramaPreset(effectivePresetKey)) return TOP_LEVEL_EXPLORE_STATE;

  const detailTitle = data.knowledgePresentation.presets.find(
    (preset) => preset.key === effectivePresetKey,
  )?.title ?? null;
  return detailTitle === null ? TOP_LEVEL_EXPLORE_STATE : { isNested: true, detailTitle };
}
```

This resolver intentionally mirrors `ExplorePage`'s current first-render rule: a missing or invalid
requested preset renders `defaultCanvasPresetKey` before the replace navigation normalizes the URL.
The shell therefore never derives current state from the raw query string alone.

- [ ] **Step 5: Run the focused tests**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/explore/explore-routing.test.ts packages/web/src/components/collection-breadcrumb-model.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit the model**

```fish
git add packages/web/src/explore/explore-routing.ts packages/web/src/explore/explore-routing.test.ts packages/web/src/components/collection-breadcrumb-model.ts packages/web/src/components/collection-breadcrumb-model.test.ts
git commit -m "feat(web): model nested workspace breadcrumbs"
```

---

### Task 3: Make CollectionBreadcrumb a presentation-only nested trail

**Files:**
- Modify: `packages/web/src/components/CollectionBreadcrumb.tsx`
- Modify: `packages/web/src/components/CollectionBreadcrumb.test.tsx`

- [ ] **Step 1: Replace the old route-aware tests with presentation tests**

Test these exact behaviors:

```tsx
import { render, screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { i18nReady } from "../i18n/index.js";
import { CollectionBreadcrumb } from "./CollectionBreadcrumb.js";

beforeAll(async () => { await i18nReady; });

describe("CollectionBreadcrumb", () => {
  it("renders nothing for a top-level workspace page", () => {
    const { container } = render(<MemoryRouter><CollectionBreadcrumb items={[]} /></MemoryRouter>);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders links followed by one current item", () => {
    render(
      <MemoryRouter>
        <CollectionBreadcrumb items={[
          { label: "探索", to: "/collections/example/graph" },
          { label: "如何让停滞的谈判重新推进？", to: null },
        ]} />
      </MemoryRouter>,
    );
    const nav = screen.getByRole("navigation", { name: /当前位置|Breadcrumb/i });
    expect(within(nav).getByRole("link", { name: "探索" })).toHaveAttribute("href", "/collections/example/graph");
    expect(within(nav).getByText("如何让停滞的谈判重新推进？")).toHaveAttribute("aria-current", "page");
  });
});
```

- [ ] **Step 2: Run and verify failure**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/components/CollectionBreadcrumb.test.tsx
```

Expected: FAIL because the existing component expects workspace route props.

- [ ] **Step 3: Replace the component**

```tsx
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { CollectionBreadcrumbItem } from "./collection-breadcrumb-model.js";

export function CollectionBreadcrumb({ items }: { readonly items: readonly CollectionBreadcrumbItem[] }) {
  const { t } = useTranslation();
  if (items.length === 0) return null;

  return (
    <div className="collection-trail">
      <div className="collection-trail-inner">
        <nav className="collection-breadcrumb" aria-label={t("navigation:breadcrumb")}>
          <ol>
            {items.map((item) => (
              <li key={`${item.to ?? "current"}:${item.label}`}>
                {item.to === null
                  ? <span aria-current="page">{item.label}</span>
                  : <Link to={item.to}>{item.label}</Link>}
              </li>
            ))}
          </ol>
        </nav>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run the component and model suites**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/components/CollectionBreadcrumb.test.tsx packages/web/src/components/collection-breadcrumb-model.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit the presentation component**

```fish
git add packages/web/src/components/CollectionBreadcrumb.tsx packages/web/src/components/CollectionBreadcrumb.test.tsx
git commit -m "refactor(web): render breadcrumbs only for nested pages"
```

---

### Task 4: Replace the locale select with a compact accessible button group

**Files:**
- Modify: `packages/web/src/components/LanguageSwitcher.tsx`
- Modify: `packages/web/src/components/LanguageSwitcher.test.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`
- Test: `packages/web/src/i18n/i18n.test.ts`

- [ ] **Step 1: Add the short locale labels to both translation files**

Add this sibling of `options` under `languageSwitcher`:

```json
"shortOptions": {
  "zh-CN": "中",
  "en-US": "EN"
}
```

- [ ] **Step 2: Rewrite the component tests first**

The new tests must assert:

```tsx
expect(screen.queryByRole("combobox")).toBeNull();
const group = screen.getByRole("group", { name: /界面语言|Interface language/i });
expect(within(group).getByRole("button", { name: "简体中文" })).toHaveAttribute("aria-pressed", "true");
expect(within(group).getByRole("button", { name: "English" })).toHaveAttribute("aria-pressed", "false");
```

Retain tests that clicking English changes `i18next.language`, writes `bkg.locale`, updates `<html lang>`, and does not persist on a rejected `changeLanguage()` promise.

- [ ] **Step 3: Run and verify failure**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/components/LanguageSwitcher.test.tsx packages/web/src/i18n/i18n.test.ts
```

Expected: FAIL because the current component renders a select and the new keys are not consumed.

- [ ] **Step 4: Implement the button group**

Replace `LanguageSwitcher` with:

```tsx
import { useTranslation } from "react-i18next";
import { LOCALES } from "../i18n/index.js";
import { LOCALE_STORAGE_KEY } from "../i18n/locale-preference.js";

export function LanguageSwitcher() {
  const { t, i18n } = useTranslation();

  async function chooseLocale(locale: (typeof LOCALES)[number]): Promise<void> {
    if (locale === i18n.language) return;
    try {
      await i18n.changeLanguage(locale);
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      // A failed language load must not persist a locale the interface did not adopt.
    }
  }

  return (
    <div className="language-switcher" role="group" aria-label={t("common:languageSwitcher.label")}>
      {LOCALES.map((locale, index) => (
        <span className="language-switcher-option" key={locale}>
          {index > 0 ? <span className="language-switcher-divider" aria-hidden="true">/</span> : null}
          <button
            type="button"
            lang={locale}
            aria-label={t(`common:languageSwitcher.options.${locale}`)}
            aria-pressed={i18n.language === locale}
            onClick={() => void chooseLocale(locale)}
          >
            <span className="locale-label-full" aria-hidden="true">
              {t(`common:languageSwitcher.options.${locale}`)}
            </span>
            <span className="locale-label-short" aria-hidden="true">
              {t(`common:languageSwitcher.shortOptions.${locale}`)}
            </span>
          </button>
        </span>
      ))}
    </div>
  );
}
```

- [ ] **Step 5: Run the locale suites**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/components/LanguageSwitcher.test.tsx packages/web/src/i18n/i18n.test.ts packages/web/src/i18n/runtime.test.ts
```

Expected: PASS and both locales have identical key sets.

- [ ] **Step 6: Commit the locale control**

```fish
git add packages/web/src/components/LanguageSwitcher.tsx packages/web/src/components/LanguageSwitcher.test.tsx packages/web/src/i18n/locales/zh-CN/common.json packages/web/src/i18n/locales/en-US/common.json
git commit -m "refactor(web): use a compact locale switcher"
```

---

### Task 5: Compose the one-row AppBar and route-aware current states

**Files:**
- Create: `packages/web/src/components/AppBar.tsx`
- Create: `packages/web/src/components/AppBar.test.tsx`
- Modify: `packages/web/src/components/AppShell.tsx`
- Modify: `packages/web/src/components/AppShell.test.tsx`
- Modify: `packages/web/src/components/CollectionWorkspaceNav.tsx`
- Modify: `packages/web/src/components/CollectionWorkspaceLayout.tsx`
- Modify: `packages/web/src/components/CollectionWorkspaceLayout.test.tsx`
- Modify: `packages/web/src/routes.tsx`
- Modify: `packages/web/src/routes.test.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/navigation.json`
- Modify: `packages/web/src/i18n/locales/en-US/navigation.json`

- [ ] **Step 1: Add the brand-link translation in both locales**

Add to `navigation.json`:

```json
"allCollections": "返回全部 Collections"
```

and in English:

```json
"allCollections": "View all Collections"
```

- [ ] **Step 2: Write failing AppBar tests**

Cover these cases in `AppBar.test.tsx` using `MemoryRouter`:

```tsx
expect(screen.getByRole("link", { name: /全部 Collections|all Collections/i }))
  .toHaveAttribute("href", "/collections");
expect(screen.getByRole("group", { name: /界面语言|Interface language/i })).toBeTruthy();
expect(screen.queryByRole("navigation", { name: /Collection 导航|Collection navigation/i })).toBeNull();
```

Then render with a multi-book `workspace` fixture and assert the workspace navigation is present between the brand link and language group in `.appbar-inner` DOM order.
Render the same Explore URL once with `exploreIsNested={false}` and once with
`exploreIsNested={true}`; assert the Explore link changes from `aria-current="page"` to
`aria-current="location"` without `AppBar` or `CollectionWorkspaceNav` parsing the query itself.

- [ ] **Step 3: Run the new test and verify failure**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/components/AppBar.test.tsx
```

Expected: FAIL because `AppBar` does not exist.

- [ ] **Step 4: Create AppBar**

```tsx
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import { CollectionWorkspaceNav, type CollectionWorkspaceLoaderData } from "./CollectionWorkspaceNav.js";
import { LanguageSwitcher } from "./LanguageSwitcher.js";

export function AppBar({
  workspace,
  exploreIsNested = false,
}: {
  readonly workspace?: CollectionWorkspaceLoaderData;
  readonly exploreIsNested?: boolean;
}) {
  const { t } = useTranslation();
  const location = useLocation();
  const onCollectionList = location.pathname.replace(/\/$/, "") === "/collections";

  return (
    <header className="appbar">
      <div className="appbar-inner">
        <Link
          to="/collections"
          className="app-wordmark"
          aria-label={t("navigation:allCollections")}
          aria-current={onCollectionList ? "page" : undefined}
        >
          <span className="app-wordmark-full" aria-hidden="true">{t("common:appName")}</span>
          <span className="app-wordmark-short" aria-hidden="true">BKG</span>
        </Link>
        {workspace
          ? <CollectionWorkspaceNav {...workspace} exploreIsNested={exploreIsNested} />
          : <span className="appbar-spacer" aria-hidden="true" />}
        <LanguageSwitcher />
      </div>
    </header>
  );
}
```

- [ ] **Step 5: Make CollectionWorkspaceNav consume the resolved nested state**

Replace its outer `div role="group"` with:

```tsx
<nav className="collection-workspace-nav" aria-label={t("navigation:workspace.label")}>
```

Do not inspect `location.search` in this component. Extend its props with the state already resolved
from route data by `AppShell`:

```ts
type CollectionWorkspaceNavProps = CollectionWorkspaceLoaderData & {
  readonly exploreIsNested: boolean;
};

const exploreAriaCurrent = explorationIsCurrent
  ? (exploreIsNested ? "location" : "page")
  : undefined;
```

Use `exploreAriaCurrent` on the Explore link. Preserve the existing Overview `page`/`location` behavior for multi-book Book Maps and all single-book visibility rules.
`CollectionWorkspaceNav` must not independently compare `full-graph`, `defaultCanvasPresetKey`, or
the raw query string.

- [ ] **Step 6: Give the explore route a stable id**

In `routes.tsx`, add `id: "explore"` to the `explore/:viewKey` route. Add this structural assertion to `routes.test.tsx` beside the existing route-table tests:

```ts
it("gives the lazy Explore route a stable shell match id", () => {
  const root = routes[0]!;
  const workspace = root.children!.find((route) => route.id === "collection-workspace")!;
  const explore = workspace.children!.find((route) => route.path === "explore/:viewKey");
  expect(explore?.id).toBe("explore");
});
```

This id is metadata on the lazy route object; the shell must not import `ExplorePage` eagerly.

- [ ] **Step 7: Refactor AppShell to compute and render the new shell**

Keep the existing structural `BookMapRouteData` in `AppShell.tsx`. Do not import `BookMapPage.tsx` or `ExplorePage.tsx`. Add `useLocation` and these model imports:

```ts
import {
  buildCollectionBreadcrumbItems,
  resolveExploreShellState,
  type ExploreMatchData,
} from "./collection-breadcrumb-model.js";
```

After resolving `workspace`, compute the nested state exactly once:

```ts
const location = useLocation();
const exploreMatch = matches.find((match) => match.id === "explore");
const exploreShellState = resolveExploreShellState(
  exploreMatch?.data as ExploreMatchData | undefined,
  exploreMatch?.params.viewKey,
  location.search,
);
const breadcrumbItems = workspace
  ? buildCollectionBreadcrumbItems({
      routeKey: workspace.routeKey,
      singleBookKey: workspace.singleBookKey,
      isMultiBook: workspace.isMultiBook,
      pathname: location.pathname,
      bookTitle,
      exploreDetailTitle: exploreShellState.detailTitle,
      overviewLabel: t("navigation:page.overview"),
      exploreLabel: t("navigation:page.explore"),
      bookFallbackLabel: t("navigation:page.book"),
    })
  : [];
```

The component body must follow this order:

```tsx
<>
  <a className="skip-link visually-hidden" href="#main-content">{t("common:skipToContent")}</a>
  <AppBar workspace={workspace} exploreIsNested={exploreShellState.isNested} />
  <LanguageNotice />
  <CollectionBreadcrumb items={breadcrumbItems} />
  <div aria-live="polite" className="visually-hidden">{isNavigating ? t("common:loading") : ""}</div>
  <main id="main-content"><Outlet /></main>
</>
```

Compute `exploreShellState` once with `resolveExploreShellState()` from the `explore` match and
`location.search`. Pass its `isNested` value to `AppBar` and its `detailTitle` value to the breadcrumb
builder. Delete `.app-header` and `.app-nav` markup completely. This single route-data-derived value
prevents a missing or invalid preset from producing different breadcrumb and `aria-current` states
on the first render.

- [ ] **Step 8: Update shell/navigation tests**

Update `CollectionWorkspaceLayout.test.tsx` so:

- the workspace navigation is queried as `role="navigation"`, not `role="group"`;
- the visible labels are `概览、书间关联、探索、Collection Skill、来源`;
- there is no separate visible `Collections` tab;
- the brand link points to `/collections`;
- Book Map keeps Overview at `aria-current="location"`;
- every non-`full-graph` Canvas preset and MethodChain keeps Explore at `aria-current="location"`;
- canonical `full-graph` keeps Explore at `aria-current="page"`, even when the route dataset fixture
  has `defaultCanvasPresetKey: "decision-authority"`;
- that same `decision-authority` preset keeps Explore at `aria-current="location"`.

Update `AppShell.test.tsx` to assert one `.appbar`, no `.app-nav`, correct brand destination,
working language notice, no breadcrumb on canonical `full-graph`, and a nested breadcrumb when the
route match provides any other preset. Add first-render cases with
`defaultCanvasPresetKey: "decision-authority"` for both an omitted preset and
`?preset=missing`; before any effect runs, both must simultaneously show `探索 › 决策权专题` and
set the Explore link to `aria-current="location"`. The explicit `?preset=full-graph` case must
simultaneously omit the breadcrumb and use `aria-current="page"`.

Update the two existing error-route cases in `routes.test.tsx`. A workspace loader 404 and a fully
unmatched URL have no successful workspace loader data, so they must no longer require a workspace
`navigation` landmark. Both tests must instead assert:

```tsx
expect(screen.getByRole("banner")).toBeTruthy();
expect(screen.getByRole("link", { name: /全部 Collections|all Collections/i }))
  .toHaveAttribute("href", "/collections");
expect(screen.queryByRole("navigation", { name: /Collection 导航|Collection navigation/i }))
  .toBeNull();
expect(screen.queryByRole("navigation", { name: /当前位置|Breadcrumb/i }))
  .toBeNull();
```

- [ ] **Step 9: Synchronize the component architecture comments**

In `CollectionWorkspaceLayout.tsx`, replace the paragraph claiming that `AppShell` persistently
renders the Collection name above the tabs. Document instead that the eager `AppBar` owns the
workspace destinations and that `CollectionWorkspaceLayout` only supplies loader data plus the
content outlet.

In `CollectionWorkspaceNav.tsx`, remove the `workspaceHomePath()` comment's dependency on the old
`CollectionBreadcrumb`. State that the helper keeps the app-bar overview destination and canonical
single-book redirect aligned. Update the Book Map current-state comment to refer to the nested
breadcrumb generically, without claiming that the old component supplies the Collection-name
anchor.

- [ ] **Step 10: Run all shell tests**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/components/AppBar.test.tsx packages/web/src/components/AppShell.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx packages/web/src/components/CollectionBreadcrumb.test.tsx packages/web/src/components/collection-breadcrumb-model.test.ts packages/web/src/routes.test.tsx packages/web/src/build/bundle-policy.test.ts
```

Expected: PASS. At this stage `bundle-policy.test.ts` proves only that the synthetic bundle-policy
unit contract remains green; it does not inspect a newly built artifact. Task 8's `npm run build`
followed by `npm run check:bundle --workspace @bkg/web` is the real emitted-chunk verification.

- [ ] **Step 11: Commit the shell composition**

```fish
git add packages/web/src/components/AppBar.tsx packages/web/src/components/AppBar.test.tsx packages/web/src/components/AppShell.tsx packages/web/src/components/AppShell.test.tsx packages/web/src/components/CollectionWorkspaceNav.tsx packages/web/src/components/CollectionWorkspaceLayout.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx packages/web/src/routes.tsx packages/web/src/routes.test.tsx packages/web/src/i18n/locales/zh-CN/navigation.json packages/web/src/i18n/locales/en-US/navigation.json
git commit -m "feat(web): unify the application and workspace navigation"
```

---

### Task 6: Apply the shared width and responsive shell styling

**Files:**
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/design-tokens.test.ts`

- [ ] **Step 1: Write failing CSS-contract assertions**

Add assertions to `design-tokens.test.ts`:

```ts
describe("shared application shell", () => {
  it("uses the approved shared page width", () => {
    expect(tokenValue("--page-max-width")).toBe("80rem");
  });

  it("keeps shell typography on the closed type scale", () => {
    expect(fontSizeOf(".app-wordmark")).toBe("var(--font-size-ui)");
    expect(fontSizeOf(".collection-workspace-nav a")).toBe("var(--font-size-ui)");
    expect(fontSizeOf(".collection-breadcrumb ol")).toBe("var(--font-size-meta)");
  });

  it("keeps all visible shell controls at the touch-target floor", () => {
    const selectors = [
      ".app-wordmark",
      ".collection-workspace-nav a",
      ".language-switcher button",
      ".collection-breadcrumb a",
    ] as const;
    for (const selector of selectors) {
      const rule = rulesForExactSelectors([selector]);
      expect(rule, `${selector} must be at least 44 CSS px wide`)
        .toMatch(/min-width:\s*var\(--touch-target-min\)/);
      expect(rule, `${selector} must be at least 44 CSS px high`)
        .toMatch(/min-height:\s*var\(--touch-target-min\)/);
    }
  });

  it("has no later legacy workspace or breadcrumb overrides", () => {
    expect(rulesForExactSelectors([".collection-workspace-nav"]))
      .not.toMatch(/flex-wrap:\s*wrap/);
    expect(CSS).not.toMatch(
      /\.collection-workspace-nav a\[aria-current\]\s*\{/,
    );
    expect(rulesForExactSelectors([".collection-breadcrumb"]))
      .not.toMatch(/padding:\s*var\(--space-2\)/);
  });

  it("keeps keyboard focus rings inside shell overflow clips", () => {
    for (const selector of [
      ".collection-workspace-nav a:focus-visible",
      ".collection-breadcrumb a:focus-visible",
    ]) {
      expect(rulesForExactSelectors([selector]))
        .toMatch(/outline-offset:\s*calc\(0px - var\(--focus-ring-width\)\)/);
    }
  });
});
```

Add this helper beside `fontSizeOf()`:

```ts
function rulesForExactSelectors(selectors: readonly string[]): string {
  return selectors.flatMap((selector) => {
    const rules = cssRules().filter((candidate) => candidate.selector === selector);
    expect(rules.length, `${selector} 规则不存在`).toBeGreaterThan(0);
    return rules.map((rule) => rule.body);
  }).join("\n");
}
```

Use the test file's existing `CSS` constant for the generic `[aria-current]` scan. The revised helper
returns every exact-selector rule rather than the first match. These assertions are intentionally
cascade-aware: a first matching rule is not enough when a later legacy rule can override it.

- [ ] **Step 2: Run and verify the old shell fails the contract**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/design-tokens.test.ts
```

Expected: FAIL because `--page-max-width` is `75rem` and the new selectors do not exist.

- [ ] **Step 3: Replace the AppShell CSS block**

Change `--page-max-width` to `80rem`. In the existing shell section, delete the old `.app-header`,
`.app-name`, base `.language-switcher`, `.language-switcher select`, `.app-nav`, `.app-nav a`, and
all old `.collection-breadcrumb*` rules through its `[aria-current="page"]` rule. Preserve the
independent `.app-language-notice` rule unchanged. Replace the deleted selectors in place; do not
append a second shell copy elsewhere. Also delete the later standalone legacy block whose
`.collection-workspace-nav` rule contains `display: flex`, `align-items: center`,
`flex-wrap: wrap`, and `gap: var(--space-2) var(--space-3)`; delete through
`.collection-workspace-nav a[aria-current]`. The generic `[aria-current]` rule must not survive,
because `page` and `location` intentionally have different styles.

Replace those removed rules with this single base structure:

```css
.appbar {
  position: sticky;
  inset-block-start: 0;
  z-index: 10;
  border-bottom: 1px solid var(--border-strong);
  background: var(--surface);
}

.appbar-inner {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: stretch;
  max-width: var(--page-max-width);
  min-height: 64px;
  margin: 0 auto;
  padding-inline: var(--space-4);
}

.app-wordmark {
  display: flex;
  align-items: center;
  min-width: var(--touch-target-min);
  min-height: var(--touch-target-min);
  color: var(--text-strong);
  font-family: var(--font-serif);
  font-size: var(--font-size-ui);
  font-weight: 600;
  letter-spacing: var(--tracking-label);
  text-decoration: none;
  text-transform: uppercase;
  white-space: nowrap;
}

.app-wordmark-short,
.locale-label-short { display: none; }

.collection-workspace-nav {
  display: flex;
  min-width: 0;
  margin-inline-start: var(--space-4);
  padding-inline-start: var(--space-4);
  overflow-x: auto;
  border-inline-start: 1px solid var(--border);
  scrollbar-width: none;
}

.collection-workspace-nav::-webkit-scrollbar { display: none; }

.collection-workspace-nav a {
  display: flex;
  align-items: center;
  flex: none;
  min-width: var(--touch-target-min);
  min-height: var(--touch-target-min);
  padding-inline: var(--space-3);
  border-bottom: 2px solid transparent;
  color: var(--text-muted);
  font-size: var(--font-size-ui);
  text-decoration: none;
}

.collection-workspace-nav a[aria-current="page"] {
  border-bottom-color: var(--text-strong);
  color: var(--text-strong);
  font-weight: 600;
}

.collection-workspace-nav a[aria-current="location"] {
  border-bottom-color: var(--border-strong);
  color: var(--text);
  font-weight: 600;
}

.collection-workspace-nav a:focus-visible,
.collection-breadcrumb a:focus-visible {
  /* Both ancestors clip overflow; keep the shared outline visible inside the target. */
  outline-offset: calc(0px - var(--focus-ring-width));
}

.language-switcher {
  display: flex;
  align-items: stretch;
  justify-content: flex-end;
  min-height: 64px;
  margin-inline-start: var(--space-4);
  white-space: nowrap;
}

.language-switcher-option { display: flex; align-items: center; }

.language-switcher button {
  min-width: var(--touch-target-min);
  min-height: var(--touch-target-min);
  padding: 0 var(--space-2);
  border: 0;
  background: transparent;
  color: var(--text-muted);
  font-size: var(--font-size-meta);
  cursor: pointer;
}

.language-switcher button[aria-pressed="true"] {
  color: var(--text-strong);
  font-weight: 600;
}

.language-switcher-divider { color: var(--border-strong); }

.collection-trail { border-bottom: 1px solid var(--border); }
.collection-trail-inner {
  max-width: var(--page-max-width);
  margin: 0 auto;
  padding-inline: var(--space-4);
}
.collection-breadcrumb { padding: 0; }
.collection-breadcrumb ol {
  display: flex;
  align-items: center;
  min-width: 0;
  margin: 0;
  padding: 0;
  overflow: hidden;
  list-style: none;
  color: var(--text-muted);
  font-size: var(--font-size-meta);
}
.collection-breadcrumb li { display: flex; align-items: center; min-width: 0; }
.collection-breadcrumb li + li::before { content: "›"; margin-inline: var(--space-2); color: var(--border-strong); }
.collection-breadcrumb a {
  display: inline-flex;
  align-items: center;
  min-width: var(--touch-target-min);
  min-height: var(--touch-target-min);
  color: var(--text);
  text-decoration: none;
}
.collection-breadcrumb [aria-current="page"] {
  display: block;
  overflow: hidden;
  color: var(--text-strong);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
```

Add `--font-serif` beside `--font-sans`, using the same serif stack as `docs/design/design-system.css`.

- [ ] **Step 4: Separate the page-content and shell-density breakpoints**

Keep the existing `@media (max-width: 47.9375rem)` page-content breakpoint, but delete its
`.collection-breadcrumb` declaration so only the responsive `main` padding remains. Create a
separate `@media (max-width: 51.9375rem)` block for shell density and target
`.collection-trail-inner`, never `.collection-breadcrumb`, so trail padding is applied exactly once.
The 52rem shell breakpoint must not change `main` or any page-content selector:

```css
@media (max-width: 47.9375rem) {
  main { padding: var(--space-3); }
}

@media (max-width: 51.9375rem) {
  .appbar-inner { min-height: 56px; padding-inline: var(--space-3); }
  .app-wordmark-full, .locale-label-full { display: none; }
  .app-wordmark-short, .locale-label-short { display: inline; }
  .collection-workspace-nav { margin-inline-start: var(--space-2); padding-inline-start: var(--space-2); }
  .collection-workspace-nav a { padding-inline: var(--space-2); }
  .language-switcher { min-height: 56px; margin-inline-start: var(--space-2); }
  .collection-trail-inner { padding-inline: var(--space-3); }
}
```

Do not add `overflow-x: hidden` to `html`, `body`, `#root`, or `main`; that would hide a regression instead of fixing it.

- [ ] **Step 5: Run token, typecheck, and focused shell tests**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/design-tokens.test.ts packages/web/src/components/AppBar.test.tsx packages/web/src/components/AppShell.test.tsx packages/web/src/components/CollectionWorkspaceLayout.test.tsx packages/web/src/components/LanguageSwitcher.test.tsx
npm run typecheck
```

Expected: PASS.

- [ ] **Step 6: Commit the styling**

```fish
git add packages/web/src/styles.css packages/web/src/design-tokens.test.ts
git commit -m "refactor(web): align the shell with the design system"
```

---

### Task 7: Lock accessibility, responsive layout, and production-shell behavior

**Files:**
- Modify: `packages/web/src/components/AppShell.test.tsx`
- Modify: `packages/web/src/e2-accessibility.test.tsx`
- Create: `packages/web/e2e/shared-shell.spec.ts`
- Modify: `packages/web/e2e/published-shell.spec.ts`
- Modify: `packages/web/e2e/gate-3b-layout.spec.ts`
- Modify: `packages/web/e2e/gate-5-published-reasoning.spec.ts`
- Modify: `packages/web/e2e/theme-summaries-published.spec.ts`

- [ ] **Step 1: Add an axe assertion for the complete shell**

In `AppShell.test.tsx`, import `axe` from `vitest-axe`, render a multi-book workspace route, and run:

```tsx
const result = expect(await axe(document.body)) as unknown as { toHaveNoViolations(): void };
result.toHaveNoViolations();
```

Ensure the rendered route includes the app bar, locale group, workspace nav, nested breadcrumb, live region, skip link, and one `main` landmark.

- [ ] **Step 2: Add both locales to the existing accessibility matrix**

Extend `e2-accessibility.test.tsx` so one Collection top-level route and one guided Explore detail run under both `zh-CN` and `en-US`. Assert one primary workspace navigation, zero breadcrumb on the top-level route, one breadcrumb on the detail route, and no axe violations.

- [ ] **Step 3: Add the browser layout suite**

Create `shared-shell.spec.ts`. Use `registerE2RuntimeFixtures(page)` and test 320×568, 768×1024, and 1440×900. For every viewport:

```ts
await page.goto(`/collections/${E2_ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);
await expect(page.locator(".appbar")).toBeVisible();
await expect(page.locator(".collection-breadcrumb")).toHaveCount(0);
await expect(page.locator(".collection-workspace-nav")).toBeVisible();
await expect(page.locator(".language-switcher")).toBeVisible();

const overflow = await page.evaluate(() => ({
  scrollWidth: document.documentElement.scrollWidth,
  clientWidth: document.documentElement.clientWidth,
}));
expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

for (const selector of [".app-wordmark", ".collection-workspace-nav a", ".language-switcher button"]) {
  const box = await page.locator(selector).first().boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}
```

Focus the first workspace link and inspect its computed style. Assert that the outline is present and
its offset is `-2px`, proving the focus indicator stays inside the horizontally scrolling navigation
rather than being clipped. Repeat this assertion for the breadcrumb link after navigating to the
detail route below.

Then navigate to `/explore/opening-moves`; assert the breadcrumb contains an Explore link and the authored MethodChain title, while the Explore app-bar item uses `aria-current="location"`.

On that detail route, run this additional check for the breadcrumb target that is absent on
`full-graph`:

```ts
const breadcrumbBox = await page.locator(".collection-breadcrumb a").boundingBox();
expect(breadcrumbBox).not.toBeNull();
expect(breadcrumbBox!.width).toBeGreaterThanOrEqual(44);
expect(breadcrumbBox!.height).toBeGreaterThanOrEqual(44);
```

At 320 px assert `.app-wordmark-short` and `.locale-label-short` are visible, the full labels are
hidden, and horizontal scrolling is confined to `.collection-workspace-nav` when required. At
768 px assert the same compact shell labels while `[data-testid="knowledge-canvas"]` (the existing
desktop content branch at `48rem`) is visible and `main` still has the desktop `24px` inline padding.
At 1440 px assert the full brand and locale labels. This locks the intentional desktop-content +
compact-shell interval documented in Task 1 without moving page-content spacing to 52rem.

- [ ] **Step 4: Migrate every existing locale-control E2E selector**

In `gate-3b-layout.spec.ts`, replace the removed select target:

```ts
await assertAtLeastTouchTarget(page, ".language-switcher button");
```

In both published spec files, add this exact helper after their constants/imports:

```ts
async function chooseChineseInterface(page: import("@playwright/test").Page): Promise<void> {
  const switcher = page.getByRole("group", { name: /界面语言|Interface language/i });
  await switcher.getByRole("button", { name: "简体中文" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
}
```

Replace the one `.language-switcher select` call in `gate-5-published-reasoning.spec.ts` and all
three occurrences in `theme-summaries-published.spec.ts` with:

```ts
await chooseChineseInterface(page);
```

Then verify no Playwright spec still depends on the deleted control:

```fish
if rg -n '\.language-switcher select|selectOption\("zh-CN"\)' packages/web/e2e
  echo "legacy locale selector remains" >&2
  exit 1
end
```

Expected: `rg` finds no match and the fish conditional exits 0.

- [ ] **Step 5: Run the dev-server E2E suites**

```fish
npm run test:e2e --workspace @bkg/web -- shared-shell.spec.ts gate-3b-layout.spec.ts
```

Expected: PASS at all three shared-shell viewports, and the existing Gate 3b touch-target journey
passes against locale buttons rather than the removed select.

- [ ] **Step 6: Extend the real published shell smoke**

In the first `published-shell.spec.ts` journey, after the formal Overview is visible, assert:

```ts
await expect(page.locator(".appbar")).toBeVisible();
await expect(page.locator(".appbar .app-wordmark")).toHaveAttribute("href", "/collections");
await expect(page.locator(".appbar .collection-workspace-nav")).toBeVisible();
await expect(page.locator(".app-nav")).toHaveCount(0);
await expect(page.locator(".collection-breadcrumb")).toHaveCount(0);
```

Add a deep formal Book Map navigation and assert the nested `Overview › <book title>` trail appears after an actual production build/publish, with no `/assets/` or `/data/` errors.

- [ ] **Step 7: Run accessibility and all affected published checks**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/components/AppShell.test.tsx packages/web/src/e2-accessibility.test.tsx
npm run test:e2e:published --workspace @bkg/web -- published-shell.spec.ts gate-5-published-reasoning.spec.ts theme-summaries-published.spec.ts
```

Expected: PASS. The published command rebuilds Web and performs all-route publish before starting
the static server; it must not reuse an existing port-4173 server. Both previously select-dependent
formal journeys now exercise the button control.

- [ ] **Step 8: Commit the regression gates**

```fish
git add packages/web/src/components/AppShell.test.tsx packages/web/src/e2-accessibility.test.tsx packages/web/e2e/shared-shell.spec.ts packages/web/e2e/published-shell.spec.ts packages/web/e2e/gate-3b-layout.spec.ts packages/web/e2e/gate-5-published-reasoning.spec.ts packages/web/e2e/theme-summaries-published.spec.ts
git commit -m "test(web): lock the responsive published shell"
```

---

### Task 8: Run the whole-branch verification and review the migration boundary

**Files:**
- Review only: all files changed by Tasks 1–7

- [ ] **Step 1: Run the complete Web/component regression**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npm test -- packages/web/src
```

Expected: all Web Vitest tests pass.

- [ ] **Step 2: Run repository static checks and production build**

```fish
npm run typecheck
npm run lint
npm run build
npm run check:bundle --workspace @bkg/web
git diff --check HEAD~8..HEAD
```

Expected: every command exits 0. The ranged diff check inspects all eight commits even though the
worktree is clean. The real built-artifact bundle check confirms React Flow and page-specific chunks
remain lazy.

- [ ] **Step 3: Run the shell browser gates together**

```fish
npm run test:e2e --workspace @bkg/web -- shared-shell.spec.ts gate-3a-layout.spec.ts gate-3b-layout.spec.ts
```

Expected: PASS at 320, 768, and 1440 CSS px, including reduced-motion and forced-colors checks already present in the layout gates.

- [ ] **Step 4: Audit the non-goals mechanically**

```fish
if git diff --name-only HEAD~8..HEAD | rg "CollectionOverviewPage|BookMapPage|ExplorePage|KnowledgeCanvas|MethodChainView|NodeDetails"
  echo "page-content or visualization implementation crossed the migration boundary" >&2
  exit 1
end
```

Expected: no page-content or visualization implementation file is listed and the fish conditional
exits 0. Tests may mention those routes, but this Plan must not migrate their content.

- [ ] **Step 5: Confirm a clean worktree and story-shaped commits**

```fish
git status --short
git log --oneline -9
```

Expected: clean worktree and these conceptual commits in order: implementation plan, product contract,
breadcrumb model/canonical Explore predicate, breadcrumb rendering, locale control, app-bar composition,
shell styling, regression gates.

## Definition of Done

- Product spec describes the same one-row shell implemented by the formal Web app.
- The brand link is the only visible global Collections entry and always returns to `/collections`.
- Workspace destinations and locale controls share one sticky row without document overflow at 320 CSS px.
- The shared shell uses its documented `<52rem` density breakpoint independently from the existing `48rem` page-content breakpoint, including the tested 768px overlap state.
- Overview, Connections, canonical `full-graph` Knowledge Panorama, Skill, and Sources show no redundant breadcrumb; a guided `defaultCanvasPresetKey` still shows Explore detail state.
- Multi-book Book Map and guided Explore details show the correct two-segment breadcrumb.
- Nested workspace ownership uses `aria-current="location"`; exact destinations use `aria-current="page"`.
- Locale switching remains real, persisted, translated, and synchronized with `<html lang>`.
- No dev or published Playwright journey references the removed `.language-switcher select`; Gate 3b, Gate 5 reasoning, and theme-summary journeys use the accessible locale buttons.
- Every visible shell interaction target, including the narrow `BKG` wordmark and breadcrumb link, is at least 44×44 CSS px.
- Every Vitest invocation uses the documented Node 26 Web Storage execution parameter, so failures describe the intended test state rather than bootstrap noise.
- All page content, data contracts, graph behavior, and topic-reading behavior remain unchanged.
- Vitest, axe, Playwright dev E2E, production build, bundle policy, and published-shell smoke are green.
