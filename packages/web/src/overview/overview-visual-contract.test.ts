// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(fileURLToPath(new URL("../styles.css", import.meta.url)), "utf8");
const PROTOTYPE = readFileSync(
  fileURLToPath(new URL("../../../../docs/design/explore-samples/j-collection-overview-codex.html", import.meta.url)),
  "utf8",
);

type CssRule = {
  readonly selector: string;
  readonly body: string;
  readonly atRules: readonly string[];
  readonly start: number;
  readonly end: number;
  readonly sourceOrder: number;
};

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function skipWhitespaceAndComments(source: string, start: number, end: number): number {
  let cursor = start;
  while (cursor < end) {
    if (/\s/.test(source[cursor]!)) {
      cursor += 1;
      continue;
    }
    if (source.startsWith("/*", cursor)) {
      const commentEnd = source.indexOf("*/", cursor + 2);
      if (commentEnd < 0 || commentEnd + 2 > end) throw new Error("Unclosed CSS comment");
      cursor = commentEnd + 2;
      continue;
    }
    break;
  }
  return cursor;
}

function findMatchingBrace(source: string, openBrace: number, end: number): number {
  let depth = 1;
  let quote: '"' | "'" | null = null;
  let cursor = openBrace + 1;

  while (cursor < end) {
    const character = source[cursor]!;
    if (quote !== null) {
      if (character === "\\") {
        cursor += 2;
        continue;
      }
      if (character === quote) quote = null;
      cursor += 1;
      continue;
    }
    if (source.startsWith("/*", cursor)) {
      const commentEnd = source.indexOf("*/", cursor + 2);
      if (commentEnd < 0 || commentEnd + 2 > end) throw new Error("Unclosed CSS comment");
      cursor = commentEnd + 2;
      continue;
    }
    if (character === "\"" || character === "'") {
      quote = character;
    } else if (character === "{") {
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth === 0) return cursor;
    }
    cursor += 1;
  }

  throw new Error("Unclosed CSS block");
}

function splitSelectorList(prelude: string): string[] {
  const selectors: string[] = [];
  let start = 0;
  let parenthesisDepth = 0;
  let quote: '"' | "'" | null = null;

  for (let cursor = 0; cursor < prelude.length; cursor += 1) {
    const character = prelude[cursor]!;
    if (quote !== null) {
      if (character === "\\") cursor += 1;
      else if (character === quote) quote = null;
      continue;
    }
    if (character === "\"" || character === "'") {
      quote = character;
    } else if (character === "(") {
      parenthesisDepth += 1;
    } else if (character === ")") {
      parenthesisDepth -= 1;
    } else if (character === "," && parenthesisDepth === 0) {
      const selector = normalizeWhitespace(prelude.slice(start, cursor));
      if (selector !== "") selectors.push(selector);
      start = cursor + 1;
    }
  }

  const selector = normalizeWhitespace(prelude.slice(start));
  if (selector !== "") selectors.push(selector);
  return selectors;
}

function parseCssRules(source: string): CssRule[] {
  const rules: CssRule[] = [];

  function parseBlock(start: number, end: number, atRules: readonly string[]): void {
    let cursor = start;
    while (cursor < end) {
      cursor = skipWhitespaceAndComments(source, cursor, end);
      if (cursor >= end || source[cursor] === "}") return;

      const preludeStart = cursor;
      let preludeEnd = cursor;
      let parenthesisDepth = 0;
      let quote: '"' | "'" | null = null;
      while (preludeEnd < end) {
        const character = source[preludeEnd]!;
        if (quote !== null) {
          if (character === "\\") preludeEnd += 2;
          else {
            if (character === quote) quote = null;
            preludeEnd += 1;
          }
          continue;
        }
        if (source.startsWith("/*", preludeEnd)) {
          const commentEnd = source.indexOf("*/", preludeEnd + 2);
          if (commentEnd < 0 || commentEnd + 2 > end) throw new Error("Unclosed CSS comment");
          preludeEnd = commentEnd + 2;
          continue;
        }
        if (character === "\"" || character === "'") {
          quote = character;
        } else if (character === "(") {
          parenthesisDepth += 1;
        } else if (character === ")") {
          parenthesisDepth -= 1;
        } else if (parenthesisDepth === 0 && (character === "{" || character === ";" || character === "}")) {
          break;
        }
        preludeEnd += 1;
      }

      const prelude = normalizeWhitespace(source.slice(preludeStart, preludeEnd));
      if (source[preludeEnd] === ";") {
        cursor = preludeEnd + 1;
        continue;
      }
      if (source[preludeEnd] === "}" || prelude === "") {
        cursor = preludeEnd + 1;
        continue;
      }
      if (source[preludeEnd] !== "{") throw new Error(`CSS prelude has no block: ${prelude}`);

      const blockEnd = findMatchingBrace(source, preludeEnd, end);
      if (prelude.startsWith("@")) {
        parseBlock(preludeEnd + 1, blockEnd, [...atRules, prelude]);
      } else {
        for (const selector of splitSelectorList(prelude)) {
          rules.push({
            selector,
            body: source.slice(preludeEnd + 1, blockEnd).trim(),
            atRules,
            start: preludeStart,
            end: blockEnd + 1,
            sourceOrder: rules.length,
          });
        }
      }
      cursor = blockEnd + 1;
    }
  }

  parseBlock(0, source.length, []);
  return rules;
}

function cssRules(source = CSS): CssRule[] {
  return parseCssRules(source);
}

function rulesForSelector(selector: string, atRules: readonly string[] = [], source = CSS): CssRule[] {
  const matches = cssRules(source).filter(
    (candidate) => candidate.selector === selector && candidate.atRules.join("\n") === atRules.join("\n"),
  );
  expect(matches, `${selector} rule with ancestry ${atRules.join(" > ")} is missing`).not.toHaveLength(0);
  return matches;
}

function rule(selector: string, atRules: readonly string[] = [], source = CSS): CssRule {
  // Keep every same-ancestry declaration in source order so a later rule
  // cannot be hidden by an earlier selector with the same name.
  const matches = rulesForSelector(selector, atRules, source);
  const firstRule = matches[0]!;
  const lastRule = matches[matches.length - 1]!;
  return {
    ...firstRule,
    body: matches.map((candidate) => candidate.body).join("\n"),
    end: lastRule.end,
    sourceOrder: lastRule.sourceOrder,
  };
}

function tokenValue(name: string): string | null {
  return CSS.match(new RegExp(`^\\s*${name}:\\s*([^;]+);`, "m"))?.[1]?.trim() ?? null;
}

const OVERVIEW_BLOCK_MARKER = "/* Collection overview visual system */";
const OVERVIEW_BLOCK_START = CSS.indexOf(OVERVIEW_BLOCK_MARKER);
const OVERVIEW_BLOCK_END = CSS.indexOf("/* Overlay", OVERVIEW_BLOCK_START);

function isInsideOverviewBlock(candidate: CssRule): boolean {
  return candidate.start > OVERVIEW_BLOCK_START && candidate.end < OVERVIEW_BLOCK_END;
}

function isOverviewSelector(selector: string): boolean {
  return selector.startsWith(".collection-overview")
    || selector.startsWith(".overview-")
    || selector === ".book-full-title-tooltip"
    || selector === ".book-full-title-tooltip.is-visible";
}

function overviewBlock(): string {
  expect(OVERVIEW_BLOCK_START, "Collection overview block is missing").toBeGreaterThanOrEqual(0);
  expect(OVERVIEW_BLOCK_END, "Collection overview block must finish before Overlay").toBeGreaterThan(OVERVIEW_BLOCK_START);
  return CSS.slice(OVERVIEW_BLOCK_START, OVERVIEW_BLOCK_END);
}

describe("Collection overview visual contract", () => {
  it("retains nested at-rule ancestry and source order", () => {
    const parsed = parseCssRules(`
      .before { color: red; }
      @media (forced-colors: active) {
        .inside { color: CanvasText; }
      }
      .after { color: blue; }
    `);

    expect(parsed.map((candidate) => candidate.selector)).toEqual([".before", ".inside", ".after"]);
    expect(parsed[1]?.atRules).toEqual(["@media (forced-colors: active)"]);
    expect(parsed.map((candidate) => candidate.sourceOrder)).toEqual([0, 1, 2]);
    expect(parsed[0]!.end).toBeLessThan(parsed[1]!.start);
    expect(parsed[1]!.end).toBeLessThan(parsed[2]!.start);
  });

  it("uses the last source order when merging duplicate selectors", () => {
    const source = `
      .duplicate { color: red; }
      .between { color: blue; }
      .duplicate { color: green; }
    `;
    const parsed = parseCssRules(source);
    const merged = rule(".duplicate", [], source);

    expect(parsed.map((candidate) => candidate.selector)).toEqual([".duplicate", ".between", ".duplicate"]);
    expect(merged.start).toBe(parsed[0]!.start);
    expect(merged.end).toBe(parsed[2]!.end);
    expect(merged.sourceOrder).toBe(parsed[2]!.sourceOrder);
    expect(merged.sourceOrder).not.toBe(parsed[0]!.sourceOrder);
  });

  it("keeps the approved prototype hash", () => {
    expect(createHash("sha256").update(PROTOTYPE).digest("hex")).toBe(
      "e473594ad7df6ac2f0b1a5e4103645bfe4b799e1f4ed94cc9e06aa18eef632c2",
    );
  });

  it("uses the shared Explore editorial tokens and roles", () => {
    expect(tokenValue("--page-gutter")).toBe("var(--space-5)");
    expect(tokenValue("--measure-wide")).toBe("var(--guided-content-max-width)");
    expect(tokenValue("--ink")).toBe("var(--text-strong)");
    expect(tokenValue("--ink-2")).toBe("var(--text)");
    expect(tokenValue("--green")).toBe("var(--green-text)");
    expect(tokenValue("--rule")).toBe("var(--border)");

    const page = rule(".collection-overview-page").body;
    expect(page).toMatch(/max-width:\s*var\(--page-max-width\)/);
    expect(page).toMatch(/padding:[^;]*var\(--page-gutter\)/);

    const hero = rule(".collection-overview-hero").body;
    expect(hero).toMatch(/max-width:\s*var\(--measure-wide\)/);
    expect(rule(".collection-overview-eyebrow").body).toMatch(/font-family:\s*var\(--font-mono\)/);
    expect(rule(".collection-overview-hero h1").body).toMatch(/font-family:\s*var\(--font-serif\)/);

    const standfirst = rule(".collection-overview-description").body;
    expect(standfirst).toMatch(/font-family:\s*var\(--font-serif\)/);
    expect(standfirst).toMatch(/font-size:\s*var\(--font-size-overview-standfirst\)/);
    expect(standfirst).toMatch(/line-height:\s*var\(--line-height-prose\)/);
    expect(rule(".collection-overview-tally").body).toMatch(/font-family:\s*var\(--font-mono\)/);
  });

  it("keeps the shelf and relationships in one editorial reading column", () => {
    const block = overviewBlock();
    expect(block).not.toMatch(/\.book-summary-|\.book-shelf-|\.theme-coverage-|\.connection-summary-|\.connection-catalog-/);
    expect(block).not.toMatch(/scroll-snap-type|overflow-x:\s*auto|grid-template-columns:\s*repeat/);
    expect(rule(".overview-book-shelf__list").body).toMatch(/grid-template-columns:\s*1fr/);
    expect(rule(".overview-book-shelf__list").body).toMatch(/gap:\s*var\(--space-5\)/);
    expect(rule(".overview-book-sheet").body).toMatch(/border-radius:\s*var\(--radius-sheet\)/);
    const relationshipRow = rule(".overview-connection-row").body;
    expect(relationshipRow).toMatch(/padding:\s*var\(--space-4\) 0/);
    expect(relationshipRow).toMatch(/border-inline:\s*0/);
    expect(relationshipRow).toMatch(/border-block-end:\s*1px solid var\(--rule\)/);
    expect(relationshipRow).toMatch(/background:\s*transparent/);
    expect(relationshipRow).toMatch(/border-radius:\s*0/);
    expect(rule(".overview-book-sheet").body).not.toMatch(/var\(--radius-card\)/);
    expect(relationshipRow).not.toMatch(/var\(--radius-card\)/);
  });

  it("uses the prototype's solid square book number marker", () => {
    const marker = rule(".overview-book-display-index").body;
    expect(marker).toMatch(/display:\s*inline-grid/);
    expect(marker).toMatch(/width:\s*22px/);
    expect(marker).toMatch(/height:\s*22px/);
    expect(marker).toMatch(/background:\s*var\(--book-accent\)/);
    expect(marker).toMatch(/color:\s*var\(--surface\)/);
    expect(marker).toMatch(/border-radius:\s*var\(--radius-sheet\)/);
  });

  it("uses compact theme controls with explicit solid and hollow markers", () => {
    const chip = rule(".overview-book-theme-chip").body;
    expect(chip).toMatch(/min-inline-size:\s*var\(--touch-target-min\)/);
    expect(chip).toMatch(/min-block-size:\s*var\(--touch-target-min\)/);
    expect(chip).toMatch(/border:\s*1px solid var\(--rule\)/);
    expect(chip).toMatch(/border-radius:\s*var\(--radius-sheet\)/);
    expect(rule(".overview-book-theme-chip[data-connected=\"true\"]::before").body).toMatch(/background:\s*var\(--green\)/);
    // 空心环原本用 --rule-strong (#c7d9c9)，在浅底上几乎看不见，"未连接"读起来像"没有点"。
    // 圆点本身也从 5px 放到 8px：1px 描边包着 3px 背景在感知阈值以下，
    // 而这是概览页最重要的一条信息（主题是否与别的书接上）。
    expect(rule(".overview-book-theme-chip[data-connected=\"false\"]::before").body).toMatch(/border-color:\s*var\(--text-muted\)/);
    expect(rule(".overview-book-theme-chip[data-connected=\"false\"]::before").body).toMatch(/background:\s*transparent/);
    expect(rule(".overview-book-theme-chip::before").body).toMatch(/box-sizing:\s*content-box/);
    expect(rule(".overview-book-theme-chip::before").body).toMatch(/width:\s*8px/);
  });

  it("keeps touch targets, focus states, and 320px content safe", () => {
    for (const selector of [
      ".overview-book-theme-chip",
      ".overview-book-map-link",
      ".overview-connection-link",
      ".overview-connection-toggle",
    ]) {
      expect(rule(selector).body).toMatch(/min-(?:block-size|height):\s*var\(--touch-target-min\)/);
    }
    for (const selector of [
      ".overview-book-theme-chip:focus-visible",
      ".overview-book-map-link:focus-visible",
      ".overview-connection-link:focus-visible",
      ".overview-connection-toggle:focus-visible",
    ]) {
      const focusRule = rule(selector);
      expect(isInsideOverviewBlock(focusRule)).toBe(true);
      expect(focusRule.body).toMatch(/outline:\s*var\(--focus-ring-width\) solid var\(--focus-ring-color\)/);
    }
    expect(rule(".collection-overview-page").body).toMatch(/min-width:\s*0/);
    expect(rule(".overview-book-sheet").body).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule(".overview-connection-row").body).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule(".collection-overview-page", ["@media (max-width: 47.9375rem)"]).body).toMatch(
      /padding-inline:\s*var\(--space-3\)/,
    );
  });

  it("preserves accessible disclosure states in reduced motion and forced colors", () => {
    const reducedMotion = "@media (prefers-reduced-motion: reduce)";
    expect(rule(".collection-overview-page", [reducedMotion]).body).toMatch(/transition:\s*none/);
    expect(rule(".collection-overview-page *", [reducedMotion]).body).toMatch(/animation:\s*none/);

    const forcedColors = "@media (forced-colors: active)";
    expect(rule(".overview-book-theme-chip::before", [forcedColors]).body).toMatch(/border:\s*1px solid CanvasText/);
    expect(rule(".overview-book-theme-chip[aria-expanded=\"true\"]", [forcedColors]).body).toMatch(
      /border:\s*2px solid CanvasText/,
    );
  });

  it("has one contiguous overview block and no obsolete preview rules", () => {
    const block = overviewBlock();
    expect(block).toContain("Collection overview visual system");
    expect(CSS.slice(OVERVIEW_BLOCK_START + 1)).not.toMatch(/\.overview-preview-|\.theme-coverage-list--preview|\.connection-summary-list--preview/);

    const overviewRules = cssRules().filter((candidate) => isOverviewSelector(candidate.selector));
    expect(overviewRules.length).toBeGreaterThan(0);
    expect(overviewRules.every((candidate) => isInsideOverviewBlock(candidate))).toBe(true);
    expect(overviewRules.map((candidate) => candidate.sourceOrder)).toEqual(
      [...overviewRules.map((candidate) => candidate.sourceOrder)].sort((a, b) => a - b),
    );
    expect(rule(".collection-overview-hero").sourceOrder).toBeLessThan(rule(".overview-book-sheet").sourceOrder);
    expect(rule(".overview-book-sheet").sourceOrder).toBeLessThan(rule(".overview-connection-row").sourceOrder);
  });
});
