import { describe, expect, it } from "vitest";
import { fixtureToCompileInput, type CompileInput } from "./compile-input.js";
import { buildDistData, type DistData } from "./emit-dist-data.js";
import { buildOverview } from "./emit-overview.js";
import { deriveNodeId } from "./ids.js";
import { loadFixture } from "./load-fixture.js";
import { localSourceFingerprintsFor } from "./local-source-fingerprints.test-support.js";
import { buildSupportLinks, buildSynthesisNodes } from "./synthesis-nodes.js";
import { buildCanvas } from "./views/emit-canvas.js";
import { buildMethodChains } from "./views/emit-method-chain.js";
import { buildViewIndex } from "./views/emit-view-index.js";

const FIXTURE = "fixtures/ui/views";

async function load(): Promise<CompileInput> {
  return fixtureToCompileInput(await loadFixture(FIXTURE));
}

function build(input: CompileInput): DistData {
  return buildDistData(input, { localSourceFingerprints: localSourceFingerprintsFor(input) });
}

describe("buildSynthesisNodes", () => {
  it("derives synthesis node ids from the collection id, not from a book", async () => {
    const input = await load();
    const nodes = buildSynthesisNodes(input);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.id).toBe(deriveNodeId(input.collection.id, "combined-authority-playbook"));
    expect(nodes[0]!.bookKey).toBeNull();
    expect(nodes[0]!.provenance).toBe("ai_synthesis");
    expect(nodes[0]!.sourceKeys).toEqual([]);
  });

  it("resolves supportedBy to runtime node ids, not scoped refs", async () => {
    const input = await load();
    const nodes = buildSynthesisNodes(input);
    expect(nodes[0]!.supportedBy).toEqual([
      deriveNodeId("views-alpha", "verify-authority"),
      deriveNodeId("views-beta", "decision-chain"),
    ]);
  });

  it("rejects support that does not span two different books", async () => {
    /** Schema 只数长度：两个 ref 全来自同一本书能过 Schema，但那不是跨来源综合。 */
    const input = await load();
    const singleBook: CompileInput = {
      ...input,
      synthesis: {
        items: [
          {
            ...input.synthesis.items[0]!,
            supportedBy: ["views-alpha/verify-authority", "views-alpha/preserve-room"],
          },
        ],
      },
    };
    expect(() => buildSynthesisNodes(singleBook)).toThrow(/两本不同书/);
  });

  it("rejects support pointing at a node that does not exist", async () => {
    const input = await load();
    const dangling: CompileInput = {
      ...input,
      synthesis: {
        items: [
          {
            ...input.synthesis.items[0]!,
            supportedBy: ["views-alpha/does-not-exist", "views-beta/decision-chain"],
          },
        ],
      },
    };
    expect(() => buildSynthesisNodes(dangling)).toThrow(/supportedBy/);
  });
});

describe("buildSupportLinks", () => {
  it("derives one link per supporting node, pointing at the synthesis node", async () => {
    const input = await load();
    const data = build(input);
    const synthesisNode = data.nodes.find((node) => node.provenance === "ai_synthesis")!;
    const links = buildSupportLinks(data.nodes);
    expect(links).toEqual([
      { fromNodeId: deriveNodeId("views-alpha", "verify-authority"), toSynthesisNodeId: synthesisNode.id },
      { fromNodeId: deriveNodeId("views-beta", "decision-chain"), toSynthesisNodeId: synthesisNode.id },
    ]);
  });

  it("never points a link at a book-owned node", async () => {
    const input = await load();
    const data = build(input);
    const bookOwnedIds = new Set(data.nodes.filter((node) => node.bookKey !== null).map((node) => node.id));
    for (const link of buildSupportLinks(data.nodes)) {
      expect(bookOwnedIds.has(link.toSynthesisNodeId)).toBe(false);
    }
  });
});

describe("theme coverage once a synthesis node is compiled", () => {
  it("keeps theme coverage limited to book-owned nodes", async () => {
    /** 综合节点不属于任何 Book Map 主题；D1 的 "covered === data.nodes.length" 断言必须改写，
        否则加一个综合节点就会让它失败，而失败原因看起来像 overview 漏算。 */
    const input = await load();
    const data = build(input);
    expect(data.nodes.some((node) => node.provenance === "ai_synthesis")).toBe(true);
    const canvas = await buildCanvas(input, data);
    const methodChains = buildMethodChains(input, data);
    const viewIndex = buildViewIndex(data, canvas, methodChains);
    const overview = buildOverview(input, data, viewIndex);
    const covered = overview.themeCoverage.reduce((total, theme) => total + theme.nodeCount, 0);
    expect(covered).toBe(data.nodes.filter((node) => node.bookKey !== null).length);
  });
});
