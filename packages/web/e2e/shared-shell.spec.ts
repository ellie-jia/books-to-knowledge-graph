import { expect, test } from "@playwright/test";
import { E2_ROUTE_KEY, registerE2RuntimeFixtures } from "./runtime-fixtures.js";

const PANORAMA_PATH = `/collections/${E2_ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`;
const METHOD_CHAIN_PATH = `/collections/${E2_ROUTE_KEY}/explore/opening-moves`;

const VIEWPORTS = [
  { name: "320x568 (mobile)", width: 320, height: 568 },
  { name: "768x1024 (tablet)", width: 768, height: 1024 },
  { name: "1440x900 (desktop)", width: 1440, height: 900 },
];

async function expectFocusOutlineOffset(page: import("@playwright/test").Page, selector: string): Promise<void> {
  const outline = await page.locator(selector).first().evaluate((element) => {
    const style = getComputedStyle(element);
    return { outlineStyle: style.outlineStyle, outlineOffset: style.outlineOffset };
  });
  expect(outline.outlineStyle).not.toBe("none");
  expect(outline.outlineOffset).toBe("-2px");
}

for (const viewport of VIEWPORTS) {
  test.describe(`shared shell layout — ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("keeps the shell accessible, contained, and responsive", async ({ page }) => {
      await registerE2RuntimeFixtures(page);
      await page.goto(PANORAMA_PATH);
      await expect(page.locator(".appbar")).toBeVisible();
      await expect(page.locator(".collection-breadcrumb")).toContainText("E2E Gate 3b 双书夹具");
      await expect(page.locator(".collection-workspace-nav")).toBeVisible();
      await expect(page.locator(".language-switcher")).toBeVisible();

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

      for (const selector of [".app-wordmark", ".collection-workspace-nav a", ".language-switcher button"]) {
        const controls = page.locator(selector);
        for (let index = 0; index < await controls.count(); index += 1) {
          const box = await controls.nth(index).boundingBox();
          expect(box, `${selector}[${index}] must have a bounding box`).not.toBeNull();
          expect(box!.width).toBeGreaterThanOrEqual(44);
          expect(box!.height).toBeGreaterThanOrEqual(44);
        }
      }

      const firstWorkspaceLink = page.locator(".collection-workspace-nav a").first();
      await firstWorkspaceLink.focus();
      await expectFocusOutlineOffset(page, ".collection-workspace-nav a");

      if (viewport.width <= 768) {
        await expect(page.locator(".app-wordmark-short")).toBeVisible();
        await expect(page.locator(".app-wordmark-full")).toBeHidden();
        await expect(page.locator(".locale-label-short").first()).toBeVisible();
        await expect(page.locator(".locale-label-full").first()).toBeHidden();
      } else {
        await expect(page.locator(".app-wordmark-full")).toBeVisible();
        await expect(page.locator(".app-wordmark-short")).toBeHidden();
        await expect(page.locator(".locale-label-full").first()).toBeVisible();
        await expect(page.locator(".locale-label-short").first()).toBeHidden();
      }

      if (viewport.width === 320) {
        const navigationOverflow = await page.locator(".collection-workspace-nav").evaluate((element) => ({
          hasOverflow: element.scrollWidth > element.clientWidth,
          overflowX: getComputedStyle(element).overflowX,
        }));
        expect(navigationOverflow.hasOverflow).toBe(true);
        expect(navigationOverflow.overflowX).toBe("auto");
      }

      if (viewport.width === 768) {
        await expect(page.getByTestId("knowledge-panorama")).toBeVisible();
        await expect(page.locator("main")).toHaveCSS("padding-inline-start", "16px");
      }

      await page.goto(METHOD_CHAIN_PATH);
      await expect(page.locator("article.guided-reading--method")).toBeVisible();
      const breadcrumb = page.locator(".collection-breadcrumb");
      await expect(breadcrumb).toBeVisible();
      await expect(breadcrumb).toContainText("E2E Gate 3b 双书夹具");
      await expect(breadcrumb).toContainText("开局步骤");
      await expect(page.locator(".collection-workspace-nav a[aria-current=\"location\"]")).toHaveText(/探索|Explore/);

      const breadcrumbLink = breadcrumb.locator("a").first();
      await breadcrumbLink.focus();
      await expectFocusOutlineOffset(page, ".collection-breadcrumb a");
      const breadcrumbBox = await breadcrumbLink.boundingBox();
      expect(breadcrumbBox).not.toBeNull();
      expect(breadcrumbBox!.width).toBeGreaterThanOrEqual(44);
      expect(breadcrumbBox!.height).toBeGreaterThanOrEqual(44);
    });
  });
}
