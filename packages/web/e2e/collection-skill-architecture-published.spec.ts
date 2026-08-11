import { expect, test } from "@playwright/test";

const ROUTE = "negotiation-strategy--a13f2c";

test("published Collection Skill exposes the progressive catalog topology", async ({ page }) => {
  await page.goto(`/collections/${ROUTE}/skill`);
  await expect(page.getByTestId("page-skill")).toBeVisible();
  await expect(page.locator(".skill-browser-content")).toContainText("catalog/index.json");

  const indexFiles = ["catalog.md", "catalog/index.json", "books/index.md", "glossary/index.md", "playbooks/index.md", "modules/index.md", "references/index.json"];
  for (const file of indexFiles) {
    await page.goto(`/collections/${ROUTE}/skill?file=${encodeURIComponent(file)}`);
    await expect(page.locator(".skill-browser-content")).not.toBeEmpty();
  }

  const leafFiles = [
    "books/advantage.md",
    "books/advantage/core.md",
    "books/advantage/chapters/ch01.md",
    "catalog/core/advantage.json",
    "catalog/books/advantage/ch01.json",
    "glossary/advantage.md",
    "playbooks/advantage.md",
    "modules/impasse-empathy-bridge.md",
    "references/books/advantage/chapter-ch01.md",
  ];
  for (const file of leafFiles) {
    await page.goto(`/collections/${ROUTE}/skill?file=${encodeURIComponent(file)}`);
    await expect(page.locator(".skill-browser-content")).not.toBeEmpty();
  }

  await page.goto(`/collections/${ROUTE}/skill?file=${encodeURIComponent("catalog/books/advantage/ch01.json")}`);
  const catalogText = await page.locator('[data-testid="skill-json-content"]').textContent();
  const chapterCatalog = JSON.parse(catalogText ?? "null") as { entries: Array<{ kind: string; fragment: string; documentPath: string }> };
  const targetEntry = chapterCatalog.entries.find((entry) => entry.kind === "concept" || entry.kind === "method");
  expect(targetEntry).toBeDefined();
  const supportingIndex = targetEntry?.kind === "concept" ? "glossary/advantage.md" : "playbooks/advantage.md";
  await page.goto(`/collections/${ROUTE}/skill?file=${encodeURIComponent(supportingIndex)}`);
  const targetHref = await page.locator(".skill-browser-content a").evaluateAll((anchors, fragment) => {
    const decode = (value: string) => {
      try { return decodeURIComponent(value); } catch { return value; }
    };
    return (anchors as HTMLAnchorElement[]).find((anchor) => decode(new URL(anchor.href).hash.slice(1)) === fragment)?.getAttribute("href") ?? null;
  }, targetEntry?.fragment);
  expect(targetHref).not.toBeNull();
  await page.evaluate((href) => {
    const anchor = [...document.querySelectorAll("a")].find((candidate) => candidate.getAttribute("href") === href) as HTMLAnchorElement | undefined;
    if (!anchor) throw new Error(`missing catalog fragment link: ${href}`);
    anchor.click();
  }, targetHref);
  await expect(page.locator(`[id="${targetEntry?.fragment}"]`)).toBeVisible();

  await expect(page.getByRole("button", { name: "knowledge-map.md", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "patterns.md", exact: true })).toHaveCount(0);
});
