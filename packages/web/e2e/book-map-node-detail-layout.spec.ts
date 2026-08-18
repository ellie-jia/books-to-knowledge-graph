import { expect, test, type Page } from "@playwright/test";
import {
  BOOK_MAP_BOOK_A,
  BOOK_MAP_ROUTE_KEY,
  registerBookMapRuntimeFixtures,
} from "./runtime-fixtures.js";

const OVERVIEW_PATH = `/collections/${BOOK_MAP_ROUTE_KEY}`;
const BOOK_MAP_PATH = `${OVERVIEW_PATH}/books/${BOOK_MAP_BOOK_A}`;

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
}

async function openBookMapFromOverview(page: Page): Promise<void> {
  await page.goto(OVERVIEW_PATH);
  await expect(page.getByTestId("page-overview")).toBeVisible();
  await page.locator(`.overview-book-sheet[data-book-key="${BOOK_MAP_BOOK_A}"] .overview-book-map-link`).click();
  await expect(page).toHaveURL(new RegExp(`/collections/${BOOK_MAP_ROUTE_KEY}/books/${BOOK_MAP_BOOK_A}$`));
  await expect(page.getByTestId("page-book")).toBeVisible();
}

test.describe("Book Map delivery-first reading flow", () => {
  test.beforeEach(async ({ page }) => {
    await registerBookMapRuntimeFixtures(page);
  });

  test("opens the canonical Book Map from Collection Overview and exposes the sticky theme strand", async ({ page }) => {
    await openBookMapFromOverview(page);

    await expect(page.getByTestId("book-theme-strand")).toBeVisible();
    await expect(page.locator("[data-theme-key]")).toHaveCount(3);
    await expect(page.locator(".book-theme-strand__progress")).toHaveAttribute("aria-valuemax", "3");

    await page.locator('[data-theme-key="theme-b"] button').click();
    await expect(page).toHaveURL(/theme=theme-b/);
    await expect(page.getByRole("heading", { name: "条件与推进" })).toBeVisible();
    await expect(page.locator(".book-theme-reading__gap")).toHaveCount(1);
  });

  test("expands and collapses a chapter, renders both node rows, and preserves URL history", async ({ page }) => {
    await page.goto(`${BOOK_MAP_PATH}?theme=theme-a`);
    await expect(page.getByTestId("book-theme-reading")).toBeVisible();

    const chapter = page.locator(".book-theme-reading__chapter-row").first();
    await chapter.click();
    await expect(page).toHaveURL(/theme=theme-a&chapter=ch02/);
    await expect(page.getByTestId("book-theme-reading-detail-ch02")).toBeVisible();
    await expect(page.locator(".book-theme-reading__node")).toHaveCount(2);
    await expect(page.getByRole("heading", { name: "先拆分问题" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "按优先级排序" })).toBeVisible();
    await expect(page.getByTestId("chapter-digest-unavailable")).toBeVisible();
    await expect(page.locator(".book-theme-reading__authored-views")).toBeVisible();
    const rangeSourceLink = page.locator('.book-theme-reading__sources a[href*="source=map-book-a%2Fs2"]').first();
    await expect(rangeSourceLink).toHaveAttribute("href", /chapter=ch02.*source=map-book-a%2Fs2/);
    await rangeSourceLink.click();
    await expect(page.getByTestId("chapter-reader")).toBeVisible();
    const fifthParagraph = page.locator("#pa_map02b");
    await expect(fifthParagraph).toHaveClass(/chapter-paragraph--highlighted/);
    await expect(fifthParagraph).toHaveText("把复杂问题按优先级继续整理。");
    await page.goBack();
    await expect(page.getByTestId("book-theme-reading-detail-ch02")).toBeVisible();

    await chapter.click();
    await expect(page).toHaveURL(/theme=theme-a$/);
    await expect(page.getByTestId("book-theme-reading-detail-ch02")).toHaveCount(0);

    await page.goBack();
    await expect(page).toHaveURL(/theme=theme-a&chapter=ch02/);
    await expect(page.getByTestId("book-theme-reading-detail-ch02")).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(/theme=theme-a$/);
    await expect(page.getByTestId("book-theme-reading-detail-ch02")).toHaveCount(0);
  });

  test("links to a real source paragraph and exact cross-book relation without guessing", async ({ page }) => {
    await page.goto(`${BOOK_MAP_PATH}?theme=theme-b`);
    await page.locator(".book-theme-reading__chapter-row").first().click();
    await expect(page.getByTestId("book-theme-reading-detail-ch01")).toBeVisible();
    await expect(page.getByTestId("chapter-digest")).toBeVisible();

    const sourceLink = page.locator(".book-theme-reading__sources a").first();
    await expect(sourceLink).toHaveAttribute("href", /chapter=ch01.*source=map-book-a%2Fs1/);
    await expect(sourceLink).toContainText("第一章：识别问题");
    await sourceLink.click();
    await expect(page).toHaveURL(/\/collections\/e2e-book-map--f00e2c\/sources\?mode=reader&book=map-book-a&chapter=ch01&source=map-book-a%2Fs1/);
    await expect(page.getByTestId("chapter-reader")).toBeVisible();
    const paragraph = page.locator("#pa_map01");
    await expect(paragraph).toHaveClass(/chapter-paragraph--highlighted/);
    await expect(paragraph).toHaveText("先建立推进条件，再进入行动。");
    await page.goBack();
    await expect(page).toHaveURL(/\/collections\/e2e-book-map--f00e2c\/books\/map-book-a\?theme=theme-b&chapter=ch01/);
    await expect(page.getByTestId("book-theme-reading-detail-ch01")).toBeVisible();

    const relationLink = page.locator(".book-theme-reading__cross-book a").first();
    await expect(relationLink).toHaveAttribute("href", /preset=full-graph.*book=map-book-a.*book=map-book-b.*relation=e_map_cross/);
    await relationLink.click();
    await expect(page).toHaveURL(/explore\/knowledge-canvas\?preset=full-graph&book=map-book-a&book=map-book-b&relation=e_map_cross/);
    await expect(page.getByTestId("knowledge-panorama")).toBeVisible();
    await expect(page.getByTestId("panorama-inspector")).toBeVisible();
  });

  test("opens full node details in a non-modal desktop rail and restores the original trigger", async ({ page }) => {
    await page.goto(`${BOOK_MAP_PATH}?theme=theme-a&chapter=ch02`);
    const trigger = page.locator('[data-node-id="n_map2"] .book-theme-reading__open-node');
    await trigger.click();

    const rail = page.getByRole("complementary");
    await expect(rail).toBeVisible();
    await expect(rail).toHaveAttribute("data-placement", "rail");
    await expect(page.getByTestId("node-details-title")).toHaveText("先拆分问题");
    await expect(page.locator(".overlay-backdrop")).toHaveCount(0);
    await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");

    await page.locator(".node-details-back").click();
    await expect(page.getByRole("complementary")).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
});

test.describe("responsive node detail placement", () => {
  test.beforeEach(async ({ page }) => {
    await registerBookMapRuntimeFixtures(page);
  });

  test("uses the modal bottom-sheet below 48rem", async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 900 });
    await page.goto(`${BOOK_MAP_PATH}?theme=theme-a&chapter=ch02`);
    const trigger = page.locator('[data-node-id="n_map2"] .book-theme-reading__open-node');
    await trigger.click();

    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveAttribute("data-placement", "bottom-sheet");
    await expect(sheet).toHaveAttribute("aria-modal", "true");
    await expect(page.locator(".overlay-backdrop")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test("keeps the 50rem compact shell operable with a desktop rail", async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 900 });
    await page.goto(`${BOOK_MAP_PATH}?theme=theme-a&chapter=ch02`);
    const trigger = page.locator('[data-node-id="n_map2"] .book-theme-reading__open-node');
    await trigger.click();
    await expect(page.getByRole("complementary")).toBeVisible();
    await expect(page.locator(".overlay-backdrop")).toHaveCount(0);
    await expect(page.locator("[data-rail-open='true']")).toBeVisible();
    await expect(page.getByTestId("book-theme-reading")).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("has no horizontal overflow at the narrow 320px boundary", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(BOOK_MAP_PATH);
    await expect(page.getByTestId("page-book")).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});

test.describe("reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("keeps the reading page usable when motion is reduced", async ({ page }) => {
    await registerBookMapRuntimeFixtures(page);
    await page.goto(BOOK_MAP_PATH);
    await expect(page.getByTestId("book-theme-strand")).toBeVisible();
    await expect(page.getByTestId("book-theme-reading")).toBeVisible();
  });
});

test.describe("forced colors", () => {
  test.use({ contextOptions: { forcedColors: "active" } });

  test("retains a visible focus indicator for the theme control", async ({ page }) => {
    await registerBookMapRuntimeFixtures(page);
    await page.goto(BOOK_MAP_PATH);
    const themeButton = page.locator('[data-theme-key="theme-a"] button');
    await themeButton.focus();
    await expect(themeButton).toBeFocused();
    const outline = await themeButton.evaluate((element) => {
      const style = getComputedStyle(element);
      return { width: style.outlineWidth, style: style.outlineStyle };
    });
    expect(outline.width).not.toBe("0px");
    expect(outline.style).not.toBe("none");
  });
});
