import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main, type CompileCliDeps } from "./cli.js";

const FIXTURE_WORKSPACE = "fixtures/ui/views";
const FIXTURE_ROUTE = "views-collection--f00002";
const outputs: string[] = [];

afterEach(async () => {
  await Promise.all(outputs.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function freshOutput(label: string): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), `bkg-e1-${label}-`));
  outputs.push(path);
  return path;
}

async function snapshotTree(root: string): Promise<Record<string, string>> {
  const snapshot: Record<string, string> = {};
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else {
        snapshot[relative(root, full)] = createHash("sha256")
          .update(await readFile(full))
          .digest("hex");
      }
    }
  };
  await walk(root);
  return snapshot;
}

async function compileFixture(outRoot: string): Promise<void> {
  const deps: CompileCliDeps = {
    workspaceRoot: FIXTURE_WORKSPACE,
    getAnchorResolverFingerprint: async () => "resolver_fixture000001",
    assertGate1Passed: async () => {},
    assertGate1PassedForPublish: async () => {},
  };
  const code = await main(
    [
      "staging",
      "--route",
      FIXTURE_ROUTE,
      "--staging",
      outRoot,
      "--allow-fixture",
    ],
    deps,
  );
  expect(code).toBe(0);
}

async function readJson<T>(root: string, path: string): Promise<T> {
  return JSON.parse(await readFile(join(root, path), "utf8")) as T;
}

describe("compile staging determinism", () => {
  it("produces byte-identical output from the same input", async () => {
    const first = await freshOutput("first");
    const second = await freshOutput("second");

    await compileFixture(first);
    await compileFixture(second);

    expect(await snapshotTree(second)).toEqual(await snapshotTree(first));
  });

  it("writes no build time into deterministic artifacts", async () => {
    const output = await freshOutput("timestamps");
    await compileFixture(output);

    for (const path of Object.keys(await snapshotTree(output))) {
      const text = await readFile(join(output, path), "utf8");
      expect(text).not.toContain("generatedAt");
      expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
    }
  });

  it("keeps the same runtime node and edge identities across every canvas preset", async () => {
    const output = await freshOutput("identity");
    await compileFixture(output);
    const collectionRoot = `dist/data/collections/${FIXTURE_ROUTE}`;
    const nodes = await readJson<Array<{ id: string }>>(output, `${collectionRoot}/nodes.json`);
    const edges = await readJson<Array<{ id: string }>>(output, `${collectionRoot}/edges.json`);
    const canvas = await readJson<{
      presets: Array<{
        key: string;
        kind: string;
        groups: Array<{ nodeIds: string[] }>;
        positions: Record<string, { x: number; y: number }>;
        focusNodeIds: string[];
        highlightEdgeIds: string[];
        layoutEdgeIds: string[];
        supportLinks: Array<{ fromNodeId: string; toSynthesisNodeId: string }>;
      }>;
    }>(output, `${collectionRoot}/knowledge-canvas.json`);
    const knownNodeIds = new Set(nodes.map((node) => node.id));
    const knownEdgeIds = new Set(edges.map((edge) => edge.id));
    for (const preset of canvas.presets) {
      const groupedNodeIds = preset.groups.flatMap((group) => group.nodeIds).sort();
      const positionedNodeIds = Object.keys(preset.positions).sort();
      expect(groupedNodeIds, `${preset.key}: groups match positioned nodes`).toEqual(
        positionedNodeIds,
      );
      for (const nodeId of positionedNodeIds) {
        expect(knownNodeIds.has(nodeId), `${preset.key}: positioned ${nodeId}`).toBe(true);
      }
      for (const edgeId of preset.layoutEdgeIds) {
        expect(knownEdgeIds.has(edgeId), `${preset.key}: layout edge ${edgeId}`).toBe(true);
      }
      for (const nodeId of preset.focusNodeIds) {
        expect(knownNodeIds.has(nodeId), `${preset.key}: focus ${nodeId}`).toBe(true);
      }
      for (const edgeId of preset.highlightEdgeIds) {
        expect(knownEdgeIds.has(edgeId), `${preset.key}: highlight ${edgeId}`).toBe(true);
      }
      for (const link of preset.supportLinks) {
        expect(knownNodeIds.has(link.fromNodeId), `${preset.key}: support source`).toBe(true);
        expect(
          knownNodeIds.has(link.toSynthesisNodeId),
          `${preset.key}: support synthesis target`,
        ).toBe(true);
      }
    }
  });

  it("has no dangling reference in any required view", async () => {
    const output = await freshOutput("required-views");
    await compileFixture(output);
    const collectionRoot = `dist/data/collections/${FIXTURE_ROUTE}`;
    const nodes = await readJson<Array<{ id: string }>>(output, `${collectionRoot}/nodes.json`);
    const edges = await readJson<Array<{ id: string }>>(output, `${collectionRoot}/edges.json`);
    const index = await readJson<{
      entries: Array<{
        viewKey: string;
        presetKey: string | null;
        type: "canvas" | "method-chain";
        requiredForRelease: boolean;
      }>;
    }>(output, `${collectionRoot}/views/index.json`);
    const canvas = await readJson<{
      presets: Array<{
        key: string;
        focusNodeIds: string[];
        highlightEdgeIds: string[];
        layoutEdgeIds: string[];
      }>;
    }>(output, `${collectionRoot}/knowledge-canvas.json`);
    const knownNodeIds = new Set(nodes.map((node) => node.id));
    const knownEdgeIds = new Set(edges.map((edge) => edge.id));

    for (const entry of index.entries.filter((candidate) => candidate.requiredForRelease)) {
      if (entry.type === "canvas") {
        const preset = canvas.presets.find((candidate) => candidate.key === entry.presetKey);
        expect(preset, `required Canvas preset ${entry.presetKey}`).toBeDefined();
        for (const nodeId of preset?.focusNodeIds ?? []) {
          expect(knownNodeIds.has(nodeId), `${entry.presetKey}: node ${nodeId}`).toBe(true);
        }
        for (const edgeId of [
          ...(preset?.highlightEdgeIds ?? []),
          ...(preset?.layoutEdgeIds ?? []),
        ]) {
          expect(knownEdgeIds.has(edgeId), `${entry.presetKey}: edge ${edgeId}`).toBe(true);
        }
        continue;
      }

      const chain = await readJson<{
        requiredForRelease: boolean;
        entryNodeIds: string[];
        steps: Array<{ nodeId: string }>;
        transitions: Array<{ fromNodeId: string; toNodeId: string; edgeId: string }>;
        branches: Array<{ fromNodeId: string; nodeIds: string[]; edgeIds: string[] }>;
        phases: Array<{ nodeIds: string[] }>;
      }>(output, `${collectionRoot}/views/${entry.viewKey}.json`);
      expect(chain.requiredForRelease).toBe(true);
      const referencedNodeIds = [
        ...chain.entryNodeIds,
        ...chain.steps.map((step) => step.nodeId),
        ...chain.transitions.flatMap((transition) => [
          transition.fromNodeId,
          transition.toNodeId,
        ]),
        ...chain.branches.flatMap((branch) => [branch.fromNodeId, ...branch.nodeIds]),
        ...chain.phases.flatMap((phase) => phase.nodeIds),
      ];
      const referencedEdgeIds = [
        ...chain.transitions.map((transition) => transition.edgeId),
        ...chain.branches.flatMap((branch) => branch.edgeIds),
      ];
      for (const nodeId of referencedNodeIds) {
        expect(knownNodeIds.has(nodeId), `${entry.viewKey}: node ${nodeId}`).toBe(true);
      }
      for (const edgeId of referencedEdgeIds) {
        expect(knownEdgeIds.has(edgeId), `${entry.viewKey}: edge ${edgeId}`).toBe(true);
      }
    }
  });
});
