import { describe, expect, it } from "vitest";
import { bookMapSchema } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { validateThemeSummaryAssessments } from "./validate-theme-summaries.js";

const summary = "这个主题把观察、反馈和行动组织成可复用的实践循环。它帮助使用者根据证据调整下一步，而不是把一次性建议当成固定答案。";
const bookMap = bookMapSchema.parse({
  book: "fixture-book", short_title: "Fixture", focus_summary: "Fixture focus",
  sources: {
    "source-one": { chapterHint: "第一章", rangeHint: "p001", quoteHint: "先确认共同议题，再逐步推进讨论并检查反馈" },
    "source-two": { chapterHint: "第二章", rangeHint: "p002", quoteHint: "ＡＢＣ流程需要先确认共同议题并记录反馈" },
  },
  themes: [{ key: "core-practice", title: "核心实践", summary, sourceRefs: ["source-one"], itemRefs: ["core-item"] }],
  items: [{ key: "core-item", type: "method", title: "核心节点", summary: "核心节点摘要。", sourceRefs: ["source-one"], provenance: "author_explicit", titleSource: "curated_label" }],
  relations: [], retiredKeys: { items: [], relations: [], sources: [] },
});

const assessment = {
  schemaVersion: 1,
  runId: "run_11111111111111111111111111111111",
  requestHash: `sha256:${"b".repeat(64)}`,
  entries: [{
    bookKey: "fixture-book", themeKey: "core-practice", summaryHash: hashCanonical(summary), sourceRefs: ["source-one"],
    scopeExplained: true, unifyingLogicExplained: true, boundaryReviewed: true, grounded: true,
    notes: "fixture-book 的 core-practice 主题由 source-one 支撑，已检查范围、统一逻辑与边界。",
  }],
};

describe("validateThemeSummaryAssessments", () => {
  it("binds hashes, refs, coverage and grounded attestations to the affected maps", () => {
    expect(validateThemeSummaryAssessments({ affectedBookMaps: new Map([["fixture-book", bookMap]]), assessment })).toMatchObject({ entries: assessment.entries });
    expect(() => validateThemeSummaryAssessments({ affectedBookMaps: new Map([["fixture-book", bookMap]]), assessment: { ...assessment, entries: [{ ...assessment.entries[0]!, summaryHash: `sha256:${"c".repeat(64)}` }] } })).toThrow(/summaryHash/);
  });

  it("rejects a copied fragment from a portable quote", () => {
    const copied = {
      ...assessment,
      entries: [{
        ...assessment.entries[0]!,
        notes: "fixture-book 的 core-practice 记录直接写入共同议题，再逐步推进讨论这段来源文字，其他范围与边界也已检查。",
      }],
    };
    expect(() => validateThemeSummaryAssessments({ affectedBookMaps: new Map([["fixture-book", bookMap]]), assessment: copied })).toThrow(/source quotation/);
  });

  it("rejects NFKC and whitespace variants of a portable quote", () => {
    const copied = {
      ...assessment,
      entries: [{
        ...assessment.entries[0]!,
        notes: "fixture-book 的 core-practice 记录复制了 ABC 流程需要\n先确认共同议题这段来源文字，其他范围与边界也已检查。",
      }],
    };
    expect(() => validateThemeSummaryAssessments({ affectedBookMaps: new Map([["fixture-book", bookMap]]), assessment: copied })).toThrow(/source quotation/);
  });
});
