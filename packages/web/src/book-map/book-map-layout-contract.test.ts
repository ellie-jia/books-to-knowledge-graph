// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(fileURLToPath(new URL("../styles.css", import.meta.url)), "utf8");

function rule(selector: string): string {
  const matches = [...CSS.matchAll(new RegExp(`(?:^|\\n)\\s*${selector.replaceAll(".", "\\.")}\\s*\\{([^}]*)\\}`, "g"))];
  expect(matches, `${selector} 规则不存在`).not.toHaveLength(0);
  return matches.map((match) => match[1] ?? "").join("\n");
}

describe("Book Map layout contract", () => {
  it("uses the shared page frame and a sticky 19rem theme strand", () => {
    const page = rule(".book-map-page");
    const layout = rule(".book-map-reading-layout");
    const strand = rule(".book-theme-strand");

    expect(page).toMatch(/width:\s*100%/);
    expect(page).toMatch(/max-width:\s*var\(--page-max-width\)/);
    expect(layout).toMatch(/grid-template-columns:\s*var\(--book-map-strand-width\) minmax\(0,\s*1fr\)/);
    expect(layout).toMatch(/gap:\s*var\(--space-6\)/);
    expect(strand).toMatch(/position:\s*sticky/);
    expect(strand).toMatch(/top:\s*var\(--space-3\)/);
  });

  it("keeps the reading surface editorial and tokenized", () => {
    const header = rule(".book-map-header");
    const chapters = rule(".book-theme-reading__chapters");
    const chapter = rule(".book-theme-reading__chapter");
    const row = rule(".book-theme-reading__chapter-row");
    const strand = rule(".book-theme-strand__item");
    const crossBook = rule(".book-theme-reading__cross-book");

    expect(header).toMatch(/border-bottom:\s*2px solid var\(--text-strong\)/);
    expect(chapters).toMatch(/border-top:\s*1px solid var\(--border\)/);
    expect(chapter).toMatch(/border-bottom:\s*1px solid var\(--border\)/);
    expect(row).toMatch(/min-height:\s*var\(--touch-target-min\)/);
    expect(row).not.toMatch(/border-radius|box-shadow/);
    expect(strand).toMatch(/border-inline-start:\s*2px solid var\(--border\)/);
    expect(crossBook).toMatch(/border:\s*1px solid var\(--relation-accent\)/);
    expect(crossBook).toMatch(/background:\s*var\(--surface\)/);
    expect(CSS).toMatch(/\.book-theme-strand__item\.is-current[^}]*border-inline-start-color:\s*var\(--book-progress-accent\)/);
    expect(CSS).toMatch(/\.book-theme-reading__relations[^}]*var\(--relation/);
    expect(CSS).toMatch(/\.book-theme-reading__sources[^}]*var\(--source/);
  });

  it("keeps Book Map selectors namespaced and accessible", () => {
    const region = CSS.match(/\.book-map-page[\\s\\S]*$/)?.[0] ?? "";
    expect(region).not.toMatch(/(^|[,{\\s])(?:button|a|li|h[1-6])\\s*\{/);
    expect(CSS).toMatch(/\.book-theme-reading__open-node[^}]*min-width:\s*var\(--touch-target-min\)/);
    expect(CSS).toMatch(/\.book-theme-reading__open-node[^}]*min-height:\s*var\(--touch-target-min\)/);
    expect(CSS).toMatch(/\.book-theme-reading__chapter-row:focus-visible/);
    expect(CSS).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.book-map-page/);
    expect(CSS).toMatch(/@media\s*\(forced-colors:\s*active\)[\s\S]*\.book-map-page/);
  });

  it("switches the strand to a single reading column at the approved boundary", () => {
    expect(CSS).toMatch(/@media\s*\(max-width:\s*47\.9375rem\)[\s\S]*\.book-map-reading-layout[^}]*grid-template-columns:\s*1fr/);
    expect(CSS).not.toMatch(/\.book-map-reading-layout[^}]*51\.9375rem/);
  });

  it("keeps the 50rem compact shell usable beside the desktop rail", () => {
    const compactRailMedia = CSS.match(/@media\s*\(min-width:\s*48rem\)\s*and\s*\(max-width:\s*(\d+(?:\.\d+)?)rem\)/);
    const compactRailLayout = CSS.match(/@media\s*\(min-width:\s*48rem\)\s*and\s*\(max-width:\s*71rem\)\s*\{([\s\S]*?)\n\}\n\n@keyframes\s+node-detail-sheet-in/)?.[1] ?? "";

    expect(compactRailLayout).toMatch(/\.book-map-reading-layout/);
    expect(compactRailLayout).toMatch(/grid-template-columns:\s*minmax\(var\(--book-map-readable-min-width\),\s*1fr\)/);
    expect(compactRailLayout).toMatch(/\.book-theme-strand\s*\{[^}]*position:\s*static/);
    expect(compactRailMedia?.[1]).toBe("71");
    for (const width of [63, 68, 71]) {
      expect(width).toBeLessThanOrEqual(Number(compactRailMedia?.[1]));
    }
    expect(CSS).toMatch(/--book-map-readable-min-width:\s*16rem/);
    expect(CSS).toMatch(/\.collection-workspace--rail-open\s*\{[^}]*margin-inline-end:\s*var\(--node-detail-rail-width\)/);
    expect(CSS).toMatch(/@media\s*\(max-width:\s*51\.9375rem\)[\s\S]*main\s*\{[^}]*padding:\s*var\(--space-3\)/);
    expect(compactRailLayout).not.toContain("51.9375rem");
  });
});
