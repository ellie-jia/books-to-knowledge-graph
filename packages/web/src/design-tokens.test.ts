// @vitest-environment node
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

type CssRule = { readonly selector: string; readonly body: string };

/**
 * 三个都不能省：
 *  1. 先去注释——否则注释里的 font-size 会误报
 *  2. 逗号选择器拆成单个——否则白名单没法做精确匹配
 *  3. 提取完整声明值——否则 clamp/calc/var fallback 能把字面量藏在函数里
 */
const FONT_SIZE_DECLARATION = /(?:^|;)\s*font-size\s*:\s*([^;]+)/g;
const TYPE_SCALE_FONT_SIZE = /^var\(--font-size-[a-z-]+\)$/;
const READER_SETTING_FONT_SIZE = "var(--chapter-reader-font-size, var(--font-size-prose))";

function cssRules(source = CSS): CssRule[] {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, "");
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

function fontSizeDeclarations(body: string): string[] {
  return [...body.matchAll(FONT_SIZE_DECLARATION)].map((match) => match[1]!.trim());
}

/** 取某个精确选择器的 font-size 声明值。 */
function fontSizeOf(selector: string): string | null {
  const rule = cssRules().find((candidate) => candidate.selector === selector);
  return rule?.body.match(/font-size:\s*([^;]+);/)?.[1]?.trim() ?? null;
}

function rulesForSelectorPrefix(prefix: string): string {
  const rules = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((match) => match[1]!.split(",").some((selector) => selector.trim().startsWith(prefix)))
    .map((match) => match[0]);
  expect(rules, `${prefix} 规则不存在`).not.toHaveLength(0);
  return rules.join("\n");
}

function rulesForExactSelectors(selectors: readonly string[]): string {
  return selectors.flatMap((selector) => {
    const rules = cssRules().filter((candidate) => candidate.selector === selector);
    expect(rules.length, `${selector} 规则不存在`).toBeGreaterThan(0);
    return rules.map((rule) => rule.body);
  }).join("\n");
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

describe("explore page adopts the scale", () => {
  const GUIDED_READING_REGION = rulesForSelectorPrefix(".guided-");
  const EXPLORE_INDEX_REGION = rulesForSelectorPrefix(".explore-index");
  const PANORAMA_REGION = rulesForSelectorPrefix(".panorama");
  const EXPLORE_REGIONS = `${EXPLORE_INDEX_REGION}\n${PANORAMA_REGION}\n${GUIDED_READING_REGION}`;

  it("uses no literal font sizes in explore page rules", () => {
    const literals = EXPLORE_REGIONS.match(/font-size:\s*[\d.]+(px|rem)/g) ?? [];
    expect(literals, `仍有字面量字号：${literals.join(", ")}`).toHaveLength(0);
  });

  it("keeps the touch-target floor on explore controls", () => {
    expect(EXPLORE_INDEX_REGION).toMatch(/min-height:\s*var\(--touch-target-min\)/);
    expect(PANORAMA_REGION).toMatch(/min-height:\s*var\(--touch-target-min\)/);
    expect(GUIDED_READING_REGION).toMatch(/min-height:\s*max\(var\(--touch-target-min\),\s*44px\)/);
  });

  it("keeps the discovery surfaces on scroll, focus, and forced-color contracts", () => {
    expect(CSS).toMatch(/\.panorama-book-theme-scroll\s*\{[^}]*overflow-x:\s*auto/);
    expect(CSS).toMatch(/\.panorama-book-theme-scroll\s*\{[^}]*scroll-snap-type:\s*x proximity/);
    expect(CSS).toMatch(/\.panorama-matrix-scroll\s*\{[^}]*overflow-x:\s*auto/);
    expect(CSS).toMatch(/\.panorama-matrix tbody th\s*\{[^}]*position:\s*sticky/);
    expect(CSS).toMatch(/\.explore-index-controls\s*\{[^}]*position:\s*sticky/);
    expect(CSS).toMatch(/\.panorama-book-selector[^{]*\{|\.panorama-theme-selector[^{]*\{|\.panorama-matrix-cell[^{]*\{/);
    expect(CSS).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    expect(CSS).toMatch(/@media \(forced-colors: active\)/);
    expect(CSS).not.toMatch(/\.view-picker/);
  });

  it("locks the converged Explore topic field", () => {
    expect(CSS).toMatch(/\.explore-index-shell\s*\{[^}]*width:\s*100%/);
    expect(CSS).toMatch(/\.explore-index-controls\s*\{[^}]*position:\s*sticky/);
    expect(CSS).toMatch(/\.explore-topic-row\s*\{[^}]*border-bottom:/);
    expect(CSS).toMatch(/\.explore-topic-row\s*\{[^}]*grid-template-columns:\s*2\.4rem minmax\(0, 1fr\) auto auto/);
    expect(CSS).toMatch(/\.explore-index-list\s*\{[^}]*grid-template-columns:\s*1fr/);
    expect(CSS).not.toMatch(/\.explore-index-page\s*\{[^}]*radial-gradient/);
    expect(CSS).toMatch(/@media \(max-width:\s*42rem\)/);
  });

  it("locks the prototype panorama surface treatment", () => {
    expect(CSS).toMatch(/\.knowledge-panorama\s*\{[^}]*--font-size-item:\s*14px[^}]*--font-size-prose:\s*13px[^}]*--font-size-meta:\s*11\.5px[^}]*--line-height-prose:\s*1\.7/);
    expect(CSS).toMatch(/\.panorama-book-selector\[aria-pressed="true"\]\s*\{[^}]*background:\s*var\(--surface\)/);
    expect(CSS).toMatch(/\.panorama-theme-selector\s*\{[^}]*border-inline-start:\s*3px solid var\(--book-1\)/);
    expect(CSS).toMatch(/\.panorama-inspector\s*\{[^}]*border:\s*1px solid var\(--border-strong\)/);
    expect(CSS).toMatch(/\.panorama-matrix-section,[\s\S]*?border-top:\s*2px solid var\(--text-strong\)/);
    expect(CSS).toMatch(/\.panorama-matrix thead th\s*\{[^}]*font-size:\s*var\(--font-size-meta\)/);
    expect(CSS).toMatch(/\.panorama-matrix tbody th\s*\{[^}]*font-size:\s*var\(--font-size-ui\)/);
    expect(CSS).toMatch(/\.panorama-matrix-note\s*\{[^}]*font-family:\s*var\(--font-mono\)[^}]*font-size:\s*var\(--font-size-micro\)[^}]*letter-spacing:\s*0\.04em/);
    expect(CSS).toMatch(/\.panorama-matrix-lede\s*\{[^}]*max-width:\s*46rem[^}]*color:\s*#44544b[^}]*font-family:\s*var\(--font-serif\)[^}]*font-size:\s*var\(--font-size-prose\)/);
    expect(CSS).toMatch(/\.panorama-matrix-scroll\s*\{[^}]*margin-top:\s*0/);
    expect(CSS).toMatch(/\.panorama-matrix-scroll\s*\{[^}]*max-height:\s*68vh[^}]*overflow-y:\s*auto[^}]*scrollbar-gutter:\s*stable[^}]*scrollbar-width:\s*thin/);
    expect(CSS).toMatch(/\.explore-surface-standfirst\s*\{[^}]*font-family:\s*var\(--font-serif\)/);
    expect(CSS).toMatch(/\.explore-surface-tally\s*\{[^}]*font-family:\s*var\(--font-mono\)[^}]*font-size:\s*var\(--font-size-micro\)/);
    expect(CSS).toMatch(/\.panorama-inspector-node-title\s*\{[^}]*font-size:\s*var\(--font-size-item\)/);
    expect(CSS).toMatch(/\.panorama-inspector-node-meta\s*\{[^}]*font-family:\s*var\(--font-mono\)[^}]*font-size:\s*var\(--font-size-nano\)/);
    expect(CSS).toMatch(/\.panorama-inspector-node-summary\s*\{[^}]*font-size:\s*var\(--font-size-meta\)/);
  });

  it("keeps the explore index inside the same shared page frame as the panorama", () => {
    expect(CSS).toMatch(/\.explore-index-page\s*\{[^}]*padding-bottom:\s*var\(--space-7\)/);
    expect(CSS).toMatch(/\.explore-index-shell\s*\{[^}]*width:\s*100%/);
    expect(CSS).toMatch(/\.explore-index-controls\s*\{[^}]*margin:\s*var\(--space-6\) 0 var\(--space-5\)/);
    expect(CSS).not.toMatch(/\.explore-index-page\s*\{[^}]*margin:\s*calc\([^}]*-1/);
    expect(CSS).not.toMatch(/\.explore-index-controls\s*\{[^}]*margin-inline:\s*calc\([^}]*-1/);
  });
});

describe("guided reading uses the editorial token contract", () => {
  const GUIDED_REGION = rulesForSelectorPrefix(".guided-");

  it("uses the semantic type roles", () => {
    expect(fontSizeOf(".guided-header h1")).toBe("var(--font-size-display)");
    expect(fontSizeOf(".guided-header-standfirst")).toBe("var(--font-size-item)");
    expect(fontSizeOf(".guided-header-goal")).toBe("var(--font-size-item)");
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
  });

  it("uses no local size or color literals", () => {
    expect(GUIDED_REGION.match(/font-size:\s*[\d.]+(px|rem)/g) ?? []).toHaveLength(0);
    expect(GUIDED_REGION).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it("locks the reading composition", () => {
    expect(rulesForExactSelectors([".guided-reading"])).toContain("display: grid");
    expect(rulesForExactSelectors([".guided-question-readpair"])).toContain("max-width: var(--page-max-width)");
    expect(rulesForExactSelectors([".guided-question-steps"])).toContain("max-width: var(--guided-content-max-width)");
    expect(rulesForExactSelectors([".guided-figure"])).toContain("max-width: var(--figure-max-width)");
    expect(rulesForExactSelectors([".guided-step-list"])).toContain("gap: 1px");
    expect(rulesForExactSelectors([".guided-path"])).not.toContain("grid-template-columns");
    expect(rulesForExactSelectors([".guided-reading"])).not.toMatch(/--font-size-(prose|meta)|--line-height-prose/);
    expect(GUIDED_REGION).not.toContain("mode-expert");
  });
});

describe("collection list page uses the type scale", () => {
  it("gives the four card elements four distinct levels", () => {
    expect(fontSizeOf(".collection-card-name")).toBe("var(--font-size-subtitle)");
    expect(fontSizeOf(".collection-card-description")).toBe("var(--font-size-ui)");
    expect(fontSizeOf(".collection-card-stats")).toBe("var(--font-size-meta)");
    expect(fontSizeOf(".collection-card-books")).toBe("var(--font-size-micro)");
  });
});

describe("source browser keeps the reader size control", () => {
  it("keeps three distinct reader sizes as a user setting", () => {
    const sizes = [".chapter-reader--font-small", ".chapter-reader--font-medium", ".chapter-reader--font-large"]
      .map((selector) => cssRules().find((rule) => rule.selector.includes(selector))?.body ?? "")
      .map((body) => body.match(/font-size:\s*([\d.]+rem)/)?.[1] ?? null);
    expect(new Set(sizes).size).toBe(3);
    expect(sizes).not.toContain(null);
  });
});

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
  function invalidFontSizes(source = CSS): string[] {
    return cssRules(source).flatMap((rule) => {
      if (LITERAL_FONT_SIZE_ALLOWLIST.has(rule.selector)) return [];
      return fontSizeDeclarations(rule.body)
        .filter((value) => !TYPE_SCALE_FONT_SIZE.test(value) && value !== READER_SETTING_FONT_SIZE)
        .map((value) => `${rule.selector}: ${value}`);
    });
  }

  it("allows only type-scale tokens and exact functional exceptions", () => {
    const offenders = invalidFontSizes();
    expect(offenders, `这些字号未使用字阶令牌：${offenders.join(", ")}`).toHaveLength(0);
  });

  it.each(["clamp(1rem, 2vw, 2rem)", "calc(1rem + 1vw)", "var(--font-size-ui, 1rem)"])(
    "rejects a non-token functional value: %s",
    (value) => {
      expect(invalidFontSizes(`.sample { font-size: ${value}; }`)).toEqual([`.sample: ${value}`]);
    },
  );

  it("accepts a direct type-scale token", () => {
    expect(invalidFontSizes(".sample { font-size: var(--font-size-ui); }")).toEqual([]);
  });
});

describe("shared application shell", () => {
  it("uses the approved shared page width", () => {
    expect(tokenValue("--page-max-width")).toBe("80rem");
  });

  it("keeps shell typography on the closed type scale", () => {
    expect(fontSizeOf(".app-wordmark")).toBe("var(--font-size-ui)");
    expect(fontSizeOf(".collection-workspace-nav a")).toBe("var(--font-size-ui)");
    expect(fontSizeOf(".collection-breadcrumb")).toBe("var(--font-size-meta)");
  });

  it("keeps all visible shell controls at the touch-target floor", () => {
    const selectors = [
      ".app-wordmark",
      ".collection-workspace-nav a",
      ".language-switcher button",
    ] as const;
    for (const selector of selectors) {
      const rule = rulesForExactSelectors([selector]);
      expect(rule, `${selector} must be at least 44 CSS px wide`)
        .toMatch(/min-width:\s*var\(--touch-target-min\)/);
      expect(rule, `${selector} must be at least 44 CSS px high`)
        .toMatch(/min-height:\s*var\(--touch-target-min\)/);
    }
    expect(rulesForExactSelectors([".collection-breadcrumb a"]))
      .toMatch(/min-height:\s*var\(--touch-target-min\)/);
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
