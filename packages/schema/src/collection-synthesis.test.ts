import { describe, expect, it } from "vitest";
import { collectionSynthesisSchema } from "./collection-synthesis.js";

const synthesis = {
  items: [
    {
      key: "combined-authority-playbook",
      type: "method",
      title: "先核验权限再进入真实决策链",
      summary: "两本书的做法组合后覆盖了从识别权限缺口到接触真正决策者的完整动作。",
      titleSource: "curated_label",
      supportedBy: ["views-alpha/verify-authority", "views-beta/decision-chain"],
    },
  ],
};

describe("collectionSynthesisSchema", () => {
  it("accepts a collection-level synthesis item", () => {
    expect(collectionSynthesisSchema.parse(synthesis)).toBeTruthy();
  });

  it("has no provenance field — collection synthesis is always ai_synthesis", () => {
    /** 让 Agent 写 provenance 就等于允许它写 author_explicit，而它没有资格代表作者。 */
    const bad = { items: [{ ...synthesis.items[0]!, provenance: "author_explicit" }] };
    expect(collectionSynthesisSchema.safeParse(bad).success).toBe(false);
  });

  it("has no sourceRefs field — a synthesis node's evidence is its supporting nodes", () => {
    const bad = { items: [{ ...synthesis.items[0]!, sourceRefs: ["views-alpha/x"] }] };
    expect(collectionSynthesisSchema.safeParse(bad).success).toBe(false);
  });

  it("requires at least two supporting nodes", () => {
    const bad = { items: [{ ...synthesis.items[0]!, supportedBy: ["views-alpha/verify-authority"] }] };
    expect(collectionSynthesisSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a supporting ref in the reserved collection scope", () => {
    /** 综合节点不能由另一个综合节点支持——那不是跨来源综合，是自证。 */
    const bad = {
      items: [{ ...synthesis.items[0]!, supportedBy: ["collection/other", "views-beta/decision-chain"] }],
    };
    expect(collectionSynthesisSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a titleSource other than curated_label — no author speaks for the whole collection", () => {
    const bad = { items: [{ ...synthesis.items[0]!, titleSource: "author_term" }] };
    expect(collectionSynthesisSchema.safeParse(bad).success).toBe(false);
  });

  it("defaults to an empty item list so a collection without synthesis needs no file", () => {
    expect(collectionSynthesisSchema.parse({}).items).toEqual([]);
  });

  it("rejects a duplicate item key", () => {
    const bad = { items: [synthesis.items[0]!, { ...synthesis.items[0]! }] };
    expect(collectionSynthesisSchema.safeParse(bad).success).toBe(false);
  });
});
