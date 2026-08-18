import { expect, test } from "@playwright/test";

const FALLBACK_ROUTE = "negotiation-strategy--a13f2c";

type PublishedManifest = {
  readonly key: string;
  readonly modules: readonly {
    readonly moduleKey: string;
    readonly title: string;
    readonly conclusion: string;
    readonly webPath: string | null;
  }[];
  readonly files: readonly { readonly path: string }[];
};

test("published delivery surfaces complete the real no-mock directory, Skill, and evidence journey", async ({ page }) => {
  const indexResponse = await page.request.get("/data/index.json");
  expect(indexResponse.ok()).toBe(true);
  const index = await indexResponse.json() as { collections: readonly { routeKey: string; name: string; books: readonly { title: string }[] }[] };
  const indexedCollection = index.collections.find((collection) => collection.books.some((book) => book.title.includes("优势谈判")));
  expect(indexedCollection, "published index must expose 谈判策略 through its real book title").toBeDefined();
  const routeKey = indexedCollection?.routeKey ?? FALLBACK_ROUTE;

  await page.goto("/collections");
  const directoryRow = page.locator(".collection-directory-row").filter({ hasText: "优势谈判" }).first();
  await expect(directoryRow).toBeVisible();
  await expect(directoryRow).toHaveAttribute("href", `/collections/${encodeURIComponent(routeKey)}`);

  const manifestResponse = await page.request.get(`/data/collections/${routeKey}/skill.json`);
  expect(manifestResponse.ok()).toBe(true);
  const manifest = await manifestResponse.json() as PublishedManifest;
  const module = manifest.modules.find((candidate) => candidate.webPath !== null);
  expect(module, "published Skill must expose an authored Web module").toBeDefined();
  if (!module?.webPath) throw new Error("published Skill module has no Web target");

  await page.goto(`/collections/${encodeURIComponent(routeKey)}/skill`);
  await expect(page.getByTestId("page-skill")).toBeVisible();
  await expect(page.locator(".skill-invocation")).toContainText(manifest.key);
  const moduleRow = page.locator(".skill-module-row").filter({ hasText: module.title });
  await expect(moduleRow.locator(".skill-module-title")).toHaveText(module.title);
  await expect(moduleRow.locator(".skill-module-conclusion")).toHaveText(module.conclusion);
  await expect(moduleRow.locator(".skill-module-web-link")).toHaveAttribute("href", module.webPath);
  await moduleRow.locator(".skill-module-web-link").click();
  await expect(page).toHaveURL(new RegExp(`${module.webPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));

  await page.goto(`/collections/${encodeURIComponent(routeKey)}/skill?file=${encodeURIComponent("SKILL.md")}`);
  await expect(page.locator(".skill-browser-content")).not.toBeEmpty();
  const modulePath = `modules/${module.moduleKey}.md`;
  expect(manifest.files.some((file) => file.path === modulePath)).toBe(true);
  await page.goto(`/collections/${encodeURIComponent(routeKey)}/skill?file=${encodeURIComponent(modulePath)}`);
  await expect(page.locator(".skill-browser-content")).not.toBeEmpty();

  await page.goto(`/collections/${encodeURIComponent(routeKey)}/sources?mode=evidence`);
  await expect(page.getByTestId("source-coverage")).toBeVisible();
  await expect(page.getByTestId("source-coverage-row")).not.toHaveCount(0);
  await expect(page.getByTestId("source-evidence-item")).not.toHaveCount(0);
  const sourceLink = page.locator(".source-evidence-location").first();
  const sourceHref = await sourceLink.getAttribute("href");
  expect(sourceHref).toMatch(/mode=reader/);
  const sourceDataResponse = await page.request.get(`/data/collections/${routeKey}/sources.json`);
  expect(sourceDataResponse.ok()).toBe(true);
  const sourceData = await sourceDataResponse.json() as readonly { key: string; anchorIds: readonly string[] }[];
  const sourceKey = new URL(new URL(sourceHref!, "http://published.test").href).searchParams.get("source");
  const source = sourceData.find((candidate) => candidate.key === sourceKey);
  expect(source, "the evidence link must point at a published SourceSpan").toBeDefined();
  if (!source) throw new Error("published SourceSpan missing for evidence link");

  await sourceLink.click();
  await expect(page.getByTestId("chapter-reader")).toBeVisible();
  await expect(page.locator(".chapter-paragraph--highlighted")).toHaveCount(source.anchorIds.length);
  await page.goBack();
  await expect(page).toHaveURL(/mode=evidence/);
  await expect(page.getByTestId("source-coverage")).toBeVisible();
});
