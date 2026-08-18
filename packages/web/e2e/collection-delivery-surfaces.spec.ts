import { expect, test, type Page } from "@playwright/test";
import {
  E2_BOOK_A,
  E2_ROUTE_KEY,
  E2_SKILL_MANIFEST,
  registerE2RuntimeFixtures,
} from "./runtime-fixtures.js";

const DIRECTORY_PATH = "/collections";
const SKILL_PATH = `/collections/${E2_ROUTE_KEY}/skill`;
const SOURCES_PATH = `/collections/${E2_ROUTE_KEY}/sources`;
const DESKTOP = { width: 1440, height: 1000 };
const MOBILE = { width: 390, height: 844 };

async function openFixture(page: Page, path: string): Promise<void> {
  await registerE2RuntimeFixtures(page);
  await page.goto(path);
  await page.evaluate(() => document.fonts.ready);
}

async function expectNoDocumentOverflow(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
}

async function expectTouchTargets(page: Page, selector: string): Promise<void> {
  const undersized = await page.locator(selector).evaluateAll((elements) => elements.map((element) => {
    const box = element.getBoundingClientRect();
    return { text: element.textContent?.trim().slice(0, 40), width: box.width, height: box.height };
  }).filter((item) => item.width < 44 || item.height < 44));
  expect(undersized, `${selector} contains a control below 44 CSS px`).toEqual([]);
}

async function expectComputedToken(
  page: Page,
  selector: string,
  property: "font-size" | "font-family" | "line-height" | "color",
  token: string,
): Promise<void> {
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

async function expectDirectoryTypography(page: Page): Promise<void> {
  await expectComputedToken(page, ".collection-list-header h1", "font-size", "--font-size-display");
  await expectComputedToken(page, ".collection-list-eyebrow", "font-size", "--font-size-micro");
  await expectComputedToken(page, ".collection-list-lede", "font-size", "--font-size-item");
  await expectComputedToken(page, ".collection-list-lede", "line-height", "--line-height-prose");
  await expectComputedToken(page, ".collection-list-header h1", "font-family", "--font-serif");
  await expectComputedToken(page, ".collection-list-eyebrow", "font-family", "--font-mono");
  await expectComputedToken(page, ".collection-directory-title", "font-size", "--font-size-lede");
  await expectComputedToken(page, ".collection-directory-description", "font-size", "--font-size-meta");
  await expectComputedToken(page, ".collection-directory-facts", "font-size", "--font-size-micro");
  await expectComputedToken(page, ".collection-list-eyebrow", "color", "--text-muted");
  await expectComputedToken(page, ".collection-directory-description", "color", "--text-muted");
}

async function expectSkillTypography(page: Page): Promise<void> {
  await expectComputedToken(page, ".skill-delivery-header h1", "font-size", "--font-size-display");
  await expectComputedToken(page, ".skill-delivery-eyebrow", "font-size", "--font-size-micro");
  await expectComputedToken(page, ".skill-delivery-lede", "font-size", "--font-size-prose");
  await expectComputedToken(page, ".skill-delivery-lede", "line-height", "--line-height-prose");
  await expectComputedToken(page, ".skill-delivery-header h1", "font-family", "--font-serif");
  await expectComputedToken(page, ".skill-section-title", "font-size", "--font-size-title");
  await expectComputedToken(page, ".skill-module-title", "font-size", "--font-size-prose");
  await expectComputedToken(page, ".skill-module-category", "font-size", "--font-size-micro");
  await expectComputedToken(page, ".skill-invocation", "font-family", "--font-mono");
  await expectComputedToken(page, ".skill-delivery-eyebrow", "color", "--text-muted");
}

async function expectSourceTypography(page: Page): Promise<void> {
  await expectComputedToken(page, ".source-browser-header h1", "font-size", "--font-size-display");
  await expectComputedToken(page, ".source-browser-eyebrow", "font-size", "--font-size-micro");
  await expectComputedToken(page, ".source-browser-lede", "font-size", "--font-size-prose");
  await expectComputedToken(page, ".source-browser-lede", "line-height", "--line-height-prose");
  await expectComputedToken(page, ".source-browser-header h1", "font-family", "--font-serif");
  await expectComputedToken(page, ".source-mode-switch b", "font-size", "--font-size-item");
  await expectComputedToken(page, ".source-evidence-quote", "font-size", "--font-size-meta");
  await expectComputedToken(page, ".source-evidence-location", "font-size", "--font-size-micro");
  await expectComputedToken(page, ".source-evidence-quote", "font-family", "--font-sans");
  await expectComputedToken(page, ".source-evidence-quote", "color", "--text-muted");
}

async function expectSharedRouteEdges(page: Page, routeSelector: string, hostSelector = "#main-content"): Promise<void> {
  const host = await page.locator(hostSelector).evaluate((element) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const left = box.x + Number.parseFloat(style.paddingLeft);
    const right = box.x + box.width - Number.parseFloat(style.paddingRight);
    return { x: left, right };
  });
  const route = await page.locator(routeSelector).boundingBox();
  expect(host).not.toBeNull();
  expect(route).not.toBeNull();
  expect(Math.abs(route!.x - host!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs((route!.x + route!.width) - host!.right)).toBeLessThanOrEqual(1);
}

for (const viewport of [DESKTOP, { width: 900, height: 900 }, { width: 768, height: 1024 }, { width: 375, height: 812 }, MOBILE, { width: 320, height: 800 }]) {
  test.describe(`collection delivery journeys — ${viewport.width}px`, () => {
    test.use({ viewport });

    test("directory keeps search, sort, whole-row navigation, and the shared measure", async ({ page }) => {
      await openFixture(page, DIRECTORY_PATH);
      await expect(page.getByTestId("page-collection-list")).toBeVisible();
      await expect(page.locator(".collection-list-header h1")).toBeVisible();
      await page.getByRole("searchbox").fill("E2E 示例书 A");
      await expect(page.locator(".collection-directory-row")).toHaveCount(1);
      await expect(page.locator(".collection-directory-row")).toHaveAttribute("href", `/collections/${E2_ROUTE_KEY}`);
      await page.getByRole("combobox", { name: /排序|Sort/ }).selectOption("books");
      await expect(page).toHaveURL(/sort=books/);
      await expectNoDocumentOverflow(page);
      await expectTouchTargets(page, ".collection-list-page input, .collection-list-page select, .collection-directory-row");
      await expectDirectoryTypography(page);

      const controls = page.locator(".collection-list-tools");
      if (viewport.width < 768) {
        await expect.poll(() => controls.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" ").length)).toBe(1);
      } else {
        await expect.poll(() => controls.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" ").length)).toBe(2);
      }
    });
  });
}

test.describe("collection delivery responsive geometry", () => {
  test("desktop roots and editorial order match the demo composition", async ({ page }) => {
    test.setTimeout(30_000);
    await page.setViewportSize(DESKTOP);
    await openFixture(page, DIRECTORY_PATH);
    await expectSharedRouteEdges(page, ".collection-list-page");
    const listMeasure = await page.locator(".collection-list").evaluate((element) => element.getBoundingClientRect().width);
    const controlsMeasure = await page.locator(".collection-list-tools").evaluate((element) => element.getBoundingClientRect().width);
    expect(controlsMeasure).toBeLessThanOrEqual(704);
    expect(listMeasure).toBeGreaterThan(controlsMeasure);
    const order = await page.locator(".collection-list-page").evaluate((element) => [...element.children].map((child) => child.className));
    expect(order).toEqual(["collection-list-header", "collection-list-tools", "collection-list-tally", "collection-list"]);

    await openFixture(page, SKILL_PATH);
    await expect(page.locator("#main-content .collection-workspace")).toHaveCount(1);
    await expect(page.locator("#main-content .collection-workspace-content")).toHaveCount(1);
    await expectSharedRouteEdges(page, ".skill-delivery-page", "#main-content .collection-workspace-content");
    const usageColumns = await page.locator(".skill-usage").evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" "));
    expect(usageColumns).toHaveLength(2);
    await expect(page.locator(".skill-modules-list")).toHaveCSS("display", "block");

    await openFixture(page, `${SOURCES_PATH}?mode=evidence&book=${E2_BOOK_A}&chapter=ch01`);
    await expectSharedRouteEdges(page, ".source-browser-page", "#main-content .collection-workspace-content");
    const desktopModeWidths = await page.locator(".source-mode-switch button").evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().width));
    expect(desktopModeWidths).toHaveLength(2);
    expect(Math.abs(desktopModeWidths[0]! - desktopModeWidths[1]!)).toBeLessThanOrEqual(1);
    const workspaceColumns = await page.locator(".source-workspace").evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" ").map((value) => Number.parseFloat(value)));
    expect(workspaceColumns[0]).toBe(320);
    expect(workspaceColumns[1]).toBeGreaterThan(0);
    await expect(page.locator(".source-chapter-rail")).toHaveCSS("position", "sticky");
    await expectSourceTypography(page);
    await openFixture(page, `${SOURCES_PATH}?mode=reader&book=${E2_BOOK_A}&chapter=ch01`);
    await expect.poll(() => page.locator(".chapter-reader").evaluate((element) => Number.parseFloat(getComputedStyle(element).maxWidth))).toBe(672);
  });

  test("48rem and wider use the native chapter select while narrower screens use the context overlay", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 900 });
    await openFixture(page, `${SOURCES_PATH}?mode=evidence&book=${E2_BOOK_A}&chapter=ch01`);
    await expect(page.locator(".source-chapter-rail")).toBeHidden();
    await expect(page.locator(".source-chapter-select")).toBeVisible();
    await expect(page.locator(".source-mobile-context")).toBeHidden();
    await expect(page.locator(".source-chapter-select").evaluate((element) => element.compareDocumentPosition(element.parentElement!.querySelector(".source-evidence-content")!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
    await expectNoDocumentOverflow(page);

    await page.setViewportSize({ width: 768, height: 1024 });
    await expect(page.locator(".source-chapter-rail")).toBeHidden();
    await expect(page.locator(".source-chapter-select")).toBeVisible();
    await expect(page.locator(".source-mobile-context")).toBeHidden();
    await expectNoDocumentOverflow(page);

    await page.setViewportSize({ width: 767, height: 1024 });
    await expect(page.locator(".source-chapter-select")).toBeHidden();
    await expect(page.locator(".source-mobile-context")).toBeVisible();
    await expectNoDocumentOverflow(page);

    await page.setViewportSize(MOBILE);
    const mobileModeWidths = await page.locator(".source-mode-switch button").evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().width));
    expect(mobileModeWidths).toHaveLength(2);
    expect(Math.abs(mobileModeWidths[0]! - mobileModeWidths[1]!)).toBeLessThanOrEqual(1);
    await expect(page.locator(".source-book-picker--strip")).toHaveCSS("overflow-x", "auto");
    await expect(page.locator(".source-mobile-context")).toBeVisible();
    await expect(page.locator(".source-mobile-context").evaluate((element) => element.compareDocumentPosition(element.parentElement!.querySelector(".source-workspace")!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
    await expectSourceTypography(page);
    await expectNoDocumentOverflow(page);
  });

  test("390px and 320px keep Skill invocation text above its action group", async ({ page }) => {
    for (const viewport of [MOBILE, { width: 320, height: 800 }]) {
      await page.setViewportSize(viewport);
      await openFixture(page, SKILL_PATH);
      const usage = page.locator(".skill-usage");
      const columns = await usage.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" "));
      expect(columns, `${viewport.width}px Skill usage must stack`).toHaveLength(1);
      const content = await usage.locator(":scope > div").first().boundingBox();
      const actions = await usage.locator(":scope > .skill-usage-actions").boundingBox();
      expect(content).not.toBeNull();
      expect(actions).not.toBeNull();
      expect(actions!.y).toBeGreaterThanOrEqual(content!.y + content!.height);
      await expectNoDocumentOverflow(page);
    }
  });
});

test.describe("Skill delivery and Sources interaction journeys", () => {
  test.use({ viewport: DESKTOP });

  test("Skill exposes invocation, authored Web target, technical disclosure, and mobile file overlay", async ({ page }) => {
    await openFixture(page, SKILL_PATH);
    await expect(page.getByTestId("page-skill")).toBeVisible();
    await expect(page.locator(".skill-invocation")).toContainText(E2_SKILL_MANIFEST.key);
    await expect(page.locator(".skill-module-title")).toHaveText("打破僵局");
    await expect(page.locator(".skill-module-conclusion")).toHaveText(E2_SKILL_MANIFEST.modules[0]!.conclusion);
    await expect(page.locator(".skill-module-web-link")).toHaveAttribute("href", E2_SKILL_MANIFEST.modules[0]!.webPath!);
    await expect(page.locator(".skill-source-files")).not.toHaveAttribute("open", "");
    await page.locator(".skill-source-files > summary").click();
    await expect(page.locator(".skill-source-files")).toHaveAttribute("open", "");
    await expect(page.locator(".skill-browser-content")).not.toBeEmpty();
    await page.setViewportSize(MOBILE);
    await expect(page.locator(".skill-tree-toggle")).toBeVisible();
    await page.locator(".skill-tree-toggle").click();
    await expect(page.locator('[role="dialog"]').last()).toBeVisible();
    await expectTouchTargets(page, ".skill-usage button:visible, .skill-usage a:visible, .skill-module-actions a:visible, .skill-module-actions button:visible, .skill-technical > details > summary:visible, .skill-tree-toggle:visible");
    await expectNoDocumentOverflow(page);
    await expectSkillTypography(page);
  });

  test("Sources keeps evidence portable and reader local, with URL-backed selection", async ({ page }) => {
    const requests: string[] = [];
    page.on("request", (request) => requests.push(new URL(request.url()).pathname));
    await openFixture(page, `${SOURCES_PATH}?mode=evidence&book=${E2_BOOK_A}&chapter=ch01`);
    await expect(page.getByTestId("source-coverage")).toBeVisible();
    await expect(page.getByTestId("source-evidence-item")).toHaveCount(1);
    expect(requests.some((path) => path.startsWith("/local-sources/"))).toBe(false);
    await expect(page.locator(".source-evidence-location")).toHaveAttribute("href", new RegExp("mode=reader"));
    await page.locator(".source-evidence-location").click();
    await expect(page).toHaveURL(/mode=reader/);
    await expect(page.getByTestId("chapter-reader")).toBeVisible();
    await expect(page.locator(".chapter-paragraph--highlighted")).toHaveCount(1);
    await expect(page.locator(".source-reference-info")).toBeVisible();
    await expectTouchTargets(page, ".source-browser-page button:visible, .source-browser-page a:visible, .source-browser-page select:visible");
    await expectNoDocumentOverflow(page);
  });
});

test.describe("collection delivery accessibility media", () => {
  test.use({ viewport: { width: 390, height: 844 }, contextOptions: { reducedMotion: "reduce" } });

  test("reduced motion removes smooth scrolling from the source book strip", async ({ page }) => {
    await openFixture(page, `${SOURCES_PATH}?mode=evidence&book=${E2_BOOK_A}&chapter=ch01`);
    await expect(page.locator(".source-book-picker--strip")).toHaveCSS("scroll-behavior", "auto");
    await expectNoDocumentOverflow(page);
  });
});

test.describe("collection delivery forced colors", () => {
  test.use({ viewport: DESKTOP, contextOptions: { forcedColors: "active" } });

  test("pressed, current, disclosure, and focus states remain visible", async ({ page }) => {
    await openFixture(page, `${SOURCES_PATH}?mode=evidence&book=${E2_BOOK_A}&chapter=ch01`);
    const pressed = page.locator('.source-mode-switch button[aria-pressed="true"]');
    await expect(pressed).toBeVisible();
    await pressed.focus();
    const state = await pressed.evaluate((element) => {
      const style = getComputedStyle(element);
      return { outline: style.outlineStyle, outlineWidth: style.outlineWidth, background: style.backgroundColor };
    });
    expect(state.outline).not.toBe("none");
    expect(state.outlineWidth).not.toBe("0px");
    expect(state.background).not.toBe("rgba(0, 0, 0, 0)");
    await expect(page.locator('.source-outline button[aria-current="true"]')).toBeVisible();

    await openFixture(page, SKILL_PATH);
    await page.locator(".skill-source-files > summary").focus();
    const disclosure = await page.locator(".skill-source-files > summary").evaluate((element) => {
      const style = getComputedStyle(element);
      return { outline: style.outlineStyle, outlineWidth: style.outlineWidth };
    });
    expect(disclosure.outline).not.toBe("none");
    expect(disclosure.outlineWidth).not.toBe("0px");
  });
});

test.describe("collection delivery visual baselines", () => {
  test.skip(process.platform !== "darwin", "approved baselines are macOS-only");

  test.describe("desktop", () => {
    test.use({ viewport: DESKTOP });

    test("collection directory", async ({ page }) => {
      await openFixture(page, DIRECTORY_PATH);
      await expect(page.locator("#main-content > .collection-list-page")).toHaveScreenshot("collection-directory-desktop.png", { animations: "disabled", caret: "hide" });
    });

    test("Skill delivery", async ({ page }) => {
      await openFixture(page, SKILL_PATH);
      const skillRoot = page.locator("#main-content .collection-workspace-content > .skill-delivery-page");
      await expect(skillRoot).toHaveCount(1);
      await expect(skillRoot).toHaveScreenshot("skill-delivery-desktop.png", { animations: "disabled", caret: "hide" });
    });

    test("Sources reader", async ({ page }) => {
      await openFixture(page, `${SOURCES_PATH}?mode=reader&book=${E2_BOOK_A}&chapter=ch01`);
      const sourceRoot = page.locator("#main-content .collection-workspace-content > .source-browser-page");
      await expect(sourceRoot).toHaveCount(1);
      await expect(sourceRoot).toHaveScreenshot("sources-reader-desktop.png", { animations: "disabled", caret: "hide" });
    });

    test("Sources evidence", async ({ page }) => {
      await openFixture(page, `${SOURCES_PATH}?mode=evidence&book=${E2_BOOK_A}&chapter=ch01`);
      const sourceRoot = page.locator("#main-content .collection-workspace-content > .source-browser-page");
      await expect(sourceRoot).toHaveCount(1);
      await expect(sourceRoot).toHaveScreenshot("sources-evidence-desktop.png", { animations: "disabled", caret: "hide" });
    });
  });

  test.describe("mobile", () => {
    test.use({ viewport: MOBILE });

    test("collection directory", async ({ page }) => {
      await openFixture(page, DIRECTORY_PATH);
      await expect(page.locator("#main-content > .collection-list-page")).toHaveScreenshot("collection-directory-mobile.png", { animations: "disabled", caret: "hide" });
    });

    test("Skill delivery", async ({ page }) => {
      await openFixture(page, SKILL_PATH);
      const skillRoot = page.locator("#main-content .collection-workspace-content > .skill-delivery-page");
      await expect(skillRoot).toHaveCount(1);
      await expect(skillRoot).toHaveScreenshot("skill-delivery-mobile.png", { animations: "disabled", caret: "hide" });
    });

    test("Sources reader", async ({ page }) => {
      await openFixture(page, `${SOURCES_PATH}?mode=reader&book=${E2_BOOK_A}&chapter=ch01`);
      const sourceRoot = page.locator("#main-content .collection-workspace-content > .source-browser-page");
      await expect(sourceRoot).toHaveCount(1);
      await expect(sourceRoot).toHaveScreenshot("sources-reader-mobile.png", { animations: "disabled", caret: "hide" });
    });

    test("Sources evidence", async ({ page }) => {
      await openFixture(page, `${SOURCES_PATH}?mode=evidence&book=${E2_BOOK_A}&chapter=ch01`);
      const sourceRoot = page.locator("#main-content .collection-workspace-content > .source-browser-page");
      await expect(sourceRoot).toHaveCount(1);
      await expect(sourceRoot).toHaveScreenshot("sources-evidence-mobile.png", { animations: "disabled", caret: "hide" });
    });
  });
});
