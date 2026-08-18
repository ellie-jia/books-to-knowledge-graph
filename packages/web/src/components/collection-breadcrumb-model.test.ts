import { describe, expect, it } from "vitest";
import {
  buildCollectionBreadcrumbItems,
  resolveExploreShellState,
} from "./collection-breadcrumb-model.js";

const workspace = {
  routeKey: "negotiation-strategy--a13f2c",
  singleBookKey: null,
  isMultiBook: true,
};

const ROOT = { label: "书单", to: "/collections" };
const BASE = `/collections/${workspace.routeKey}`;

function build(overrides: Record<string, unknown>) {
  return buildCollectionBreadcrumbItems({
    ...workspace,
    bookTitle: null,
    exploreDetailTitle: null,
    collectionName: "谈判策略",
    collectionListLabel: "书单",
    bookFallbackLabel: "单书知识地图",
    ...overrides,
  } as Parameters<typeof buildCollectionBreadcrumbItems>[0]);
}

/**
 * 每一级都是「地点」。区段（概览／探索／知识技能／来源）由顶栏 tab 的 aria-current
 * 表达，面包屑不再重复——两处都标当前位置会互相打架。
 */
describe("buildCollectionBreadcrumbItems", () => {
  it("marks the collection as current on its overview", () => {
    expect(build({ pathname: BASE })).toEqual([ROOT, { label: "谈判策略", to: null }]);
  });

  it.each(["/skill", "/sources", "/explore"])(
    "keeps the collection linkable on the top-level page %s — the tab says which section",
    (suffix) => {
      expect(build({ pathname: `${BASE}${suffix}` })).toEqual([ROOT, { label: "谈判策略", to: BASE }]);
    },
  );

  it("names the book, not the page, on a multi-book Book Map", () => {
    expect(build({ pathname: `${BASE}/books/advantage`, bookTitle: "优势谈判" })).toEqual([
      ROOT,
      { label: "谈判策略", to: BASE },
      { label: "优势谈判", to: null },
    ]);
  });

  it("falls back to a generic book label when the title is missing", () => {
    expect(build({ pathname: `${BASE}/books/advantage` })).toEqual([
      ROOT,
      { label: "谈判策略", to: BASE },
      { label: "单书知识地图", to: null },
    ]);
  });

  it("names the authored view on a guided detail", () => {
    expect(build({
      pathname: `${BASE}/explore/knowledge-canvas`,
      exploreDetailTitle: "如何让停滞的谈判重新推进？",
    })).toEqual([
      ROOT,
      { label: "谈判策略", to: BASE },
      { label: "如何让停滞的谈判重新推进？", to: null },
    ]);
  });

  it("does not add a level for the single-book canonical Book Map", () => {
    // 那一页本身就是这个 Collection 的位置，再分一级等于把同一个地方说两遍。
    expect(buildCollectionBreadcrumbItems({
      routeKey: "single-book--f00009",
      singleBookKey: "advantage",
      isMultiBook: false,
      pathname: "/collections/single-book--f00009/books/advantage",
      bookTitle: "优势谈判",
      exploreDetailTitle: null,
      collectionName: "土壤生态",
      collectionListLabel: "书单",
      bookFallbackLabel: "单书知识地图",
    })).toEqual([
      { label: "书单", to: "/collections" },
      { label: "土壤生态", to: null },
    ]);
  });

  it("treats the removed connections path as a plain top-level page", () => {
    expect(build({ pathname: `${BASE}/connections` })).toEqual([ROOT, { label: "谈判策略", to: BASE }]);
  });
});

describe("resolveExploreShellState", () => {
  const data = {
    kind: "dataset" as const,
    collection: { defaultCanvasPresetKey: "decision-authority" },
    knowledgePresentation: {
      presets: [
        { key: "full-graph", title: "知识全景" },
        { key: "decision-authority", title: "决策权专题" },
        { key: "restart-stalled-negotiation", title: "如何让停滞的谈判重新推进？" },
      ],
    },
    viewIndex: {
      entries: [
        { type: "canvas", presetKey: "full-graph" },
        { type: "canvas", presetKey: "decision-authority" },
        { type: "canvas", presetKey: "restart-stalled-negotiation" },
      ],
    },
    chain: null,
  };

  it("treats canonical full-graph as the Explore top level even when the collection default differs", () => {
    expect(resolveExploreShellState(data, "knowledge-canvas", "?preset=full-graph"))
      .toEqual({ isNested: true, detailTitle: null });
  });

  it.each(["", "?preset=decision-authority", "?preset=missing"])(
    "resolves %s to the guided default before URL normalization",
    (search) => {
      expect(resolveExploreShellState(data, "knowledge-canvas", search))
        .toEqual({ isNested: true, detailTitle: "决策权专题" });
    },
  );

  it("does not treat a presentation-only key as valid when ViewIndex rejects it", () => {
    const presentationOnly = {
      ...data,
      knowledgePresentation: {
        presets: [...data.knowledgePresentation.presets, { key: "stale", title: "陈旧视图" }],
      },
    };
    expect(resolveExploreShellState(presentationOnly, "knowledge-canvas", "?preset=stale"))
      .toEqual({ isNested: true, detailTitle: "决策权专题" });
  });

  it("returns the authored title for another non-panorama Canvas preset", () => {
    expect(resolveExploreShellState(data, "knowledge-canvas", "?preset=restart-stalled-negotiation"))
      .toEqual({ isNested: true, detailTitle: "如何让停滞的谈判重新推进？" });
  });

  it("returns the MethodChain title", () => {
    expect(resolveExploreShellState(
      { ...data, chain: { title: "从困境诊断到双方体面收场" } },
      "stalemate-to-audience",
      "",
    )).toEqual({ isNested: true, detailTitle: "从困境诊断到双方体面收场" });
  });

  it("does not invent detail state for redirects", () => {
    expect(resolveExploreShellState({ kind: "redirect", targetPath: "/graph" }, "knowledge-canvas", ""))
      .toEqual({ isNested: false, detailTitle: null });
  });
});
