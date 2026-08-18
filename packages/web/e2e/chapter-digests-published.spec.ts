import { expect, test } from "@playwright/test";

const ROUTE = "negotiation-strategy--a13f2c";
const BOOKS = ["advantage", "harvard"] as const;

test.describe("published chapter Digests", () => {
  for (const bookKey of BOOKS) {
    test(`opens every published chapter for ${bookKey}`, async ({ page }) => {
      const response = await page.request.get(`/data/books/${bookKey}.json`);
      expect(response.ok()).toBe(true);
      const book = await response.json() as {
        readonly outline: readonly { readonly chapterKey: string; readonly title: string }[];
      };
      expect(book.outline.length).toBeGreaterThan(0);

      for (const chapter of book.outline) {
        await page.goto(`/collections/${ROUTE}/books/${bookKey}?chapter=${chapter.chapterKey}`);
        await expect(page.getByTestId("page-book")).toBeVisible();
        const chapterItem = page.locator(".book-theme-reading__chapter").filter({ hasText: chapter.title });
        await expect(chapterItem).toBeVisible();
        const detail = page.getByTestId(`book-theme-reading-detail-${chapter.chapterKey}`);
        await expect(detail).toBeVisible();
        await expect(detail.getByTestId("chapter-digest")).toBeVisible();
        const sourceLink = detail.getByTestId("chapter-digest").getByRole("link").first();
        await expect(sourceLink).toBeVisible();
        await expect(sourceLink).toHaveAttribute("href", /\/sources\?.*chapter=/);
      }
    });
  }
});
