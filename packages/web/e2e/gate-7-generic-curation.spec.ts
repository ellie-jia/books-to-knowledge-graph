import { expect, test } from "@playwright/test";
import axe from "axe-core";

const ROUTE = "regenerative-growing--477e79";

test("published generic Collection exposes graph, guide, relation, and all chapter Digests", async ({ page }) => {
  test.setTimeout(60_000);
  const response = await page.goto(`/collections/${ROUTE}/explore/knowledge-canvas?preset=water-soil-bridge`);
  expect(response?.status()).toBe(200);
  await expect(page.getByTestId("page-explore")).toBeVisible();
  await expect(page.locator(".canvas-node")).toHaveCount(2);
  await page.getByRole("button", { name: /如何理解这张图|How to understand this view/ }).click();
  await expect(page.locator(".view-guide-summary")).toContainText("浇水");

  await page.goto(`/collections/${ROUTE}/connections`);
  await expect(page.getByTestId("page-connections")).toContainText("浇水反馈要落到根区孔隙状态");

  for (const bookKey of ["soil-ecosystems", "urban-balcony-gardening"]) {
    for (const chapterKey of ["ch01", "ch02", "ch03", "ch04"]) {
      await page.goto(`/collections/${ROUTE}/books/${bookKey}?chapter=${chapterKey}`);
      await expect(page.getByTestId("page-book")).toBeVisible();
      await expect(page.getByTestId("chapter-digest")).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/books/${bookKey}\\?chapter=${chapterKey}`));
    }
    await page.goto(`/collections/${ROUTE}/sources?book=${bookKey}&chapter=ch01`);
    await expect(page.getByTestId("page-sources")).toBeVisible();
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/collections/${ROUTE}`);
  await expect(page.getByTestId("page-overview")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  await page.keyboard.press("Tab");
  await expect(page.locator(":focus")).toBeVisible();
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => {
    const runner = (globalThis as typeof globalThis & { axe: { run(): Promise<{ violations: Array<{ impact: string | null; id: string }> }> } }).axe;
    return (await runner.run()).violations.filter((violation) => violation.impact === "critical" || violation.impact === "serious");
  });
  expect(violations).toEqual([]);
});
