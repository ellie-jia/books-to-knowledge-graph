import { expect, test } from "@playwright/test";
import { EXPLORE_VISUAL_ROUTE_KEY, registerExploreVisualFixtures } from "./runtime-fixtures.js";

const INDEX_PATH = `/collections/${EXPLORE_VISUAL_ROUTE_KEY}/explore`;
const PANORAMA_PATH = `${INDEX_PATH}/knowledge-canvas?preset=full-graph`;

test.describe("Explore visual convergence", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem("bkg.locale", "zh-CN"));
  });

  test("topic index — desktop", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await registerExploreVisualFixtures(page);
    await page.goto(INDEX_PATH);
    await expect(page.getByTestId("page-explore-index")).toBeVisible();
    await expect(page).toHaveScreenshot("explore-index-desktop.png", { fullPage: true });
  });

  test("topic index — mobile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await registerExploreVisualFixtures(page);
    await page.goto(INDEX_PATH);
    await expect(page.getByTestId("page-explore-index")).toBeVisible();
    await expect(page).toHaveScreenshot("explore-index-mobile.png", { fullPage: true });
  });

  test("panorama — desktop", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await registerExploreVisualFixtures(page);
    await page.goto(PANORAMA_PATH);
    await expect(page.getByTestId("knowledge-panorama")).toBeVisible();
    await expect(page).toHaveScreenshot("explore-panorama-desktop.png", { fullPage: true });
  });

  test("panorama — mobile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await registerExploreVisualFixtures(page);
    await page.goto(PANORAMA_PATH);
    await expect(page.getByTestId("knowledge-panorama")).toBeVisible();
    await expect(page).toHaveScreenshot("explore-panorama-mobile.png", { fullPage: true });
  });
});
