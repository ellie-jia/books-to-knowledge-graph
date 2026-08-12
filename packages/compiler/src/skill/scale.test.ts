import { describe, expect, it } from "vitest";
import { assertCollectionSkillByteBudget } from "@bkg/schema";
import { buildRealScaleSkill } from "./scale-fixture.test-support.js";

describe("Collection Skill structural scale fixtures", () => {
  it.each([1, 4, 10] as const)("builds the real renderer at %d books", async (bookCount) => {
    const skill = await buildRealScaleSkill(bookCount);
    const paths = skill.files.map((file) => file.path);
    const catalog = JSON.parse(skill.files.find((file) => file.path === "catalog/index.json")!.contents) as { books: Array<{ bookKey: string; chapters: Array<{ catalogPath: string | null }> }> };
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths.length).toBe(9 + bookCount * 41);
    expect(paths).toContain("SKILL.md");
    expect(paths).toContain("catalog/index.json");
    expect(catalog.books).toHaveLength(bookCount);
    for (const book of catalog.books) {
      expect(book.chapters).toHaveLength(12);
      for (const chapter of book.chapters) {
        expect(chapter.catalogPath).not.toBeNull();
        expect(paths).toContain(chapter.catalogPath);
        const leaf = JSON.parse(skill.files.find((file) => file.path === chapter.catalogPath)!.contents) as { entries: Array<{ kind: string }> };
        expect(leaf.entries.map((entry) => entry.kind).sort()).toEqual([
          "chapter_summary", "concept", "concept", "condition", "limitation", "mechanism", "method", "method", "method_limitation", "method_limitation",
        ]);
      }
    }
    expect(skill.collectionSkillManifest.sourceBookKeys).toHaveLength(bookCount);
    expect(skill.collectionSkillManifest.mode).toBe(bookCount === 1 ? "single_book" : "multi_book");
    expect(skill.collectionSkillManifest.capabilities.crossBookComparison).toBe(bookCount > 1);
    expect(skill.collectionSkillManifest.capabilities.crossBookRelations).toBe(false);
    expect(paths.filter((path) => path.startsWith("modules/")).length).toBe(1);
    for (const file of skill.files) assertCollectionSkillByteBudget(file.path, file.contents);
  }, 120_000);

  it("keeps SKILL.md growth bounded after the eight-book threshold", async () => {
    const small = await buildRealScaleSkill(1);
    const large = await buildRealScaleSkill(10);
    const smallSkill = small.files.find((file) => file.path === "SKILL.md")!.contents;
    const largeSkill = large.files.find((file) => file.path === "SKILL.md")!.contents;
    const smallBytes = Buffer.byteLength(smallSkill, "utf8");
    const largeBytes = Buffer.byteLength(largeSkill, "utf8");
    expect(largeBytes).toBeLessThanOrEqual(Math.ceil(smallBytes * 1.25));
  }, 120_000);

  it("keeps five warm ten-book builds within the renderer budgets", async () => {
    await buildRealScaleSkill(10);
    const durations: number[] = [];
    let maximumRss = 0;
    for (let index = 0; index < 5; index += 1) {
      const started = process.hrtime.bigint();
      await buildRealScaleSkill(10);
      const duration = Number(process.hrtime.bigint() - started) / 1_000_000;
      durations.push(duration);
      expect(duration).toBeLessThan(30_000);
      maximumRss = Math.max(maximumRss, process.resourceUsage().maxRSS * 1024, process.memoryUsage().rss);
    }
    const sorted = [...durations].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)]!;
    expect(median).toBeLessThan(30_000);
    expect(maximumRss).toBeLessThan(512 * 1024 * 1024);
  }, 120_000);
});
