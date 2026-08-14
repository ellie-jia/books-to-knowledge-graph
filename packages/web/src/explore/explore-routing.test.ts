import { describe, expect, it } from "vitest";
import type { Collection } from "@bkg/schema/src/runtime.js";
import {
  exploreHref,
  graphAliasTarget,
  isKnowledgePanoramaPreset,
  singleBookRedirectTarget,
} from "./explore-routing.js";

function collection(overrides: Partial<Collection> = {}): Collection {
  return {
    id: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
    name: "谈判策略",
    description: "d",
    slug: "negotiation-strategy",
    routeKey: "negotiation-strategy--a13f2c",
    contentLocale: "zh-CN",
    skillName: "negotiation-strategy",
    skillBrowsePath: "dist/skills/negotiation-strategy--a13f2c",
    bookKeys: ["advantage", "harvard"],
    defaultCanvasPresetKey: "decision-authority",
    sourceMaintenanceStatus: null,
    schemaVersion: 1,
    ...overrides,
  };
}

describe("singleBookRedirectTarget", () => {
  it("returns null for a multi-book collection", () => {
    expect(singleBookRedirectTarget(collection())).toBeNull();
  });

  it("targets the lone book's graph view for a single-book collection", () => {
    expect(singleBookRedirectTarget(collection({ bookKeys: ["advantage"] }))).toBe(
      "/collections/negotiation-strategy--a13f2c/books/advantage?view=graph",
    );
  });

  it("encodes routeKey and bookKey segments", () => {
    expect(
      singleBookRedirectTarget(
        collection({ routeKey: "a b--a13f2c", bookKeys: ["book one"] }),
      ),
    ).toBe("/collections/a%20b--a13f2c/books/book%20one?view=graph");
  });
});

describe("graphAliasTarget", () => {
  it("always points at the full-graph preset, regardless of defaultCanvasPresetKey", () => {
    expect(graphAliasTarget("negotiation-strategy--a13f2c")).toBe(
      "/collections/negotiation-strategy--a13f2c/explore/knowledge-canvas?preset=full-graph",
    );
  });

  it("encodes the routeKey segment", () => {
    expect(graphAliasTarget("a b--a13f2c")).toBe(
      "/collections/a%20b--a13f2c/explore/knowledge-canvas?preset=full-graph",
    );
  });
});

describe("isKnowledgePanoramaPreset", () => {
  it("recognizes the canonical full-graph preset", () => {
    expect(isKnowledgePanoramaPreset("full-graph")).toBe(true);
  });

  it.each([null, "decision-authority", "full-graph-copy"]) (
    "rejects %s as a non-canonical panorama preset",
    (presetKey) => {
      expect(isKnowledgePanoramaPreset(presetKey)).toBe(false);
    },
  );
});

describe("exploreHref", () => {
  it("builds the shared knowledge-canvas URL for a canvas target", () => {
    expect(exploreHref("negotiation-strategy--a13f2c", { type: "canvas", viewKey: "knowledge-canvas", presetKey: "decision-authority" })).toBe(
      "/collections/negotiation-strategy--a13f2c/explore/knowledge-canvas?preset=decision-authority",
    );
  });

  it("builds the chain's own viewKey URL for a method-chain target", () => {
    expect(exploreHref("negotiation-strategy--a13f2c", { type: "method-chain", viewKey: "opening-moves", presetKey: null })).toBe(
      "/collections/negotiation-strategy--a13f2c/explore/opening-moves",
    );
  });

  it("keeps route and view segments encoded for every relationship consumer", () => {
    expect(exploreHref("a b--a13f2c", { type: "method-chain", viewKey: "topic path", presetKey: null })).toBe(
      "/collections/a%20b--a13f2c/explore/topic%20path",
    );
  });
});
