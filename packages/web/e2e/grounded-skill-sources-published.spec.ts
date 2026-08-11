import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";

const execFileAsync = promisify(execFile);
const ROUTE = "negotiation-strategy--a13f2c";
const COLLECTION = "019d02d4-8a10-7a68-bc37-12825b7b3caa";
const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

test("published Skill reference resolves through Web and local source paths", async ({ page }) => {
  await page.goto(`/collections/${ROUTE}/skill?file=${encodeURIComponent("references/index.json")}`);
  const referenceText = await page.locator('[data-testid="skill-json-content"]').textContent();
  const references = JSON.parse(referenceText ?? "null") as { references: Record<string, { webPath: string; sourceKey: string; bookKey: string; chapterKey: string; anchorIds: string[] }> };
  const reference = references.references["advantage/chapter-ch01"];
  expect(reference).toBeDefined();
  if (!reference) throw new Error("published source reference is missing");

  await page.goto(reference.webPath);
  await expect(page.getByTestId("chapter-reader")).toBeVisible();
  await expect(page.locator(".chapter-paragraph--highlighted")).toHaveCount(reference.anchorIds.length);
  await expect(page.getByTestId("source-outline")).toContainText("优势谈判");

  await page.goto(`/collections/${ROUTE}/skill?file=${encodeURIComponent("agents/openai.yaml")}`);
  await expect(page.getByTestId("skill-yaml-content")).toBeVisible();
  await expect(page.locator(".skill-browser-content").getByRole("link")).toHaveCount(0);

  const { stdout } = await execFileAsync("npm", [
    "run", "compile", "--", "resolve", "--collection", COLLECTION,
    "--source", reference.sourceKey, "--context", "span", "--json",
  ], { cwd: REPO_ROOT });
  const result = JSON.parse(stdout.trim().split("\n").at(-1) ?? "") as { status: string; bookKey: string; chapterKey: string };
  expect(result).toMatchObject({ status: "ready", bookKey: reference.bookKey, chapterKey: reference.chapterKey });
});
