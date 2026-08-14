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

type CssRule = { readonly selector: string; readonly body: string };

function cssRules(source = CSS): CssRule[] {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: CssRule[] = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(withoutComments)) !== null) {
    for (const selector of match[1]!.split(",")) {
      const trimmed = selector.trim();
      if (trimmed !== "" && !trimmed.startsWith("@")) rules.push({ selector: trimmed, body: match[2]! });
    }
  }
  return rules;
}

function rule(selector: string): CssRule {
  const found = cssRules().find((candidate) => candidate.selector === selector);
  expect(found, `${selector} rule is missing`).toBeDefined();
  return found!;
}

function tokenValue(name: string): string | null {
  return CSS.match(new RegExp(`^\\s*${name}:\\s*([^;]+);`, "m"))?.[1]?.trim() ?? null;
}

function overviewBlock(): string {
  const start = CSS.indexOf("/* Collection overview visual system */");
  const end = CSS.indexOf("/* Overlay", start);
  expect(start, "Collection overview block is missing").toBeGreaterThanOrEqual(0);
  expect(end, "Collection overview block must finish before Overlay").toBeGreaterThan(start);
  return CSS.slice(start, end);
}

describe("Collection overview visual contract", () => {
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
    expect(rule(".overview-book-theme-chip[data-connected=\"false\"]::before").body).toMatch(/border:\s*1px solid var\(--rule-strong\)/);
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
    const focus = CSS.match(/\.overview-book-theme-chip:focus-visible,[\s\S]*?\{([^}]*)\}/)?.[1] ?? "";
    expect(focus).toMatch(/outline:\s*var\(--focus-ring-width\) solid var\(--focus-ring-color\)/);
    expect(CSS).toMatch(/\.overview-book-map-link:focus-visible/);
    expect(CSS).toMatch(/\.overview-connection-link:focus-visible/);
    expect(CSS).toMatch(/\.overview-connection-toggle:focus-visible/);
    expect(rule(".collection-overview-page").body).toMatch(/min-width:\s*0/);
    expect(rule(".overview-book-sheet").body).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule(".overview-connection-row").body).toMatch(/overflow-wrap:\s*anywhere/);
    expect(CSS).toMatch(/@media \(max-width:\s*48rem\)/);
  });

  it("preserves accessible disclosure states in reduced motion and forced colors", () => {
    expect(CSS).toMatch(/@media \(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.collection-overview-page [^{]*\{[^}]*transition:\s*none/);
    expect(CSS).toMatch(/@media \(forced-colors:\s*active\)[\s\S]*?\.overview-book-theme-chip::before[^}]*border:\s*1px solid CanvasText/);
    expect(CSS).toMatch(/@media \(forced-colors:\s*active\)[\s\S]*?\.overview-book-theme-chip\[aria-expanded="true"\][^}]*border:[^}]*CanvasText/);
  });

  it("has one contiguous overview block and no obsolete preview rules", () => {
    const block = overviewBlock();
    expect(block).toContain("Collection overview visual system");
    expect(CSS.slice(CSS.indexOf("/* Collection overview visual system */") + 1)).not.toMatch(/\.overview-preview-|\.theme-coverage-list--preview|\.connection-summary-list--preview/);
  });
});
