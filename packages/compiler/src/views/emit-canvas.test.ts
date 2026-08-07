import { describe, expect, it } from "vitest";
import {
  findCanvasGroupContainmentViolations,
  findCanvasSiblingOverlaps,
  knowledgePresentationSchema,
} from "@bkg/schema";
import { fixtureToCompileInput, type CompileInput } from "../compile-input.js";
import { buildDistData } from "../emit-dist-data.js";
import { deriveNodeId } from "../ids.js";
import { loadFixture } from "../load-fixture.js";
import { localSourceFingerprintsFor } from "../local-source-fingerprints.test-support.js";
import { buildCanvas } from "./emit-canvas.js";

const ROOT = "fixtures/ui/views";
const guide = {
  summary: "说明问题。",
  conclusion: "按步骤理解。",
  steps: [{
    key: "step",
    title: "步骤",
    explanation: "解释。",
    why: "原因。",
    how: ["执行"],
    nodeKeys: ["views-alpha/verify-authority"],
    edgeKeys: [],
    sourceRefs: ["views-alpha/verify-authority-evidence"],
  }],
  conditions: [{ text: "条件。", sourceRefs: ["views-alpha/verify-authority-evidence"] }],
  limitations: [{ text: "限制。", sourceRefs: ["views-alpha/verify-authority-evidence"] }],
};

async function setup() {
  const input = fixtureToCompileInput(await loadFixture(ROOT));
  const data = buildDistData(input, {
    localSourceFingerprints: localSourceFingerprintsFor(input),
  });
  return { input, data };
}

describe("buildCanvas", () => {
  it("synthesizes a full graph first with every node and edge", async () => {
    const { input, data } = await setup();
    const canvas = await buildCanvas(input, data);
    const full = canvas.presets[0]!;

    expect(full.key).toBe("full-graph");
    expect(full.priority).toBe(0);
    expect(full.dimNonFocus).toBe(false);
    expect(full.fitNodeIds).toHaveLength(data.nodes.length);
    expect(full.layoutEdgeIds).toEqual(data.edges.map((edge) => edge.id).sort());
    expect(Object.keys(full.positions)).toHaveLength(data.nodes.length);
    expect(() => knowledgePresentationSchema.parse(canvas)).not.toThrow();
  });

  it("keeps same-named themes scoped below separate book containers", async () => {
    const { input, data } = await setup();
    const canvas = await buildCanvas(input, data);
    const full = canvas.presets[0]!;
    const bookGroups = full.groups.filter((group) => group.kind === "book");

    expect(bookGroups.map((group) => group.id)).toEqual(input.collection.bookKeys);
    expect(bookGroups.every((group) => group.nodeIds.length === 0)).toBe(true);
    expect(
      full.groups
        .filter((group) => group.kind === "semantic")
        .every((group) => group.parentGroupId !== null),
    ).toBe(true);
  });

  it("keeps every compiled preset's sibling boundaries separate and children contained", async () => {
    const { input, data } = await setup();
    const canvas = await buildCanvas(input, data);

    for (const preset of canvas.presets) {
      expect(findCanvasSiblingOverlaps(preset.groups, preset.positions), preset.key).toEqual([]);
      expect(findCanvasGroupContainmentViolations(preset.groups, preset.positions), preset.key).toEqual([]);
    }
  });

  it("emits local bridges with only their curated focus and highlighted-edge endpoints", async () => {
    const { input, data } = await setup();
    const canvas = await buildCanvas(input, data);
    const bridge = canvas.presets.find((preset) => preset.kind === "local-bridge")!;
    const groupedNodeIds = new Set(bridge.groups.flatMap((group) => group.nodeIds));
    const visibleEdgeIds = new Set(bridge.layoutEdgeIds);

    expect(bridge.groups.some((group) => group.kind === "context")).toBe(false);
    expect(groupedNodeIds).toEqual(new Set(bridge.fitNodeIds));
    expect(new Set(bridge.focusNodeIds)).toEqual(groupedNodeIds);
    expect(groupedNodeIds.size).toBeLessThan(data.nodes.length);
    expect(
      data.edges
        .filter((edge) => visibleEdgeIds.has(edge.id))
        .every((edge) => groupedNodeIds.has(edge.from) && groupedNodeIds.has(edge.to)),
    ).toBe(true);
  });

  it("rejects duplicate authored priorities so full-graph remains the first quick entry", async () => {
    const { input, data } = await setup();
    const duplicated = {
      ...input,
      views: {
        ...input.views,
        presets: input.views.presets.map((preset) => ({ ...preset, priority: 4 })),
      },
    };
    await expect(buildCanvas(duplicated, data)).rejects.toThrow(/priority.*重复/);
  });

  it("rejects an authored priority of zero reserved for full-graph", async () => {
    const { input, data } = await setup();
    const zeroPriority = {
      ...input,
      views: {
        ...input.views,
        presets: input.views.presets.map((preset, index) =>
          index === 0 ? { ...preset, priority: 0 } : preset,
        ),
      },
    };

    await expect(buildCanvas(zeroPriority, data)).rejects.toThrow(/priority.*重复/);
  });

  it("rejects an unresolved default preset", async () => {
    const { input, data } = await setup();
    const invalid = {
      ...input,
      collection: { ...input.collection, defaultCanvasPresetKey: "missing-preset" },
    };
    await expect(buildCanvas(invalid, data)).rejects.toThrow(/defaultCanvasPresetKey/);
  });

  it("keeps support links scoped to the synthesis node focused by one common question", async () => {
    const { input } = await setup();
    const secondSynthesis = {
      ...input.synthesis.items[0]!,
      key: "second-synthesis",
      title: "另一个综合结论",
      supportedBy: ["views-alpha/preserve-room", "views-beta/objective-standards"],
    };
    const expanded: CompileInput = {
      ...input,
      synthesis: { items: [...input.synthesis.items, secondSynthesis] },
      views: {
        ...input.views,
        presets: [
          ...input.views.presets,
          {
            authoring: "canvas-preset",
            key: "authority-question",
            kind: "common-question",
            title: "如何核验决策权限？",
            reason: "验证一个共答预设只显示自己聚焦的综合连线。",
            priority: 7,
            requiredForRelease: true,
            subject: "决策权限",
            grouping: { type: "book-columns", bookKeys: ["views-alpha", "views-beta"] },
            layout: "columns",
            focusNodeKeys: [
              "views-alpha/verify-authority",
              "views-beta/decision-chain",
              "collection/combined-authority-playbook",
            ],
            highlightEdgeKeys: [],
            guide,
          },
        ],
      },
    };
    const data = buildDistData(expanded, {
      localSourceFingerprints: localSourceFingerprintsFor(expanded),
    });
    const canvas = await buildCanvas(expanded, data);
    const commonQuestion = canvas.presets.find((preset) => preset.kind === "common-question")!;
    const focused = new Set(commonQuestion.focusNodeIds);

    expect(commonQuestion.supportLinks.length).toBeGreaterThan(0);
    expect(
      commonQuestion.supportLinks.every((link) => focused.has(link.toSynthesisNodeId)),
    ).toBe(true);
    expect(
      commonQuestion.supportLinks.some(
        (link) => link.toSynthesisNodeId === deriveNodeId(input.collection.id, "second-synthesis"),
      ),
    ).toBe(false);
    expect(commonQuestion.groups.some((group) => group.kind === "context")).toBe(false);
    expect(new Set(commonQuestion.groups.flatMap((group) => group.nodeIds))).toEqual(
      new Set(commonQuestion.fitNodeIds),
    );
  });
});
