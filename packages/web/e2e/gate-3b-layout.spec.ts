import { expect, test, type Page } from "@playwright/test";
import { E2_ROUTE_KEY, registerE2RuntimeFixtures } from "./runtime-fixtures.js";

const TOUCH_TARGET_MIN = 44;
const GEOMETRY_EPSILON = 0.01;
const CANVAS_PATH = `/collections/${E2_ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`;
const METHOD_CHAIN_PATH = `/collections/${E2_ROUTE_KEY}/explore/opening-moves`;
const CONNECTIONS_PATH = `/collections/${E2_ROUTE_KEY}/connections`;
const SKILL_PATH = `/collections/${E2_ROUTE_KEY}/skill`;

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

async function chooseRelationFocus(page: Page, name: RegExp): Promise<void> {
  await page.getByRole("button", { name: /聚焦关系：|Focus relations:/ }).click();
  const dialog = page.getByRole("dialog", { name: /选择聚焦关系|Choose relations to focus/ });
  await dialog.getByRole("radio", { name }).click();
  await dialog.getByRole("button", { name: /确认|Confirm/ }).click();
}

async function assertFitNodesInsideCanvas(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const flow = document.querySelector(".react-flow");
        const nodes = [...document.querySelectorAll('.react-flow__node[data-id^="n_"]')];
        if (!flow || nodes.length === 0) return false;
        const flowBox = flow.getBoundingClientRect();
        const epsilon = 1;
        return nodes.every((node) => {
          const box = node.getBoundingClientRect();
          return (
            box.left >= flowBox.left - epsilon &&
            box.right <= flowBox.right + epsilon &&
            box.top >= flowBox.top - epsilon &&
            box.bottom <= flowBox.bottom + epsilon
          );
        });
      }),
    )
    .toBe(true);
}

const VIEWPORTS = [
  { name: "320x568 (mobile)", width: 320, height: 568 },
  { name: "768x1024 (tablet)", width: 768, height: 1024 },
  { name: "1440x900 (desktop)", width: 1440, height: 900 },
];

for (const viewport of VIEWPORTS) {
  // ExplorePage switches KnowledgeCanvas (React Flow, `.canvas-node`) for MobileKnowledgeCanvas
  // (plain card list, `.knowledge-node` — already covered by gate-3a) at the same 48rem/768px
  // breakpoint `useMediaQuery` and the CSS both use.
  const isDesktopViewport = viewport.width >= 768;
  const canvasNodeSelector = isDesktopViewport ? ".canvas-node" : ".knowledge-node";

  test.describe(`Gate 3b layout smoke — ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("multi-book Canvas: no horizontal overflow, and navigation/view/focus/node touch targets meet 44x44", async ({ page }) => {
      await registerE2RuntimeFixtures(page);
      await page.goto(CANVAS_PATH);
      await expect(page.getByTestId(isDesktopViewport ? "knowledge-canvas" : "mobile-knowledge-canvas")).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await assertAtLeastTouchTarget(page, ".language-switcher select");
      await assertAtLeastTouchTarget(page, ".collection-workspace-nav > a");
      await assertAtLeastTouchTarget(page, ".view-picker-overview");
      await assertAtLeastTouchTarget(page, ".view-picker-category summary");
      await assertAtLeastTouchTarget(page, ".canvas-focus-trigger");
      await assertAtLeastTouchTarget(page, canvasNodeSelector);
      if (isDesktopViewport) {
        await assertAtLeastTouchTarget(page, ".canvas-legend summary");
      }

      await page.locator(canvasNodeSelector).first().click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await assertAtLeastTouchTarget(page, ".overlay-close");
    });

    if (isDesktopViewport) {
      test("wheel scrolls the page while Control-wheel zooms the canvas", async ({ page }) => {
        await registerE2RuntimeFixtures(page);
        await page.goto(CANVAS_PATH);
        const pane = page.locator(".react-flow__pane");
        await expect(pane).toBeVisible();
        await pane.hover();

        const pageScrollBefore = await page.evaluate(() => window.scrollY);
        await page.mouse.wheel(0, 300);
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(pageScrollBefore);

        await pane.hover();
        const viewport = page.locator(".react-flow__viewport");
        const transformBefore = await viewport.getAttribute("style");
        await page.keyboard.down("Control");
        await page.mouse.wheel(0, -200);
        await page.keyboard.up("Control");
        await expect.poll(() => viewport.getAttribute("style")).not.toBe(transformBefore);
      });

      test("relation focus raises the parent edge layer and shows only the selected relation bucket", async ({ page }) => {
        await registerE2RuntimeFixtures(page);
        await page.goto(CANVAS_PATH);
        await expect(page.getByTestId("knowledge-canvas")).toBeVisible();
        await assertFitNodesInsideCanvas(page);

        if (viewport.width === 1440) {
          await page.setViewportSize({ width: 800, height: viewport.height });
          await assertFitNodesInsideCanvas(page);
        }

        const layerOrder = async () =>
          page.evaluate(() => ({
            edges: getComputedStyle(document.querySelector(".react-flow__edges")!).zIndex,
            nodes: getComputedStyle(document.querySelector(".react-flow__nodes")!).zIndex,
          }));
        const renderedEdgeCount = page.locator(".react-flow__edge");

        await expect.poll(layerOrder).toEqual({ edges: "1", nodes: "2" });
        await expect(renderedEdgeCount).toHaveCount(4);

        await chooseRelationFocus(page, /跨书关联|Cross-book relations/);
        await expect.poll(layerOrder).toEqual({ edges: "3", nodes: "2" });
        await expect(renderedEdgeCount).toHaveCount(4);
        const crossBookPath = page.locator('[data-testid="rf__edge-e_1"] .react-flow__edge-path');
        await expect(crossBookPath).toHaveCSS("opacity", "1");
        await expect(crossBookPath).toHaveAttribute("d", /\S/);
        await expect
          .poll(() =>
            crossBookPath.evaluate((path) => {
              const svg = path.closest("svg");
              const flow = path.closest(".react-flow");
              if (!svg || !flow) return null;

              const svgStyle = getComputedStyle(svg);
              const pathBox = path.getBoundingClientRect();
              const flowBox = flow.getBoundingClientRect();
              return {
                svgWidth: Number.parseFloat(svgStyle.width),
                svgMaxWidth: svgStyle.maxWidth,
                intersectsCanvas:
                  pathBox.right > flowBox.left &&
                  pathBox.left < flowBox.right &&
                  pathBox.bottom > flowBox.top &&
                  pathBox.top < flowBox.bottom,
              };
            }),
          )
          .toEqual({ svgWidth: expect.any(Number), svgMaxWidth: "none", intersectsCanvas: true });
        const svgWidth = await crossBookPath.evaluate((path) =>
          Number.parseFloat(getComputedStyle(path.closest("svg")!).width),
        );
        expect(svgWidth).toBeGreaterThan(0);
        await expect(page.locator('[data-testid="rf__edge-e_4"] .react-flow__edge-path')).toHaveCSS("opacity", "0");

        await chooseRelationFocus(page, /书内关系|Within-book relations/);
        await expect.poll(layerOrder).toEqual({ edges: "3", nodes: "2" });
        await expect(renderedEdgeCount).toHaveCount(4);
        await expect(page.locator('[data-testid="rf__edge-e_1"] .react-flow__edge-path')).toHaveCSS("opacity", "0");
        await expect(page.locator('[data-testid="rf__edge-e_4"] .react-flow__edge-path')).toHaveCSS("opacity", "1");
        await expect(page.locator('[data-testid="rf__edge-e_4"] .react-flow__edge-path')).toHaveAttribute("d", /\S/);
      });
    }

    test("MethodChain view: no horizontal overflow, and branch disclosure meets 44x44", async ({ page }) => {
      await registerE2RuntimeFixtures(page);
      await page.goto(METHOD_CHAIN_PATH);
      await expect(page.getByTestId("method-chain-view")).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await assertAtLeastTouchTarget(page, ".method-chain-branch-toggle");
    });

    test("connection catalog: no horizontal overflow, and filter toggle/checkbox controls meet 44x44", async ({ page }) => {
      await registerE2RuntimeFixtures(page);
      await page.goto(CONNECTIONS_PATH);
      await expect(page.getByTestId("page-connections")).toBeVisible();
      await assertNoHorizontalOverflow(page);

      // Below desktop width, filters start collapsed behind a toggle button (its own touch target
      // matters there); at/above desktop width they're always visible as checkboxes instead.
      const filterToggle = page.locator(".connection-catalog-toggle");
      if (await filterToggle.isVisible()) {
        await assertAtLeastTouchTarget(page, ".connection-catalog-toggle");
      } else {
        await assertAtLeastTouchTarget(page, ".connection-catalog-filter-group label");
      }
    });

    test("skill browser: no horizontal overflow, and tree toggle/file button controls meet 44x44", async ({ page }) => {
      await registerE2RuntimeFixtures(page);
      await page.goto(SKILL_PATH);
      await expect(page.getByTestId("page-skill")).toBeVisible();
      await assertNoHorizontalOverflow(page);

      // Below desktop width the file tree lives behind a toggle (opens an Overlay); at/above
      // desktop width the same tree renders inline instead — same either/or as gate-3a's outline.
      const treeToggle = page.locator(".skill-tree-toggle");
      if (await treeToggle.isVisible()) {
        await assertAtLeastTouchTarget(page, ".skill-tree-toggle");
      } else {
        await assertAtLeastTouchTarget(page, ".skill-tree-desktop .skill-file-tree button");
      }
    });
  });
}

test.describe("Gate 3b reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("NodeDetails overlay animation collapses to effectively instant under prefers-reduced-motion", async ({ page }) => {
    await registerE2RuntimeFixtures(page);
    await page.goto(CANVAS_PATH);
    await page.locator(".canvas-node").first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    const animationDurationMs = await dialog.evaluate((el) => {
      const raw = getComputedStyle(el).animationDuration;
      return raw.endsWith("ms") ? parseFloat(raw) : parseFloat(raw) * 1000;
    });
    expect(animationDurationMs).toBeLessThan(1);
  });
});

test.describe("Gate 3b forced colors", () => {
  test.use({ contextOptions: { forcedColors: "active" } });

  test("a focused Canvas node keeps a visible outline under forced-colors", async ({ page }) => {
    await registerE2RuntimeFixtures(page);
    await page.goto(CANVAS_PATH);
    await page.locator(".canvas-node").first().focus();

    const outline = await page.locator(".canvas-node").first().evaluate((el) => {
      const style = getComputedStyle(el);
      return { style: style.outlineStyle, width: style.outlineWidth };
    });
    expect(outline.style).not.toBe("none");
    expect(outline.width).not.toBe("0px");
  });

  test("a focused branch disclosure keeps a visible outline under forced-colors", async ({ page }) => {
    await registerE2RuntimeFixtures(page);
    await page.goto(METHOD_CHAIN_PATH);
    await page.locator(".method-chain-branch-toggle").first().focus();

    const outline = await page.locator(".method-chain-branch-toggle").first().evaluate((el) => {
      const style = getComputedStyle(el);
      return { style: style.outlineStyle, width: style.outlineWidth };
    });
    expect(outline.style).not.toBe("none");
    expect(outline.width).not.toBe("0px");
  });
});
