import { expect, test, type Page } from "@playwright/test";
import { BOOK_KEY, registerRuntimeFixtures, ROUTE_KEY } from "./runtime-fixtures.js";

const TOUCH_TARGET_MIN = 44;
const GEOMETRY_EPSILON = 0.01;
const BOOK_MAP_PATH = `/collections/${ROUTE_KEY}/books/${BOOK_KEY}`;

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
}

async function assertAtLeastTouchTarget(page: Page, selector: string): Promise<void> {
  const box = await page.locator(selector).first().boundingBox();
  expect(box, `${selector} must be visible with a bounding box`).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(TOUCH_TARGET_MIN - GEOMETRY_EPSILON);
  expect(box!.height).toBeGreaterThanOrEqual(TOUCH_TARGET_MIN - GEOMETRY_EPSILON);
}

const VIEWPORTS = [
  { name: "320x568 (mobile)", width: 320, height: 568 },
  { name: "768x1024 (tablet)", width: 768, height: 1024 },
  { name: "1440x900 (desktop)", width: 1440, height: 900 },
];

for (const viewport of VIEWPORTS) {
  test.describe(`layout smoke — ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("book map: no horizontal overflow, and chapter/node-detail controls meet 44x44", async ({ page }) => {
      await registerRuntimeFixtures(page);
      await page.goto(BOOK_MAP_PATH);
      await expect(page.getByTestId("page-book")).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await assertAtLeastTouchTarget(page, ".book-theme-reading__chapter-row");

      await page.locator(".book-theme-reading__chapter-row").first().click();
      await assertAtLeastTouchTarget(page, ".book-theme-reading__open-node");
      await page.locator(".book-theme-reading__open-node").first().click();
      await expect(page.getByTestId("node-details-title")).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await assertAtLeastTouchTarget(page, ".node-details-back");
    });

    test("source browser: no horizontal overflow, and outline/chapter controls meet 44x44", async ({ page }) => {
      await registerRuntimeFixtures(page);
      await page.goto(`/collections/${ROUTE_KEY}/sources`);
      await expect(page.getByTestId("chapter-reader")).toBeVisible();
      await assertNoHorizontalOverflow(page);

      const outlineToggle = page.locator(".book-outline-toggle");
      if (await outlineToggle.isVisible()) {
        await assertAtLeastTouchTarget(page, ".book-outline-toggle");
      } else if (await page.locator(".source-outline button").first().isVisible()) {
        await assertAtLeastTouchTarget(page, ".source-outline button");
      } else {
        await assertAtLeastTouchTarget(page, ".source-chapter-select select");
      }
    });
  });
}

test.describe("reduced motion", () => {
  test.use({ viewport: { width: 390, height: 844 }, contextOptions: { reducedMotion: "reduce" } });

  test("overlay animation collapses to effectively instant under prefers-reduced-motion", async ({ page }) => {
    await registerRuntimeFixtures(page);
    await page.goto(`${BOOK_MAP_PATH}?node=n_1`);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // styles.css collapses every animation-duration to 0.01ms under (prefers-reduced-motion: reduce);
    // Chrome's computed-style serializer normalizes that to seconds ("1e-05s"), so compare the
    // parsed value against a millisecond threshold instead of the literal declared string.
    const animationDurationMs = await dialog.evaluate((el) => {
      const raw = getComputedStyle(el).animationDuration;
      return raw.endsWith("ms") ? parseFloat(raw) : parseFloat(raw) * 1000;
    });
    expect(animationDurationMs).toBeLessThan(1);
  });
});

test.describe("forced colors", () => {
  test.use({ contextOptions: { forcedColors: "active" } });

  test("a focused interactive element keeps a visible outline under forced-colors", async ({ page }) => {
    await registerRuntimeFixtures(page);
    await page.goto(BOOK_MAP_PATH);
    await page.locator(".book-theme-reading__chapter-row").first().focus();

    const outline = await page.locator(".book-theme-reading__chapter-row").first().evaluate((el) => {
      const style = getComputedStyle(el);
      return { style: style.outlineStyle, width: style.outlineWidth };
    });
    expect(outline.style).not.toBe("none");
    expect(outline.width).not.toBe("0px");
  });
});
