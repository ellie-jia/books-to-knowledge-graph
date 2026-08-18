import { expect, test } from "@playwright/test";
import axe from "axe-core";

const ROUTE = "regenerative-growing--477e79";
const AUTHORED_RELATIONSHIP_TITLE = "浇水反馈要落到根区孔隙状态";
const AUTHORED_GUIDED_TARGET = `/collections/${ROUTE}/explore/knowledge-canvas?preset=water-soil-bridge`;

test("published generic Collection exposes graph, guide, relation, and all chapter Digests", async ({ page }) => {
  test.setTimeout(60_000);
  const response = await page.goto(`/collections/${ROUTE}`);
  expect(response?.status()).toBe(200);
  await expect(page.getByTestId("page-overview")).toBeVisible();

  const relationship = page.getByTestId("overview-connection-row").filter({
    hasText: AUTHORED_RELATIONSHIP_TITLE,
  });
  await expect(relationship).toBeVisible();
  const guidedView = relationship.getByRole("link");
  await expect(guidedView).toHaveAttribute(
    "href",
    AUTHORED_GUIDED_TARGET,
  );
  await guidedView.click();
  await expect(page).toHaveURL(AUTHORED_GUIDED_TARGET);
  await expect(page.getByTestId("page-explore")).toBeVisible();
  await expect(page.locator("article.guided-reading--cross-book")).toBeVisible();
  await expect(page.locator(".guided-path")).toBeVisible();
  await expect(page.locator(".guided-path-node-button")).not.toHaveCount(0);
  await expect(page.locator(".react-flow")).toHaveCount(0);
  await expect(page.locator(".guided-verdict-summary")).toContainText("浇水");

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
