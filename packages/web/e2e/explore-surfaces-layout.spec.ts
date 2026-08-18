import { expect, test, type Page } from "@playwright/test";
import { E2_ROUTE_KEY, registerE2RuntimeFixtures } from "./runtime-fixtures.js";

const INDEX_PATH = `/collections/${E2_ROUTE_KEY}/explore`;
const PANORAMA_PATH = `${INDEX_PATH}/knowledge-canvas?preset=full-graph`;

const VIEWPORTS = [
  { name: "320x568", width: 320, height: 568 },
  { name: "768x1024", width: 768, height: 1024 },
  { name: "1280x900", width: 1280, height: 900 },
  { name: "2000x1100", width: 2000, height: 1100 },
];

async function assertNoPageOverflow(page: Page): Promise<void> {
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
}

async function assertTouchTarget(page: Page, selector: string): Promise<void> {
  const box = await page.locator(selector).first().boundingBox();
  expect(box, `${selector} must have a visible bounding box`).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}

for (const viewport of VIEWPORTS) {
  test.describe(`Explore discovery surfaces — ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("index remains contained and keeps its search surface usable", async ({ page }) => {
      await registerE2RuntimeFixtures(page);
      await page.goto(INDEX_PATH);
      await expect(page.getByTestId("page-explore-index")).toBeVisible();
      await assertNoPageOverflow(page);
      await assertTouchTarget(page, ".explore-index-search");
      await assertTouchTarget(page, ".explore-topic-row");
      await expect(page.locator(".explore-index-controls")).toBeVisible();
    });

    test("panorama keeps the book rail and matrix inside their intended scroll containers", async ({ page }) => {
      await registerE2RuntimeFixtures(page);
      await page.goto(PANORAMA_PATH);
      await expect(page.getByTestId("knowledge-panorama")).toBeVisible();
      await assertNoPageOverflow(page);
      await assertTouchTarget(page, ".panorama-book-selector");
      await assertTouchTarget(page, ".panorama-theme-selector");
      await assertTouchTarget(page, ".panorama-matrix-cell:not(.is-empty)");

      const scrollContainers = await page.evaluate(() => ({
        rail: getComputedStyle(document.querySelector(".panorama-book-theme-scroll")!).overflowX,
        matrix: getComputedStyle(document.querySelector(".panorama-matrix-scroll")!).overflowX,
      }));
      expect(scrollContainers).toEqual({ rail: "auto", matrix: "auto" });

      await page.locator(".panorama-theme-selector").first().click();
      await expect(page.getByTestId("panorama-theme-details")).toBeVisible();
      await page.getByRole("button", { name: "识别谈判僵局" }).click();
      await expect(page.getByTestId("panorama-inspector")).toContainText("识别谈判僵局");
    });
  });
}

test.describe("Explore discovery surfaces — reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" }, viewport: { width: 320, height: 568 } });

  test("disables smooth rail scrolling when motion is reduced", async ({ page }) => {
    await registerE2RuntimeFixtures(page);
    await page.goto(PANORAMA_PATH);
    await expect(page.getByTestId("knowledge-panorama")).toBeVisible();
    await expect.poll(() => page.locator(".panorama-book-theme-scroll").evaluate((element) => getComputedStyle(element).scrollBehavior)).toBe("auto");
  });
});

test.describe("Explore discovery surfaces — forced colors", () => {
  test.use({ contextOptions: { forcedColors: "active" }, viewport: { width: 1280, height: 900 } });

  test("keeps the active panorama control and focus ring visible", async ({ page }) => {
    await registerE2RuntimeFixtures(page);
    await page.goto(PANORAMA_PATH);
    const activeMode = page.locator('.explore-mode-switch a[aria-current="page"]').first();
    await expect(activeMode).toBeVisible();
    await activeMode.focus();
    const outline = await activeMode.evaluate((element) => {
      const style = getComputedStyle(element);
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
    });
    expect(outline.outlineStyle).not.toBe("none");
    expect(outline.outlineWidth).not.toBe("0px");
  });
});
