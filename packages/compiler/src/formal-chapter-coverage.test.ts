import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { describe, expect, it } from "vitest";
import {
  chapterDigestCurationSchema,
  chapterDigestsLockSchema,
  type ChapterDigestCuration,
} from "@bkg/schema";
import { hashCanonical } from "./fingerprint.js";

const FORMAL_ROUTE = "negotiation-strategy--a13f2c";
const EXPECTED_CHAPTERS = { advantage: 66, harvard: 21 } as const;
const GENERIC_TEXT = [
  "本章围绕",
  "整理出一个可独立复用的章节知识单元",
  "在具体谈判互动中识别局面、管理让步与保留选择空间",
];

function curationRoot(): string {
  const explicit = process.env.P1B_CURATION_ROOT;
  return explicit
    ? resolve(explicit)
    : resolve("archive/legacy-authority/2026-08-30/curation");
}

function semanticUnitCount(digest: ChapterDigestCuration): number {
  return digest.concepts.length + digest.methods.length + digest.mechanisms.length +
    digest.conditions.length + digest.limitations.length +
    digest.methods.reduce((sum, method) => sum + method.limitations.length, 0);
}

describe("formal chapter coverage", () => {
  it("tracks one hash-bound, non-template Digest for every formal chapter", async () => {
    const root = curationRoot();
    const categoryTotals = { concepts: 0, methods: 0, mechanisms: 0, conditions: 0, limitations: 0 };

    for (const [bookKey, expectedCount] of Object.entries(EXPECTED_CHAPTERS)) {
      const digestRoot = join(root, "books", bookKey, "chapter-digests");
      const names = (await readdir(digestRoot)).filter((name) => name.endsWith(".yaml")).sort();
      expect(names).toHaveLength(expectedCount);
      const lock = chapterDigestsLockSchema.parse(JSON.parse(await readFile(join(root, "books", bookKey, "chapter-digests.lock.json"), "utf8")));
      expect(lock.entries.map((entry) => `${entry.chapterKey}.yaml`).sort()).toEqual(names);
      const lockByChapter = new Map(lock.entries.map((entry) => [entry.chapterKey, entry]));

      for (const name of names) {
        const digest = chapterDigestCurationSchema.parse(parseYaml(await readFile(join(digestRoot, name), "utf8")));
        const lockEntry = lockByChapter.get(digest.chapterKey)!;
        expect(lockEntry.digestHash).toBe(hashCanonical(digest));
        expect(semanticUnitCount(digest), `${bookKey}/${digest.chapterKey}`).toBeGreaterThanOrEqual(2);
        const prose = JSON.stringify(digest);
        for (const forbidden of GENERIC_TEXT) expect(prose, `${bookKey}/${digest.chapterKey}`).not.toContain(forbidden);
        categoryTotals.concepts += digest.concepts.length;
        categoryTotals.methods += digest.methods.length;
        categoryTotals.mechanisms += digest.mechanisms.length;
        categoryTotals.conditions += digest.conditions.length;
        categoryTotals.limitations += digest.limitations.length + digest.methods.reduce((sum, method) => sum + method.limitations.length, 0);
      }
    }

    expect(categoryTotals.concepts).toBeGreaterThan(20);
    expect(categoryTotals.methods).toBeGreaterThan(20);
    expect(categoryTotals.mechanisms).toBeGreaterThan(10);
    expect(categoryTotals.conditions).toBeGreaterThan(10);
    expect(categoryTotals.limitations).toBeGreaterThan(10);
  });

  it("keeps the formal release policy at complete chapter coverage", async () => {
    // Archived legacy authority predates the profile-free collectionCurationSchema (Task 5), so
    // this reads the frozen historical record as plain YAML rather than through the current,
    // stricter schema — see the same note in workflow/gate-7.test.ts.
    const collection = parseYaml(await readFile(join(curationRoot(), "collections", FORMAL_ROUTE, "collection.yaml"), "utf8")) as {
      readonly releasePolicy: { readonly minChapterDigestCoverageRatio: number };
    };
    expect(collection.releasePolicy.minChapterDigestCoverageRatio).toBe(1);
  });
});
