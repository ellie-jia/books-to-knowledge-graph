import { describe, expect, it } from "vitest";
import type { ChapterDigestCuration } from "@bkg/schema";
import type { LoadedBook } from "./curation/load-curation.js";
import { deriveNodeId } from "./ids.js";
import { buildChapterDigestOutputs, buildChapterDigestRuntime } from "./emit-chapter-digests.js";

const digest: ChapterDigestCuration = {
  schemaVersion: 1,
  bookKey: "alpha",
  chapterKey: "ch01",
  summary: { text: "本章解释锚定如何影响开局。", sourceRefs: ["opening"] },
  concepts: [{
    key: "anchoring",
    term: "锚定",
    definition: "最先出现的数字会改变双方判断区间。",
    sourceRefs: ["opening"],
    promotedNodeRefs: ["anchoring"],
  }],
  methods: [{
    key: "prepare-range",
    title: "准备报价区间",
    whenToUse: "首次提出价格前。",
    how: ["写下目标", "写下退出点"],
    whyItWorks: "提前约束临场冲动。",
    sourceRefs: ["opening"],
    limitations: [{
      key: "range-stale",
      text: "新信息出现后必须更新区间。",
      sourceRefs: ["opening"],
      promotedNodeRefs: [],
    }],
    promotedNodeRefs: [],
  }],
  mechanisms: [],
  conditions: [],
  limitations: [],
};

function loadedBook(digests: readonly ChapterDigestCuration[]): LoadedBook {
  return {
    manifest: { bookKey: "alpha" },
    chapterDigests: {
      durable: { state: "present", digests, lock: null },
    },
  } as unknown as LoadedBook;
}

describe("buildChapterDigestRuntime", () => {
  it("resolves authoring labels and node keys without leaking either representation", () => {
    const runtime = buildChapterDigestRuntime(loadedBook([digest]), digest);

    expect(runtime.summary.sourceKeys).toEqual(["alpha/opening"]);
    expect(runtime.concepts[0]?.promotedNodeIds).toEqual([deriveNodeId("alpha", "anchoring")]);
    expect(runtime.methods[0]?.limitations[0]?.sourceKeys).toEqual(["alpha/opening"]);
    expect(JSON.stringify(runtime)).not.toContain('"sourceRefs"');
    expect(JSON.stringify(runtime)).not.toContain('"promotedNodeRefs"');
  });

  it("emits one deterministic leaf per durable Digest and none for absent curation", () => {
    expect(buildChapterDigestOutputs(loadedBook([digest]))).toEqual([
      { chapterKey: "ch01", runtime: buildChapterDigestRuntime(loadedBook([digest]), digest) },
    ]);
    expect(buildChapterDigestOutputs({ manifest: { bookKey: "alpha" } } as unknown as LoadedBook)).toEqual([]);
  });
});
