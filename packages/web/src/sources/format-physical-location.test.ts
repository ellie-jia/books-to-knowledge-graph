import { beforeAll, describe, expect, it } from "vitest";
import i18next, { i18nReady } from "../i18n/index.js";
import { formatPhysicalLocation } from "./format-physical-location.js";

beforeAll(async () => {
  await i18nReady;
});

describe("formatPhysicalLocation", () => {
  it("returns null for EPUB (no physical location)", () => {
    expect(formatPhysicalLocation(null, i18next.t)).toBeNull();
  });

  it("formats a single PDF page without a dash", () => {
    expect(formatPhysicalLocation({ kind: "page", pageStart: 18, pageEnd: 18 }, i18next.t)).toBe("第 18 页");
  });

  it("formats a PDF page range", () => {
    expect(formatPhysicalLocation({ kind: "page", pageStart: 18, pageEnd: 19 }, i18next.t)).toBe("第 18–19 页");
  });

  it("formats a single DOCX/HTML block without a dash", () => {
    expect(formatPhysicalLocation({ kind: "block", blockStart: 3, blockEnd: 3 }, i18next.t)).toBe("原文档第 3 块");
  });

  it("formats a DOCX/HTML block range", () => {
    expect(formatPhysicalLocation({ kind: "block", blockStart: 3, blockEnd: 4 }, i18next.t)).toBe("原文档第 3–4 块");
  });

  it("formats a single text line without a dash", () => {
    expect(formatPhysicalLocation({ kind: "line", lineStart: 10, lineEnd: 10 }, i18next.t)).toBe("第 10 行");
  });

  it("formats a text line range", () => {
    expect(formatPhysicalLocation({ kind: "line", lineStart: 10, lineEnd: 12 }, i18next.t)).toBe("第 10–12 行");
  });
});
