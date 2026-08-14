import { expect, test, type Page } from "@playwright/test";
import { COLLECTION_OVERVIEW_ROUTE_KEY, registerCollectionOverviewFixtures } from "./runtime-fixtures.js";

const OVERVIEW_PATH = `/collections/${COLLECTION_OVERVIEW_ROUTE_KEY}`;
const CONNECTIONS_PATH = `${OVERVIEW_PATH}/connections`;
const VIEWPORTS = [
  { name: "1440x900", width: 1440, height: 900 },
  { name: "768x1024", width: 768, height: 1024 },
  { name: "320x800", width: 320, height: 800 },
] as const;

async function assertNoPageOverflow(page: Page): Promise<void> {
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
}

async function assertAllControlsMeetTouchTarget(page: Page): Promise<void> {
  const tooSmall = await page.locator("button, a[href]:not(.skip-link)").evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    if (style.display === "none" || style.visibility === "hidden" || box.width === 0 || box.height === 0) return [];
    return box.width >= 44 && box.height >= 44
      ? []
      : [{ tag: element.tagName, text: element.textContent?.trim().slice(0, 60), width: box.width, height: box.height }];
  }));
  expect(tooSmall).toEqual([]);
}

async function openOverview(page: Page): Promise<void> {
  await registerCollectionOverviewFixtures(page);
  await page.goto(OVERVIEW_PATH);
  await expect(page.getByTestId("page-overview")).toBeVisible();
  await expect(page.getByTestId("overview-book-sheet")).toHaveCount(9);
}

for (const viewport of VIEWPORTS) {
  test.describe(`Collection overview layout — ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("keeps nine book sheets, the page, and every control contained", async ({ page }) => {
      await openOverview(page);
      await assertNoPageOverflow(page);
      await assertAllControlsMeetTouchTarget(page);

      const shelf = page.getByTestId("overview-book-shelf-list");
      const shelfMetrics = await shelf.evaluate((element) => ({
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        overflowX: getComputedStyle(element).overflowX,
      }));
      expect(shelfMetrics.overflowX).not.toMatch(/auto|scroll/);
    });

    test("supports keyboard theme focus/disclosure and relationship expand/collapse", async ({ page }) => {
      await openOverview(page);

      const theme = page.getByTestId("overview-book-sheet").first().getByRole("button").first();
      await theme.focus();
      await expect(theme).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(theme).toHaveAttribute("aria-expanded", "true");
      await expect(page.locator(`#${await theme.getAttribute("aria-controls")}`)).toBeVisible();

      await expect(page.getByTestId("overview-connection-row")).toHaveCount(4);
      const expand = page.locator(".overview-connection-toggle");
      await expand.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("overview-connection-row")).toHaveCount(12);
      await expect(expand).toHaveAttribute("aria-expanded", "true");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("overview-connection-row")).toHaveCount(4);
      await expect(expand).toHaveAttribute("aria-expanded", "false");
    });
  });
}

test.describe("Collection overview removed route", () => {
  test("keeps the old /connections deep link as Not Found and keeps workspace navigation", async ({ page }) => {
    await registerCollectionOverviewFixtures(page);
    await page.goto(CONNECTIONS_PATH);
    await expect(page.locator(".appbar")).toBeVisible();
    await expect(page.locator(".collection-workspace-nav")).toBeVisible();
    await expect(page.getByText(/找不到这个页面|We couldn't find this page/)).toBeVisible();
    await expect(page.getByTestId("page-overview")).toHaveCount(0);
    await expect(page.locator('.collection-workspace-nav a[href*="/connections"]')).toHaveCount(0);
  });
});

test.describe("Collection overview reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" }, viewport: { width: 320, height: 800 } });

  test("sets overview scrolling and animation behavior to the reduced-motion contract", async ({ page }) => {
    await openOverview(page);
    const behavior = await page.getByTestId("page-overview").evaluate((element) => ({
      scrollBehavior: getComputedStyle(element).scrollBehavior,
      transitions: getComputedStyle(element).transitionDuration,
      animations: getComputedStyle(element).animationDuration,
    }));
    expect(behavior.scrollBehavior).toBe("auto");
    expect(Number.parseFloat(behavior.transitions)).toBeLessThan(0.01);
    expect(Number.parseFloat(behavior.animations)).toBeLessThan(0.01);
  });
});

test.describe("Collection overview forced colors", () => {
  test.use({ contextOptions: { forcedColors: "active" }, viewport: { width: 768, height: 1024 } });

  test("keeps the focused theme control visible in forced colors", async ({ page }) => {
    await openOverview(page);
    const theme = page.getByTestId("overview-book-sheet").first().getByRole("button").first();
    await theme.focus();
    const outline = await theme.evaluate((element) => {
      const style = getComputedStyle(element);
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
    });
    expect(outline.outlineStyle).not.toBe("none");
    expect(outline.outlineWidth).not.toBe("0px");
  });
});

// Manual QA remains required at 200% browser text zoom: verify the nine sheets, theme summaries,
// relationship list, and old-route error preserve reading order without clipping or overlap.
