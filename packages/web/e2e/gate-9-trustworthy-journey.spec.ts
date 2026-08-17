import { test, expect } from "./p1c3-fixtures.js";

const views = ["overview", "full_graph", "sources", "skill"] as const;

test("Gate 9 opens all four views from dynamic run-bound launcher URLs", async ({ page, publishedUrls }) => {
  for (const view of views) {
    const response = await page.goto(publishedUrls[view]!);
    expect(response?.status(), `${view} must be ready`).toBe(200);
    if (view === "overview") await expect(page.getByTestId("page-overview")).toBeVisible();
    if (view === "full_graph") await expect(page.getByTestId("page-explore")).toBeVisible();
    if (view === "sources") await expect(page.getByTestId("chapter-reader")).toBeVisible();
    if (view === "skill") await expect(page.getByTestId("page-skill")).toBeVisible();
  }
});

test("Gate 9 keeps source bytes reachable, excludes unrelated routes/books, and works at 390px with keyboard focus", async ({ page, publishedUrls }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const source = await page.goto(publishedUrls.sources!);
  expect(source?.status()).toBe(200);
  await expect(page.getByTestId("chapter-reader")).toBeVisible();
  expect(await page.request.get(new URL("/local-sources/index.json", publishedUrls.sources).toString()).then((response) => response.status())).toBe(200);
  expect(await page.request.get(new URL("/data/collections/not-this-route/collection.json", publishedUrls.sources).toString()).then((response) => response.status())).toBe(404);
  expect(await page.request.get(new URL("/data/books/not-this-book.json", publishedUrls.sources).toString()).then((response) => response.status())).toBe(404);
  await page.keyboard.press("Tab");
  await expect(page.locator(":focus")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(overflow).toBe(true);
});
