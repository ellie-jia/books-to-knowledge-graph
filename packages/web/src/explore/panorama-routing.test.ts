// @vitest-environment node
import type { BookRuntime, KnowledgeEdge, KnowledgeNode, ViewIndex } from "@bkg/schema";
import { describe, expect, it } from "vitest";
import { buildPanoramaRelationUrl, parsePanoramaRouteSearch, resolvePanoramaRoute } from "./panorama-routing.js";

const book = (key: string, displayIndex: number): BookRuntime => ({
  key,
  displayIndex,
  themes: [{ key: `theme-${key}`, title: key, summary: key, nodeIds: [`n_${key}`] }],
} as BookRuntime);
const node = (id: string, bookKey: string): KnowledgeNode => ({ id, bookKey } as KnowledgeNode);
const fullGraphEntry = (bookKeys: readonly string[], nodeIds: readonly string[]): ViewIndex["entries"][number] => ({
  viewKey: "knowledge-canvas",
  presetKey: "full-graph",
  type: "canvas",
  kind: "full-graph",
  title: "Full graph",
  priority: 0,
  requiredForRelease: true,
  quickAccess: true,
  conclusion: null,
  reason: "All books",
  bookKeys: [...bookKeys],
  nodeIds: [...nodeIds],
  nodeCount: nodeIds.length,
  relationTypes: [],
} as ViewIndex["entries"][number]);

describe("buildPanoramaRelationUrl", () => {
  it("orders repeated book parameters by displayIndex then bookKey while preserving edge direction", () => {
    const edge: KnowledgeEdge = {
      id: "e_reverse",
      from: "n_beta",
      to: "n_alpha",
      type: "contradicts",
      explanation: "Beta contradicts Alpha.",
      evidenceSourceKeys: ["s_beta", "s_alpha"],
      provenance: "agent_curated",
      crossBook: true,
    };
    expect(buildPanoramaRelationUrl({
      routeKey: "fixture--f00001",
      edge,
      nodes: [node("n_alpha", "alpha"), node("n_beta", "beta")],
      books: [book("beta", 2), book("alpha", 1)],
      fullGraphEntry: fullGraphEntry(["alpha", "beta"], ["n_alpha", "n_beta"]),
    })).toBe(
      "/collections/fixture--f00001/explore/knowledge-canvas?preset=full-graph&book=alpha&book=beta&relation=e_reverse",
    );
  });

  it("rejects edges whose endpoints cannot be mapped to distinct roster books", () => {
    const edge = {
      id: "e_missing",
      from: "n_missing",
      to: "n_alpha",
      type: "supports",
      explanation: "x",
      evidenceSourceKeys: ["s_alpha"],
      provenance: "agent_curated",
      crossBook: true,
    } as KnowledgeEdge;
    expect(() => buildPanoramaRelationUrl({
      routeKey: "fixture--f00001",
      edge,
      nodes: [node("n_alpha", "alpha")],
      books: [book("alpha", 1)],
      fullGraphEntry: fullGraphEntry(["alpha"], ["n_alpha"]),
    })).toThrow();
  });

  it("parses and resolves repeated book/relation parameters without guessing stale state", () => {
    const edge: KnowledgeEdge = {
      id: "e_reverse",
      from: "n_beta",
      to: "n_alpha",
      type: "contradicts",
      explanation: "Beta contradicts Alpha.",
      evidenceSourceKeys: ["s_beta", "s_alpha"],
      provenance: "agent_curated",
      crossBook: true,
    };
    const entry = fullGraphEntry(["alpha", "beta"], ["n_alpha", "n_beta"]);
    expect(parsePanoramaRouteSearch("?preset=full-graph&book=beta&book=alpha&relation=e_reverse")).toEqual({ bookKeys: ["beta", "alpha"], relationId: "e_reverse", presetKey: "full-graph" });
    expect(resolvePanoramaRoute({
      search: "?preset=full-graph&book=beta&book=alpha&relation=e_reverse",
      books: [book("beta", 2), book("alpha", 1)],
      nodes: [node("n_alpha", "alpha"), node("n_beta", "beta")],
      edges: [edge],
      fullGraphEntry: entry,
    })).toEqual({ bookKeys: ["alpha", "beta"], relationId: "e_reverse" });
    expect(() => resolvePanoramaRoute({ search: "?book=alpha&book=alpha", books: [book("alpha", 1)], nodes: [node("n_alpha", "alpha")], edges: [], fullGraphEntry: fullGraphEntry(["alpha"], ["n_alpha"]) })).toThrow();
    expect(() => resolvePanoramaRoute({ search: "?relation=stale", books: [book("alpha", 1), book("beta", 2)], nodes: [node("n_alpha", "alpha"), node("n_beta", "beta")], edges: [edge], fullGraphEntry: entry })).toThrow();
    expect(() => resolvePanoramaRoute({ search: "?book=alpha&book=beta&relation=e_reverse", books: [book("alpha", 1), book("beta", 2)], nodes: [node("n_alpha", "alpha"), node("n_beta", "beta")], edges: [edge], fullGraphEntry: fullGraphEntry(["alpha"], ["n_alpha", "n_beta"]) })).toThrow();
    expect(() => parsePanoramaRouteSearch("?book=alpha&relation=e_reverse&relation=e_reverse")).toThrow();
    expect(() => parsePanoramaRouteSearch("?preset=authored-view")).toThrow();
  });

  it("rejects relation endpoints that are in the entry but not in their book themes", () => {
    const edge: KnowledgeEdge = {
      id: "e_ineligible",
      from: "n_beta",
      to: "n_alpha",
      type: "supports",
      explanation: "x",
      evidenceSourceKeys: [],
      provenance: "agent_curated",
      crossBook: true,
    };
    const alphaWithoutEndpoint = { ...book("alpha", 1), themes: [{ key: "other", title: "Other", summary: "Other", nodeIds: ["n_other"] }] } as BookRuntime;
    expect(() => resolvePanoramaRoute({
      search: "?preset=full-graph&book=alpha&book=beta&relation=e_ineligible",
      books: [alphaWithoutEndpoint, book("beta", 2)],
      nodes: [node("n_alpha", "alpha"), node("n_beta", "beta")],
      edges: [edge],
      fullGraphEntry: fullGraphEntry(["alpha", "beta"], ["n_alpha", "n_beta"]),
    })).toThrow(/full-graph theme/);
  });

  it("keeps a validated selected book pair when no relation is present", () => {
    expect(resolvePanoramaRoute({
      search: "?preset=full-graph&book=beta&book=alpha",
      books: [book("beta", 2), book("alpha", 1)],
      nodes: [node("n_alpha", "alpha"), node("n_beta", "beta")],
      edges: [],
      fullGraphEntry: fullGraphEntry(["alpha", "beta"], ["n_alpha", "n_beta"]),
    })).toEqual({ bookKeys: ["alpha", "beta"], relationId: null });
  });
});
