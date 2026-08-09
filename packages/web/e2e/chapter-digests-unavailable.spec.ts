import { expect, test } from "@playwright/test";
import { BOOK_KEY, registerRuntimeFixtures, ROUTE_KEY } from "./runtime-fixtures.js";

test("unavailable chapters show an honest state without requesting a Digest", async ({ page }) => {
  await registerRuntimeFixtures(page);
  const digestRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes(`/data/books/${BOOK_KEY}/chapter-digests/`)) digestRequests.push(request.url());
  });

  await page.goto(`/collections/${ROUTE_KEY}/books/${BOOK_KEY}?chapter=ch02`);

  await expect(page.getByTestId("chapter-digest-unavailable")).toBeVisible();
  await expect(page.getByRole("link", { name: /查看完整章节|View full chapter/ })).toHaveAttribute(
    "href",
    `/collections/${ROUTE_KEY}/sources?book=${BOOK_KEY}&chapter=ch02`,
  );
  expect(digestRequests).toEqual([]);
});
