import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_CONNECTION_RETRIEVAL_UTF8_BYTES } from "@bkg/schema";
import { loadRelevantPriorConnections } from "./prior-connections.js";

const ID = "019d02d4-8a10-7a68-bc37-12825b7b3caa";
const SHA = `sha256:${"b".repeat(64)}`;

function collection(bookKeys: readonly string[]) {
  return {
    id: ID,
    name: "Collection",
    description: "Collection description",
    skill_name: "skill-name",
    slug: "skill-name",
    contentLocale: "en-US",
    bookKeys,
    sourceInputs: ["fixture.epub"],
    skillOutputPath: ".agents/skills/skill-name",
    purpose: "synthesis",
    depth: "study",
    curationProfile: "standard",
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: { minNodeCount: 0, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 },
  };
}

function connections(key = "same-key", from = "alpha/a", to = "beta/b") {
  return {
    connections: [{
      key,
      title: "A relation",
      from,
      to,
      type: "knowledge_to_action",
      explanation: "This relation has enough evidence.",
      evidenceSourceRefs: ["alpha/source", "beta/source"],
    }],
  };
}

async function writeRoute(root: string, routeKey: string, bookKeys: readonly string[], payload: unknown): Promise<void> {
  const route = join(root, "curation", "collections", routeKey);
  await mkdir(route, { recursive: true });
  await writeFile(join(route, "collection.yaml"), JSON.stringify(collection(bookKeys)), "utf8");
  await writeFile(join(route, "connections.yaml"), JSON.stringify(payload), "utf8");
}

describe("loadRelevantPriorConnections", () => {
  it("loads only relations whose two endpoint books are in the target collection", async () => {
    const root = await mkdtemp(join(tmpdir(), "prior-connections-"));
    try {
      await writeRoute(root, "related--a00001", ["alpha", "beta", "gamma"], {
        connections: [
          ...connections("kept").connections,
          {
            ...connections("ignored", "alpha/a", "gamma/g").connections[0],
            evidenceSourceRefs: ["alpha/source", "gamma/source"],
          },
        ],
      });
      await writeRoute(root, "unrelated--b00002", ["delta", "epsilon"], "not yaml");
      const result = await loadRelevantPriorConnections(root, ["alpha", "beta"]);
      expect(result.collectionBookKeys).toEqual(["alpha", "beta"]);
      expect(result.priorConnections).toHaveLength(1);
      expect(result.priorConnections[0]?.ref).toMatchObject({ routeKey: "related--a00001", connectionKey: "kept" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails closed when any endpoint or evidence source escapes the current collection", async () => {
    const root = await mkdtemp(join(tmpdir(), "prior-connections-"));
    try {
      await writeRoute(root, "route-a--a00001", ["alpha", "beta", "gamma"], {
        connections: [{
          ...connections("gamma-evidence").connections[0],
          evidenceSourceRefs: ["alpha/source", "beta/source", "gamma/source"],
        }],
      });
      await expect(loadRelevantPriorConnections(root, ["alpha", "beta"])).rejects.toThrow(/gamma|route|collection/i);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails closed when a relation endpoint escapes the route collection membership", async () => {
    const root = await mkdtemp(join(tmpdir(), "prior-connections-"));
    try {
      await writeRoute(root, "route-a--a00001", ["alpha", "beta"], {
        connections: [{
          ...connections("route-escape", "alpha/a", "delta/d").connections[0],
          evidenceSourceRefs: ["alpha/source", "delta/source"],
        }],
      });
      await expect(loadRelevantPriorConnections(root, ["alpha", "beta"])).rejects.toThrow(/delta|route/i);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects an oversized relevant connections authority before returning", async () => {
    const root = await mkdtemp(join(tmpdir(), "prior-connections-"));
    try {
      const route = join(root, "curation", "collections", "route-a--a00001");
      await mkdir(route, { recursive: true });
      await writeFile(join(route, "collection.yaml"), JSON.stringify(collection(["alpha", "beta"])), "utf8");
      await writeFile(
        join(route, "connections.yaml"),
        `${JSON.stringify(connections())}${" ".repeat(MAX_CONNECTION_RETRIEVAL_UTF8_BYTES)}`,
        "utf8",
      );
      await expect(loadRelevantPriorConnections(root, ["alpha", "beta"])).rejects.toThrow(/UTF-8|bytes|budget/i);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects an oversized collection authority before reading its full contents", async () => {
    const root = await mkdtemp(join(tmpdir(), "prior-connections-"));
    try {
      const route = join(root, "curation", "collections", "route-a--a00001");
      await mkdir(route, { recursive: true });
      await writeFile(
        join(route, "collection.yaml"),
        `${JSON.stringify(collection(["alpha", "beta"]))}${" ".repeat(MAX_CONNECTION_RETRIEVAL_UTF8_BYTES)}`,
        "utf8",
      );
      await writeFile(join(route, "connections.yaml"), JSON.stringify(connections()), "utf8");
      await expect(loadRelevantPriorConnections(root, ["alpha", "beta"])).rejects.toThrow(/UTF-8|bytes|budget/i);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("keeps equal connection keys distinct by route and fails closed for relevant corruption", async () => {
    const root = await mkdtemp(join(tmpdir(), "prior-connections-"));
    try {
      await writeRoute(root, "route-a--a00001", ["alpha", "beta"], connections());
      await writeRoute(root, "route-b--b00002", ["alpha", "beta"], connections());
      let result = await loadRelevantPriorConnections(root, ["alpha", "beta"]);
      expect(result.priorConnections.map((entry) => entry.ref.routeKey)).toEqual(["route-a--a00001", "route-b--b00002"]);
      expect(new Set(result.priorConnections.map((entry) => `${entry.ref.routeKey}/${entry.ref.connectionKey}`)).size).toBe(2);

      await writeFile(join(root, "curation", "collections", "route-b--b00002", "connections.yaml"), "broken: [", "utf8");
      await expect(loadRelevantPriorConnections(root, ["alpha", "beta"])).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails closed for a damaged collection even when its books do not intersect", async () => {
    const root = await mkdtemp(join(tmpdir(), "prior-connections-"));
    try {
      await writeRoute(root, "irrelevant--a00001", ["delta", "epsilon"], connections());
      await writeFile(join(root, "curation", "collections", "irrelevant--a00001", "collection.yaml"), "broken: [", "utf8");
      await expect(loadRelevantPriorConnections(root, ["alpha", "beta"])).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails closed when relevant authority is a symlink", async () => {
    const root = await mkdtemp(join(tmpdir(), "prior-connections-"));
    try {
      const route = join(root, "curation", "collections", "route-a--a00001");
      await mkdir(route, { recursive: true });
      await writeFile(join(route, "collection-target.yaml"), JSON.stringify(collection(["alpha", "beta"])), "utf8");
      await symlink("collection-target.yaml", join(route, "collection.yaml"));
      await writeFile(join(route, "connections.yaml"), JSON.stringify(connections()), "utf8");
      await expect(loadRelevantPriorConnections(root, ["alpha", "beta"])).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails closed for a symlinked connections authority after membership proves relevance", async () => {
    const root = await mkdtemp(join(tmpdir(), "prior-connections-"));
    try {
      const route = join(root, "curation", "collections", "route-a--a00001");
      await mkdir(route, { recursive: true });
      await writeFile(join(route, "collection.yaml"), JSON.stringify(collection(["alpha", "beta"])), "utf8");
      await writeFile(join(route, "connections-target.yaml"), JSON.stringify(connections()), "utf8");
      await symlink("connections-target.yaml", join(route, "connections.yaml"));
      await expect(loadRelevantPriorConnections(root, ["alpha", "beta"])).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
