import { describe, expect, it } from "vitest";
import { countGraphemes } from "./graphemes.js";
import {
  chapterDigestCurationSchema,
  chapterDigestRuntimeSchema,
  type ChapterDigestCuration,
} from "./chapter-digest.js";

function chars(n: number): string {
  return "字".repeat(n);
}

function baseDigest(): ChapterDigestCuration {
  return {
    schemaVersion: 1,
    bookKey: "advantage",
    chapterKey: "ch01",
    summary: { text: "本章介绍谈判开局中的锚定与让步策略。Anchoring shapes the whole negotiation.", sourceRefs: ["intro-anchor"] },
    concepts: [
      {
        key: "anchoring",
        term: "锚定效应",
        definition: "第一个报价会显著影响后续谈判范围。Anchoring effect biases the bargaining range.",
        sourceRefs: ["intro-anchor"],
        promotedNodeRefs: ["anchoring-node"],
      },
    ],
    methods: [
      {
        key: "opening-high",
        title: "狮子大开口",
        whenToUse: "当你对对方的底线缺乏信息时。When you lack information about the other side's limits.",
        how: ["提出明显高于预期的首次报价", "观察对方反应再决定让步节奏"],
        whyItWorks: "留出让步空间，同时利用锚定效应拉高对方心理基准。",
        sourceRefs: ["intro-anchor"],
        limitations: [
          {
            key: "opening-high-limit",
            text: "报价过高可能被对方直接视为不诚意而破裂谈判。",
            sourceRefs: ["intro-anchor"],
            promotedNodeRefs: [],
          },
        ],
        promotedNodeRefs: [],
      },
    ],
    mechanisms: [
      {
        key: "concession-pacing",
        title: "让步节奏机制",
        explanation: "递减的让步幅度向对方传递“已接近底线”的信号。",
        sourceRefs: ["intro-anchor"],
        promotedNodeRefs: [],
      },
    ],
    conditions: [
      { key: "needs-counterpart", text: "只在双方都有一定信息不对称时最有效。", sourceRefs: ["intro-anchor"], promotedNodeRefs: [] },
    ],
    limitations: [
      { key: "cultural-limit", text: "在高语境文化中过度锚定可能显得不礼貌。", sourceRefs: ["intro-anchor"], promotedNodeRefs: [] },
    ],
  };
}

function parseOk(value: unknown): void {
  const result = chapterDigestCurationSchema.safeParse(value);
  expect(result.success, result.success ? "" : JSON.stringify(result.error.issues, null, 2)).toBe(true);
}

function parseFails(value: unknown): void {
  expect(chapterDigestCurationSchema.safeParse(value).success).toBe(false);
}

describe("chapterDigestCurationSchema", () => {
  it("accepts one complete multilingual Digest with every category populated", () => {
    parseOk(baseDigest());
  });

  it("rejects unknown top-level fields", () => {
    parseFails({ ...baseDigest(), extra: "not allowed" });
  });

  it("rejects unknown fields nested inside a semantic unit", () => {
    const digest = baseDigest();
    parseFails({ ...digest, concepts: [{ ...digest.concepts[0]!, extra: "nope" }] });
  });

  it("rejects duplicate semantic keys across categories", () => {
    const digest = baseDigest();
    parseFails({
      ...digest,
      mechanisms: [{ ...digest.mechanisms[0]!, key: digest.concepts[0]!.key }],
    });
  });

  it("rejects duplicate semantic keys between a method and its own nested limitation", () => {
    const digest = baseDigest();
    parseFails({
      ...digest,
      methods: [
        { ...digest.methods[0]!, limitations: [{ ...digest.methods[0]!.limitations[0]!, key: digest.methods[0]!.key }] },
      ],
    });
  });

  it("rejects duplicate sourceRefs within one item", () => {
    const digest = baseDigest();
    parseFails({ ...digest, concepts: [{ ...digest.concepts[0]!, sourceRefs: ["a", "a"] }] });
  });

  it("rejects duplicate promotedNodeRefs within one item", () => {
    const digest = baseDigest();
    parseFails({ ...digest, concepts: [{ ...digest.concepts[0]!, promotedNodeRefs: ["a", "a"] }] });
  });

  it("requires non-empty summary.sourceRefs", () => {
    const digest = baseDigest();
    parseFails({ ...digest, summary: { ...digest.summary, sourceRefs: [] } });
  });

  it("rejects duplicate sourceRefs on the summary", () => {
    const digest = baseDigest();
    parseFails({ ...digest, summary: { ...digest.summary, sourceRefs: ["a", "a"] } });
  });

  it("rejects an empty semantic body even with a valid summary", () => {
    const digest = baseDigest();
    parseFails({
      ...digest,
      concepts: [],
      methods: [],
      mechanisms: [],
      conditions: [],
      limitations: [],
      zeroPromotionReason: "本章没有值得提升的独立知识点。",
    });
  });

  it("requires sourceRefs to be non-empty on every item — [] always fails", () => {
    const digest = baseDigest();
    parseFails({ ...digest, concepts: [{ ...digest.concepts[0]!, sourceRefs: [] }] });
  });

  it("accepts promotedNodeRefs=[] on every item only when zeroPromotionReason is set", () => {
    const digest = baseDigest();
    const allUnpromoted: ChapterDigestCuration = {
      ...digest,
      concepts: [{ ...digest.concepts[0]!, promotedNodeRefs: [] }],
      zeroPromotionReason: "本章概念已在其它章节提升，此处不重复创建节点。",
    };
    parseOk(allUnpromoted);
  });

  it("rejects zeroPromotionReason when a promotion exists (wrong branch)", () => {
    const digest = baseDigest();
    parseFails({ ...digest, zeroPromotionReason: "不应该出现" });
  });

  it("requires zeroPromotionReason when every promotedNodeRefs is empty (wrong branch)", () => {
    const digest = baseDigest();
    parseFails({
      ...digest,
      concepts: [{ ...digest.concepts[0]!, promotedNodeRefs: [] }],
      methods: [{ ...digest.methods[0]!, promotedNodeRefs: [] }],
    });
  });

  it("rejects malformed chapter keys", () => {
    for (const bad of ["chapter01", "CH01", "ch1", "ch_01", "01"]) {
      parseFails({ ...baseDigest(), chapterKey: bad });
    }
  });

  it("accepts a well-formed three-digit chapter key", () => {
    parseOk({ ...baseDigest(), chapterKey: "ch100" });
  });

  describe("bounded semantic key (160 graphemes)", () => {
    it("accepts exactly 160 graphemes", () => {
      const digest = baseDigest();
      parseOk({ ...digest, concepts: [{ ...digest.concepts[0]!, key: `k${"a".repeat(159)}` }] });
    });

    it("rejects 161 graphemes", () => {
      const digest = baseDigest();
      parseFails({ ...digest, concepts: [{ ...digest.concepts[0]!, key: `k${"a".repeat(160)}` }] });
    });
  });

  describe("sourceRefs.max(64)", () => {
    function refs(n: number): string[] {
      return Array.from({ length: n }, (_, index) => `source-${index}`);
    }

    it("accepts exactly 64 entries", () => {
      const digest = baseDigest();
      parseOk({ ...digest, concepts: [{ ...digest.concepts[0]!, sourceRefs: refs(64) }] });
    });

    it("rejects 65 entries", () => {
      const digest = baseDigest();
      parseFails({ ...digest, concepts: [{ ...digest.concepts[0]!, sourceRefs: refs(65) }] });
    });
  });

  describe("promotedNodeRefs.max(32)", () => {
    function refs(n: number): string[] {
      return Array.from({ length: n }, (_, index) => `node-${index}`);
    }

    it("accepts exactly 32 entries", () => {
      const digest = baseDigest();
      parseOk({ ...digest, concepts: [{ ...digest.concepts[0]!, promotedNodeRefs: refs(32) }] });
    });

    it("rejects 33 entries", () => {
      const digest = baseDigest();
      parseFails({ ...digest, concepts: [{ ...digest.concepts[0]!, promotedNodeRefs: refs(33) }] });
    });

    it("accepts an empty array structurally (zero-promotion branch handled separately)", () => {
      const digest = baseDigest();
      parseOk({
        ...digest,
        concepts: [{ ...digest.concepts[0]!, promotedNodeRefs: [] }],
        methods: [{ ...digest.methods[0]!, promotedNodeRefs: [] }],
        zeroPromotionReason: "本章证据充分但暂不新增图节点。",
      });
    });
  });

  function conceptAt(index: number) {
    return {
      key: `filler-concept-${index}`,
      term: "填充概念",
      definition: "用于测试集合上限的最小占位概念。",
      sourceRefs: ["intro-anchor"],
      promotedNodeRefs: [],
    };
  }

  function methodAt(index: number) {
    return {
      key: `filler-method-${index}`,
      title: "填充方法",
      whenToUse: "用于测试集合上限。",
      how: ["占位步骤"],
      whyItWorks: "占位说明。",
      sourceRefs: ["intro-anchor"],
      limitations: [],
      promotedNodeRefs: [],
    };
  }

  function mechanismAt(index: number) {
    return {
      key: `filler-mechanism-${index}`,
      title: "填充机制",
      explanation: "用于测试集合上限的最小占位机制。",
      sourceRefs: ["intro-anchor"],
      promotedNodeRefs: [],
    };
  }

  function statementAt(index: number) {
    return { key: `filler-statement-${index}`, text: "占位陈述。", sourceRefs: ["intro-anchor"], promotedNodeRefs: [] };
  }

  const zeroPromotion = { zeroPromotionReason: "本组测试全部使用占位内容，不提升任何节点。" };

  describe("concepts.max(24)", () => {
    it("accepts exactly 24", () => {
      parseOk({
        ...baseDigest(),
        concepts: Array.from({ length: 24 }, (_, i) => conceptAt(i)),
        methods: [],
        mechanisms: [],
        conditions: [],
        limitations: [],
        ...zeroPromotion,
      });
    });

    it("rejects 25", () => {
      parseFails({
        ...baseDigest(),
        concepts: Array.from({ length: 25 }, (_, i) => conceptAt(i)),
        methods: [],
        mechanisms: [],
        conditions: [],
        limitations: [],
        ...zeroPromotion,
      });
    });
  });

  describe("methods.max(16)", () => {
    it("accepts exactly 16", () => {
      parseOk({
        ...baseDigest(),
        concepts: [],
        methods: Array.from({ length: 16 }, (_, i) => methodAt(i)),
        mechanisms: [],
        conditions: [],
        limitations: [],
        ...zeroPromotion,
      });
    });

    it("rejects 17", () => {
      parseFails({
        ...baseDigest(),
        concepts: [],
        methods: Array.from({ length: 17 }, (_, i) => methodAt(i)),
        mechanisms: [],
        conditions: [],
        limitations: [],
        ...zeroPromotion,
      });
    });
  });

  describe("mechanisms.max(16)", () => {
    it("accepts exactly 16", () => {
      parseOk({
        ...baseDigest(),
        concepts: [],
        methods: [],
        mechanisms: Array.from({ length: 16 }, (_, i) => mechanismAt(i)),
        conditions: [],
        limitations: [],
        ...zeroPromotion,
      });
    });

    it("rejects 17", () => {
      parseFails({
        ...baseDigest(),
        concepts: [],
        methods: [],
        mechanisms: Array.from({ length: 17 }, (_, i) => mechanismAt(i)),
        conditions: [],
        limitations: [],
        ...zeroPromotion,
      });
    });
  });

  describe("conditions.max(12)", () => {
    it("accepts exactly 12", () => {
      parseOk({
        ...baseDigest(),
        concepts: [],
        methods: [],
        mechanisms: [],
        conditions: Array.from({ length: 12 }, (_, i) => statementAt(i)),
        limitations: [],
        ...zeroPromotion,
      });
    });

    it("rejects 13", () => {
      parseFails({
        ...baseDigest(),
        concepts: [],
        methods: [],
        mechanisms: [],
        conditions: Array.from({ length: 13 }, (_, i) => statementAt(i)),
        limitations: [],
        ...zeroPromotion,
      });
    });
  });

  describe("top-level limitations.max(12)", () => {
    it("accepts exactly 12", () => {
      parseOk({
        ...baseDigest(),
        concepts: [],
        methods: [],
        mechanisms: [],
        conditions: [],
        limitations: Array.from({ length: 12 }, (_, i) => statementAt(i)),
        ...zeroPromotion,
      });
    });

    it("rejects 13", () => {
      parseFails({
        ...baseDigest(),
        concepts: [],
        methods: [],
        mechanisms: [],
        conditions: [],
        limitations: Array.from({ length: 13 }, (_, i) => statementAt(i)),
        ...zeroPromotion,
      });
    });
  });

  describe("combined top-level semantic-unit count (48)", () => {
    it("accepts exactly 48 across categories", () => {
      parseOk({
        ...baseDigest(),
        concepts: Array.from({ length: 24 }, (_, i) => conceptAt(i)),
        methods: Array.from({ length: 16 }, (_, i) => methodAt(i)),
        mechanisms: Array.from({ length: 8 }, (_, i) => mechanismAt(i)),
        conditions: [],
        limitations: [],
        ...zeroPromotion,
      });
    });

    it("rejects 49 across categories even though every per-category cap is respected", () => {
      parseFails({
        ...baseDigest(),
        concepts: Array.from({ length: 24 }, (_, i) => conceptAt(i)),
        methods: Array.from({ length: 16 }, (_, i) => methodAt(i)),
        mechanisms: Array.from({ length: 9 }, (_, i) => mechanismAt(i)),
        conditions: [],
        limitations: [],
        ...zeroPromotion,
      });
    });
  });

  describe("method.how — min(1).max(12)", () => {
    it("rejects an empty how array", () => {
      const digest = baseDigest();
      parseFails({ ...digest, methods: [{ ...digest.methods[0]!, how: [] }] });
    });

    it("accepts exactly 12 steps", () => {
      const digest = baseDigest();
      parseOk({ ...digest, methods: [{ ...digest.methods[0]!, how: Array.from({ length: 12 }, (_, i) => `步骤${i}`) }] });
    });

    it("rejects 13 steps", () => {
      const digest = baseDigest();
      parseFails({ ...digest, methods: [{ ...digest.methods[0]!, how: Array.from({ length: 13 }, (_, i) => `步骤${i}`) }] });
    });
  });

  describe("method.limitations.max(8)", () => {
    function limitationAt(index: number) {
      return { key: `method-limit-${index}`, text: "占位限制。", sourceRefs: ["intro-anchor"], promotedNodeRefs: [] };
    }

    it("accepts exactly 8", () => {
      const digest = baseDigest();
      parseOk({ ...digest, methods: [{ ...digest.methods[0]!, limitations: Array.from({ length: 8 }, (_, i) => limitationAt(i)) }] });
    });

    it("rejects 9", () => {
      const digest = baseDigest();
      parseFails({ ...digest, methods: [{ ...digest.methods[0]!, limitations: Array.from({ length: 9 }, (_, i) => limitationAt(i)) }] });
    });
  });

  describe("per-field grapheme limits", () => {
    it("summary.text accepts 1200 and rejects 1201", () => {
      const digest = baseDigest();
      parseOk({ ...digest, summary: { ...digest.summary, text: chars(1200) } });
      parseFails({ ...digest, summary: { ...digest.summary, text: chars(1201) } });
    });

    it("concept.term accepts 160 and rejects 161", () => {
      const digest = baseDigest();
      parseOk({ ...digest, concepts: [{ ...digest.concepts[0]!, term: chars(160) }] });
      parseFails({ ...digest, concepts: [{ ...digest.concepts[0]!, term: chars(161) }] });
    });

    it("concept.definition accepts 800 and rejects 801", () => {
      const digest = baseDigest();
      parseOk({ ...digest, concepts: [{ ...digest.concepts[0]!, definition: chars(800) }] });
      parseFails({ ...digest, concepts: [{ ...digest.concepts[0]!, definition: chars(801) }] });
    });

    it("method.whenToUse accepts 800 and rejects 801", () => {
      const digest = baseDigest();
      parseOk({ ...digest, methods: [{ ...digest.methods[0]!, whenToUse: chars(800) }] });
      parseFails({ ...digest, methods: [{ ...digest.methods[0]!, whenToUse: chars(801) }] });
    });

    it("method.whyItWorks accepts 800 and rejects 801", () => {
      const digest = baseDigest();
      parseOk({ ...digest, methods: [{ ...digest.methods[0]!, whyItWorks: chars(800) }] });
      parseFails({ ...digest, methods: [{ ...digest.methods[0]!, whyItWorks: chars(801) }] });
    });

    it("method.how item accepts 500 and rejects 501", () => {
      const digest = baseDigest();
      parseOk({ ...digest, methods: [{ ...digest.methods[0]!, how: [chars(500)] }] });
      parseFails({ ...digest, methods: [{ ...digest.methods[0]!, how: [chars(501)] }] });
    });

    it("mechanism.title accepts 160 and rejects 161", () => {
      const digest = baseDigest();
      parseOk({ ...digest, mechanisms: [{ ...digest.mechanisms[0]!, title: chars(160) }] });
      parseFails({ ...digest, mechanisms: [{ ...digest.mechanisms[0]!, title: chars(161) }] });
    });

    it("mechanism.explanation accepts 800 and rejects 801", () => {
      const digest = baseDigest();
      parseOk({ ...digest, mechanisms: [{ ...digest.mechanisms[0]!, explanation: chars(800) }] });
      parseFails({ ...digest, mechanisms: [{ ...digest.mechanisms[0]!, explanation: chars(801) }] });
    });

    it("condition/limitation text accepts 500 and rejects 501", () => {
      const digest = baseDigest();
      parseOk({ ...digest, conditions: [{ ...digest.conditions[0]!, text: chars(500) }] });
      parseFails({ ...digest, conditions: [{ ...digest.conditions[0]!, text: chars(501) }] });
      parseOk({ ...digest, limitations: [{ ...digest.limitations[0]!, text: chars(500) }] });
      parseFails({ ...digest, limitations: [{ ...digest.limitations[0]!, text: chars(501) }] });
    });

    it("method-nested limitation text accepts 500 and rejects 501", () => {
      const digest = baseDigest();
      parseOk({ ...digest, methods: [{ ...digest.methods[0]!, limitations: [{ ...digest.methods[0]!.limitations[0]!, text: chars(500) }] }] });
      parseFails({ ...digest, methods: [{ ...digest.methods[0]!, limitations: [{ ...digest.methods[0]!.limitations[0]!, text: chars(501) }] }] });
    });

    it("zeroPromotionReason accepts 500 and rejects 501", () => {
      const digest = baseDigest();
      const unpromoted = {
        ...digest,
        concepts: [{ ...digest.concepts[0]!, promotedNodeRefs: [] }],
        methods: [{ ...digest.methods[0]!, promotedNodeRefs: [] }],
      };
      parseOk({ ...unpromoted, zeroPromotionReason: chars(500) });
      parseFails({ ...unpromoted, zeroPromotionReason: chars(501) });
    });
  });

  describe("total generated-prose budget (12,000 graphemes)", () => {
    /**
     * Distributes `target` graphemes across summary.text and N filler concepts'
     * term/definition fields, each kept within its own per-field cap. The helper
     * self-verifies its own output against the schema's exact field list before
     * the caller asserts pass/fail, so an arithmetic mistake here fails loudly
     * instead of silently testing the wrong boundary.
     */
    function digestWithProseTotal(target: number): ChapterDigestCuration {
      const summaryLen = Math.min(1200, target);
      let remaining = target - summaryLen;
      const concepts: ChapterDigestCuration["concepts"] = [];
      let index = 0;
      while (remaining > 0) {
        const termLen = 1;
        const defLen = Math.min(800, remaining - termLen);
        concepts.push({
          key: `budget-concept-${index}`,
          term: chars(termLen),
          definition: chars(Math.max(1, defLen)),
          sourceRefs: ["intro-anchor"],
          // Promoted on every filler concept so the digest never needs zeroPromotionReason —
          // that field also counts toward generated prose and would throw off `target`.
          promotedNodeRefs: ["budget-node"],
        });
        remaining -= termLen + Math.max(1, defLen);
        index += 1;
        if (index > 24) throw new Error(`digestWithProseTotal(${target}) needs more than 24 filler concepts`);
      }

      const digest: ChapterDigestCuration = {
        schemaVersion: 1,
        bookKey: "advantage",
        chapterKey: "ch01",
        summary: { text: chars(summaryLen), sourceRefs: ["intro-anchor"] },
        concepts,
        methods: [],
        mechanisms: [],
        conditions: [],
        limitations: [],
      };

      const actualTotal =
        countGraphemes(digest.summary.text) +
        digest.concepts.reduce((sum, item) => sum + countGraphemes(item.term) + countGraphemes(item.definition), 0);
      expect(actualTotal).toBe(target);
      return digest;
    }

    it("accepts exactly 12,000 graphemes", () => {
      parseOk(digestWithProseTotal(12_000));
    });

    it("rejects 12,001 graphemes even though every individual field is within its own limit", () => {
      parseFails(digestWithProseTotal(12_001));
    });
  });
});

describe("chapterDigestRuntimeSchema", () => {
  function baseRuntime() {
    return {
      schemaVersion: 1,
      bookKey: "advantage",
      chapterKey: "ch01",
      summary: { text: "本章摘要。", sourceKeys: ["advantage/intro-anchor"] },
      concepts: [
        {
          key: "anchoring",
          term: "锚定效应",
          definition: "第一个报价会显著影响后续谈判范围。",
          sourceKeys: ["advantage/intro-anchor"],
          promotedNodeIds: ["kn_aaaaaa"],
        },
      ],
      methods: [],
      mechanisms: [],
      conditions: [],
      limitations: [],
    };
  }

  it("accepts a fully resolved runtime Digest", () => {
    expect(chapterDigestRuntimeSchema.safeParse(baseRuntime()).success).toBe(true);
  });

  it("rejects authoring-shape sourceRefs/promotedNodeRefs in place of resolved sourceKeys/promotedNodeIds", () => {
    const runtime = baseRuntime();
    const authoringShaped = {
      ...runtime,
      concepts: [
        {
          key: "anchoring",
          term: "锚定效应",
          definition: "第一个报价会显著影响后续谈判范围。",
          sourceRefs: ["intro-anchor"],
          promotedNodeRefs: ["anchoring-node"],
        },
      ],
    };
    expect(chapterDigestRuntimeSchema.safeParse(authoringShaped).success).toBe(false);
  });

  it("rejects a summary carrying authoring sourceRefs instead of resolved sourceKeys", () => {
    const runtime = baseRuntime();
    const bad = { ...runtime, summary: { text: runtime.summary.text, sourceRefs: ["intro-anchor"] } };
    expect(chapterDigestRuntimeSchema.safeParse(bad).success).toBe(false);
  });
});
