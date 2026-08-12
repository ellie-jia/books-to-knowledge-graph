import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

type FormalCase = {
  caseId: string;
  target: { kind: "published_collection" | "single_book_projection"; routeKey?: string };
  selectedBookKeys: string[];
  evidenceExpectation: { kind: string; entryKeys?: string[]; moduleKey?: string; bookKey?: string; entryKind?: string };
};
type Catalog = { books: Array<{ bookKey: string; chapters: Array<{ chapterKey: string; catalogPath: string | null; documentPath: string | null }> }> };
type Leaf = { entries: Array<{ entryKey: string; sourceKeys: string[] }> };
type References = { references: Record<string, { webPath: string; portableQuotePath: string; bookKey: string; chapterKey: string; anchorIds: string[] }> };
type LocalChapter = { title: string; paragraphs: Array<{ anchorId: string; order: number; text: string }> };

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

async function formalCases(): Promise<FormalCase[]> {
  const suite = JSON.parse(await readFile(resolve(REPO_ROOT, "evals/collection-skill/suites/formal.json"), "utf8")) as { casePaths: string[] };
  return Promise.all(suite.casePaths.map(async (casePath) => JSON.parse(await readFile(resolve(REPO_ROOT, "evals/collection-skill/suites", casePath), "utf8")) as FormalCase));
}

async function skillJson(page: Page, route: string, file: string): Promise<unknown> {
  await page.goto(`/collections/${route}/skill?file=${encodeURIComponent(file)}`);
  const text = await page.locator('[data-testid="skill-json-content"]').textContent();
  return JSON.parse(text ?? "null");
}

async function skillMarkdown(page: Page, route: string, file: string): Promise<string> {
  await page.goto(`/collections/${route}/skill?file=${encodeURIComponent(file)}`);
  await expect(page.locator(".skill-browser-content").getByRole("status")).toHaveCount(0);
  await expect(page.getByTestId("skill-file-error")).toHaveCount(0);
  const text = await page.locator(".skill-browser-content").textContent() ?? "";
  expect(text.trim(), `${route} returned an empty Skill document for ${file}`).not.toBe("");
  return text;
}

test("every published formal evaluation selector resolves against the current Skill", async ({ page }) => {
  test.setTimeout(180_000);
  const cases = (await formalCases()).filter((item) => item.target.kind === "published_collection");
  const casesByRoute = new Map<string, FormalCase[]>();
  for (const caseRecord of cases) {
    const route = caseRecord.target.routeKey!;
    const routeCases = casesByRoute.get(route) ?? [];
    routeCases.push(caseRecord);
    casesByRoute.set(route, routeCases);
  }

  for (const [route, routeCases] of casesByRoute) {
    const catalog = await skillJson(page, route, "catalog/index.json") as Catalog;
    const refs = await skillJson(page, route, "references/index.json") as References;
    const routeSourceKeys = new Set<string>();
    const entries = [] as Array<{ entryKey: string; sourceKeys: string[] }>;
    for (const book of catalog.books) {
      for (const chapter of book.chapters) {
        if (chapter.catalogPath) {
          const leaf = await skillJson(page, route, chapter.catalogPath) as Leaf;
          entries.push(...leaf.entries);
        }
      }
    }
    const firstReference = Object.values(refs.references)[0];
    expect(firstReference, `${route} has no reference leaf`).toBeDefined();
    if (firstReference) await expect(await skillMarkdown(page, route, firstReference.portableQuotePath)).not.toBe("");
    for (const caseRecord of routeCases) {
      const sourceKeys = new Set<string>();
      const expectation = caseRecord.evidenceExpectation;
      if (expectation.kind === "module") {
        await skillMarkdown(page, route, `modules/${expectation.moduleKey}.md`);
        const renderedCode = await page.locator(".skill-browser-content code").allTextContents();
        for (const codeText of renderedCode) if (codeText in refs.references) sourceKeys.add(codeText);
        expect(sourceKeys.size, `${caseRecord.caseId} module has no rendered source keys`).toBeGreaterThan(0);
      } else if (expectation.kind === "catalog_entries") {
        for (const entryKey of expectation.entryKeys ?? []) {
          const entry = entries.find((candidate) => candidate.entryKey === entryKey);
          expect(entry, `${caseRecord.caseId} missing ${entryKey}`).toBeDefined();
          entry?.sourceKeys.forEach((sourceKey) => sourceKeys.add(sourceKey));
        }
      } else if (expectation.kind === "all_entries_of_kind") {
        const matching = entries.filter((entry) => entry.entryKey.startsWith(`${expectation.bookKey}/`) && entry.entryKey.split("/")[2] === expectation.entryKind);
        expect(matching.length).toBeGreaterThan(0);
        matching.flatMap((entry) => entry.sourceKeys).forEach((sourceKey) => sourceKeys.add(sourceKey));
      } else if (expectation.kind === "selected_books") {
        await skillMarkdown(page, route, "books/index.md");
        for (const bookKey of caseRecord.selectedBookKeys) {
          expect(catalog.books.some((book) => book.bookKey === bookKey)).toBe(true);
          await skillMarkdown(page, route, `books/${bookKey}.md`);
          const selectedReference = Object.entries(refs.references).find(([, reference]) => reference.bookKey === bookKey);
          expect(selectedReference, `${caseRecord.caseId} missing reference for ${bookKey}`).toBeDefined();
          if (selectedReference) sourceKeys.add(selectedReference[0]);
        }
      }
      sourceKeys.forEach((sourceKey) => routeSourceKeys.add(sourceKey));
    }
    for (const sourceKey of routeSourceKeys) {
      const reference = refs.references[sourceKey];
      expect(reference, `${route} missing reference ${sourceKey}`).toBeDefined();
      if (!reference) throw new Error(`missing reference ${sourceKey}`);
      const chapterResponse = await page.request.get(
        `/local-sources/books/${encodeURIComponent(reference.bookKey)}/chapters/${encodeURIComponent(reference.chapterKey)}.json`,
      );
      expect(chapterResponse.ok(), `${route} could not load the chapter for ${sourceKey}`).toBe(true);
      const chapter = await chapterResponse.json() as LocalChapter;
      const chapterAnchorIds = new Set(chapter.paragraphs.map((paragraph) => paragraph.anchorId));
      for (const anchorId of reference.anchorIds) {
        expect(chapterAnchorIds.has(anchorId), `${route} mapped ${sourceKey} to unknown anchor ${anchorId}`).toBe(true);
      }
      const renderedAnchorIds = [...chapter.paragraphs]
        .sort((left, right) => left.order - right.order)
        .filter((paragraph, index) => index !== 0 || paragraph.text.trim() !== chapter.title.trim())
        .filter((paragraph) => reference.anchorIds.includes(paragraph.anchorId))
        .map((paragraph) => paragraph.anchorId);
      await page.goto(reference.webPath);
      await expect(page.getByTestId("chapter-reader")).toBeVisible();
      for (const anchorId of renderedAnchorIds) {
        await expect(
          page.locator(`#${anchorId}.chapter-paragraph--highlighted`),
          `${route} did not highlight ${sourceKey}/${anchorId}`,
        ).toHaveCount(1);
      }
      await expect(
        page.locator(".chapter-paragraph--highlighted"),
        `${route} highlighted the wrong paragraph set for ${sourceKey}`,
      ).toHaveCount(renderedAnchorIds.length);
    }
  }
});
