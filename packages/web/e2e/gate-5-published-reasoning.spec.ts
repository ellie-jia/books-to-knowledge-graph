import { expect, test } from "@playwright/test";

const ROUTE = "negotiation-strategy--a13f2c";
const SUMMARY = "先判断停滞属于僵局、困境还是死胡同，再选择改变节奏、流程、选项或介入层级。";

async function chooseChineseInterface(page: import("@playwright/test").Page): Promise<void> {
  const switcher = page.getByRole("group", { name: /界面语言|Interface language/i });
  await switcher.getByRole("button", { name: "简体中文" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
}

test("published reasoning guide explains a formal view and matches the published Skill", async ({ page }) => {
  const response = await page.goto(
    `/collections/${ROUTE}/explore/knowledge-canvas?preset=restart-stalled-negotiation`,
  );
  expect(response?.status()).toBe(200);
  await expect(page.getByTestId("page-explore")).toBeVisible();
  await chooseChineseInterface(page);
  await expect(page.locator(".view-guide-summary")).toHaveText(SUMMARY);

  await page.getByRole("button", { name: "如何理解这张图" }).click();
  const step = page.getByRole("button", { name: /先重建动力，再重设流程/ });
  await step.click();
  await expect(step).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".canvas-node").filter({ hasText: "困境与动力重建" }).first()).toBeVisible();
  await expect(page.locator(".canvas-node").filter({ hasText: "掌控谈判流程本身" }).first()).toBeVisible();

  await page.goto(`/collections/${ROUTE}/skill?file=modules%2Frestart-stalled-negotiation.md`);
  await expect(page.getByTestId("page-skill")).toBeVisible();
  await expect(page.locator(".skill-browser-content")).toContainText("先重建动力，再重设流程");
  await expect(page.locator(".skill-browser-content")).toContainText("advantage/stalemate-rebuild-momentum");
  await expect(page.locator(".skill-browser-content")).toContainText("harvard/control-the-process");
});
