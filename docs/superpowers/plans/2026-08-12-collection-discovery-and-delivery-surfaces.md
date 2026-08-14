# Collection Discovery and Delivery Surfaces Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the Collection list, Collection Skill, and Sources routes into the approved page system so users can find a Collection, understand and invoke its Skill, read local chapters, and audit portable evidence without losing any existing safety or deep-link behavior.

**Architecture:** Preserve the three existing authority boundaries: `/collections` performs one `index.json` request, the Skill route reads only a strict manifest plus manifest-whitelisted files, and Sources reads portable runtime data while fetching full local chapter text only for the selected ready book/chapter. Add pure presentation models for list filtering, Skill delivery metadata, and portable evidence coverage; extend `CollectionSkillManifest` once so module labels and Web targets are compiler-authored instead of inferred from filenames or Markdown.

**Tech Stack:** React 19, React Router 7 data routes, TypeScript 5.7, Zod, react-i18next, repository design tokens, Vitest/Testing Library/vitest-axe, Playwright, Vite 5.

---

## Prerequisites and scope

Execute this plan only after these plans are implemented and their full regressions pass:

1. `2026-08-12-shared-page-shell-and-design-system.md`
2. `2026-08-12-explore-index-and-knowledge-panorama.md`
3. `2026-08-13-explore-demo-visual-convergence.md`
4. `2026-08-12-guided-reading-view.md`

Before Task 1, commit this plan by itself:

```fish
git add docs/superpowers/plans/2026-08-12-collection-discovery-and-delivery-surfaces.md
git commit -m "docs(plan): define collection discovery and delivery surfaces"
```

This is **Plan 4** of the page refactor. It owns only:

| Route | Surface after this plan |
| --- | --- |
| `/collections` | searchable, deterministically sortable Collection directory |
| `/collections/:routeKey/skill` | delivery-first Skill page with invocation, authored modules, and secondary safe file browser |
| `/collections/:routeKey/sources` | two-mode local reader and portable evidence index |

It does not change Collection overview, Connection Catalog, Book Map, Knowledge Panorama, guided
reading views, curation, ChapterDigest contents, node selection, relation truth, or local-source
storage. It does not add Agent or LLM calls to the browser.

## Normative visual sources

The implementation must reproduce the composition, reading order, hierarchy, density, line work,
and responsive collapse of these approved prototypes while consuming real runtime data:

- Collection directory: `docs/design/explore-samples/o-collection-list-codex.html`
  (`sha256:c2175116f145b2212907a0f4948a5dbeaf300638e8cd668e4dd54636f64c6df9`)
- Skill delivery: `docs/design/explore-samples/n-skill-codex.html`
  (`sha256:b929095f58e21aa1fd9833e937f0cdee8fc3fee5264501212575a5898042fc16`)
- Sources: `docs/design/explore-samples/m-sources-codex.html`
  (`sha256:2620d572e67827af68f209c246badd26f10ad3a0fbc67712ef5c19972d7ead0e`)
- shared shell and typography: `docs/design/design-system.html`
  (`sha256:82cd3324472dc12e4f91ba3215cba933fea039a3e7cce8e21e101f4c02404492`)
  and `docs/design/design-system.css`.

These files are visual sources of truth, not loose inspiration. An implementation that preserves
the loaders and interactions but turns the directory into a card grid, makes the Skill page a
dashboard, or turns Sources into disconnected coverage cards fails acceptance. Production uses real
route loaders, i18n, URL state, runtime validation, unavailable states, and existing safe
Markdown/file navigation. Prototype data, inline `:root` tokens, hard-coded Collection names,
prototype-only notes, and duplicate shell markup are not copied. The shared shell from Plan 1 owns
the application bar, workspace navigation, locale switcher, and breadcrumbs.

## Fixed product decisions

### Collection directory

- The page still loads only `/data/index.json`; search and sort are entirely local projections.
- Search NFKC-normalizes Collection name, description, and published short book titles, splits the
  normalized query on whitespace, and requires every non-empty query token to occur somewhere in
  the combined searchable text. Thus `哈佛 商学院` matches `哈佛商学院谈判课` without removing
  meaningful whitespace from the indexed text.
- `q` and `sort` are URL parameters. Valid sort values are `name`, `relations`, and `books`.
- The default is `name`, using an `Intl.Collator` for the active UI locale. Cross-book relation count
  is visible information, not a default value ranking; a one-book Collection is not penalized.
- The canonical URL omits the default sort: absent `sort` and `sort=name` both mean name ordering,
  but normalization removes `sort=name`. Selecting Name deliberately deletes `sort` with a push;
  invalid sort values are also deleted with replace.
- Search input changes use history `replace`; a deliberate sort change uses history `push`.
- Invalid `sort` is normalized to `name` with `replace`. Empty `q` is removed from the URL.
- An empty published index and a non-empty index with zero filtered results are distinct states.
- A multi-book card links to its overview. A single-book card retains the existing direct Book Map
  destination. The whole card remains one semantic link.
- “Card” is only the existing component/API name. Visually, each Collection is an editorial ruled
  row: the list begins with a 2px ink rule, rows are divided by 1px rules, and there is no enclosing
  card border, radius, shadow, or grid of tiles.
- The fixed page order is eyebrow → display title → lede → search/sort controls → result tally →
  ruled Collection list. Search and sort share a 44rem control row; the list uses the full page
  measure.
- On desktop, each Collection row is a two-column grid: name/description/book titles on the left,
  compact relation/book/view/Skill facts right-aligned on the right. At the content collapse
  breakpoint it becomes one column and the facts align left without changing semantic order.

### Collection Skill delivery

- The route remains a read-only view of the published Skill; it never installs a Skill or calls an
  Agent.
- The primary action copies a localized invocation example containing `manifest.key`. Downloading
  `SKILL.md` remains available as a secondary action.
- Capabilities come only from `manifest.capabilities`; false values remain visible and honest.
- Module title, category, conclusion, and Web target are compiler-authored manifest fields. The Web
  must not parse a module Markdown heading, humanize a slug, or join with `ViewIndex` to invent them.
- In multi-book mode, a module row opens its corresponding formal guided Web surface. Existing
  single-book routing deliberately redirects every Collection-level `/explore/*` path to Book Map,
  so a single-book MethodChain module publishes `webPath=null` rather than a misleading guided link;
  its formal module source remains available through the secondary file browser. Authored Canvas
  modules are rejected for single-book delivery because their `question`/`cross_book` categories and
  Collection-level Canvas destinations would both be false claims.
- The full safe file browser is preserved under a collapsed native `<details>` disclosure. `?file=`,
  fragment navigation, abort behavior, manifest whitelist, invalid-path replacement, desktop tree,
  and mobile Overlay behavior remain unchanged.
- Clipboard failure produces a localized non-blocking message and leaves the invocation text visible
  for manual copying.
- The fixed page order is eyebrow → Skill name → lede → mode/book/file/module facts → one dominant
  “如何使用” panel → capabilities → authored modules → collapsed technical files. Do not move the
  file tree ahead of invocation or modules.
- “如何使用” is the only large bordered action panel. It uses one text/action split on wide screens
  and one column on narrow screens; visible invocation text remains the dominant object, copy is the
  primary button, and `SKILL.md` download is a quieter secondary action in the same action group.
- Capabilities form a compact auto-fill grid of 2px-radius status rows. Modules form one ruled
  editorial list with title and conclusion on the left and category/availability/actions on the
  right; they are not independent cards. The technical browser begins with a 2px ink rule and is
  collapsed by default.

### Sources: reader and evidence index

- `mode=reader|evidence` is URL-backed; missing/invalid mode normalizes to `reader` using replace.
- Reader mode preserves the current three-state local-source contract and fetches one full chapter
  only after resolving a ready book and chapter.
- Evidence mode uses only portable `BookRuntime`, `sources.json`, and `nodes.json`. It works even when
  local source is unavailable or mismatched and never fetches `/local-sources`.
- `book`, `chapter`, and `source` keep their current identity meanings, but each mode resolves its
  active selection from its own authority. Evidence mode uses the portable model only: a valid
  `book` wins, otherwise the first book by `displayIndex`; a valid chapter in that book wins,
  otherwise the first outline chapter by `order`; a source survives only when it belongs to that
  exact book/chapter. Reader mode alone performs local availability resolution. Switching books
  clears source and selects the destination mode's first valid chapter; changing chapter clears
  source.
- Reader mode shows the current complete local chapter, typography controls, source anchor highlight,
  and back-links to referencing nodes.
- Evidence mode shows, per book, `ready outline chapters / total outline chapters`, SourceSpan count,
  and a chapter-grouped source list. It does not claim semantic-unit or promoted-node counts because
  those values are absent from portable runtime data.
- A source row displays only the bounded `SourceSpan.quote`, labels it as a location excerpt rather
  than complete original text, resolves referenced node titles from `nodes.json`, and links to
  `mode=reader&book=...&chapter=...&source=...`.
- If that destination lacks ready local source, the reader shows the existing honest unavailable or
  mismatch state. The evidence index itself remains usable.
- Above `62rem`, chapter navigation is a sticky rail. Between `48rem` and `62rem`, the rail is
  replaced by one native `.source-chapter-select` before the content. Below the structural `48rem`
  breakpoint, chapter selection uses the existing mobile Overlay/context control. The select and
  Overlay are mutually exclusive, preserve the same URL-backed chapter identity, and the page never
  renders dozens of chapters before the content.
- The fixed page order is eyebrow → title → lede → two-segment mode switch → horizontally scrollable
  book selector → mode body. The mode switch is a single 36rem, two-column control whose selected
  half uses the ink surface; it is not a pair of detached pills.
- In evidence mode, compact book coverage rows appear between the book selector and chapter
  workspace. Each row uses a 3px book-color leading rule, numbered book identity, precise counts,
  and a thin progress bar. Coverage rows are factual and restrained, not dashboard KPI cards.
- The desktop chapter workspace is a 20rem sticky chapter rail plus one flexible content column.
  Chapter/source content uses a 2px section rule, compact source sheets, a restrained 2px quote
  rule, and inline knowledge-point backlinks. Reader mode uses the same shell but omits coverage
  rows and preserves the existing long-form reading measure.
- The Sources workspace collapses from two columns at `62rem` so the 20rem rail and readable content
  are never squeezed. This is a route-specific workspace-density breakpoint, not a replacement for
  the shared `48rem` content/mobile behavior: below `48rem`, chapter selection still uses the
  existing mobile Overlay/context control required above.

## Runtime contract: CollectionSkillManifest v4

Keep `moduleKeys` for the Agent-facing Skill topology and add a strict `modules` projection for Web
delivery. Both arrays must describe exactly the same sorted keys.

```ts
type CollectionSkillModule = {
  moduleKey: string;
  title: string;
  category: "question" | "cross_book" | "method";
  conclusion: string;
  webPath: string | null;
};

type CollectionSkillManifestV4 = Omit<CollectionSkillManifestV3, "schemaVersion"> & {
  schemaVersion: 4;
  modules: readonly CollectionSkillModule[];
};
```

Canonical derivation:

```text
Canvas full-graph                              → no module
Canvas common-question or multi-perspective    → question
Canvas layered or local-bridge                 → cross_book
MethodChain                                    → method

Multi-book Canvas webPath      = /collections/<routeKey>/explore/knowledge-canvas?preset=<presetKey>
Multi-book MethodChain webPath     = /collections/<routeKey>/explore/<viewKey>
Single-book MethodChain webPath    = null
Single-book authored Canvas module = rejected
```

For every entry, `moduleKey` must equal the matching `modules/<moduleKey>.md` filename and a
`moduleKeys` member. `modules` is sorted by `moduleKey`, contains no duplicate key or non-null
`webPath`, and its complete key list equals `moduleKeys`. In multi-book mode, `webPath` must begin
with the exact encoded current Collection route prefix and may not contain a scheme, fragment,
backslash, or `..` segment; Schema refinement additionally enforces the category-specific exact
path shape shown above. In single-book mode every module category must be `method` and every
`webPath` must be null, matching the existing single-book Explore redirect contract rather than
pretending a module-specific Web surface exists.
`capabilities.authoredReasoningModules` must equal `(modules.length > 0)` in both directions; an
empty manifest cannot claim authored reasoning, and a non-empty module inventory cannot hide it.
Compiler output validation receives the authoritative `ViewIndex`, rebuilds the entire canonical
module projection from it, and deep-compares `moduleKey`, `title`, `category`, `conclusion`, and
`webPath`; schema-valid drift in any published display field is therefore rejected.

This changes a public runtime JSON contract, so Task 4 advances
`COMPILER_PUBLICATION_VERSION` from `1.8.0` to `1.9.0`. It does not change generated Skill file
contents, so `SKILL_TEMPLATE_VERSION` remains `skill-template-6`.

## Design-system contract

Production styles remain in `packages/web/src/styles.css`. Do not copy prototype tokens.

| Role | Token |
| --- | --- |
| Page title | `--font-size-display`, `--font-serif` |
| Collection/module title | `--font-size-item`, `--font-serif` |
| Section title | `--font-size-title`, `--font-serif` |
| Long reading text | `--font-size-prose`, `--font-serif`, `--line-height-prose` |
| Descriptions | `--font-size-meta`, `--font-sans` |
| Counts, paths, category labels | `--font-size-micro` or `--font-size-nano`, monospace stack |
| Controls | `--font-size-ui`, `--font-sans` |

All spacing uses `--space-1..8`, all colors use shared semantic/book tokens, and every interactive
target is at least `--touch-target-min` in both dimensions. Page content uses
`--page-max-width`; intro and chapter prose use `--content-max-width`; Collection controls use an
explicit `--delivery-control-max-width: 44rem` shared root token. Plan 3's `--radius-sheet: 2px` is
the only radius for route-owned bordered sheets. The content structural breakpoint remains `48rem`;
the independent shared-shell density breakpoint remains `51.9375rem`; Sources alone collapses its
wide chapter workspace at `62rem` as documented above. At 320 CSS px and 200% text zoom there is no
document-level horizontal overflow.

The exact visual compositions are fixed:

```text
Collection directory
  editorial header
  search + sort (44rem)
  result tally
  full-width ruled rows (never cards or tiles)

Collection Skill
  editorial header + facts
  one invocation panel
  compact capability grid
  ruled module list
  collapsed technical files

Sources
  editorial header
  two-part mode switch
  horizontal book selector
  evidence coverage rows only in evidence mode
  sticky chapter rail + one content column
```

Page-owned rules must not introduce rounded card families, decorative gradients, shadows, or local
font-size/color literals. Book color may identify book tabs and evidence coverage only; it may not
replace visible book number/title. Empty, unavailable, mismatch, loading, and clipboard-failure
states retain the same page grid and typography instead of falling back to unrelated generic cards.

### Visual convergence execution contract

The three prototype HTML files must be inspected as code before Tasks 3, 5, and 7 are implemented.
Do not infer their layout from screenshots or rebuild them from generic “editorial page” patterns:

```fish
rg -n "collection-tools|tally|rname|rdesc|rstats|skill-usage|facts|caps|mods|technical-details|source-modes|booktabs|covrow|chapnav|srcitem" \
  docs/design/explore-samples/o-collection-list-codex.html \
  docs/design/explore-samples/n-skill-codex.html \
  docs/design/explore-samples/m-sources-codex.html
```

Use this one-to-one role map. Production may add only real-data, i18n, safety, URL-state, and
accessibility semantics; it may not substitute a different visual component family.

| Prototype role / selector | Production owner | Required production selector |
| --- | --- | --- |
| directory `.eyebrow`, `h1`, `.lede` | `CollectionListPage` header | `.collection-list-eyebrow`, `.collection-list-header h1`, `.collection-list-lede` |
| `.collection-tools` | directory search/sort | `.collection-list-tools` |
| `.tally` | filtered result count | `.collection-list-tally` |
| `.list`, `.row`, `.rname`, `.rdesc`, `.rbooks`, `.rstats` | `CollectionCard` ruled row | `.collection-list`, `.collection-directory-row`, `.collection-directory-title`, `.collection-directory-description`, `.collection-directory-books`, `.collection-directory-facts` |
| Skill `.eyebrow`, `h1`, `.lede`, `.facts` | `SkillBrowserPage` header | `.skill-delivery-eyebrow`, `.skill-delivery-header h1`, `.skill-delivery-lede`, `.skill-delivery-facts` |
| `.skill-usage`, `.prompt`, `.copy-button` | invocation panel | `.skill-usage`, `.skill-invocation`, `.skill-copy-button` |
| `.caps`, `.cap` | capability inventory | `.skill-capability-list`, `.skill-capability-row` |
| `.mods`, `.mod`, `.modmain`, `.modt`, `.modcat`, `.modc` | authored modules | `.skill-modules-list`, `.skill-module-row`, `.skill-module-main`, `.skill-module-title`, `.skill-module-category`, `.skill-module-conclusion` |
| `.technical-details`, `.technical-body`, `.tree` | safe file browser | `.skill-technical`, `.skill-technical-body`, existing safe tree selectors |
| Sources `.eyebrow`, `h1`, `.lede` | `SourceBrowserPage` header | `.source-browser-eyebrow`, `.source-browser-header h1`, `.source-browser-lede` |
| `.source-modes` | reader/evidence switch | `.source-mode-switch` |
| `.booktabs` | portable book selection | `.source-book-strip` |
| `.cov`, `.covrow`, `.bar` | evidence coverage | `.source-coverage`, `.source-coverage-row`, `.source-coverage-bar` |
| `.layout`, `.chapnav`, `.chapter-select` | chapter workspace | `.source-workspace`, `.source-chapter-rail`, `.source-chapter-select` |
| `.srcitem`, `.srcq`, `.srcloc`, `.usedby` | evidence source row | `.source-evidence-item`, `.source-evidence-quote`, `.source-evidence-location`, `.source-evidence-nodes` |

All three routes are **normal reading-density pages**. They retain the root prose/meta/line-height
tokens and never apply `.mode-expert` or the panorama's local density overrides. Density comes from
using micro/nano roles for facts, counts, paths, coverage, and chapter navigation—not from shrinking
the whole route. Reader chapter text always remains prose density. The Skill invocation uses mono;
the bounded source quote remains compact sans prose, exactly as mapped by the prototype.

For every mapped role, preserve the prototype's DOM order, serif/sans/mono role, token-resolved
size, weight, line height, color role, measure, rules, alignment, and spacing relationships. Also:

- directory rows remain a single ruled list and facts never become floating cards;
- the Skill invocation remains the only dominant bordered panel;
- reader/evidence controls remain one joined two-segment switch;
- Sources retains its horizontal book strip and sticky chapter rail rather than replacing either
  with a generic select on desktop;
- route roots align to the shared shell content edges exactly once—do not add route padding on top
  of `CollectionWorkspaceLayout` padding or negative margins to compensate;
- fallback states use the same mapped shell and section positions as populated states.

Using the same token names is not sufficient acceptance. A different valid token, a later cascade
override, an extra spacing wrapper, a card treatment replacing a ruled row, or a different mobile
order is a visual failure. Task 8 locks declarations and selector ownership; Task 9 verifies final
browser-computed styles, geometry, and screenshots.

---

### Task 1: Record the directory, Skill delivery, and source-mode contracts

**Files:**
- Modify: `docs/product/product-spec.md`
- Create: `packages/web/src/collection-delivery-product-contract.test.ts`
- Create: `packages/web/src/collection-delivery-visual-contract.test.ts`

- [ ] **Step 1: Write the failing product contract test**

Create `packages/web/src/collection-delivery-product-contract.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const spec = readFileSync(new URL("../../../docs/product/product-spec.md", import.meta.url), "utf8");

describe("Collection discovery and delivery product contract", () => {
  it("locks local Collection search and neutral default ordering", () => {
    expect(spec).toContain("Collection 列表搜索只匹配 index.json 已发布的名称、说明和策展短书名");
    expect(spec).toContain("默认按当前 UI locale 的名称排序，不以跨书关系数量作为价值排名");
  });

  it("locks compiler-authored Skill module delivery metadata", () => {
    expect(spec).toContain("Skill 模块标题、类别、结论和网页目标由 Compiler 写入严格 manifest");
    expect(spec).toContain("Web 不从文件名或 Markdown 标题猜测模块展示信息");
    expect(spec).toContain("单书 MethodChain 模块的 webPath 为 null，不生成会被重定向的虚假导读链接");
  });

  it("separates local reading from portable evidence audit", () => {
    expect(spec).toContain("原文阅读受 ready / unavailable / mismatch 三态约束");
    expect(spec).toContain("证据索引只读取 portable runtime，在本地原文不可用时仍可浏览");
    expect(spec).toContain("SourceSpan.quote 是限长定位片段，不冒充完整章节原文");
  });

  it("locks the three delivery layouts to their approved prototypes", () => {
    expect(spec).toContain("Collection delivery visual source: o-collection-list-codex.html");
    expect(spec).toContain("Collection directory: one full-width ruled list, never a card grid");
    expect(spec).toContain("Skill delivery: one invocation panel followed by capability grid and ruled modules");
    expect(spec).toContain("Sources: segmented mode, horizontal books, sticky chapter rail and one content column");
    expect(spec).toContain("delivery routes use normal reading density, not panorama expert density");
    expect(spec).toContain("prototype selector roles map one-to-one to delivery production components");
  });
});
```

Create `collection-delivery-visual-contract.test.ts` using `createHash("sha256")`. Resolve the four
files from `import.meta.url`, verify the exact hashes under “Normative visual sources”, and assert
these structural landmarks:

```ts
const landmarks = {
  directory: ["collection-tools", "tally", "list", "row"],
  skill: ["skill-usage", "caps", "mods", "technical-details"],
  sources: ["source-modes", "booktabs", "cov", "chapnav", "layout"],
} as const;
```

This test intentionally reads only design artifacts and product text. It does not make prototype
HTML part of the production bundle.

- [ ] **Step 2: Run the test and verify it fails**

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/collection-delivery-product-contract.test.ts packages/web/src/collection-delivery-visual-contract.test.ts
```

Expected: FAIL because the new exact contract sentences are absent.

- [ ] **Step 3: Update the product specification**

In `docs/product/product-spec.md`:

1. Replace §6.1's statement that search/filter controls are deferred with the URL-backed local
   search and three-value sort contract above.
2. Replace §6.9's file-browser-first wireframe with delivery-first order:
   `title/description → invocation → capabilities → modules → collapsed complete files`.
3. Add the manifest-v4 module projection and its single-truth constraints to §6.9 and §8.7,
   including null Web targets for single-book MethodChains and rejection of single-book authored
   Canvas modules.
4. Split §6.10 into “原文阅读” and “证据索引”, including the local/portable boundary and the exact
   coverage formula.
5. Add the approved references and design-system role table to the page implementation notes.
6. Add the exact visual composition and route-specific `62rem` Sources workspace-collapse contract
   from this plan verbatim, including the rule that directory/module entries are ruled rows rather
   than cards and that only the Skill invocation is a dominant panel.
7. Add these exact searchable tokens:

```text
Collection delivery visual source: o-collection-list-codex.html。
Collection directory: one full-width ruled list, never a card grid。
Skill delivery: one invocation panel followed by capability grid and ruled modules。
Sources: segmented mode, horizontal books, sticky chapter rail and one content column。
delivery routes use normal reading density, not panorama expert density。
prototype selector roles map one-to-one to delivery production components；使用共享 token 不能替代
对最终计算样式、页面边界和原型构图的验证。
```

- [ ] **Step 4: Run the contract test**

Run the Step 2 command.

Expected: PASS.

- [ ] **Step 5: Commit**

```fish
git add docs/product/product-spec.md packages/web/src/collection-delivery-product-contract.test.ts packages/web/src/collection-delivery-visual-contract.test.ts
git commit -m "docs(product): define collection delivery surfaces"
```

---

### Task 2: Add the pure Collection directory query model

**Files:**
- Create: `packages/web/src/collections/collection-list-model.ts`
- Create: `packages/web/src/collections/collection-list-model.test.ts`

- [ ] **Step 1: Write the failing model tests**

Create `packages/web/src/collections/collection-list-model.test.ts` with two Collection fixtures and
these cases:

```ts
import { describe, expect, it } from "vitest";
import { filterAndSortCollections, parseCollectionListQuery } from "./collection-list-model.js";

describe("parseCollectionListQuery", () => {
  it("normalizes empty query and invalid sort", () => {
    expect(parseCollectionListQuery(new URLSearchParams("q=%20&sort=score"))).toEqual({ q: "", sort: "name" });
  });
});

describe("filterAndSortCollections", () => {
  it("matches NFKC-normalized name, description, and book title", () => {
    expect(filterAndSortCollections(collections, { q: "哈佛 商学院", sort: "name" }, new Intl.Collator("zh-CN"))
      .map((entry) => entry.routeKey)).toEqual(["negotiation-strategy--a13f2c"]);
  });

  it("defaults to locale name ordering and supports explicit count sorts", () => {
    expect(filterAndSortCollections(collections, { q: "", sort: "name" }, new Intl.Collator("zh-CN"))
      .map((entry) => entry.name)).toEqual(["谈判策略", "再生种植知识"]);
    expect(filterAndSortCollections(collections, { q: "", sort: "relations" }, new Intl.Collator("zh-CN"))[0]!.crossBookEdgeCount).toBe(8);
    expect(filterAndSortCollections(collections, { q: "", sort: "books" }, new Intl.Collator("zh-CN"))[0]!.bookCount).toBe(2);
  });

  it("uses routeKey after a count tie and collator-equivalent names", () => {
    const equivalentNameCollator = { compare: () => 0 } as Intl.Collator;
    const tied = collections.map((entry, index) => ({
      ...entry,
      name: index === 0 ? "Alpha" : "Ａｌｐｈａ",
      crossBookEdgeCount: 4,
      bookCount: 2,
    })).reverse();
    for (const sort of ["name", "relations", "books"] as const) {
      expect(filterAndSortCollections(tied, { q: "", sort }, equivalentNameCollator)
        .map((entry) => entry.routeKey)).toEqual([...tied.map((entry) => entry.routeKey)].sort());
    }
  });
});
```

Use real `DistIndex["collections"][number]` shapes in the fixture. Include one full-width Unicode
query so NFKC behavior is exercised.

- [ ] **Step 2: Run the model test and verify it fails**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/collections/collection-list-model.test.ts
```

Expected: FAIL because the module does not exist.

- [ ] **Step 3: Implement the model**

Create `collection-list-model.ts` with these public types and functions:

```ts
import type { DistIndex } from "@bkg/schema";

export type CollectionListSort = "name" | "relations" | "books";
export type CollectionListQuery = { readonly q: string; readonly sort: CollectionListSort };
type Entry = DistIndex["collections"][number];

function normalize(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
}

function queryTokens(value: string): readonly string[] {
  const normalized = normalize(value);
  return normalized.length === 0 ? [] : normalized.split(" ");
}

function compareRouteKey(left: Entry, right: Entry): number {
  return left.routeKey < right.routeKey ? -1 : left.routeKey > right.routeKey ? 1 : 0;
}

export function parseCollectionListQuery(params: URLSearchParams): CollectionListQuery {
  const q = normalize(params.get("q") ?? "");
  const candidate = params.get("sort");
  return { q, sort: candidate === "relations" || candidate === "books" ? candidate : "name" };
}

export function filterAndSortCollections(
  collections: readonly Entry[],
  query: CollectionListQuery,
  collator: Intl.Collator,
): Entry[] {
  const tokens = queryTokens(query.q);
  const filtered = collections.filter((entry) => {
    if (tokens.length === 0) return true;
    const haystack = normalize([entry.name, entry.description, ...entry.books.map((book) => book.title)].join(" "));
    return tokens.every((token) => haystack.includes(token));
  });
  const compareNameThenKey = (left: Entry, right: Entry): number =>
    collator.compare(left.name, right.name) || compareRouteKey(left, right);
  return [...filtered].sort((left, right) => {
    if (query.sort === "relations") return right.crossBookEdgeCount - left.crossBookEdgeCount || compareNameThenKey(left, right);
    if (query.sort === "books") return right.bookCount - left.bookCount || compareNameThenKey(left, right);
    return compareNameThenKey(left, right);
  });
}
```

- [ ] **Step 4: Run the test**

Run the Step 2 command.

Expected: PASS.

- [ ] **Step 5: Commit**

```fish
git add packages/web/src/collections/collection-list-model.ts packages/web/src/collections/collection-list-model.test.ts
git commit -m "feat(web): add collection directory query model"
```

---

### Task 3: Recompose the Collection list page

**Files:**
- Modify: `packages/web/src/pages/CollectionListPage.tsx`
- Modify: `packages/web/src/pages/CollectionListPage.test.tsx`
- Modify: `packages/web/src/components/CollectionCard.tsx`
- Create: `packages/web/src/components/CollectionCard.test.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`

- [ ] **Step 1: Add failing page tests**

Extend `CollectionListPage.test.tsx` to assert:

```ts
it("searches locally without fetching another runtime file", async () => {
  const fetchSpy = vi.fn(async () => okResponse({ schemaVersion: 1, collections: [MULTI_BOOK_COLLECTION, SECOND_COLLECTION] }));
  vi.stubGlobal("fetch", fetchSpy);
  const user = userEvent.setup();
  renderPage("/collections");
  await user.type(await screen.findByRole("searchbox", { name: "搜索书单" }), "哈佛");
  expect(screen.getByText("谈判策略")).toBeTruthy();
  expect(screen.queryByText(SECOND_COLLECTION.name)).toBeNull();
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

it("normalizes invalid sort and distinguishes no matches from no published Collections", async () => {
  const router = renderPage("/collections?sort=score&q=不存在");
  expect(await screen.findByText("没有匹配的书单")).toBeTruthy();
  expect(router.state.location.search).toBe("?q=%E4%B8%8D%E5%AD%98%E5%9C%A8");
});
```

Update `renderPage(initialEntry = "/collections")` to return the memory router. Add tests for sort
selection, canonical removal of explicit `sort=name`, Back restoration, whole-card single/multi-book
destinations, keyboard activation, and axe in populated, filtered-empty, and published-empty states.
Also lock the visual hierarchy through semantic class/DOM assertions:

```ts
it("uses the approved editorial directory composition", async () => {
  renderPage("/collections");
  const main = await screen.findByRole("main");
  const page = main.querySelector(":scope > .collection-list-page");
  expect(page).not.toBeNull();
  expect(page!.querySelector(":scope > .collection-list-header + .collection-list-tools + .collection-list-tally + .collection-list"))
    .not.toBeNull();
  expect(page!.querySelector(".collection-card-grid")).toBeNull();
  expect(screen.getAllByRole("listitem")[0]!.querySelector("a.collection-directory-row"))
    .not.toBeNull();
});
```

In `CollectionCard.test.tsx`, require one link, `.collection-directory-main` before
`.collection-directory-facts`, and visible relation/book/view/Skill facts. Assert there is no
nested interactive target, card wrapper role, decorative image, or book-color-only identity.

- [ ] **Step 2: Run focused tests and verify failure**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/pages/CollectionListPage.test.tsx packages/web/src/components/CollectionCard.test.tsx
```

Expected: FAIL because search/sort controls and the directory composition are absent.

- [ ] **Step 3: Implement the page composition**

In `CollectionListPage.tsx`, put the route content on a single
`div.collection-list-page` directly inside AppShell's existing `main#main-content`; do not nest a
second `<main>`. Then:

- use `useSearchParams()` and `i18n.resolvedLanguage`;
- parse query with `parseCollectionListQuery`;
- create a memoized `Intl.Collator` and filtered rows;
- normalize invalid/empty params in an effect with `{ replace: true }`;
- render `.collection-list-header` containing eyebrow, display heading, and lede; then
  `.collection-list-tools[role=search]`, `.collection-list-tally`, semantic
  `ul.collection-list`, and the two distinct empty states in that exact order;
- update `q` with replace; update `sort` with push, setting only `relations`/`books` and deleting the
  parameter when the user selects `name`;
- keep the loader unchanged and perform no additional fetch.

In `CollectionCard.tsx`, preserve the existing `collectionHref()` and one-link structure. The
component name remains for compatibility, but its root output is exactly one
`li.collection-directory-item` containing one `a.collection-directory-row`. Inside the link,
render `.collection-directory-main` (`.collection-directory-title`, description, book titles)
first and
`.collection-directory-facts` (relation, book, view, Skill facts) second. Do not add an outer card
surface, nested CTA, chevron icon, border radius, or shadow. Do not use book colors or display
numbers because `DistIndex.books` intentionally has only `bookKey` and `title`.

The header has no hero illustration or metric cards. Search/sort stay left-aligned at the 44rem
control measure; the result tally has deliberate space before the 2px list rule. Rows use generous
vertical padding and hover only changes to the shared raised sheet surface. At narrow width, facts
move below the description and align left; no content is hidden or converted to horizontal cards.

Add exact bilingual keys under `collectionList` for eyebrow, lede, search label/placeholder, sort
label and three options, result summary, and filtered empty state.

- [ ] **Step 4: Run focused tests**

Run the Step 2 command.

Expected: PASS.

- [ ] **Step 5: Commit**

```fish
git add packages/web/src/pages/CollectionListPage.tsx packages/web/src/pages/CollectionListPage.test.tsx packages/web/src/components/CollectionCard.tsx packages/web/src/components/CollectionCard.test.tsx packages/web/src/i18n/locales/zh-CN/common.json packages/web/src/i18n/locales/en-US/common.json
git commit -m "feat(web): redesign the collection directory"
```

---

### Task 4: Publish CollectionSkillManifest v4 module delivery metadata

**Files:**
- Modify: `packages/schema/src/collection-skill-manifest.ts`
- Modify: `packages/schema/src/collection-skill-manifest.test.ts`
- Create: `packages/compiler/src/skill/build-module-manifest.ts`
- Create: `packages/compiler/src/skill/build-module-manifest.test.ts`
- Modify: `packages/compiler/src/skill/build-skill.ts`
- Modify: `packages/compiler/src/skill/build-skill.test.ts`
- Modify: `packages/compiler/src/skill/validate-skill-structure.ts`
- Modify: `packages/compiler/src/skill/validate-skill-structure.test.ts`
- Modify: `packages/compiler/src/validate-outputs.ts`
- Modify: `packages/compiler/src/validate-outputs.test.ts`
- Modify: `packages/compiler/src/emit-dist-data.ts`
- Modify: `packages/compiler/src/emit-dist-data.test.ts`
- Modify: `packages/compiler/src/p1a-formal-guides.test.ts`
- Modify: `packages/schema/src/publication.test.ts`
- Modify: `packages/web/e2e/runtime-fixtures.ts`
- Modify: `packages/web/src/components/CollectionWorkspaceLayout.test.tsx`
- Modify: `packages/web/src/data/skill-path.test.ts`
- Modify: `packages/web/src/e2-accessibility.test.tsx`
- Modify: `packages/web/src/pages/SkillBrowserPage.test.tsx`

- [ ] **Step 1: Inventory all manifest literals and version assertions**

```fish
rg -n 'schemaVersion:\s*3|schemaVersion"\s*:\s*3|moduleKeys|COMPILER_PUBLICATION_VERSION.*1\.8\.0' packages --glob '*.{ts,tsx,json}'
```

Compare the output with the explicit Files inventory above before editing. Every valid manifest
literal must receive `modules`; negative fixtures must first be valid v4 objects and then mutate
only the field under test. If the command finds a new direct manifest fixture, add its exact path to
this task before implementation rather than relying on an implicit migration set.

- [ ] **Step 2: Write failing schema boundary tests**

Add tests proving:

- a valid multi-book v4 manifest accepts one question, one cross-book, and one method module;
- a valid single-book manifest accepts an authored module only with `webPath=null`, and rejects a
  non-null Explore path or a `question`/`cross_book` category for that same module;
- v3 is rejected;
- keys differ from `moduleKeys`, duplicate keys/paths, wrong ordering, scheme/root/traversal paths,
  mismatched route prefix, category/path-formula mismatch, empty title/conclusion, and unknown
  category are rejected;
- `modules=[]` plus `authoredReasoningModules=true` is rejected;
- non-empty `modules` plus `authoredReasoningModules=false` is rejected;
- zero modules is valid only with `moduleKeys=[]` and `authoredReasoningModules=false`.

Run:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/schema/src/collection-skill-manifest.test.ts
```

Expected: FAIL because schema v4 and `modules` do not exist.

- [ ] **Step 3: Implement the strict schema**

Export `collectionSkillModuleSchema` and `CollectionSkillModule`. Define `moduleKey` with the existing
`semanticKeySchema`, `title`/`conclusion` as non-empty strings, the exact category enum, and
`webPath` as a nullable non-empty string; make the object strict. Add `modules` to the v4 manifest. In
`superRefine`, compare `modules.map(module => module.moduleKey)` byte-for-byte with `moduleKeys`,
derive mode from `sourceBookKeys.length`, and require every single-book module to have
`category="method"` and `webPath=null`. For
multi-book entries, validate the exact route prefix derived from
`skillBrowsePath.slice("dist/skills/".length)`, then require `question`/`cross_book` to equal the
Canvas formula with `preset=${encodeURIComponent(moduleKey)}` and `method` to equal the MethodChain
formula with `encodeURIComponent(moduleKey)` as the terminal segment. Keep all existing
whitelist/file/index invariants. Finally require:

```ts
manifest.capabilities.authoredReasoningModules === (manifest.modules.length > 0)
```

Report the issue at `capabilities.authoredReasoningModules` so a rejected manifest is diagnosable.

- [ ] **Step 4: Add compiler derivation tests**

In `build-module-manifest.test.ts`, assert the exact canonical array for fixtures containing each
category and reject a routeKey/ViewIndex mismatch, duplicate ViewIndex identities, or a non-authored conclusion. Assert Canvas
`full-graph` is absent, a `common-question` becomes `question`, bridge/layered Canvas becomes
`cross_book`, and MethodChain becomes `method`; titles and conclusions equal the matching
`viewIndex` entries and multi-book paths equal the fixed route formulas. Add a single-book fixture
with an authored MethodChain and assert the same metadata is retained with `webPath=null`. In
`build-skill.test.ts`, add the integration assertion that the manifest and generated `modules/*.md`
files use that exact complete projection.

- [ ] **Step 5: Implement compiler derivation**

Create `build-module-manifest.ts` as the single canonical projection. Export a pure
`buildSkillModuleManifestEntries({ routeKey, viewIndex, sourceBookCount })`. It must derive the complete inventory
directly from every Canvas entry whose `entry.kind !== "full-graph"` and every MethodChain entry in
`viewIndex.entries`; manifest `moduleKeys` must never be an input authority. First require
`sourceBookCount > 0` and `viewIndex.routeKey === routeKey`, then reject duplicate derived module
keys. If `sourceBookCount===1`, reject any non-full-graph Canvas entry because the public category
and Web route would be misleading. Apply the fixed kind-to-category table, require authored
title/conclusion, and emit a null path for a single-book MethodChain or the exact encoded route
formulas otherwise. Sort by `moduleKey` and return the complete module objects.

Use this helper in `build-skill.ts`, derive `moduleKeys` from its returned entries, and assert those
keys equal the actual generated `modules/*.md` keys before constructing the manifest. Extend
`SkillStructureAuthority` with the authoritative `ViewIndex`; update `validate-outputs.ts` to pass
its existing `viewIndex` into that authority. `validateSkillStructure` must call the same helper with
`authority.books.length` and
deep-compare the complete canonical module array with the parsed manifest. It must reject a
schema-valid mutation of title, conclusion, category, `webPath`, an omitted/extra module, and a
module matching the wrong ViewIndex entry. Add a negative test that jointly removes one module file,
its `manifest.files` entry, its `moduleKeys` item, and its `modules` item; validation must still fail
because the authoritative ViewIndex independently requires that module. This validation is
mandatory for production callers, not an optional compatibility path.

- [ ] **Step 6: Advance the publication contract**

Set:

```ts
export const COMPILER_PUBLICATION_VERSION = "1.9.0";
```

Update exact version tests, but leave `SKILL_TEMPLATE_VERSION` at `skill-template-6`. Add an
`emit-dist-data.test.ts` assertion that changing Compiler publication version changes the
publication fingerprint.

- [ ] **Step 7: Run the complete affected contract suites**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/schema/src/collection-skill-manifest.test.ts packages/compiler/src/skill/build-module-manifest.test.ts packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/skill/validate-skill-structure.test.ts packages/compiler/src/validate-outputs.test.ts packages/compiler/src/emit-dist-data.test.ts packages/compiler/src/p1a-formal-guides.test.ts
```

Expected: PASS.

- [ ] **Step 8: Commit**

```fish
git add packages/schema/src/collection-skill-manifest.ts packages/schema/src/collection-skill-manifest.test.ts packages/schema/src/publication.test.ts packages/compiler/src/skill/build-module-manifest.ts packages/compiler/src/skill/build-module-manifest.test.ts packages/compiler/src/skill/build-skill.ts packages/compiler/src/skill/build-skill.test.ts packages/compiler/src/skill/validate-skill-structure.ts packages/compiler/src/skill/validate-skill-structure.test.ts packages/compiler/src/validate-outputs.ts packages/compiler/src/validate-outputs.test.ts packages/compiler/src/emit-dist-data.ts packages/compiler/src/emit-dist-data.test.ts packages/compiler/src/p1a-formal-guides.test.ts packages/web/e2e/runtime-fixtures.ts packages/web/src/components/CollectionWorkspaceLayout.test.tsx packages/web/src/data/skill-path.test.ts packages/web/src/e2-accessibility.test.tsx packages/web/src/pages/SkillBrowserPage.test.tsx
git commit -m "feat(schema): publish Skill module delivery metadata"
```

---

### Task 5: Recompose the Skill route around delivery and invocation

**Files:**
- Create: `packages/web/src/skill/skill-delivery-model.ts`
- Create: `packages/web/src/skill/skill-delivery-model.test.ts`
- Modify: `packages/web/src/pages/SkillBrowserPage.tsx`
- Modify: `packages/web/src/pages/SkillBrowserPage.test.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`

- [ ] **Step 1: Write failing delivery-model tests**

The model must preserve module order, derive enabled/disabled capability rows without suppressing
false values, and return the invocation value using only `manifest.key`. Define the formatter as
`(skillKey: string) => string` and pass it explicitly so this pure model never imports i18n:

```ts
const formatInvocation = (skillKey: string) => `请使用 ${skillKey} Skill 回答：<你的问题>`;
const model = buildSkillDeliveryModel(manifest, formatInvocation);

expect(model).toMatchObject({
  skillKey: "negotiation-strategy",
  sourceBookCount: 2,
  fileCount: 311,
  modules: manifest.modules,
  invocationValue: "请使用 negotiation-strategy Skill 回答：<你的问题>",
});
expect(model.capabilities).toHaveLength(8);
expect(model.capabilities.find((row) => row.key === "crossBookRelations")?.enabled).toBe(false);
```

Export the exact signature
`buildSkillDeliveryModel(manifest, formatInvocation: (skillKey: string) => string)` and call it from
`SkillBrowserPage` with `skillKey => t("common:skill.invocationValue", { skillKey })`.

- [ ] **Step 2: Run and verify failure**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/skill/skill-delivery-model.test.ts packages/web/src/pages/SkillBrowserPage.test.tsx
```

Expected: FAIL because the model and v4 rendering do not exist.

- [ ] **Step 3: Implement the delivery model and page**

First add a page test that locks the approved hierarchy:

```ts
it("renders the delivery-first editorial composition", async () => {
  renderPage();
  const main = await screen.findByRole("main");
  const page = main.querySelector(".collection-workspace-content > .skill-delivery-page, :scope > .skill-delivery-page");
  expect(page).not.toBeNull();
  expect(page!.querySelector(":scope > .skill-delivery-header + .skill-usage + .skill-capabilities + .skill-modules + .skill-technical"))
    .not.toBeNull();
  expect(page!.querySelectorAll(":scope > .skill-usage")).toHaveLength(1);
  expect(page!.querySelector(".skill-module-card, .skill-dashboard-grid")).toBeNull();
});
```

Put the route content on one `div.skill-delivery-page` inside the existing route outlet. In the real
route tree it remains under
`main#main-content > .collection-workspace > .collection-workspace-content`; focused page tests may
mount the route directly under AppShell, so the test above accepts either existing host without
changing production hierarchy. Do not bypass or remove `CollectionWorkspaceLayout`, and do not nest
a second `<main>`. Render in this exact order:

1. `.skill-delivery-header`: eyebrow, `manifest.name`, frontmatter description, then one wrapping
   `.skill-delivery-facts` line for mode/book/file/module facts;
2. `.skill-usage`: “如何使用” panel with visible invocation text and live success/failure message
   on the left, plus `.skill-usage-actions` containing copy as the ink-filled primary button and the
   existing `SKILL.md` download link as a quiet bordered secondary action on the right;
3. `.skill-capabilities`: `.skill-section-title`/lede followed by
   `ul.skill-capability-list` containing all eight capabilities using localized human labels and
   explicit enabled/unavailable state in one compact auto-fill grid;
4. `.skill-modules`: `.skill-section-title`/lede followed by one ruled
   `ul.skill-modules-list` using
   `manifest.modules`, with `.skill-module-title`, authored conclusion, and localized category;
   render a real React Router `Link` only when `webPath !== null`, and render an explicit localized
   “仅提供模块文件” state for single-book null targets;
5. `.skill-technical`: the existing safe file browser inside one collapsed native `<details>` whose
   summary begins at a 2px ink rule.

The invocation panel is the sole dominant bordered panel. Do not put the header, capabilities,
modules, or whole technical browser in cards. Capability rows may use the approved 1px border and
2px sheet radius; unavailable rows are visually subdued but remain fully legible. Module rows use
1px separators; title and conclusion share the main column, while category, Web availability, and
the module-file action form the compact secondary column. At narrow width, these columns stack in
DOM order rather than truncating the conclusion.

Add exact bilingual keys for the invocation template, copy success/failure live messages, all eight
capability labels/states, three module categories, and the single-book “仅提供模块文件” state.

Keep all existing effects and handlers for `?file=`, file loading, fragments, abort, invalid path
replacement, tree expansion, and mobile Overlay. A module row's Web link must not also mutate
`?file=`; add a separate “查看模块文件” button inside the row that calls
`handleSelectFile("modules/<moduleKey>.md")`.

Clipboard behavior:

```ts
async function copyInvocation(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
    setCopyState("copied");
  } catch {
    setCopyState("failed");
  }
}
```

Do not hide the visible text after failure.

- [ ] **Step 4: Complete focused interaction and accessibility tests**

Assert exact authored module title/conclusion/category/path, the single-book null-path state with no
guided link, clipboard success/failure, file-browser
disclosure default state, module-file action, unsafe link rejection, invalid `?file=` replace,
desktop/mobile tree, source loading error, download URL, keyboard order, and axe. Also assert the
invocation panel is the only route-owned element with the dominant panel class, module rows retain
full conclusion text on the narrow fixture, and the technical disclosure follows rather than
precedes the module list.

- [ ] **Step 5: Run focused tests**

Run the Step 2 command.

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/web/src/skill/skill-delivery-model.ts packages/web/src/skill/skill-delivery-model.test.ts packages/web/src/pages/SkillBrowserPage.tsx packages/web/src/pages/SkillBrowserPage.test.tsx packages/web/src/i18n/locales/zh-CN/common.json packages/web/src/i18n/locales/en-US/common.json
git commit -m "feat(web): make Collection Skill delivery-first"
```

---

### Task 6: Add the portable source evidence model

**Files:**
- Create: `packages/web/src/sources/source-evidence-model.ts`
- Create: `packages/web/src/sources/source-evidence-model.test.ts`

- [ ] **Step 1: Write failing model tests**

Use two `BookRuntime` fixtures, portable sources, and nodes. Cover:

```ts
const model = buildSourceEvidenceModel({ books, sources, nodes });
expect(model.books[0]).toMatchObject({
  bookKey: "advantage",
  readyChapterCount: 65,
  totalChapterCount: 66,
  sourceCount: 79,
});
expect(model.books[0]!.chapters[0]!.sources[0]).toMatchObject({
  sourceKey: "advantage/chapter-ch01",
  quote: expect.any(String),
  referencedNodes: [{ nodeId: "n_912243", title: "建立谈判前检查框架" }],
});
```

Also reject a source with an unknown book/chapter or referenced node. For every source, independently
rebuild the expected node IDs from `nodes.filter(node => node.sourceKeys.includes(source.key))`,
sort them by node ID, and require byte-equality with sorted `source.referencedByNodeIds`. Add separate
extra, missing, foreign-book, and `bookKey=null` synthesis-node cases; every referenced node must
satisfy `node.bookKey === source.bookKey`. Reject duplicate book keys, book display indexes, outline
chapter keys, node IDs, and source keys before building any Map or sorted projection. Sort books by
`displayIndex`, chapters by outline `order`, sources by key, and referenced nodes by node ID. Verify
books with zero sources and zero ready Digests remain present while retaining their valid non-empty
outline. Add selection tests proving: a valid requested book/chapter/source is preserved; an
absent/unknown book selects the first book by `displayIndex`; an absent/foreign chapter selects that
book's first chapter by `order`; and a foreign source is cleared. Also reject any
`nodes[].sourceKeys` entry that has no matching SourceSpan—the per-source reverse comparison alone
cannot see a forward reference to a completely absent source.

- [ ] **Step 2: Run and verify failure**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/sources/source-evidence-model.test.ts
```

Expected: FAIL because the model does not exist.

- [ ] **Step 3: Implement the pure model**

Public model:

```ts
export type SourceEvidenceModel = {
  readonly totalSourceCount: number;
  readonly totalChapterCount: number;
  readonly books: readonly {
    readonly bookKey: string;
    readonly title: string;
    readonly displayIndex: number;
    readonly colorToken: string;
    readonly readyChapterCount: number;
    readonly totalChapterCount: number;
    readonly sourceCount: number;
    readonly chapters: readonly {
      readonly chapterKey: string;
      readonly title: string;
      readonly order: number;
      readonly digestState: "ready" | "unavailable";
      readonly sources: readonly {
        readonly sourceKey: string;
        readonly quote: string;
        readonly anchorIds: readonly string[];
        readonly referencedNodes: readonly { readonly nodeId: string; readonly title: string }[];
      }[];
    }[];
  }[];
};

export type SourceEvidenceSelection = {
  readonly bookKey: string;
  readonly chapterKey: string;
  readonly sourceKey: string | null;
  readonly needsReplace: boolean;
};

export function resolveSourceEvidenceSelection(
  model: SourceEvidenceModel,
  requested: Readonly<{ bookKey: string | null; chapterKey: string | null; sourceKey: string | null }>,
): SourceEvidenceSelection;
```

The builder performs no fetch and emits no derived prose. Before constructing lookup Maps, it rejects
duplicate book keys/display indexes, per-book outline chapter keys, node IDs, and source keys. It
then cross-validates every portable identity, including the exact bidirectional
`nodes[].sourceKeys` ↔ `SourceSpan.referencedByNodeIds` projection and the strict
`referencedNode.bookKey === source.bookKey` ownership rule; synthesis nodes with `bookKey=null`
therefore cannot become Book Map backlinks. Before comparing reverse indexes, require every
`node.sourceKeys` value to exist in the unique source map. `bookRuntimeSchema` already guarantees at
least one outline chapter per book, so the model must not invent a zero-outline branch. The resolver
uses only the already sorted portable model and implements the exact fallback/containment rules
above; it never accepts availability state as input.

- [ ] **Step 4: Run the model tests**

Run the Step 2 command.

Expected: PASS.

- [ ] **Step 5: Commit**

```fish
git add packages/web/src/sources/source-evidence-model.ts packages/web/src/sources/source-evidence-model.test.ts
git commit -m "feat(web): add portable source evidence model"
```

---

### Task 7: Split Sources into reader and evidence modes

**Files:**
- Modify: `packages/web/src/pages/SourceBrowserPage.tsx`
- Modify: `packages/web/src/pages/SourceBrowserPage.test.tsx`
- Modify: `packages/web/src/components/BookPicker.tsx`
- Modify: `packages/web/src/components/BookPicker.test.tsx`
- Modify: `packages/web/src/components/SourceOutline.tsx`
- Modify: `packages/web/src/i18n/locales/zh-CN/common.json`
- Modify: `packages/web/src/i18n/locales/en-US/common.json`

- [ ] **Step 1: Add failing route tests for the two modes**

Extend the loader expectation to one collection request plus parallel books, sources, and nodes.
Add tests that prove:

- missing/invalid mode normalizes to reader;
- evidence mode renders portable coverage and source groups without calling
  `getLocalSourceAvailability` or `/local-sources`;
- evidence mode remains usable when every book would be unavailable or mismatch;
- missing/invalid evidence `book` selects the first portable book by `displayIndex`; a chapter not
  belonging to that book selects its first outline chapter by `order`; a foreign source is cleared;
- selecting a source link moves to reader mode with exact encoded book/chapter/source identity;
- switching reader → evidence replaces invalid reader-derived identity with the portable selection,
  while Back returns to the prior reader URL; switching evidence → reader preserves valid identity
  and then lets the existing local availability resolver produce ready/unavailable/mismatch;
- reader mode preserves ready/unavailable/mismatch, one-chapter fetch, abort, highlight, focus,
  reduced-motion scrolling, invalid parameter cleanup, and node backlinks;
- while reader availability is resolving, none-ready, or errored, the shared `BookPicker` remains
  rendered and marks the deterministic reader display book rather than receiving an empty key;
- book switching works in both modes, including four-plus-book fixtures whose controls remain one
  horizontal button strip instead of becoming a combobox;
- the sticky rail above `62rem`, native chapter select between `48rem` and `62rem`, and mobile
  Overlay below `48rem` all select chapters in both modes without changing identity semantics;
- empty evidence, empty local sources, and corrupted portable runtime have distinct states.
- both modes preserve the fixed top-level sequence
  `.source-browser-header + .source-mode-switch + .source-book-strip + .source-mode-body`;
- the mode switch is one joined two-segment control, the book picker is one horizontal scroll strip,
  and no coverage/module/card dashboard appears in reader mode;
- evidence mode renders coverage before the chapter workspace and the desktop workspace contains
  exactly one sticky chapter rail followed by one flexible content column.

Mock `getLocalSourceAvailability` and assert it has zero calls in evidence mode.

- [ ] **Step 2: Run focused tests and verify failure**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/pages/SourceBrowserPage.test.tsx packages/web/src/components/BookPicker.test.tsx
```

Expected: FAIL because mode controls and evidence rendering do not exist.

- [ ] **Step 3: Update the loader and state boundary**

Load `nodes` with the existing `loadNodes(routeKey, signal)` in the same `Promise.all` as books and
sources. Build `SourceEvidenceModel` once with `useMemo`.

Parse mode before starting local availability resolution. Compute `portableSelection` with
`resolveSourceEvidenceSelection` on every evidence render. In evidence mode, `BookPicker`, outline,
and source cards read only `portableSelection`; do not run the availability effect, reuse
`bookResolution`, or enter any reader-only early return. If its identity differs from the URL,
normalize `book/chapter/source` with one `replace` navigation.

When switching to reader, preserve a portable book/chapter/source only when those identities are
valid, then run the existing ordered local ready-book resolution. Local availability may honestly
render unavailable or mismatch and must never mutate the evidence selection model. A deliberate
mode switch, book selection, or chapter selection uses push; normalization caused by missing,
invalid, or cross-book identity uses replace. Evidence book selection chooses that portable book's
first outline chapter and clears source; evidence chapter selection clears source. Reader handlers
retain their existing availability-aware behavior.

Keep two reader identities separate:

```ts
const readerDisplayBookKey =
  bookResolution.status === "resolved"
    ? bookResolution.bookKey
    : requestedBookExists
      ? requestedBookKey
      : evidenceModel.books[0]!.bookKey;

const readerResolvedBookKey =
  bookResolution.status === "resolved" ? bookResolution.bookKey : null;

const readerReadyAvailability =
  bookResolution.status === "resolved" && bookResolution.availability.state === "ready"
    ? bookResolution.availability
    : null;
```

`BookPicker.activeBookKey` always receives `readerDisplayBookKey`. Only
`readerResolvedBookKey` may select the BookRuntime associated with a completed probe, and only
`readerReadyAvailability` may authorize local outline access, chapter fetching, highlighting, or
reader content. A resolved `unavailable`/`mismatch` book therefore remains selectable but never
becomes readable. Resolving, none-ready, and error states keep a stable picker without pretending
that the display fallback is locally readable. Add focused tests for all five non-ready states
(`resolving`, `none-ready`, probe error, resolved unavailable, and resolved mismatch), including an
invalid requested book falling back to the portable first book while no local chapter request
occurs.

- [ ] **Step 4: Implement the shared header and mode bodies**

Put the route content on one `div.source-browser-page` inside the existing
`CollectionWorkspaceLayout` outlet, preserving the real hierarchy
`main#main-content > .collection-workspace > .collection-workspace-content > .source-browser-page`;
do not bypass the workspace wrapper or nest a second `<main>`. Always render
`.source-browser-header` (eyebrow/title/lede), joined
`.source-mode-switch` with two pressed-state buttons, and `.source-book-strip` containing
`BookPicker variant="strip"` before any reader-only resolving/none-ready/error early return. Wrap the
selected mode content in `.source-mode-body`. Evidence uses `portableSelection.bookKey`; reader uses
`readerDisplayBookKey` as defined above.

Extend `BookPicker` with an optional `variant: "adaptive" | "strip"` prop whose default is
`"adaptive"`, preserving every existing caller. `strip` always renders one semantic pressed-button
group in `displayIndex` order, regardless of book count or viewport; every button is `flex: 0 0
auto`, and the owning `.source-book-strip` supplies horizontal scrolling. It never renders the
existing mobile `<select>` or the four-plus-book combobox. Add component tests for one, three, and
four-plus books, active state, keyboard activation, and selection. The existing adaptive variant
keeps its current segmented/searchable/mobile behavior unchanged for other callers.

The mode switch uses this semantic shape and order; do not render independent pill buttons:

```tsx
<div className="source-mode-switch" role="group" aria-label={t("common:sources.modeLabel")}>
  <button type="button" aria-pressed={mode === "reader"}>...</button>
  <button type="button" aria-pressed={mode === "evidence"}>...</button>
</div>
```

Each button contains a serif mode title and a smaller one-line explanation. The selected segment
uses the shared ink surface and sheet text; the unselected segment uses the normal sheet. Both book
and mode controls remain visually separate: mode answers “what am I doing,” while book answers
“which source set am I viewing.”

Evidence body:

- `.source-coverage` book rows from `SourceEvidenceModel` using only ready/total chapters and
  sources; each row contains visible book number/title, right-aligned counts, one thin progress bar,
  and one short factual note, with a 3px leading rule from the book token;
- desktop sticky chapter list, intermediate native chapter select, and existing mobile
  Overlay/context selection;
- chapter source sheets showing location excerpt, anchor count, and titled node links; because Task 6
  guarantees source/node ownership, each node link is exactly
  `/collections/${encodeURIComponent(routeKey)}/books/${encodeURIComponent(activeBookKey)}?node=${encodeURIComponent(nodeId)}`;
- source links target the reader URL and never inline full local paragraphs.

Update `SourceOutline`'s authority comment: it renders the already mode-resolved chapter list passed
by its caller—local ready-index chapters in reader mode or portable BookRuntime outline chapters in
evidence mode—and must never infer local availability itself. Its existing structural props already
support both lists; do not add fetching or mode state to the component.

Reader body:

- current `ChapterReader`, typography controls, outline, source highlight, and node backlinks;
- all existing PageStatus states and back links;
- no portable coverage cards above the reading text.

Both mode bodies use `.source-workspace`: at widths above `62rem`, it is exactly
`nav.source-chapter-rail` (the `SourceOutline` root class) plus one
`.source-workspace-content` column, sized as 20rem and `minmax(0, 1fr)`. The active chapter uses a
3px leading ink border rather than a shadow.
The content heading uses a 2px ink rule below it. Evidence source sheets use 1px borders and the
shared 2px sheet radius; the bounded quote is normal-size supporting text with a 2px leading rule,
never an oversized pull quote. Between `48rem` and `62rem`, stack the workspace, hide the rail, and
render one labeled native `.source-chapter-select` immediately before the content. It contains the
same already-resolved chapters as `SourceOutline` and calls the shared `handleSelectChapter`; it
does not own parallel state. Below `48rem`, hide that select and use the existing Overlay/context
behavior. At every width exactly one chapter-navigation mechanism is exposed. Reader prose remains
at `--content-max-width` even when the workspace is wider.

Use one `handleSelectBook` and one `handleSelectChapter` to preserve URL semantics. Add localized
mode, coverage, location-excerpt, no-evidence, and unavailable-reader labels.

- [ ] **Step 5: Run focused tests**

Run the Step 2 command.

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/web/src/pages/SourceBrowserPage.tsx packages/web/src/pages/SourceBrowserPage.test.tsx packages/web/src/components/BookPicker.tsx packages/web/src/components/BookPicker.test.tsx packages/web/src/components/SourceOutline.tsx packages/web/src/i18n/locales/zh-CN/common.json packages/web/src/i18n/locales/en-US/common.json
git commit -m "feat(web): separate source reading from evidence audit"
```

---

### Task 8: Apply the approved composition through shared design tokens

**Files:**
- Modify: `packages/web/src/styles.css`
- Modify: `packages/web/src/design-tokens.test.ts`
- Modify: `packages/web/src/e1-accessibility.test.tsx`
- Modify: `packages/web/src/e2-accessibility.test.tsx`
- Modify: `packages/web/src/routes.test.tsx`
- Create: `packages/web/src/components/SourceQuoteItem.test.tsx`

- [ ] **Step 1: Add failing token and accessibility assertions**

Extend the CSS contract test to extract the new directory, Skill delivery, source mode, coverage,
source card, and mobile outline rules. Assert they use semantic type/space/color tokens, contain no
hex color or literal `font-size`, and give every page-owned interactive selector—buttons, links,
native `summary`, text/search inputs, and selects—both `min-width` and `min-height` of
`var(--touch-target-min)`. Whole-row/card controls may satisfy this through a larger declared width;
the test must not exempt a control merely because it is native HTML.

Add these exact hierarchy/composition assertions using the existing CSS parser helpers:

```ts
expect(tokenValue("--delivery-control-max-width")).toBe("44rem");
expect(fontSizeOf(".collection-list-header h1")).toBe("var(--font-size-display)");
expect(fontSizeOf(".collection-list-eyebrow")).toBe("var(--font-size-micro)");
expect(fontSizeOf(".collection-list-lede")).toBe("var(--font-size-item)");
expect(fontSizeOf(".collection-directory-title")).toBe("var(--font-size-item)");
expect(fontSizeOf(".collection-directory-description")).toBe("var(--font-size-meta)");
expect(fontSizeOf(".collection-directory-facts")).toBe("var(--font-size-micro)");
expect(fontSizeOf(".skill-delivery-header h1")).toBe("var(--font-size-display)");
expect(fontSizeOf(".skill-delivery-eyebrow")).toBe("var(--font-size-micro)");
expect(fontSizeOf(".skill-delivery-lede")).toBe("var(--font-size-prose)");
expect(fontSizeOf(".skill-section-title")).toBe("var(--font-size-title)");
expect(fontSizeOf(".skill-module-title")).toBe("var(--font-size-prose)");
expect(fontSizeOf(".skill-module-category")).toBe("var(--font-size-micro)");
expect(fontSizeOf(".source-browser-header h1")).toBe("var(--font-size-display)");
expect(fontSizeOf(".source-browser-eyebrow")).toBe("var(--font-size-micro)");
expect(fontSizeOf(".source-browser-lede")).toBe("var(--font-size-prose)");
expect(fontSizeOf(".source-mode-switch b")).toBe("var(--font-size-item)");
expect(fontSizeOf(".source-evidence-quote")).toBe("var(--font-size-meta)");
expect(fontSizeOf(".source-evidence-location")).toBe("var(--font-size-micro)");
expect(rulesForExactSelectors([".collection-list"])).toContain("border-top: 2px solid var(--text-strong)");
expect(rulesForExactSelectors([".collection-list-tools"])).toContain("max-width: var(--delivery-control-max-width)");
expect(rulesForExactSelectors([".skill-usage"])).toContain("grid-template-columns: minmax(0, 1fr) auto");
expect(rulesForExactSelectors([".skill-modules-list"])).toContain("border-top: 1px solid var(--border)");
expect(rulesForExactSelectors([".source-mode-switch"])).toContain("grid-template-columns: 1fr 1fr");
expect(rulesForExactSelectors([".source-workspace"])).toContain("grid-template-columns: 20rem minmax(0, 1fr)");
expect(rulesForExactSelectors([".source-chapter-rail"])).toContain("position: sticky");
```

Migrate the existing reader-size contract in this same test file. Its current implementation
extracts three literal `rem` values and will fail once the settings become tokens. Add a small exact
declaration helper over `cssRules()`:

```ts
function declarationValueOf(selector: string, property: string): string | null {
  const rule = cssRules().find((candidate) => candidate.selector === selector);
  return rule?.body.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`))?.[1]?.trim() ?? null;
}

expect(declarationValueOf(".chapter-reader--font-small", "--chapter-reader-font-size"))
  .toBe("var(--font-size-ui)");
expect(declarationValueOf(".chapter-reader--font-medium", "--chapter-reader-font-size"))
  .toBe("var(--font-size-prose)");
expect(declarationValueOf(".chapter-reader--font-large", "--chapter-reader-font-size"))
  .toBe("var(--font-size-item)");
```

Replace—not retain—the old “three distinct literal reader sizes” test with these assertions, and
remove `.chapter-reader--font-small`, `.chapter-reader--font-medium`, and
`.chapter-reader--font-large` from `LITERAL_FONT_SIZE_ALLOWLIST`. Keep
`READER_SETTING_FONT_SIZE` because `.chapter-paragraph` still consumes the user-selected custom
property through the exact functional value
`var(--chapter-reader-font-size, var(--font-size-prose))`.

Also assert that `.collection-list-page`, `.skill-delivery-page`, and `.source-browser-page` do not
set local `max-width`, horizontal padding, negative margins, `--font-size-prose`,
`--font-size-meta`, or `--line-height-prose`, and are never descendants of or combined with
`.mode-expert`. `main` from the shared shell is the only owner of the outer width and page gutter.
This prevents the exact drift seen when a route root adds a second page inset while still using
otherwise-correct tokens.

Add a closed selector-prefix scan for `.collection-list`, `.collection-directory`,
`.skill-delivery`, `.skill-usage`, `.skill-invocation`, `.skill-copy`, `.skill-section`,
`.skill-capability`, `.skill-module`, `.skill-technical`, `.source-browser`, `.source-mode`,
`.source-book`, `.source-coverage`, `.source-workspace`, `.source-chapter`,
`.source-evidence`, `.source-mobile-context`, `.chapter-reader`, `.chapter-paragraph`, and
`.source-reference-info`. Keep this list synchronized with the one-to-one visual role map and every
page-owned selector added in Tasks 3, 5, 7, and 8; a new route-owned selector must either match one
of these prefixes or be added here in the same commit.
Within that region, reject literal font sizes, hex colors, `box-shadow`, `linear-gradient`, and any
literal radius. Bordered sheets and thin progress bars use `var(--radius-sheet)`; do not introduce a
second pill-radius token or retain `999px` in these route-owned rules. Assert the directory and
modules never define an auto-fill/card grid; the capability list is the sole allowed auto-fill grid.

Update `e1-accessibility.test.tsx` to run axe on the populated/filtered-empty directory, source
reader with highlight, and evidence mode with multiple books. Keep Skill coverage in its existing
E2 accessibility owner: update `e2-accessibility.test.tsx` to run axe on the v4 delivery page with
technical files both closed and open. Do not create a second Skill fixture in the E1 matrix.

Create `SourceQuoteItem.test.tsx` with a valid SourceSpan and ready local-source fixture. Assert the
rendered quote/meta elements retain `.source-quote`, `.source-quote-meta`, and
`.source-quote-actions`; expanding context retains `.source-quote-context` and marks matching
anchors; the chapter link retains `.source-quote-view-chapter` and targets the exact encoded
book/chapter/source URL. Add unavailable and mismatch cases proving the disabled reason remains
visible and no local chapter is fetched.

- [ ] **Step 2: Run and verify failure**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/design-tokens.test.ts packages/web/src/e1-accessibility.test.tsx packages/web/src/e2-accessibility.test.tsx packages/web/src/routes.test.tsx packages/web/src/components/SourceQuoteItem.test.tsx
```

Expected: FAIL until the approved composition is styled and route expectations migrate.

- [ ] **Step 3: Replace obsolete page CSS**

Delete the complete current `.collection-card*` block. Delete the current Skill visual block from
`.skill-delivery-header` through its related `.skill-capability-card`/`.skill-source-files` rules,
then reintroduce only the new selectors named by Tasks 5 and 8; do not leave an earlier
`.skill-delivery*` rule that wins the cascade. Preserve lower-level safe Markdown/file-tree rules
that Task 5 still consumes. For the Sources route, replace only the page-owned selectors in this
explicit allowlist, including the same selectors when they appear inside existing media queries:

```text
.source-mobile-context
.source-mobile-context strong
.source-mobile-context span
.source-mobile-context-action
.source-mobile-context-chapter
.source-book-picker
.source-book-picker--mobile
.source-book-picker--mobile > span
.source-book-picker--mobile select
.source-book-picker--desktop
.source-book-picker--segmented
.source-book-picker--segmented button
.source-book-picker--segmented button[aria-pressed="true"]
.source-book-picker--searchable
.source-book-picker--searchable label
.source-book-picker--searchable input
.source-book-picker--strip
.source-book-picker--strip button
.source-book-picker--strip button[aria-pressed="true"]
.source-unavailable-book-picker
.source-book-switcher
.source-book-switcher button
.source-book-switcher button[aria-pressed="true"]
.source-outline ul
.source-outline button
.source-outline button[aria-current="true"]
.source-outline-book
.source-chapter-rail
.source-chapter-select
.chapter-reader
.chapter-reader h2
.chapter-reader-toolbar
.chapter-reader-font-controls
.chapter-reader-font-controls button
.chapter-reader-font-controls button[aria-pressed="true"]
.chapter-reader--font-small
.chapter-reader--font-medium
.chapter-reader--font-large
.chapter-paragraph
.chapter-paragraph--highlighted
.source-reference-info
.source-reference-info ul
```

Do **not** blanket-delete `.source-*`. Preserve `.source-quote*` because `SourceQuoteItem` and node
details use those selectors outside `SourceBrowserPage`; `.source-reference-info*` is page-owned and
is intentionally replaced through the allowlist. Do not leave later legacy selectors from the
allowlist that win the cascade. Also preserve the shared `.book-outline*` and
`.book-outline-toggle` rules because `BookMapPage` uses them.

Implement:

- 80rem directory with 44rem search/sort controls and list rows;
- delivery header, invocation panel, compact capability grid, editorial module list, and collapsed
  technical files;
- two-part source mode switch, horizontal book selector, portable coverage rows, sticky desktop
  chapter navigation, native intermediate chapter select, mobile Overlay/context control, and
  readable chapter measure;
- map ChapterReader's small/medium/large choices to `--font-size-ui`, `--font-size-prose`, and
  `--font-size-item` respectively, and use `--line-height-prose`; do not retain private literal
  reader font-size or line-height values;
- exact design-system roles and the `62rem` Sources-workspace plus `48rem` content breakpoints from
  this plan.

Use this composition skeleton before filling in state/detail rules:

```css
:root {
  --delivery-control-max-width: 44rem;
}

.collection-list-page,
.skill-delivery-page,
.source-browser-page { width: 100%; }

.collection-list-tools {
  display: grid;
  grid-template-columns: minmax(16rem, 1fr) 13rem;
  max-width: var(--delivery-control-max-width);
  gap: var(--space-3);
}
.collection-list { border-top: 2px solid var(--text-strong); }
.collection-directory-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 12rem;
  gap: var(--space-6);
}

.skill-usage {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-4);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sheet);
  background: var(--surface);
}
.skill-capability-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr));
  gap: var(--space-2);
}
.skill-modules-list { border-top: 1px solid var(--border); }

.source-mode-switch {
  display: grid;
  grid-template-columns: 1fr 1fr;
  max-width: 36rem;
  border: 1px solid var(--border-strong);
}
.source-book-strip { overflow-x: auto; }
.source-workspace {
  display: grid;
  grid-template-columns: 20rem minmax(0, 1fr);
  gap: var(--space-6);
  align-items: start;
}
.source-chapter-rail { position: sticky; }
```

Use the exact production semantic token identifiers already present after Plans 1–3. If, for
example, the repository's ink token is not named `--text-strong`, update both this skeleton and the
test expectation in the same Task 8 commit; do not create a second alias just to satisfy the plan.
The visual meaning and hierarchy remain mandatory.

At `max-width:62rem`, stack only `.source-workspace`, hide `.source-chapter-rail`, and show the native
`.source-chapter-select`. At `max-width:48rem`, hide that select, stack
`.collection-list-tools`, `.collection-directory-row`, `.skill-usage`, and module rows, and activate
the existing mobile chapter Overlay/context rules. The route roots still must not add or reduce
outer page padding. Preserve the shared shell's existing, intentionally non-overlapping
`max-width:47.9375rem` main-gutter breakpoint; it is distinct from this plan's exact `48rem`
route-content breakpoint. Do not attach route content layout changes to the `51.9375rem` shell
density breakpoint.

Forced colors must preserve current state and borders. Reduced motion removes smooth scrolling.

- [ ] **Step 4: Run the affected Web suites**

Run the Step 2 command, then:

```fish
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/pages/CollectionListPage.test.tsx packages/web/src/pages/SkillBrowserPage.test.tsx packages/web/src/pages/SourceBrowserPage.test.tsx packages/web/src/components/CollectionCard.test.tsx packages/web/src/components/BookPicker.test.tsx
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/components/SourceQuoteItem.test.tsx packages/web/src/components/NodeDetails.test.tsx
```

Expected: PASS. The new focused `SourceQuoteItem` regression locks quote metadata, context controls,
chapter link, and the existing `.source-quote*` visual class names after the route CSS replacement;
`NodeDetails.test.tsx` continues to cover the integrated node-details source area.

- [ ] **Step 5: Commit**

```fish
git add packages/web/src/styles.css packages/web/src/design-tokens.test.ts packages/web/src/e1-accessibility.test.tsx packages/web/src/e2-accessibility.test.tsx packages/web/src/routes.test.tsx packages/web/src/components/SourceQuoteItem.test.tsx
git commit -m "feat(web): style collection delivery surfaces"
```

---

### Task 9: Add real-browser and published-artifact journeys

**Files:**
- Create: `packages/web/e2e/collection-delivery-surfaces.spec.ts`
- Create: `packages/web/e2e/collection-delivery-surfaces-published.spec.ts`
- Create: `packages/web/e2e/collection-delivery-surfaces.spec.ts-snapshots/collection-directory-desktop-chromium-darwin.png`
- Create: `packages/web/e2e/collection-delivery-surfaces.spec.ts-snapshots/collection-directory-mobile-chromium-darwin.png`
- Create: `packages/web/e2e/collection-delivery-surfaces.spec.ts-snapshots/skill-delivery-desktop-chromium-darwin.png`
- Create: `packages/web/e2e/collection-delivery-surfaces.spec.ts-snapshots/skill-delivery-mobile-chromium-darwin.png`
- Create: `packages/web/e2e/collection-delivery-surfaces.spec.ts-snapshots/sources-reader-desktop-chromium-darwin.png`
- Create: `packages/web/e2e/collection-delivery-surfaces.spec.ts-snapshots/sources-reader-mobile-chromium-darwin.png`
- Create: `packages/web/e2e/collection-delivery-surfaces.spec.ts-snapshots/sources-evidence-desktop-chromium-darwin.png`
- Create: `packages/web/e2e/collection-delivery-surfaces.spec.ts-snapshots/sources-evidence-mobile-chromium-darwin.png`
- Modify: `packages/web/e2e/runtime-fixtures.ts`
- Modify: `packages/web/playwright.config.ts`
- Modify: `packages/web/playwright.published.config.ts`
- Modify: `packages/web/src/build/published-e2e-contract.test.ts`
- Create: `docs/acceptance/2026-08-12-collection-delivery-surfaces.md`

- [ ] **Step 1: Add deterministic default-server layout journeys**

Use `registerE2RuntimeFixtures(page)` and cover 1440, 900, 768, 375, and 320 CSS px. The `900px`
case is mandatory because it sits strictly between `48rem` and `62rem`; assert that only the native
chapter select is exposed there. At `768px` and below, assert that the select is hidden and only the
existing Overlay/context mechanism is exposed. Also assert:

- directory search/sort, whole-card destinations, no document overflow, and 44×44 controls;
- Skill invocation copy, module Web target, technical disclosure, and mobile file Overlay;
- source reader/evidence switching, book/chapter selection, sticky desktop outline, mobile outline,
  and no document overflow;
- forced-colors pressed/current/disclosure states and reduced-motion behavior using explicit
  `test.describe` + `test.use` blocks, matching the repository's existing E2 conventions.

Before screenshots, verify the **final browser-computed** typography and geometry rather than only
the source declaration. Add a helper that assigns the token through `var(...)` to a hidden probe and
compares the probe's final computed value with the visible production selector. Do not compare a
computed property directly with the raw custom-property string: unitless line-height and
functional/rem values are not represented the same way by `getComputedStyle`.

```ts
async function expectComputedToken(
  page: Page,
  selector: string,
  property: "font-size" | "font-family" | "line-height" | "color",
  token: string,
) {
  const { actual, expected } = await page.locator(selector).first().evaluate(
    (element, input) => {
      const actualStyle = getComputedStyle(element);
      const probe = document.createElement("span");
      probe.style.position = "fixed";
      probe.style.visibility = "hidden";
      if (input.property === "line-height") probe.style.fontSize = actualStyle.fontSize;
      probe.style.setProperty(input.property, `var(${input.token})`);
      document.body.append(probe);
      const result = {
        actual: actualStyle.getPropertyValue(input.property).trim(),
        expected: getComputedStyle(probe).getPropertyValue(input.property).trim(),
      };
      probe.remove();
      return result;
    },
    { property, token },
  );
  expect(actual.replaceAll('"', "").trim()).toBe(expected.replaceAll('"', "").trim());
}
```

At minimum, assert the mapped display headings, eyebrows, ledes, directory title/description/facts,
Skill section/module/category roles, source switch title, source quote, and source location against
the exact tokens locked by Task 8. Assert all three route ledes use `--line-height-prose`; directory
and Skill/Sources headings use `--font-serif`; ordinary controls and metadata use `--font-sans`;
the invocation uses `--font-mono`; the evidence quote uses `--font-sans`. Also compare computed
colors for eyebrow/accent and secondary prose/meta roles to the prototype-mapped semantic tokens.
This check must execute at desktop and mobile widths so a later media query cannot silently replace
the approved role.

Lock these composition measurements at `1440×1000`:

- `.collection-list-page` has the same left and right edges as the shared `#main-content` content
  box. For Skill and Sources, first assert `.collection-workspace` and
  `.collection-workspace-content` add no inline padding/margin and resolve to those same content-box
  edges, then assert `.skill-delivery-page` and `.source-browser-page` match their
  `.collection-workspace-content` host within 1 CSS px. This proves there is no second route gutter
  without pretending nested workspace routes are direct children of `main`;
- directory controls are no wider than `44rem`, while its ruled list uses the full route width;
- the directory DOM/visual order is header → controls → tally → ruled rows;
- the Skill invocation is the only dominant bordered panel and its copy control occupies the
  trailing column; modules form one vertical ruled list rather than a card grid;
- the source mode switch has two equal-width joined segments, the book strip is horizontal, and the
  source workspace resolves to a `20rem` rail plus content column;
- the desktop chapter rail is sticky and the readable chapter/source content does not exceed the
  prototype measure.

At `900×900`, prove the chapter rail and mobile Overlay are absent and the native chapter select
precedes reader/evidence content. At `390×844` and `320×800`, compare bounding boxes to prove the
approved responsive order instead of only checking visibility: controls stack without changing
header width; Skill invocation copy moves below its text; source mode segments remain joined; the
horizontal book strip remains reachable; the native chapter select is absent and the mobile
Overlay/context trigger precedes reader/evidence content. No route may acquire a card grid, shadow,
extra outer inset, or document-level horizontal overflow.

Do not claim native 200% text zoom automation. Record it in the manual acceptance step.

Lock the approved visual composition with eight normal-color screenshots in the default macOS
Chromium project: one desktop (`1440×1000`) and one mobile (`390×844`) capture for the Collection
directory, Skill delivery, Sources reader, and Sources evidence states. Use fixture data short enough
that the selected reader chapter is deterministic, but complete enough to show the real hierarchy.
Wait for route data, the main heading, `document.fonts.ready`, and the selected state before capture;
disable animations and hide the caret. Screenshot the route-owned main root, not the entire browser
viewport, and do not mask route content:

```ts
await expect(page.locator("#main-content > .collection-list-page")).toHaveScreenshot(
  "collection-directory-desktop.png",
  { animations: "disabled", caret: "hide" },
);
```

Collection directory is the only direct-child case. For Skill and Sources, use unique descendant
locators that preserve the real workspace host:

```ts
// In each Skill screenshot test, after navigating to /skill:
const skillRoot = page.locator("#main-content .collection-workspace-content > .skill-delivery-page");
await expect(skillRoot).toHaveCount(1);

// In each Sources screenshot test, after navigating to /sources:
const sourceRoot = page.locator("#main-content .collection-workspace-content > .source-browser-page");
await expect(sourceRoot).toHaveCount(1);
```

These assertions belong in their respective route tests—the two roots are not expected on the same
page. Use `skillRoot` and `sourceRoot` for their screenshots; never use
`#main-content > .skill-delivery-page` or `#main-content > .source-browser-page`. Put only these
eight screenshot assertions in a dedicated describe and begin it with:

```ts
test.skip(process.platform !== "darwin", "approved baselines are macOS-only");
```

All behavioral, responsive geometry, accessibility-media, and computed-style assertions remain
outside that describe and run on every platform. The configured project name is `chromium`, so the
base screenshot names above resolve to the exact committed `-chromium-darwin.png` files.
Before accepting the initial baselines, compare each screenshot beside its normative prototype:

| Baseline | Normative prototype | Required recognizable composition |
| --- | --- | --- |
| directory desktop/mobile | `o-collection-list-codex.html` | editorial header, compact controls/tally, one full-width ruled list, facts secondary |
| Skill desktop/mobile | `n-skill-codex.html` | facts, sole invocation panel, compact capabilities, ruled modules, collapsed technical files |
| Sources reader desktop/mobile | `m-sources-codex.html` | joined modes, horizontal books, chapter navigation plus readable content, no evidence coverage |
| Sources evidence desktop/mobile | `m-sources-codex.html` | joined modes, horizontal books, restrained coverage rows, chapter rail and source sheets |

The screenshots lock hierarchy, spacing, measure, rule/badge treatment, and responsive collapse—not
prototype fake data or duplicate navigation. Updating them requires a deliberate visual-contract
change in this plan or `product-spec.md`; never update snapshots merely to make a failure green.

- [ ] **Step 2: Add the published no-mock journey**

`collection-delivery-surfaces-published.spec.ts` must not intercept `/data`, `/skills`, or
`/local-sources`. Against the formally rebuilt route, assert:

1. `/collections` finds `谈判策略` via its real book title;
2. the Skill page shows real authored module title/conclusion and its Web link opens the expected
   guided route;
3. the technical browser opens `SKILL.md` and a manifest-listed module;
4. evidence mode shows real chapter/source counts and a source excerpt;
5. its source link opens reader mode and highlights exactly `source.anchorIds.length` paragraphs;
6. Back returns to evidence mode with the prior book/chapter URL state.

- [ ] **Step 3: Wire the configurations**

Add the published filename to default `testIgnore` and published `testMatch`. The existing
`packages/web/tsconfig.json` already includes the entire `e2e` directory, so do not edit it. Extend
`packages/web/src/build/published-e2e-contract.test.ts` so the exact published spec inventory,
absence of runtime interception/fixture injection in the new published spec, and build → all-route
publish → static-server ordering are locked by a read-only contract test.

- [ ] **Step 4: Generate, review, and lock the visual baselines**

Generate candidate images once:

```fish
npm run test:e2e --workspace @bkg/web -- collection-delivery-surfaces.spec.ts --update-snapshots
```

Open all eight PNGs beside the three normative prototypes and apply the comparison table from Step
1. If hierarchy, spacing, measure, rule treatment, or responsive collapse differs, change the
production markup/CSS and regenerate; do not approve the mismatch as a new baseline. After visual
approval, rerun without snapshot mutation:

```fish
npm run test:e2e --workspace @bkg/web -- collection-delivery-surfaces.spec.ts
```

Expected: PASS with no snapshot diff and no changed PNG after the second command.

The acceptance record must include a short selector-by-selector table for every role in the visual
convergence map, recording the prototype selector, production selector, desktop computed
font-family/font-size/line-height/color, mobile computed values, and PASS/FAIL. It must also record
the measured shared-main/root edges and the responsive section order. A screenshot alone is not
evidence that these values match.

- [ ] **Step 5: Run the published journey**

```fish
npm run test:e2e:published --workspace @bkg/web -- collection-delivery-surfaces-published.spec.ts
```

Expected: the command rebuilds Web, republishes all authority routes before starting the static
server, and the no-mock journey passes against current `dist/`.

- [ ] **Step 6: Manually verify native browser text zoom**

In a real Chrome or Safari window, verify `/collections`, `/skill`, reader mode, and evidence mode at
200% browser text zoom. Record viewport, browser/version, no horizontal document overflow, complete
control labels, and reachable content in:

`docs/acceptance/2026-08-12-collection-delivery-surfaces.md`.

- [ ] **Step 7: Commit**

```fish
git add packages/web/e2e/collection-delivery-surfaces.spec.ts packages/web/e2e/collection-delivery-surfaces.spec.ts-snapshots packages/web/e2e/collection-delivery-surfaces-published.spec.ts packages/web/e2e/runtime-fixtures.ts packages/web/playwright.config.ts packages/web/playwright.published.config.ts packages/web/src/build/published-e2e-contract.test.ts docs/acceptance/2026-08-12-collection-delivery-surfaces.md
git commit -m "test(web): cover collection delivery journeys"
```

---

### Task 10: Run the complete regression and audit the story

**Files:**
- None; a reproducible failure must be returned to and repaired in its owning Task 1–9 commit before
  this audit is considered complete

- [ ] **Step 1: Run all TypeScript and Web validation**

```fish
env NODE_OPTIONS=--no-experimental-webstorage npm test
npm run typecheck
npm run lint
npm run build
npm run check:bundle --workspace @bkg/web
```

Expected: all pass. The bundle check confirms React Flow remains lazy and the initial shell budget
still passes.

- [ ] **Step 2: Run the Parser regression**

```fish
uv run --directory parser pytest
```

Expected: all Parser tests pass; this plan changes no Parser contract.

- [ ] **Step 3: Run both complete Playwright configurations**

```fish
npm run test:e2e --workspace @bkg/web
npm run test:e2e:published --workspace @bkg/web
```

Expected: all default fixture and published no-mock specs pass.

- [ ] **Step 4: Audit the closed visual boundary**

```fish
not rg -n "collection-card-grid|skill-module-card|skill-dashboard-grid" packages/web/src/pages/CollectionListPage.tsx packages/web/src/components/CollectionCard.tsx packages/web/src/pages/SkillBrowserPage.tsx packages/web/src/pages/SourceBrowserPage.tsx packages/web/src/styles.css
env NODE_OPTIONS=--no-experimental-webstorage npx vitest run packages/web/src/design-tokens.test.ts packages/web/src/collection-delivery-visual-contract.test.ts
test (find packages/web/e2e/collection-delivery-surfaces.spec.ts-snapshots -name '*.png' | count) -eq 8
find packages/web/e2e/collection-delivery-surfaces.spec.ts-snapshots -name '*.png' | sort
```

Expected: no forbidden card/dashboard classes; the selector-prefix test reports no route-owned
literal sizes/colors/shadows/gradients; the prototype hashes remain exact; exactly eight reviewed
PNG baselines. The acceptance record contains every mapped selector's desktop/mobile computed
typography and color result, shared-main/root edge measurements, and responsive-order evidence;
there are no missing or failed rows.

- [ ] **Step 5: Audit the nine implementation commits**

If the plan commit immediately precedes Task 1, run:

```fish
git diff --check HEAD~9..HEAD
git diff --name-only HEAD~9..HEAD
git status --short
```

Expected:

- no whitespace errors;
- changed files are confined to docs/product, docs/acceptance, schema/compiler manifest projection,
  and the three Web surfaces/tests/configuration;
- the worktree is clean;
- no prototype HTML is copied into production bundles;
- no new LLM/browser generation call, local original text in `dist`, or manifest-bypass fetch exists.

- [ ] **Step 6: Confirm there is no audit-only commit**

Task 10 does not create a commit. If any command exposes a regression introduced by this plan,
repair it in the Task 1–9 commit that owns the behavior, rerun that task's focused checks, and then
repeat the complete Task 10 audit. Do not append a generic cleanup or fix commit.

## Definition of done

- `/collections` still performs one network request and supports URL-backed local search/sort.
- Neutral name ordering is default; count ordering is explicit user intent.
- Single-book direct navigation and multi-book overview navigation remain correct.
- CollectionSkillManifest v4 is strict, compiler-derived, versioned, fingerprinted, and migrated
  across every fixture/caller.
- Skill delivery shows invocation, all capability states, authored module metadata, only truthful
  available Web targets, and the complete existing safe file browser.
- Evidence mode never probes or fetches local original text and remains usable without it.
- Reader mode preserves every local-source state, deep link, abort, focus, and highlight contract.
- Source coverage makes only claims reconstructible from portable runtime data.
- All three surfaces use the shared shell, 80rem width, closed type scale, semantic tokens, 44×44
  controls, forced-colors support, and responsive layouts. Their route roots align with shared
  `main` exactly once and never opt into panorama expert-density overrides.
- The directory is immediately recognizable as the approved ruled editorial list; Skill is
  immediately recognizable as the approved invocation-first delivery page; Sources reader and
  evidence modes are immediately recognizable as the approved two-mode chapter workspace. None is
  reinterpreted as a generic card grid or dashboard.
- Eight reviewed desktop/mobile screenshot baselines lock the four route states' hierarchy,
  spacing, reading measure, rule treatment, and responsive collapse while excluding prototype-only
  notes, fake data, and duplicate shell markup.
- The acceptance record proves every prototype-to-production role with desktop/mobile computed
  font family, size, line height, color, geometry, and responsive order; screenshots are supporting
  evidence rather than the sole visual assertion.
- Unit, accessibility, build, bundle, Parser, default E2E, published E2E, and manual 200% zoom evidence
  are complete.
