import { describe, expect, it } from "vitest";
import { BOOK_RUNTIME_SCHEMA_VERSION, bookRuntimeSchema } from "./book-runtime.js";

const bookRuntime = {
  schemaVersion: 3,
  key: "advantage",
  displayIndex: 1,
  title: "优势谈判",
  fullTitle: "优势谈判：适用于任何场景的谈判经典",
  author: "罗杰·道森",
  language: "zh-CN",
  focusSummary: "以开局、中局、终局三阶段拆解谈判策略。",
  colorToken: "book-1",
  localSourceFingerprint: "lsrc_7f21a9",
  outline: [
    {
      chapterKey: "ch01",
      title: "第1节 狮子大开口",
      order: 1,
      digestPath: null,
      digestState: "unavailable",
    },
  ],
  themes: [{ key: "opening-moves", title: "开局定价策略", summary: "这个主题说明开局报价如何影响后续议价空间。它帮助谈判者把首次动作放进可解释的策略框架。", nodeIds: ["kn_aaaaaa"] }],
  nodeIds: ["kn_aaaaaa"],
  internalEdgeIds: [],
  canvas: {
    layout: "containers",
    groups: [
      {
        id: "book/advantage",
        key: "advantage",
        bookKey: "advantage",
        parentGroupId: null,
        title: "优势谈判",
        order: 1,
        kind: "book",
        placement: null,
        nodeIds: [],
      },
      {
        id: "advantage/opening-moves",
        key: "opening-moves",
        bookKey: "advantage",
        parentGroupId: "book/advantage",
        title: "开局定价策略",
        order: 2,
        kind: "semantic",
        placement: null,
        nodeIds: ["kn_aaaaaa"],
      },
    ],
    positions: { kn_aaaaaa: { x: 10, y: 20 } },
    edgeIds: [],
  },
};

describe("bookRuntimeSchema", () => {
  it("accepts a compiled single-book document", () => {
    expect(bookRuntimeSchema.parse(bookRuntime)).toBeTruthy();
  });

  it("requires every theme node to be one of the book's own nodes", () => {
    const bad = { ...bookRuntime, themes: [{ ...bookRuntime.themes[0]!, nodeIds: ["kn_zzzzzz"] }] };
    expect(bookRuntimeSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects paragraph text — the single-book page never carries body copy", () => {
    const bad = { ...bookRuntime, outline: [{ ...bookRuntime.outline[0]!, text: "正文" }] };
    expect(bookRuntimeSchema.safeParse(bad).success).toBe(false);
  });

  it("keeps the local source fingerprint shape so pairing cannot silently pass", () => {
    const bad = { ...bookRuntime, localSourceFingerprint: "" };
    expect(bookRuntimeSchema.safeParse(bad).success).toBe(false);
  });

  it("pins BOOK_RUNTIME_SCHEMA_VERSION to 3", () => {
    expect(BOOK_RUNTIME_SCHEMA_VERSION).toBe(3);
  });

  it("rejects a legacy schemaVersion 2 document", () => {
    const legacy = { ...bookRuntime, schemaVersion: 2 };
    expect(bookRuntimeSchema.safeParse(legacy).success).toBe(false);
  });

  it("requires every outline entry to declare digestPath and digestState", () => {
    const { digestPath: _digestPath, ...rest } = bookRuntime.outline[0]!;
    const missingDigestPath = { ...bookRuntime, outline: [rest] };
    expect(bookRuntimeSchema.safeParse(missingDigestPath).success).toBe(false);

    const { digestState: _digestState, ...withoutState } = bookRuntime.outline[0]!;
    const missingDigestState = { ...bookRuntime, outline: [withoutState] };
    expect(bookRuntimeSchema.safeParse(missingDigestState).success).toBe(false);
  });

  it("rejects an unrecognized digestState value", () => {
    const bad = { ...bookRuntime, outline: [{ ...bookRuntime.outline[0]!, digestState: "loading" }] };
    expect(bookRuntimeSchema.safeParse(bad).success).toBe(false);
  });

  it("accepts a ready outline entry with a non-empty digestPath", () => {
    const ready = {
      ...bookRuntime,
      outline: [{ ...bookRuntime.outline[0]!, digestPath: "books/advantage/chapter-digests/ch01.json", digestState: "ready" }],
    };
    expect(bookRuntimeSchema.safeParse(ready).success).toBe(true);
  });

  it("rejects an empty-string digestPath", () => {
    const bad = { ...bookRuntime, outline: [{ ...bookRuntime.outline[0]!, digestPath: "" }] };
    expect(bookRuntimeSchema.safeParse(bad).success).toBe(false);
  });
});
