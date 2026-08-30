import { describe, expect, it } from "vitest";
import { assembleChapterDigest, ChapterDigestValidationError, type RawChapterDigest } from "./chapter-digests.js";

function rawDigest(overrides: Partial<RawChapterDigest> = {}): RawChapterDigest {
  return {
    chapterKey: "ch01",
    summary: "本章介绍权限核验的基本方法。",
    nodes: [
      {
        itemKey: "verify-authority-first",
        type: "method",
        title: "先核验权限",
        titleSource: "curated_label",
        summary: "在深入谈判前先确认对方权限。",
        evidenceRefs: [{ chapterKey: "ch01", anchorIds: ["pa_1"] }],
      },
    ],
    ...overrides,
  };
}

describe("assembleChapterDigest", () => {
  it("assembles a digest and stamps chapterKey onto every node", () => {
    const { digest, nodes } = assembleChapterDigest(rawDigest());
    expect(digest).toEqual({ chapterKey: "ch01", summary: "本章介绍权限核验的基本方法。", itemKeys: ["verify-authority-first"] });
    expect(nodes).toEqual([{ ...rawDigest().nodes[0], chapterKey: "ch01" }]);
  });

  it("accepts a chapter with zero nodes", () => {
    const { digest, nodes } = assembleChapterDigest(rawDigest({ nodes: [] }));
    expect(digest.itemKeys).toEqual([]);
    expect(nodes).toEqual([]);
  });

  it("rejects a node whose evidence points at a different chapter", () => {
    const bad = rawDigest({
      nodes: [
        {
          itemKey: "cross-chapter-node",
          type: "claim",
          title: "x",
          titleSource: "curated_label",
          summary: "x",
          evidenceRefs: [{ chapterKey: "ch02", anchorIds: ["pa_1"] }],
        },
      ],
    });
    expect(() => assembleChapterDigest(bad)).toThrow(ChapterDigestValidationError);
  });

  it("rejects duplicate itemKeys within one chapter", () => {
    const node = rawDigest().nodes[0]!;
    const duplicated = rawDigest({ nodes: [node, node] });
    expect(() => assembleChapterDigest(duplicated)).toThrow(ChapterDigestValidationError);
  });

  it("rejects a malformed raw shape via schema validation", () => {
    expect(() => assembleChapterDigest({ ...rawDigest(), bookKey: "advantage" } as unknown as RawChapterDigest)).toThrow();
  });
});
