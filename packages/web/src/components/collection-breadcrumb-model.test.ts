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

describe("buildCollectionBreadcrumbItems", () => {
  it.each(["", "/skill", "/sources"])(
    "omits the trail on the top-level suffix %s",
    (suffix) => {
      expect(buildCollectionBreadcrumbItems({
        ...workspace,
        pathname: `/collections/${workspace.routeKey}${suffix}`,
        bookTitle: null,
        exploreDetailTitle: null,
        overviewLabel: "概览",
        exploreLabel: "探索",
        bookFallbackLabel: "单书知识地图",
      })).toEqual([]);
    },
  );

  it("does not treat the removed connections path as a workspace breadcrumb", () => {
    expect(buildCollectionBreadcrumbItems({
      ...workspace,
      pathname: `/collections/${workspace.routeKey}/connections`,
      bookTitle: null,
      exploreDetailTitle: null,
      overviewLabel: "概览",
      exploreLabel: "探索",
      bookFallbackLabel: "单书知识地图",
    })).toEqual([]);
  });

  it("returns Overview and the curated short book title for a multi-book Book Map", () => {
    expect(buildCollectionBreadcrumbItems({
      ...workspace,
      pathname: `/collections/${workspace.routeKey}/books/advantage`,
      bookTitle: "优势谈判",
      exploreDetailTitle: null,
      overviewLabel: "概览",
      exploreLabel: "探索",
      bookFallbackLabel: "单书知识地图",
    })).toEqual([
      { label: "概览", to: `/collections/${workspace.routeKey}` },
      { label: "优势谈判", to: null },
    ]);
  });

  it("returns Explore and the authored view title for a guided detail", () => {
    expect(buildCollectionBreadcrumbItems({
      ...workspace,
      pathname: `/collections/${workspace.routeKey}/explore/knowledge-canvas`,
      bookTitle: null,
      exploreDetailTitle: "如何让停滞的谈判重新推进？",
      overviewLabel: "概览",
      exploreLabel: "探索",
      bookFallbackLabel: "单书知识地图",
    })).toEqual([
      { label: "探索", to: `/collections/${workspace.routeKey}/explore` },
      { label: "如何让停滞的谈判重新推进？", to: null },
    ]);
  });

  it("omits a breadcrumb for the single-book canonical Book Map", () => {
    expect(buildCollectionBreadcrumbItems({
      routeKey: "single-book--f00009",
      singleBookKey: "advantage",
      isMultiBook: false,
      pathname: "/collections/single-book--f00009/books/advantage",
      bookTitle: "优势谈判",
      exploreDetailTitle: null,
      overviewLabel: "概览",
      exploreLabel: "探索",
      bookFallbackLabel: "单书知识地图",
    })).toEqual([]);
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
