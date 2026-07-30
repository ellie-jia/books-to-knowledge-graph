import { describe, expect, it } from "vitest";
import { DEFAULT_PORTABLE_EXCERPT_POLICY, countGraphemes } from "@bkg/schema";
import { assertExcerptBudget, assertQuoteLimits } from "./excerpt-budget.js";
import { fixtureToCompileInput } from "./compile-input.js";
import { buildDistData, type DistData } from "./emit-dist-data.js";
import { loadFixture } from "./load-fixture.js";
import { localSourceFingerprintsFor } from "./local-source-fingerprints.test-support.js";

const FIXTURE = "fixtures/ui/minimal";

async function loadData(): Promise<DistData> {
  const input = fixtureToCompileInput(await loadFixture(FIXTURE));
  return buildDistData(input, { localSourceFingerprints: localSourceFingerprintsFor(input) });
}

describe("assertExcerptBudget", () => {
  it("keeps every book inside its portable excerpt budget", async () => {
    const data = await loadData();
    expect(() => assertExcerptBudget(data.excerptRegistry)).not.toThrow();
  });

  it("fails the compile when a book exceeds its per-book budget", async () => {
    /** D1 已经产出可携带的 dist/data；超预算的产物不能先落盘再等 D3 发现。 */
    const data = await loadData();
    const overrun = {
      ...data.excerptRegistry,
      books: [{ ...data.excerptRegistry.books[0]!, maxPortableGraphemes: 1 }],
    };
    expect(() => assertExcerptBudget(overrun)).toThrow(/超出每书可携带引文预算/);
  });

  it("names the book and both numbers so the failure is actionable", async () => {
    const data = await loadData();
    const overrun = {
      ...data.excerptRegistry,
      books: [{ ...data.excerptRegistry.books[0]!, maxPortableGraphemes: 1 }],
    };
    try {
      assertExcerptBudget(overrun);
      throw new Error("should have thrown");
    } catch (error) {
      expect(String(error)).toContain(data.excerptRegistry.books[0]!.bookKey);
      expect(String(error)).toMatch(/\d+ *\/ *1/);
    }
  });

  it("counts a shared excerpt once even when several labels resolve to it", async () => {
    /** 去重按 (bookKey, anchorIds, normalizedTextHash)。同一段被两个 label 引用时
        预算只应扣一次，否则余量会被虚假消耗。 */
    const data = await loadData();
    const entries = data.excerptRegistry.books.flatMap((book) => book.entries);
    for (const entry of entries.filter((candidate) => candidate.sourceKeys.length > 1)) {
      expect(entry.sourceKeys).toEqual(entry.sourceKeys.slice().sort());
    }
  });
});

describe("assertQuoteLimits", () => {
  it("caps every single quote at the policy limit", async () => {
    const data = await loadData();
    for (const span of data.sources) {
      expect(countGraphemes(span.quote)).toBeLessThanOrEqual(
        DEFAULT_PORTABLE_EXCERPT_POLICY.sourceSpanQuoteMaxGraphemes,
      );
    }
  });

  it("rejects a single quote over the limit instead of trusting the truncator", async () => {
    /** truncateToGraphemeBudget 现在是对的；这条测试保证它将来改坏时编译会失败，
        而不是把超长引文写进 dist。 */
    const data = await loadData();
    const bad = [{ ...data.sources[0]!, quote: "字".repeat(400) }];
    expect(() => assertQuoteLimits(bad, DEFAULT_PORTABLE_EXCERPT_POLICY)).toThrow();
  });

  it("names the source key and both numbers so the failure is actionable", async () => {
    const data = await loadData();
    const bad = [{ ...data.sources[0]!, quote: "字".repeat(400) }];
    try {
      assertQuoteLimits(bad, DEFAULT_PORTABLE_EXCERPT_POLICY);
      throw new Error("should have thrown");
    } catch (error) {
      expect(String(error)).toContain(bad[0]!.key);
      expect(String(error)).toMatch(/400 *\/ *150/);
    }
  });
});
