import type { BookKnowledgeNode } from "@bkg/schema";
import { describe, expect, it } from "vitest";
import { assembleBookRelations, BookMapValidationError } from "./book-maps.js";

const NODE_A: BookKnowledgeNode = {
  itemKey: "verify-authority-first",
  type: "method",
  title: "先核验权限",
  titleSource: "curated_label",
  summary: "在深入谈判前先确认对方权限。",
  chapterKey: "ch01",
  evidenceRefs: [{ chapterKey: "ch01", anchorIds: ["pa_1"] }],
};

const NODE_B: BookKnowledgeNode = {
  itemKey: "escalate-when-blocked",
  type: "method",
  title: "受阻时升级",
  titleSource: "curated_label",
  summary: "当前对话者无法拍板时的升级方法。",
  chapterKey: "ch02",
  evidenceRefs: [{ chapterKey: "ch02", anchorIds: ["pa_2"] }],
};

describe("assembleBookRelations", () => {
  it("accepts a relation connecting two known item keys", () => {
    const relations = assembleBookRelations(
      [{ type: "supports", fromItemKey: "verify-authority-first", toItemKey: "escalate-when-blocked", explanation: "x" }],
      [NODE_A, NODE_B],
    );
    expect(relations).toHaveLength(1);
  });

  it("rejects a relation whose fromItemKey is not among the assembled nodes", () => {
    expect(() =>
      assembleBookRelations(
        [{ type: "supports", fromItemKey: "missing-item", toItemKey: "escalate-when-blocked", explanation: "x" }],
        [NODE_A, NODE_B],
      ),
    ).toThrow(BookMapValidationError);
  });

  it("rejects a relation whose toItemKey is not among the assembled nodes", () => {
    expect(() =>
      assembleBookRelations(
        [{ type: "supports", fromItemKey: "verify-authority-first", toItemKey: "missing-item", explanation: "x" }],
        [NODE_A, NODE_B],
      ),
    ).toThrow(BookMapValidationError);
  });

  it("rejects a self-relation via the underlying schema", () => {
    expect(() =>
      assembleBookRelations(
        [{ type: "supports", fromItemKey: "verify-authority-first", toItemKey: "verify-authority-first", explanation: "x" }],
        [NODE_A, NODE_B],
      ),
    ).toThrow();
  });

  it("accepts an empty relation list", () => {
    expect(assembleBookRelations([], [NODE_A, NODE_B])).toEqual([]);
  });
});
