import { expect, test, type Response } from "@playwright/test";

// Task 15 发布的正式路由（见 docs/acceptance/2026-08-01-gate-3a.md）。这份 spec 只针对
// `serve:published` 服务的真实仓库根 dist/ 跑，从不用 page.route() 打桩——这是唯一验证
// publication transaction 的三个静态出口（/data、/skills、/local-sources）和 SPA fallback
// 在真实生产产物上一起工作的地方。需要先跑过一次
// `npm run compile -- publish --route negotiation-strategy--a13f2c` 产出仓库根 dist/ 与
// local-sources/；Task 14 自己的验收命令刻意不包含 test:e2e:published，就是因为这个前置
// 条件只在 Task 15 才成立。
const ROUTE_KEY = process.env.BKG_PUBLISHED_ROUTE ?? "negotiation-strategy--a13f2c";
const BOOK_KEYS = (process.env.BKG_PUBLISHED_BOOK_KEYS ?? "advantage,harvard").split(",").filter(Boolean);
const STATIC_PREFIXES = ["/assets/", "/data/", "/skills/", "/local-sources/"];

function trackResponses(page: import("@playwright/test").Page): Map<string, number> {
  const statuses = new Map<string, number>();
  page.on("response", (response: Response) => statuses.set(response.url(), response.status()));
  return statuses;
}

/** 四个静态前缀里任何一次 request 都不该 404/5xx——这是发布事务的出口，缺一个就是回归。 */
function assertNoStaticPrefixMiss(statuses: ReadonlyMap<string, number>): void {
  for (const [url, status] of statuses) {
    if (STATIC_PREFIXES.some((prefix) => url.includes(prefix))) {
      expect(status, `${url} must not 404/error`).toBeLessThan(400);
    }
  }
}

test("a deep collection route boots the real shell, loads more than one JS chunk, and reads formal collection data", async ({
  page,
}) => {
  const statuses = trackResponses(page);

  // 整页导航到一个嵌套 URL（不是先访问 `/` 再客户端跳转）：专门验证 SPA fallback——服务器在
  // 没有对应真实文件时，必须把这个深层路径也 serve 成根 index.html，而不是 404。
  const response = await page.goto(`/collections/${ROUTE_KEY}`);
  expect(response?.status()).toBe(200);
  await expect(page.getByTestId("page-overview")).toBeVisible();
  await expect(page.locator(".appbar")).toBeVisible();
  await expect(page.locator(".appbar .app-wordmark")).toHaveAttribute("href", "/collections");
  await expect(page.locator(".appbar .collection-workspace-nav")).toBeVisible();
  await expect(page.locator(".app-nav")).toHaveCount(0);
  await expect(page.locator(".collection-breadcrumb")).toHaveCount(0);

  // 正式 collection runtime 可读：至少能看到一张真实书籍摘要卡。不断言具体书名/措辞——那些
  // 属于 Task 15 人工 Journey 记录，这里只证明数据管线通了。
  await expect(page.locator(".book-summary-card").first()).toBeVisible();

  const bookResponse = await page.goto(`/collections/${ROUTE_KEY}/books/${encodeURIComponent(BOOK_KEYS[0]!)}`);
  expect(bookResponse?.status()).toBe(200);
  await expect(page.getByTestId("page-book")).toBeVisible();
  const bookTitle = (await page.getByTestId("page-book").locator("h1").textContent())?.trim();
  expect(bookTitle).toBeTruthy();
  await expect(page.locator(".collection-breadcrumb li")).toHaveCount(2);
  await expect(page.locator(".collection-breadcrumb a").first()).toHaveText(/概览|Overview/);
  await expect(page.locator(".collection-breadcrumb")).toContainText(bookTitle!);

  assertNoStaticPrefixMiss(statuses);

  const distinctJsChunks = new Set([...statuses.keys()].filter((url) => url.includes("/assets/") && url.endsWith(".js")));
  expect(distinctJsChunks.size, "expected the initial shell chunk plus at least one route-lazy chunk").toBeGreaterThan(1);
});

test("Skill file opens through the real /skills static mount", async ({ page }) => {
  const statuses = trackResponses(page);

  const response = await page.goto(`/collections/${ROUTE_KEY}/skill`);
  expect(response?.status()).toBe(200);
  await expect(page.getByTestId("page-skill")).toBeVisible();
  await expect(page.locator(".skill-browser-content")).not.toBeEmpty();

  assertNoStaticPrefixMiss(statuses);
  const skillFileLoaded = [...statuses.keys()].some((url) => url.includes("/skills/"));
  expect(skillFileLoaded, "expected at least one request under /skills/").toBe(true);
});

test("a local source chapter opens through the real /local-sources static mount", async ({ page }) => {
  const statuses = trackResponses(page);

  // 不带 book/chapter query：loader 按 collection.bookKeys 顺序探测，命中第一个 ready 的书
  // 就展示它的默认章节——这条路径本身就够独立验证 /local-sources 挂载，不需要先经过
  // NodeDetails 点击链路。
  const response = await page.goto(`/collections/${ROUTE_KEY}/sources`);
  expect(response?.status()).toBe(200);
  await expect(page.getByTestId("chapter-reader")).toBeVisible();

  assertNoStaticPrefixMiss(statuses);
  const localSourceLoaded = [...statuses.keys()].some((url) => url.includes("/local-sources/"));
  expect(localSourceLoaded, "expected at least one request under /local-sources/").toBe(true);
});

test("both formal books expose their map and a complete local chapter", async ({ page }) => {
  expect(BOOK_KEYS.length).toBeGreaterThanOrEqual(2);
  for (const bookKey of BOOK_KEYS.slice(0, 2)) {
    await page.goto(`/collections/${ROUTE_KEY}/books/${encodeURIComponent(bookKey)}`);
    await expect(page.getByTestId("page-book")).toBeVisible();

    await page.goto(`/collections/${ROUTE_KEY}/sources?book=${encodeURIComponent(bookKey)}`);
    await expect(page.getByTestId("chapter-reader")).toBeVisible();
    await expect(page.locator(".chapter-reader")).not.toBeEmpty();
  }
});

test("formal cross-book focus paints the real relationship layer above nodes", async ({ page }) => {
  await page.goto(`/collections/${ROUTE_KEY}/explore/knowledge-canvas?preset=full-graph`);
  await expect(page.getByTestId("knowledge-canvas")).toBeVisible();
  await page.getByRole("button", { name: /聚焦关系：|Focus relations:/ }).click();
  const dialog = page.getByRole("dialog", { name: /选择聚焦关系|Choose relations to focus/ });
  await dialog.getByRole("radio", { name: /跨书关联|Cross-book relations/ }).click();
  // Relation choices apply immediately and close the popover; there is no confirm action.
  await expect(dialog).toBeHidden();

  const layerOrder = await page.evaluate(() => ({
    edges: getComputedStyle(document.querySelector(".react-flow__edges")!).zIndex,
    nodes: getComputedStyle(document.querySelector(".react-flow__nodes")!).zIndex,
  }));
  expect(layerOrder).toEqual({ edges: "3", nodes: "2" });

  const edgePaths = page.locator(".react-flow__edge .react-flow__edge-path");
  const targetIndex = await edgePaths.evaluateAll((paths) =>
    paths.findIndex((path) => {
      const style = getComputedStyle(path);
      return style.opacity === "1" && style.strokeDasharray !== "none";
    }),
  );
  expect(targetIndex).toBeGreaterThanOrEqual(0);
  const targetPath = edgePaths.nth(targetIndex);
  await expect(targetPath).toHaveCSS("opacity", "1");
  await expect(targetPath).not.toHaveCSS("stroke-dasharray", "none");
  // The on-canvas label is intentionally zoom-gated; the accessible relation list below is the
  // stable contract at the default fit zoom.
  await expect(page.locator(".canvas-relation-list")).toContainText("制宪会议案例");
  await expect(page.locator(".knowledge-canvas-reason")).not.toBeEmpty();
  const pathBox = await targetPath.boundingBox();
  expect(pathBox?.width).toBeGreaterThan(0);
  expect(pathBox?.height).toBeGreaterThan(0);

  // React Flow deliberately renders each edge inside an absolutely positioned, zero-sized
  // parent layer. A generic `svg { max-width: 100% }` rule therefore collapses the child SVG
  // to zero width even though the edge path remains in the DOM with valid geometry.
  const paintContract = await targetPath.evaluate((path) => {
    const svg = path.closest("svg");
    const flow = path.closest(".react-flow");
    if (!svg || !flow) return null;

    const svgStyle = getComputedStyle(svg);
    const renderedPath = path.getBoundingClientRect();
    const canvas = flow.getBoundingClientRect();
    return {
      svgWidth: Number.parseFloat(svgStyle.width),
      svgMaxWidth: svgStyle.maxWidth,
      intersectsCanvas:
        renderedPath.right > canvas.left &&
        renderedPath.left < canvas.right &&
        renderedPath.bottom > canvas.top &&
        renderedPath.top < canvas.bottom,
    };
  });
  expect(paintContract?.svgWidth).toBeGreaterThan(0);
  expect(paintContract?.svgMaxWidth).toBe("none");
  expect(paintContract?.intersectsCanvas).toBe(true);

  await expect
    .poll(() =>
      page.evaluate(() => {
        const flow = document.querySelector(".react-flow");
        const nodes = [...document.querySelectorAll('.react-flow__node[data-id^="n_"]')];
        if (!flow || nodes.length === 0) return false;
        const flowBox = flow.getBoundingClientRect();
        return nodes.every((node) => {
          const box = node.getBoundingClientRect();
          return (
            box.left >= flowBox.left - 1 &&
            box.right <= flowBox.right + 1 &&
            box.top >= flowBox.top - 1 &&
            box.bottom <= flowBox.bottom + 1
          );
        });
      }),
    )
    .toBe(true);
});
