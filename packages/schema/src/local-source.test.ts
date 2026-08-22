import { describe, expect, it } from "vitest";
import {
  localSourceBookIndexSchema,
  localSourceChapterSchema,
  localSourceRootIndexSchema,
} from "./local-source.js";

const validRootIndex = {
  books: [{ bookKey: "advantage", path: "books/advantage/index.json" }],
};

const validBookIndex = {
  bookKey: "advantage",
  localSourceFingerprint: "lsrc_7f21a9",
  chapters: [
    {
      chapterKey: "ch01",
      title: "开局定价策略",
      path: "chapters/ch01.json",
      sha256: `sha256:${"a".repeat(64)}`,
    },
  ],
};

describe("localSourceRootIndexSchema", () => {
  it("accepts a book entry whose path matches books/<bookKey>/index.json", () => {
    expect(localSourceRootIndexSchema.parse(validRootIndex)).toBeTruthy();
  });

  it("rejects a book entry whose path doesn't match its own bookKey", () => {
    const bad = { books: [{ bookKey: "a", path: "books/b/index.json" }] };
    expect(localSourceRootIndexSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects duplicate bookKey entries", () => {
    const bad = {
      books: [
        { bookKey: "advantage", path: "books/advantage/index.json" },
        { bookKey: "advantage", path: "books/advantage/index.json" },
      ],
    };
    expect(localSourceRootIndexSchema.safeParse(bad).success).toBe(false);
  });
});

describe("localSourceBookIndexSchema", () => {
  it("accepts a chapter entry whose path matches chapters/<chapterKey>.json", () => {
    expect(localSourceBookIndexSchema.parse(validBookIndex)).toBeTruthy();
  });

  it("rejects a chapter entry whose path doesn't match its own chapterKey", () => {
    const bad = {
      ...validBookIndex,
      chapters: [{ chapterKey: "ch01", title: "开局定价策略", path: "chapters/ch02.json", sha256: `sha256:${"a".repeat(64)}` }],
    };
    expect(localSourceBookIndexSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects duplicate chapterKey entries", () => {
    const bad = {
      ...validBookIndex,
      chapters: [
        { chapterKey: "ch01", title: "开局定价策略", path: "chapters/ch01.json", sha256: `sha256:${"a".repeat(64)}` },
        { chapterKey: "ch01", title: "开局定价策略（重复）", path: "chapters/ch01.json", sha256: `sha256:${"a".repeat(64)}` },
      ],
    };
    expect(localSourceBookIndexSchema.safeParse(bad).success).toBe(false);
  });
});

describe("localSourceChapterSchema", () => {
  it("accepts a chapter shard with at least one paragraph", () => {
    const chapter = {
      bookKey: "advantage",
      chapterKey: "ch01",
      title: "开局定价策略",
      paragraphs: [
        {
          anchorId: "pa_advantage01",
          order: 1,
          text: "先报出高于预期的价格。",
          sourcePosition: { kind: "epub", href: "text/ch01.xhtml", fragment: null },
        },
      ],
    };
    expect(localSourceChapterSchema.parse(chapter)).toBeTruthy();
  });

  it("accepts a PDF paragraph carrying its page/block sourcePosition", () => {
    const chapter = {
      bookKey: "advantage",
      chapterKey: "ch01",
      title: "开局定价策略",
      paragraphs: [
        {
          anchorId: "pa_advantage01",
          order: 1,
          text: "先报出高于预期的价格。",
          sourcePosition: { kind: "pdf", pageNumber: 18, blockIndex: 2 },
        },
      ],
    };
    expect(localSourceChapterSchema.parse(chapter)).toBeTruthy();
  });

  it("rejects a chapter shard with zero paragraphs", () => {
    const bad = { bookKey: "advantage", chapterKey: "ch01", title: "开局定价策略", paragraphs: [] };
    expect(localSourceChapterSchema.safeParse(bad).success).toBe(false);
  });
});
