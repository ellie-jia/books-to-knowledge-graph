import { expect, test } from "@playwright/test";

const ROUTE = "negotiation-strategy--a13f2c";

test("published guided reading surfaces expose authored question, bridge, and method paths", async ({ page }) => {
  const response = await page.goto(`/collections/${ROUTE}/explore`);
  expect(response?.status()).toBe(200);
  await expect(page.getByTestId("page-explore-index")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  await page.goto(`/collections/${ROUTE}/explore/knowledge-canvas?preset=restart-stalled-negotiation`);
  await expect(page.locator("article.guided-reading--question")).toBeVisible();
  await expect(page.locator(".guided-header h1")).toContainText("停滞");
  await expect(page.locator(".guided-verdict")).toBeVisible();
  await expect(page.locator(".guided-step")).not.toHaveCount(0);
  await page.locator(".guided-step > button").first().click();
  await expect(page.locator(".guided-step > button").first()).toHaveAttribute("aria-pressed", "true");
  await page.locator(".guided-evidence summary").first().click();
  await expect(page.locator(".guided-evidence-body").first()).toBeVisible();

  await page.goto(`/collections/${ROUTE}/explore/knowledge-canvas?preset=stalemate-process-bridge`);
  await expect(page.locator("article.guided-reading--cross-book")).toBeVisible();
  await expect(page.locator(".guided-path")).toBeVisible();
  await expect(page.locator(".guided-transition").first()).toBeVisible();
  await expect(page.locator(".react-flow")).toHaveCount(0);

  await page.goto(`/collections/${ROUTE}/explore/stalemate-to-audience`);
  await expect(page.locator("article.guided-reading--method")).toBeVisible();
  await expect(page.locator(".guided-method-node")).not.toHaveCount(0);
  await expect(page.locator(".guided-transition").first()).toBeVisible();
  await expect(page.locator(".react-flow")).toHaveCount(0);
});
