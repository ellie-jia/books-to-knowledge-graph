import { expect, test } from "@playwright/test";

const ROUTE_KEY = "negotiation-strategy--a13f2c";
const INDEX_PATH = `/collections/${ROUTE_KEY}/explore`;
const PANORAMA_PATH = `${INDEX_PATH}/knowledge-canvas?preset=full-graph`;

test.describe("Explore visual convergence — published", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem("bkg.locale", "zh-CN"));
  });

  test("uses the editorial topic rows without mocked runtime data", async ({ page }) => {
    await page.goto(INDEX_PATH);
    await expect(page.getByTestId("page-explore-index")).toBeVisible();
    await expect(page.locator(".explore-topic-row").first()).toBeVisible();
    await expect(page.locator(".explore-topic-row-main").first()).toBeVisible();
    await expect(page.locator(".explore-topic-row-books").first()).not.toBeEmpty();
    await expect(page.locator(".react-flow")).toHaveCount(0);
  });

  test("opens formal theme, node, evidence, view links, and relation detail", async ({ page }) => {
    await page.goto(PANORAMA_PATH);
    await expect(page.getByTestId("knowledge-panorama")).toBeVisible();
    await expect(page.locator(".panorama-book-theme-stage")).toBeVisible();

    const theme = page.locator(".panorama-theme-selector").filter({ hasText: "僵局处理与让步设计" }).first();
    await theme.click();
    await expect(page.getByTestId("panorama-theme-details")).toContainText("僵局处理与让步设计");

    await page.getByRole("button", { name: "困境与动力重建" }).click();
    const inspector = page.getByTestId("panorama-inspector");
    await expect(inspector).toContainText("困境与动力重建");
    await expect(inspector.getByRole("link", { name: /在来源页打开这一段|Open this passage/ }).first()).toBeVisible();
    await expect(page.getByTestId("node-details-view-references").getByRole("link").first()).toBeVisible();

    await page.goto(PANORAMA_PATH);
    const relation = page.getByRole("button", { name: /僵局处理与让步设计.*流程之力：改变互动|流程之力：改变互动.*僵局处理与让步设计/ });
    await relation.click();
    await expect(page.getByTestId("panorama-relation-details")).toContainText("制宪会议案例");
  });
});
