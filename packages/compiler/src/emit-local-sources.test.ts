import { describe, expect, it } from "vitest";
import { fixtureToCompileInput } from "./compile-input.js";
import { buildLocalSources } from "./emit-local-sources.js";
import { loadFixture } from "./load-fixture.js";

const FIXTURE = "fixtures/ui/minimal";

describe("buildLocalSources", () => {
  it("emits one shard per chapter with full paragraph text", async () => {
    const local = buildLocalSources(fixtureToCompileInput(await loadFixture(FIXTURE)));
    const alpha = local.books.find((book) => book.index.bookKey === "fixture-alpha")!;
    // ch01（3 段正文）+ ch02（Task 8 补的占位填充正文，不属于任何 source label）。
    expect(alpha.chapters).toHaveLength(2);
    // ch01 在 fixture 中有意包含 3 个段落（pa_alpha01/02/03），理由同 Task 17。
    expect(alpha.chapters[0]?.shard.paragraphs).toHaveLength(3);
    expect(alpha.chapters[0]?.shard.paragraphs[0]?.text).toContain("占位段落 A1");
  });

  it("pairs the index fingerprint with the per-book fingerprint", async () => {
    const local = buildLocalSources(fixtureToCompileInput(await loadFixture(FIXTURE)));
    for (const book of local.books) {
      expect(book.index.localSourceFingerprint).toBe(book.fingerprint);
      expect(book.fingerprint).toMatch(/^lsrc_[0-9a-f]{12}$/);
    }
  });

  it("never writes a compile-time availability flag", async () => {
    const local = buildLocalSources(fixtureToCompileInput(await loadFixture(FIXTURE)));
    for (const book of local.books) {
      expect(book.index).not.toHaveProperty("available");
    }
    expect(local.rootIndex).not.toHaveProperty("available");
  });

  it("is deterministic across runs", async () => {
    const first = buildLocalSources(fixtureToCompileInput(await loadFixture(FIXTURE)));
    const second = buildLocalSources(fixtureToCompileInput(await loadFixture(FIXTURE)));
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it("lists chapter paths that match the schema-required shape", async () => {
    const local = buildLocalSources(fixtureToCompileInput(await loadFixture(FIXTURE)));
    for (const book of local.books) {
      for (const entry of book.index.chapters) {
        expect(entry.path).toMatch(/^chapters\/[a-z0-9-]+\.json$/);
      }
    }
  });
});
