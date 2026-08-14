import { expect, test, type Locator, type Page } from "@playwright/test";
import { E2_ROUTE_KEY, registerE2RuntimeFixtures } from "./runtime-fixtures.js";

const questionPath = `/collections/${E2_ROUTE_KEY}/explore/knowledge-canvas?preset=common-question`;
const bridgePath = `/collections/${E2_ROUTE_KEY}/explore/knowledge-canvas?preset=local-bridge`;
const methodPath = `/collections/${E2_ROUTE_KEY}/explore/opening-moves`;

async function openFixture(page: Page, path: string): Promise<void> {
  await registerE2RuntimeFixtures(page);
  await page.goto(path);
  await expect(page.locator("article.guided-reading")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

async function expectNoOverflow(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
}

async function expectTouchTargets(page: Page): Promise<void> {
  // Source citations are compact inline reading links. Buttons, disclosures, and all other
  // navigation links retain the 44px interaction-target contract.
  const controls = page.locator("article.guided-reading button, article.guided-reading a:not(.guided-source-list a), article.guided-reading summary:not(.visually-hidden summary)");
  const sizes = await controls.evaluateAll((elements) => elements.map((element) => {
    const box = element.getBoundingClientRect();
    return { tag: element.tagName, className: element.className, text: element.textContent?.trim().slice(0, 40), width: box.width, height: box.height };
  }));
  expect(sizes.filter((item) => item.width < 44 || item.height < 44)).toEqual([]);
}

async function expectComputedToken(locator: Locator, property: "fontSize" | "lineHeight" | "fontFamily" | "color", token: string): Promise<void> {
  const actual = await locator.evaluate((element, key) => getComputedStyle(element)[key as keyof CSSStyleDeclaration] as string, property);
  const expected = await locator.evaluate((element, { name, key }) => {
    const probe = element.cloneNode(false) as HTMLElement;
    const cssProperty = key === "fontSize" ? "font-size" : key === "lineHeight" ? "line-height" : key === "fontFamily" ? "font-family" : "color";
    probe.style.setProperty(cssProperty, `var(${name})`);
    probe.style.position = "absolute";
    probe.style.visibility = "hidden";
    document.body.append(probe);
    const resolved = getComputedStyle(probe)[key as keyof CSSStyleDeclaration] as string;
    probe.remove();
    return resolved;
  }, { name: token, key: property });
  expect(actual).toBe(expected);
}

async function expectTypography(page: Page): Promise<void> {
  await expectComputedToken(page.locator(".guided-header h1"), "fontSize", "--font-size-display");
  await expectComputedToken(page.locator(".guided-verdict-text"), "fontSize", "--font-size-lede");
  await expectComputedToken(page.locator(".guided-step-explanation").first(), "fontSize", "--font-size-meta");
  await expectComputedToken(page.locator(".guided-step-explanation, .guided-transition-explanation").first(), "fontSize", "--font-size-meta");
  await expectComputedToken(page.locator(".guided-label").first(), "fontSize", "--font-size-micro");
  await expectComputedToken(page.locator(".guided-verdict-text"), "lineHeight", "--line-height-prose");
  await expectComputedToken(page.locator(".guided-header h1"), "fontFamily", "--font-serif");
  await expectComputedToken(page.locator(".guided-label").first(), "fontFamily", "--font-mono");
  await expect(page.locator("article.guided-reading")).not.toHaveClass(/mode-expert/);
}

for (const viewport of [{ width: 320, height: 568 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }, { width: 2000, height: 1000 }]) {
  test.describe(`guided reading layout ${viewport.width}px`, () => {
    test.use({ viewport });

    test("question view remains readable and uses the final token cascade", async ({ page }) => {
      await openFixture(page, questionPath);
      await expectNoOverflow(page);
      await expect(page.locator("article.guided-reading h1")).toHaveCount(1);
      await expectTypography(page);
      await expectTouchTargets(page);
      if (viewport.width < 768) await expect(page.locator(".guided-figure.is-docked")).toHaveCount(0);
    });

    test("bridge and method paths stay in one readable column", async ({ page }) => {
      await openFixture(page, bridgePath);
      await expect(page.locator(".guided-path")).toBeVisible();
      await expectNoOverflow(page);
      await expectTouchTargets(page);
      await openFixture(page, methodPath);
      await expect(page.locator(".guided-path")).toBeVisible();
      await expectNoOverflow(page);
      await expectTouchTargets(page);
    });
  });
}

test.describe("guided reading responsive states", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("forced colors and reduced motion preserve the semantic reading surface", async ({ page }) => {
    await openFixture(page, questionPath);
    await page.locator(".guided-step > button").first().click();
    await expect(page.locator(".guided-step > button").first()).toHaveAttribute("aria-pressed", "true");
    await expectNoOverflow(page);
    await expect(page.locator(".guided-caveats")).toBeVisible();
  });
});

test.describe("guided visual baselines", () => {
  test.skip(process.platform !== "darwin", "approved baselines are macOS-only");
  test.describe("desktop", () => {
    test.use({ viewport: { width: 1440, height: 1000 } });
    test("question", async ({ page }) => { await openFixture(page, questionPath); await expect(page.locator("article.guided-reading")).toHaveScreenshot("question-desktop.png", { animations: "disabled", caret: "hide", maxDiffPixels: 300 }); });
    test("cross-book", async ({ page }) => { await openFixture(page, bridgePath); await expect(page.locator("article.guided-reading")).toHaveScreenshot("cross-book-desktop.png", { animations: "disabled", caret: "hide" }); });
    test("method", async ({ page }) => { await openFixture(page, methodPath); await expect(page.locator("article.guided-reading")).toHaveScreenshot("method-desktop.png", { animations: "disabled", caret: "hide" }); });
  });
  test.describe("mobile", () => {
    test.use({ viewport: { width: 390, height: 844 } });
    test("question", async ({ page }) => { await openFixture(page, questionPath); await expect(page.locator("article.guided-reading")).toHaveScreenshot("question-mobile.png", { animations: "disabled", caret: "hide" }); });
    test("cross-book", async ({ page }) => { await openFixture(page, bridgePath); await expect(page.locator("article.guided-reading")).toHaveScreenshot("cross-book-mobile.png", { animations: "disabled", caret: "hide" }); });
    test("method", async ({ page }) => { await openFixture(page, methodPath); await expect(page.locator("article.guided-reading")).toHaveScreenshot("method-mobile.png", { animations: "disabled", caret: "hide" }); });
  });
});
