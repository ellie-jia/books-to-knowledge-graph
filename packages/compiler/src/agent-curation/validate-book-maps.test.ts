import { describe, expect, it } from "vitest";
import { bookMapSchema, type BookMap, type PromotionAssessment } from "@bkg/schema";
import { computeBookMapRetrievalQuality } from "./book-map-retrieval-quality.js";
import { loadShippedBookMap } from "./incident-fixture.js";
import {
  HARD_RISK_RULE,
  assertBookMapRetrievalQuality,
  validateBookMapAssessments,
} from "./validate-book-maps.js";

const SHA = `sha256:${"f".repeat(64)}`;

const selectedAssessment: PromotionAssessment = {
  schemaVersion: 1,
  candidateRef: "alpha/ch01/core",
  decision: "create_node",
  eligiblePromotion: { kind: "create_node" },
  targetNodeRef: null,
  proposedNodeRef: "alpha/core",
  proposedNodeContentHash: SHA,
  evidenceSourceRefs: ["alpha/source"],
  comparedNodeRefs: [],
  supportingCandidateRefs: [],
  convergenceCandidateRefs: ["alpha/ch01/core"],
  valueSignals: {
    standalone: true,
    actionableOrExplanatory: true,
    reusableAcrossContexts: true,
    supportedAcrossChapters: true,
    supportedAcrossBooks: false,
  },
  reasonCode: "new_reusable_knowledge",
  rationale: "可复用。",
};

function keptAssessment(candidateRef: string): PromotionAssessment {
  return {
    ...selectedAssessment,
    candidateRef,
    decision: "keep_in_digest",
    eligiblePromotion: null,
    targetNodeRef: null,
    proposedNodeRef: null,
    proposedNodeContentHash: null,
    evidenceSourceRefs: [],
    convergenceCandidateRefs: [],
    valueSignals: {
      standalone: false,
      actionableOrExplanatory: false,
      reusableAcrossContexts: false,
      supportedAcrossChapters: false,
      supportedAcrossBooks: false,
    },
    reasonCode: "chapter_specific_detail",
    rationale: "只保留在逐章内容中。",
  };
}

function buildItem(
  index: number,
  overrides: Partial<BookMap["items"][number]> = {},
): BookMap["items"][number] {
  const key = overrides.key ?? `n${index}`;
  return {
    key,
    type: "method",
    title: `方法 ${index}`,
    summary: `围绕议题${index}给出独立的判断依据，并说明适用条件与失败信号。`,
    sourceRefs: overrides.sourceRefs ?? [`src-${key}`],
    provenance: "author_explicit",
    titleSource: "author_term",
    ...overrides,
  };
}

function buildThemeSummary(title: string): string {
  return `主题${title}把一组紧密相关的行动方法放在同一个检索视角下，帮助读者沿着同一问题空间定位答案。它强调这些节点之间的共同边界与差异，而不是用宽泛标签淹没各自的用途。`;
}

function buildBookMap(input: {
  readonly book?: string;
  readonly shortTitle?: string;
  readonly focusSummary?: string;
  readonly items: readonly BookMap["items"][number][];
  readonly themeItemRefs: readonly (readonly string[])[];
}): BookMap {
  const items = [...input.items];
  const itemByKey = new Map(items.map((item) => [item.key, item]));
  const sourceRefs = [...new Set(items.flatMap((item) => item.sourceRefs))];
  return bookMapSchema.parse({
    book: input.book ?? "fixture-book",
    short_title: input.shortTitle ?? "Fixture Book",
    focus_summary: input.focusSummary ?? "这本书聚焦一组可检索、可复用的行动知识。",
    sources: Object.fromEntries(sourceRefs.map((sourceRef, index) => [
      sourceRef,
      {
        chapterHint: `第${index + 1}章`,
        rangeHint: `段落${index + 1}`,
        quoteHint: `证据片段${index + 1}`,
      },
    ])),
    themes: input.themeItemRefs.map((itemRefs, index) => {
      const themeSourceRefs = [...new Set(itemRefs.flatMap((itemRef) => itemByKey.get(itemRef)?.sourceRefs ?? []))];
      return {
        key: `t${index}`,
        title: `主题 ${index + 1}`,
        summary: buildThemeSummary(String(index + 1)),
        sourceRefs: themeSourceRefs,
        itemRefs,
      };
    }),
    items,
    relations: [],
    retiredKeys: { items: [], relations: [], sources: [] },
  });
}

describe("assertBookMapRetrievalQuality", () => {
  it("exports the hard risk rule constant", () => {
    expect(HARD_RISK_RULE).toBe("overbroad_theme AND (repeated_node_cluster OR repeated_boilerplate)");
  });

  it("blocks the 2026-08-17 incident fixture and mentions both halves of the rule", () => {
    const shipped = loadShippedBookMap();
    expect(() => assertBookMapRetrievalQuality(new Map([[shipped.book, shipped]]))).toThrowError(
      new RegExp(`${HARD_RISK_RULE}|overbroad_theme.*repeated_node_cluster|overbroad_theme.*repeated_boilerplate`),
    );
  });

  it("does not block a real title_only_restatement soft signal", () => {
    const map = buildBookMap({
      items: [
        buildItem(0, { title: "开场锚定报价", summary: "开 场，锚 定 报 价。开场、锚定、报价的做法。" }),
        buildItem(1, { title: "让步节奏", summary: "说明何时先收窄范围，再用小步让步换取对方的实质回应。" }),
        buildItem(2, { title: "提问框架", summary: "整理澄清问题的顺序，避免在信息不足时过早承诺。" }),
        buildItem(3, { title: "复盘记录", summary: "定义会后记录结构，让下一轮准备能直接复用关键观察。" }),
      ],
      themeItemRefs: [["n0", "n1"], ["n2", "n3"]],
    });
    const facts = computeBookMapRetrievalQuality(map);
    expect(facts.lowDistinctivenessSummaryItems.find((item) => item.itemRef === "n0")?.signalCodes).toContain("title_only_restatement");
    expect(() => assertBookMapRetrievalQuality(new Map([[map.book, map]]))).not.toThrow();
  });

  it("does not block a focused distinct monograph with only the overbroad soft fact", () => {
    const map = buildBookMap({
      items: [
        buildItem(0, { title: "土壤团粒结构", summary: "描述团粒如何形成孔隙，并说明它对持水与通气的影响机制。" }),
        buildItem(1, { title: "菌根共生", summary: "说明菌丝如何扩展根系吸收面，以及交换碳与磷的条件与边界。" }),
        buildItem(2, { title: "覆盖作物节奏", summary: "解释何时播种覆盖作物，以及它如何压低裸地蒸发与杂草竞争。" }),
        buildItem(3, { title: "堆肥成熟度", summary: "区分未熟与成熟堆肥的气味、温度与施用时机，避免烧根风险。" }),
        buildItem(4, { title: "微地形集水", summary: "说明浅沟与缓坡如何改变雨水路径，并提升干季可用水分。" }),
        buildItem(5, { title: "轮作顺序", summary: "定义豆科、叶菜与根茎类的轮作逻辑，减少病虫累积与养分透支。" }),
        buildItem(6, { title: "生物多样性边带", summary: "解释边带植物如何吸引天敌，并在主作物周围建立缓冲带。" }),
        buildItem(7, { title: "观察日志", summary: "给出记录温度、湿度与虫害波动的方法，让下一轮调整有可追踪依据。" }),
      ],
      themeItemRefs: [["n0", "n1", "n2", "n3", "n4", "n5", "n6", "n7"]],
    });
    const facts = computeBookMapRetrievalQuality(map);
    expect(facts.itemCount).toBe(8);
    expect(facts.largestThemeNodeRatio).toBe(1);
    expect(facts.repeatedNodeClusters).toHaveLength(0);
    expect(facts.lowDistinctivenessSummaryItems.find((item) => item.signalCodes.includes("repeated_boilerplate"))).toBeUndefined();
    expect(() => assertBookMapRetrievalQuality(new Map([[map.book, map]]))).not.toThrow();
  });

  it("does not block a small map even when placeholder nodes repeat", () => {
    const items = Array.from({ length: 7 }, (_, index) => buildItem(index, {
      title: `谈判第${index + 1}章核心概念`,
      summary: "这是一段完全重复的占位摘要，用来复现相同节点集群与样板文本。",
    }));
    const map = buildBookMap({
      items,
      themeItemRefs: [items.map((item) => item.key)],
    });
    const facts = computeBookMapRetrievalQuality(map);
    expect(facts.itemCount).toBe(7);
    expect(facts.repeatedNodeClusters).toHaveLength(1);
    expect(facts.lowDistinctivenessSummaryItems.find((item) => item.signalCodes.includes("repeated_boilerplate"))).toBeDefined();
    expect(() => assertBookMapRetrievalQuality(new Map([[map.book, map]]))).not.toThrow();
  });

  it("does not block a boilerplate-only soft signal without an overbroad theme", () => {
    const repeatedSummary = "围绕同一套路给出准备、执行、复盘与修正步骤，但没有提供足够区分度。";
    const items = Array.from({ length: 10 }, (_, index) => buildItem(index, {
      title: `独立节点标题${index}`,
      summary: repeatedSummary,
    }));
    const map = buildBookMap({
      items,
      themeItemRefs: [
        ["n0", "n1"],
        ["n2", "n3"],
        ["n4", "n5"],
        ["n6", "n7"],
        ["n8", "n9"],
      ],
    });
    const facts = computeBookMapRetrievalQuality(map);
    expect(facts.largestThemeNodeRatio).toBe(0.2);
    expect(facts.repeatedNodeClusters).toHaveLength(0);
    expect(facts.lowDistinctivenessSummaryItems.find((item) => item.signalCodes.includes("repeated_boilerplate"))).toBeDefined();
    expect(() => assertBookMapRetrievalQuality(new Map([[map.book, map]]))).not.toThrow();
  });
});

describe("validateBookMapAssessments", () => {
  it("requires exact one-to-one Digest coverage", () => {
    expect(validateBookMapAssessments({
      profile: "quick",
      bookKeys: ["alpha"],
      digestCandidateRefs: [selectedAssessment.candidateRef],
      coreCandidateRefs: [selectedAssessment.candidateRef],
      assessments: [selectedAssessment],
    }).selected).toHaveLength(1);
    expect(() => validateBookMapAssessments({
      profile: "quick",
      bookKeys: ["alpha"],
      digestCandidateRefs: [selectedAssessment.candidateRef, "alpha/ch02/other"],
      coreCandidateRefs: [selectedAssessment.candidateRef],
      assessments: [selectedAssessment],
    })).toThrow(/恰好/);
  });

  it("rejects an asymmetric or forged convergence group", () => {
    const member = {
      ...selectedAssessment,
      candidateRef: "alpha/ch02/other",
      proposedNodeRef: "alpha/other",
      convergenceCandidateRefs: ["alpha/ch02/other"],
    };
    const asymmetric = {
      ...selectedAssessment,
      convergenceCandidateRefs: [selectedAssessment.candidateRef, member.candidateRef],
    };
    expect(() => validateBookMapAssessments({
      profile: "quick",
      bookKeys: ["alpha"],
      digestCandidateRefs: [selectedAssessment.candidateRef, member.candidateRef],
      coreCandidateRefs: [selectedAssessment.candidateRef, member.candidateRef],
      assessments: [asymmetric, member],
    })).toThrow(/对称/);
    expect(() => validateBookMapAssessments({
      profile: "quick",
      bookKeys: ["alpha"],
      digestCandidateRefs: [selectedAssessment.candidateRef],
      coreCandidateRefs: [selectedAssessment.candidateRef],
      assessments: [{
        ...selectedAssessment,
        convergenceCandidateRefs: [selectedAssessment.candidateRef, "alpha/forged"],
      }],
    })).toThrow(/未评估/);
  });

  it("requires every core unit to be selected or explicitly covered by one selected node", () => {
    const detail = keptAssessment("alpha/ch01/method");
    expect(() => validateBookMapAssessments({
      profile: "quick",
      bookKeys: ["alpha"],
      digestCandidateRefs: [selectedAssessment.candidateRef, detail.candidateRef],
      coreCandidateRefs: [selectedAssessment.candidateRef, detail.candidateRef],
      assessments: [selectedAssessment, detail],
    })).toThrow(/核心语义单元/);

    expect(validateBookMapAssessments({
      profile: "quick",
      bookKeys: ["alpha"],
      digestCandidateRefs: [selectedAssessment.candidateRef, detail.candidateRef],
      coreCandidateRefs: [selectedAssessment.candidateRef, detail.candidateRef],
      assessments: [{
        ...selectedAssessment,
        supportingCandidateRefs: [detail.candidateRef],
      }, detail],
    }).coveredBySelectedNode.get(detail.candidateRef)).toBe(selectedAssessment.candidateRef);
  });

  it("rejects forged, selected, or ambiguously owned supporting candidates", () => {
    const detail = keptAssessment("alpha/ch01/method");
    const otherSelected = {
      ...selectedAssessment,
      candidateRef: "alpha/ch02/core",
      proposedNodeRef: "alpha/other",
      convergenceCandidateRefs: ["alpha/ch02/core"],
    };
    const base = {
      profile: "quick" as const,
      bookKeys: ["alpha"],
      digestCandidateRefs: [selectedAssessment.candidateRef, detail.candidateRef],
      coreCandidateRefs: [selectedAssessment.candidateRef, detail.candidateRef],
    };
    expect(() => validateBookMapAssessments({
      ...base,
      assessments: [{ ...selectedAssessment, supportingCandidateRefs: ["alpha/forged"] }, detail],
    })).toThrow(/未评估/);
    expect(() => validateBookMapAssessments({
      ...base,
      assessments: [{
        ...selectedAssessment,
        supportingCandidateRefs: [detail.candidateRef],
      }, {
        ...detail,
        decision: "create_node",
        eligiblePromotion: { kind: "create_node" },
        proposedNodeRef: "alpha/detail",
        proposedNodeContentHash: SHA,
        evidenceSourceRefs: ["alpha/source"],
        convergenceCandidateRefs: [detail.candidateRef],
        valueSignals: selectedAssessment.valueSignals,
        reasonCode: "new_reusable_knowledge",
      }],
    })).toThrow(/已选/);
    expect(() => validateBookMapAssessments({
      profile: "quick",
      bookKeys: ["alpha"],
      digestCandidateRefs: [...base.digestCandidateRefs, otherSelected.candidateRef],
      coreCandidateRefs: base.coreCandidateRefs,
      assessments: [{
        ...selectedAssessment,
        supportingCandidateRefs: [detail.candidateRef],
      }, detail, {
        ...otherSelected,
        supportingCandidateRefs: [detail.candidateRef],
      }],
    })).toThrow(/多个节点/);
  });
});
