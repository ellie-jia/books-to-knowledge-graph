import { expect, test } from "@playwright/test";

const ROUTE = "negotiation-strategy--a13f2c";
const BOOKS = ["advantage", "harvard"] as const;

test.describe("published chapter Digests", () => {
  for (const bookKey of BOOKS) {
    test(`opens every published chapter for ${bookKey}`, async ({ page }) => {
      await page.goto(`/collections/${ROUTE}/books/${bookKey}`);
      await expect(page.getByTestId("page-book")).toBeVisible();

      const chapters = page.locator(".book-outline button");
      const count = await chapters.count();
      expect(count).toBeGreaterThan(0);
      for (let index = 0; index < count; index += 1) {
        await chapters.nth(index).click();
        await expect(page.getByTestId("chapter-title")).toBeVisible();
        await expect(page.getByTestId("chapter-digest")).toBeVisible();
        await expect(page.getByRole("link", { name: /查看完整章节|View full chapter/ })).toBeVisible();
      }
    });
  }
});
