import { describe, expect, it } from "vitest";
import type { AuthorityReader } from "../publication/authority-inventory.js";
import { loadRelevantPriorConnectionsFromReader } from "./prior-connections.js";

const ID = "019d02d4-8a10-7a68-bc37-12825b7b3caa";

function collection(bookKeys: readonly string[]) {
  return {
    id: ID, name: "Collection", description: "Collection description", skill_name: "skill-name",
    slug: "skill-name", contentLocale: "en-US", bookKeys, sourceInputs: ["fixture.epub"],
    skillOutputPath: ".agents/skills/skill-name", purpose: "synthesis", depth: "study",
    curationProfile: "standard", defaultCanvasPresetKey: "full-graph",
    releasePolicy: { minNodeCount: 0, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 },
  };
}

function connections(key = "same-key", from = "alpha/a", to = "beta/b") {
  return { connections: [{
    key, title: "A relation", from, to, type: "knowledge_to_action",
    explanation: "This relation has enough evidence.",
    evidenceSourceRefs: ["alpha/source", "beta/source"],
  }] };
}

function reader(routes: Readonly<Record<string, { collection: unknown; connections: unknown }>>): AuthorityReader {
  return {
    async list(path) {
      if (path === "curation/collections") return Object.keys(routes);
      throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
    },
    async readText(path) {
      const match = /^curation\/collections\/([^/]+)\/(collection|connections)\.yaml$/u.exec(path);
      const route = match ? routes[match[1]!] : undefined;
      if (!match || !route) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
      return JSON.stringify(match[2] === "collection" ? route.collection : route.connections);
    },
  };
}

describe("loadRelevantPriorConnectionsFromReader", () => {
  it("loads only relations whose two endpoint books are in the target collection", async () => {
    const result = await loadRelevantPriorConnectionsFromReader(reader({
      "related--a00001": {
        collection: collection(["alpha", "beta", "gamma"]),
        connections: { connections: [
          ...connections("kept").connections,
          { ...connections("ignored", "alpha/a", "gamma/g").connections[0], evidenceSourceRefs: ["alpha/source", "gamma/source"] },
        ] },
      },
      "unrelated--b00002": { collection: collection(["delta", "epsilon"]), connections: "not yaml" },
    }), ["alpha", "beta"]);
    expect(result.collectionBookKeys).toEqual(["alpha", "beta"]);
    expect(result.priorConnections).toHaveLength(1);
    expect(result.priorConnections[0]?.ref).toMatchObject({ routeKey: "related--a00001", connectionKey: "kept" });
  });

  it("keeps equal connection keys distinct by route", async () => {
    const result = await loadRelevantPriorConnectionsFromReader(reader({
      "route-a--a00001": { collection: collection(["alpha", "beta"]), connections: connections() },
      "route-b--b00002": { collection: collection(["alpha", "beta"]), connections: connections() },
    }), ["alpha", "beta"]);
    expect(result.priorConnections.map((entry) => entry.ref.routeKey)).toEqual(["route-a--a00001", "route-b--b00002"]);
  });

  it("fails closed when an endpoint or evidence source escapes route or target membership", async () => {
    await expect(loadRelevantPriorConnectionsFromReader(reader({
      "route-a--a00001": {
        collection: collection(["alpha", "beta", "gamma"]),
        connections: { connections: [{
          ...connections("gamma-evidence").connections[0],
          evidenceSourceRefs: ["alpha/source", "beta/source", "gamma/source"],
        }] },
      },
    }), ["alpha", "beta"])).rejects.toThrow(/gamma|route|collection/i);
    await expect(loadRelevantPriorConnectionsFromReader(reader({
      "route-a--a00001": {
        collection: collection(["alpha", "beta"]),
        connections: connections("escape", "alpha/a", "delta/d"),
      },
    }), ["alpha", "beta"])).rejects.toThrow();
  });
});
