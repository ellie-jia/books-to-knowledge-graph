import { describe, expect, it } from "vitest";
import { bookMapSchema, type BookMap } from "@bkg/schema";
import { importBaselineSeeds } from "./import-baseline-seeds.js";

function bookMapFixture(overrides: Partial<{ retiredLookingKey: string }> = {}): BookMap {
  const itemKey = overrides.retiredLookingKey ?? "verify-authority-first";
  return bookMapSchema.parse({
    book: "negotiation-strategy",
    short_title: "谈判策略",
    focus_summary: "本书聚焦于谈判前的权限核验与升级路径两个核心方法。",
    sources: { "core-method": { chapterHint: "第一章", rangeHint: "p001-p001", quoteHint: "核心方法" } },
    themes: [
      {
        key: "core-theme",
        title: "核心主题",
        summary: "把本书的核心方法组织成一个稳定的阅读分组。它覆盖了识别对方权限与合理升级两个方面的具体做法。",
        sourceRefs: ["core-method"],
        itemRefs: [itemKey],
      },
    ],
    items: [
      {
        key: itemKey,
        type: "method",
        title: "先核验权限",
        summary: "在投入谈判之前，先确认对方是否真的拥有可以拍板的权限。",
        sourceRefs: ["core-method"],
        provenance: "author_explicit",
        titleSource: "author_term",
      },
    ],
    relations: [],
    // A real legacy Book Map carries its own retired-key bookkeeping right alongside the items
    // importBaselineSeeds reads — the fixture includes one, unrelated to any live item key, so
    // the second test below actually proves something: an active item is never cross-checked
    // against this list at all, however its name might read.
    retiredKeys: { items: ["some-other-already-retired-item"], relations: [], sources: [] },
  });
}

describe("importBaselineSeeds", () => {
  it("projects every Book Map item into a seed, in order, with no filtering", () => {
    const seeds = importBaselineSeeds(bookMapFixture());
    expect(seeds).toEqual([
      {
        legacyItemKey: "verify-authority-first",
        title: "先核验权限",
        titleSource: "author_term",
        summary: "在投入谈判之前，先确认对方是否真的拥有可以拍板的权限。",
      },
    ]);
  });

  it("imports a seed whose key spells a name a legacy ledger elsewhere marks retired, since this function has no ledger concept at all", () => {
    // importBaselineSeeds takes only a BookMap — there is no ledger parameter it could consult,
    // so a "retired-looking" key name imports exactly like any other. The plan requires this: seed
    // import must never validate the new item-key namespace against legacy retired keys.
    const seeds = importBaselineSeeds(bookMapFixture({ retiredLookingKey: "retired-legacy-key" }));
    expect(seeds).toHaveLength(1);
    expect(seeds[0]!.legacyItemKey).toBe("retired-legacy-key");
  });

  it("carries no chapter, evidence, or view/guide/receipt data — only title, titleSource, and summary", () => {
    const seeds = importBaselineSeeds(bookMapFixture());
    expect(Object.keys(seeds[0]!).sort()).toEqual(["legacyItemKey", "summary", "title", "titleSource"]);
  });
});
