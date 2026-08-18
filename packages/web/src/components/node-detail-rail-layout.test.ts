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

describe("responsive node detail rail contract", () => {
  it("pushes the workspace by a 30rem rail without shrinking the reading surface", () => {
    const workspace = rule(".collection-workspace--rail-open");
    const rail = rule(".overlay--rail");

    expect(workspace).toMatch(/margin-inline-end:\s*var\(--node-detail-rail-width\)/);
    expect(workspace).toMatch(/min-width:\s*0/);
    expect(rail).toMatch(/width:\s*var\(--node-detail-rail-width\)/);
    expect(rail).toMatch(/max-width:\s*var\(--node-detail-rail-width\)/);
    expect(CSS).toMatch(/--node-detail-rail-width:\s*30rem/);
    expect(CSS).not.toMatch(/\.overlay-backdrop--rail/);
  });

  it("keeps rail non-modal and bottom-sheet bounded at the same 48rem switch", () => {
    const bottomSheet = rule(".overlay--bottom-sheet");

    expect(bottomSheet).toMatch(/max-height:\s*78vh/);
    expect(CSS).toMatch(/\.overlay--rail[^}]*position:\s*fixed/);
    expect(CSS).toMatch(/\.overlay--rail[^}]*inset-inline-end:\s*0/);
    expect(CSS).toMatch(/@media\s*\(max-width:\s*47\.9375rem\)[\s\S]*\.overlay--rail[^}]*width:\s*100%/);
    expect(CSS).toMatch(/@media\s*\(max-width:\s*47\.9375rem\)[\s\S]*\.collection-workspace--rail-open[^}]*margin-inline-end:\s*0/);
    expect(CSS).not.toMatch(/\.overlay--rail[^}]*51\.9375rem/);
  });

  it("provides target, focus, forced-colors, and motion contracts for the rail", () => {
    expect(CSS).toMatch(/\.node-details-content button[^}]*min-height:\s*var\(--touch-target-min\)/);
    expect(CSS).toMatch(/\.node-details-content a[^}]*min-height:\s*var\(--touch-target-min\)/);
    expect(CSS).toMatch(/\.overlay--rail:focus-visible|\.overlay--rail .*:focus-visible/);
    expect(CSS).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.overlay--rail/);
    expect(CSS).toMatch(/@media\s*\(forced-colors:\s*active\)[\s\S]*\.overlay--rail/);
  });

  it("does not add global source quote or overlay behavior", () => {
    expect(CSS).not.toMatch(/(^|[,{\\s])\.source-quote\s*\{/);
    expect(CSS).not.toMatch(/(^|[,{\\s])\.overlay\s*\{[^}]*body/);
    expect(rule(".node-details-content")).toMatch(/min-width:\s*0/);
  });
});
