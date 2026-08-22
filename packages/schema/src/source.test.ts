import { describe, expect, it } from "vitest";
import { sourceSpanSchema, toLocator } from "./source.js";

const validSpan = {
  key: "fixture-alpha/deadlock-peripheral-issues",
  bookKey: "fixture-alpha",
  chapterKey: "ch01",
  anchorIds: ["pa_alpha01", "pa_alpha02"],
  quote: "一段限长原文摘录。",
  display: {
    chapterLabel: "Fixture Alpha 第一章",
    paragraphStart: 1,
    paragraphEnd: 2,
    physicalLocation: null,
  },
  referencedByNodeIds: ["n_1a2b3c"],
};

describe("sourceSpanSchema", () => {
  it("accepts a well-formed span", () => {
    expect(sourceSpanSchema.parse(validSpan)).toEqual(validSpan);
  });

  it("rejects a span with no anchorIds", () => {
    expect(sourceSpanSchema.safeParse({ ...validSpan, anchorIds: [] }).success).toBe(false);
  });

  it("rejects a legacy context field", () => {
    const withContext = { ...validSpan, context: "不应存在的前后文" };
    const result = sourceSpanSchema.safeParse(withContext);
    expect(result.success).toBe(false);
  });

  it("rejects legacy bare paragraph ordinals at the top level", () => {
    const withOrdinals = { ...validSpan, startParagraph: 1, endParagraph: 2 };
    expect(sourceSpanSchema.safeParse(withOrdinals).success).toBe(false);
  });

  it("rejects a quote longer than 150 graphemes", () => {
    const tooLong = { ...validSpan, quote: "字".repeat(151) };
    expect(sourceSpanSchema.safeParse(tooLong).success).toBe(false);
  });

  it("requires referencedByNodeIds but allows it to be empty", () => {
    const { referencedByNodeIds: _omitted, ...withoutField } = validSpan;
    expect(sourceSpanSchema.safeParse(withoutField).success).toBe(false);
    expect(sourceSpanSchema.safeParse({ ...validSpan, referencedByNodeIds: [] }).success).toBe(true);
  });

  it("rejects a malformed node id in referencedByNodeIds", () => {
    expect(
      sourceSpanSchema.safeParse({ ...validSpan, referencedByNodeIds: ["not-a-node-id"] }).success,
    ).toBe(false);
  });

  it("accepts a PDF-style page physicalLocation", () => {
    const withPage = {
      ...validSpan,
      display: { ...validSpan.display, physicalLocation: { kind: "page" as const, pageStart: 18, pageEnd: 19 } },
    };
    expect(sourceSpanSchema.safeParse(withPage).success).toBe(true);
  });

  it("rejects a physicalLocation whose end is smaller than its start", () => {
    const backwards = {
      ...validSpan,
      display: { ...validSpan.display, physicalLocation: { kind: "line" as const, lineStart: 10, lineEnd: 5 } },
    };
    expect(sourceSpanSchema.safeParse(backwards).success).toBe(false);
  });

  it("rejects a physicalLocation with an unrecognized kind", () => {
    const badKind = {
      ...validSpan,
      display: { ...validSpan.display, physicalLocation: { kind: "domPath", value: "/html/body" } },
    };
    expect(sourceSpanSchema.safeParse(badKind).success).toBe(false);
  });
});

describe("toLocator", () => {
  it("carries only identity fields", () => {
    const locator = toLocator(sourceSpanSchema.parse(validSpan));
    expect(Object.keys(locator).sort()).toEqual(["anchorIds", "bookKey", "chapterKey"]);
  });
});
