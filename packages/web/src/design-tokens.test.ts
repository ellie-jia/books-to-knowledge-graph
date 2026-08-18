// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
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
  const rule = cssRules().find(
    (candidate) => candidate.selector === selector && /font-size:\s*[^;]+;/.test(candidate.body),
  );
  return rule?.body.match(/font-size:\s*([^;]+);/)?.[1]?.trim() ?? null;
}

function declarationValueOf(selector: string, property: string): string | null {
  const rule = cssRules().find(
    (candidate) => candidate.selector === selector && new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*[^;]+`).test(candidate.body),
  );
  return rule?.body.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`))?.[1]?.trim() ?? null;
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

  it("keeps overview Book Map links as inline-flex touch targets", () => {
    const rule = CSS.match(/\.overview-book-map-link\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toMatch(/display:\s*inline-flex/);
    expect(rule).toMatch(/min-inline-size:\s*var\(--touch-target-min\)/);
    expect(rule).toMatch(/min-block-size:\s*var\(--touch-target-min\)/);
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

describe("Book Map and node detail visual tokens", () => {
  it("names the editorial strand, rail, and semantic accents", () => {
    expect(tokenValue("--book-map-strand-width")).toBe("19rem");
    expect(tokenValue("--book-map-readable-min-width")).toBe("16rem");
    expect(tokenValue("--node-detail-rail-width")).toBe("30rem");
    expect(tokenValue("--book-progress-accent")).toBe("var(--book-1)");
    expect(tokenValue("--source-accent")).toBe("var(--green-text)");
    expect(tokenValue("--relation-accent")).toBe("var(--canvas-edge-cross-book)");
  });

  it("keeps the 51.9375rem boundary limited to shell density", () => {
    const shellDensity = CSS.match(/@media\s*\(max-width:\s*51\.9375rem\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(shellDensity).toMatch(/appbar-inner|collection-workspace-nav|language-switcher/);
    expect(shellDensity).not.toMatch(/book-map|node-detail|overlay--rail/);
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

describe("collection delivery surfaces use the approved selector contract", () => {
  it("locks the shared delivery width and route hierarchy", () => {
    expect(tokenValue("--delivery-control-max-width")).toBe("44rem");
    expect(fontSizeOf(".collection-list-header h1")).toBe("var(--font-size-display)");
    expect(fontSizeOf(".collection-list-eyebrow")).toBe("var(--font-size-micro)");
    expect(fontSizeOf(".collection-list-lede")).toBe("var(--font-size-item)");
    expect(fontSizeOf(".collection-directory-title")).toBe("var(--font-size-lede)");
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
  });

  it("locks the ruled directory, invocation panel, and source workspace geometry", () => {
    expect(rulesForExactSelectors([".collection-list"])).toContain("border-top: 2px solid var(--text-strong)");
    expect(rulesForExactSelectors([".collection-list-tools"])).toContain("max-width: var(--delivery-control-max-width)");
    expect(rulesForExactSelectors([".skill-usage"])).toContain("grid-template-columns: minmax(0, 1fr) auto");
    expect(rulesForExactSelectors([".skill-modules-list"])).toContain("border-top: 1px solid var(--border)");
    expect(rulesForExactSelectors([".source-mode-switch"])).toContain("grid-template-columns: 1fr 1fr");
    expect(rulesForExactSelectors([".source-workspace"])).toContain("grid-template-columns: 20rem minmax(0, 1fr)");
    expect(rulesForExactSelectors([".source-chapter-rail"])).toContain("position: sticky");
  });

  it("maps reader settings to semantic type roles", () => {
    expect(declarationValueOf(".chapter-reader--font-small", "--chapter-reader-font-size")).toBe("var(--font-size-ui)");
    expect(declarationValueOf(".chapter-reader--font-medium", "--chapter-reader-font-size")).toBe("var(--font-size-prose)");
    expect(declarationValueOf(".chapter-reader--font-large", "--chapter-reader-font-size")).toBe("var(--font-size-item)");
  });

  it("keeps route roots as layout owners, not second page frames", () => {
    for (const selector of [".collection-list-page", ".skill-delivery-page", ".source-browser-page"]) {
      const rules = rulesForExactSelectors([selector]);
      expect(rules).not.toMatch(/max-width|padding-inline|margin-inline|--font-size-(prose|meta)|--line-height-prose/);
      expect(rules).not.toContain("mode-expert");
    }
  });
});

describe("source browser keeps the reader size control", () => {
  it("keeps the prose token as the reader fallback", () => {
    expect(declarationValueOf(".chapter-paragraph", "font-size")).toBe(READER_SETTING_FONT_SIZE);
    expect(declarationValueOf(".chapter-paragraph", "line-height")).toBe("var(--line-height-prose)");
  });
});

const LITERAL_FONT_SIZE_ALLOWLIST: ReadonlySet<string> = new Set([
  ".book-shelf-arrow",
  ".overlay-close",
  ".canvas-viewport-controls button",
  ".canvas-edge-label text",
  ".canvas-legend-label-sample",
]);

const DELIVERY_SELECTOR_PREFIXES = [
  ".collection-list",
  ".collection-directory",
  ".skill-delivery",
  ".skill-usage",
  ".skill-invocation",
  ".skill-copy",
  ".skill-section",
  ".skill-capability",
  ".skill-module",
  ".skill-technical",
  ".source-browser",
  ".source-mode",
  ".source-book",
  ".source-coverage",
  ".source-workspace",
  ".source-chapter",
  ".source-evidence",
  ".source-mobile-context",
  ".chapter-reader",
  ".chapter-paragraph",
  ".source-reference-info",
] as const;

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

describe("collection delivery CSS is closed", () => {
  const DELIVERY_REGION = cssRules()
    .filter((rule) => DELIVERY_SELECTOR_PREFIXES.some((prefix) => rule.selector.startsWith(prefix)))
    .map((rule) => `${rule.selector}{${rule.body}}`)
    .join("\n");

  it("does not retain obsolete card, Skill visual, or pill treatment", () => {
    expect(CSS).not.toMatch(/\.collection-card(?:[-{])/);
    expect(CSS).not.toMatch(/\.skill-capability-card/);
    expect(DELIVERY_REGION).not.toMatch(/box-shadow|linear-gradient|#[0-9a-f]{3,8}\b/i);
    const radiusValues = [...DELIVERY_REGION.matchAll(/border-radius:\s*([^;]+)/g)].map((match) => match[1]!.trim());
    expect(radiusValues.filter((value) => value !== "var(--radius-sheet)"), "route-owned radius must use --radius-sheet").toHaveLength(0);
  });

  it("uses only semantic type and color declarations in route-owned rules", () => {
    expect(DELIVERY_REGION.match(/font-size:\s*[\d.]+(px|rem)/g) ?? []).toHaveLength(0);
    expect(DELIVERY_REGION).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(DELIVERY_REGION).not.toMatch(/linear-gradient|box-shadow/i);
  });

  it("keeps page-owned interactive controls at the touch-target floor", () => {
    const controlSelectors = [
      ".collection-list-tools input",
      ".collection-list-tools select",
      ".skill-usage button",
      ".skill-usage a",
      ".skill-module-actions a",
      ".skill-module-actions button",
      ".skill-technical summary",
      ".source-mode-switch button",
      ".source-book-picker--strip button",
      ".source-chapter-select select",
      ".source-mobile-context-action",
      ".chapter-reader-font-controls button",
      ".source-reference-info a",
    ] as const;
    for (const selector of controlSelectors) {
      const rules = rulesForExactSelectors([selector]);
      expect(rules, `${selector} must declare a minimum width`).toMatch(/min-width:\s*var\(--touch-target-min\)/);
      expect(rules, `${selector} must declare a minimum height`).toMatch(/min-height:\s*var\(--touch-target-min\)/);
    }
  });

  it("uses the exact route breakpoints and motion/accessibility media contracts", () => {
    expect(CSS).toMatch(/@media\s*\(max-width:\s*62rem\)/);
    expect(CSS).toMatch(/@media\s*\(max-width:\s*47\.9375rem\)/);
    expect(CSS).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    expect(CSS).toMatch(/@media\s*\(forced-colors:\s*active\)/);
    expect(CSS).not.toMatch(/\.collection-list[^{}]*grid-template-columns:\s*repeat\(auto-(?:fill|fit)/);
    expect(CSS).not.toMatch(/\.skill-modules-list[^{}]*grid-template-columns:\s*repeat\(auto-(?:fill|fit)/);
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

/**
 * 自定义属性失效不会报错：整条声明变成 unset，于是 max-width 变 none、color 改成继承、
 * outline 直接消失——全部无声。曾经一次漏掉 8 个（--measure / --ink-3 /
 * --line-height-tight / --canvas-edge-support / --focus-ring / --color-*），
 * 表现是行宽上限没了、文字层级塌了、筛选项的焦点圈画不出来。这条契约只做一件事：
 * styles.css 里每个 var(--x) 都必须能找到定义。
 */
describe("custom property resolution", () => {
  /** 组件用 inline style 下发的变量（如 --book-accent）不在 styles.css 里定义，属于合法来源。 */
  function propertiesSetFromComponents(): Set<string> {
    const dir = fileURLToPath(new URL(".", import.meta.url));
    const out = new Set<string>();
    const walk = (current: string): void => {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const full = join(current, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name)) {
          for (const match of readFileSync(full, "utf8").matchAll(/["'`](--[a-zA-Z0-9-]+)["'`]/g)) {
            out.add(match[1]!);
          }
        }
      }
    };
    walk(dir);
    return out;
  }

  it("resolves every var() referenced in styles.css", () => {
    const withoutComments = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
    const referenced = new Set([...withoutComments.matchAll(/var\(\s*(--[a-zA-Z0-9-]+)/g)].map((m) => m[1]!));
    const declared = new Set([...withoutComments.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)].map((m) => m[1]!));
    const fromComponents = propertiesSetFromComponents();

    const unresolved = [...referenced]
      .filter((name) => !declared.has(name) && !fromComponents.has(name))
      .sort();

    expect(
      unresolved,
      `以下自定义属性被引用但从未定义，声明会静默失效：\n  ${unresolved.join("\n  ")}`,
    ).toEqual([]);
  });

  it("names the aliases that carry measure, ink, and heading leading", () => {
    expect(tokenValue("--measure")).toBe("var(--content-max-width)");
    expect(tokenValue("--ink-3")).toBe("var(--text-muted)");
    expect(tokenValue("--line-height-tight")).toBe("1.35");
    expect(tokenValue("--canvas-edge-support")).toBe("#7d8c81");
  });

  it("gives the explore search field a visible focus state", () => {
    // 静置底线本来就是 --text-strong，所以只换 border-color 等于零变化。
    const rule = rulesForExactSelectors([".explore-index-search:focus-within"]);
    expect(rule).toMatch(/box-shadow:\s*0 1px 0 0 var\(--text-strong\)/);
    expect(rule).not.toMatch(/box-shadow:\s*none/);
  });
});
