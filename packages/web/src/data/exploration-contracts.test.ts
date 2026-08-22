import { describe, expect, it } from "vitest";
import type { BookRuntime } from "@bkg/schema/src/book-runtime.js";
import type { KnowledgePresentation } from "@bkg/schema/src/canvas-runtime.js";
import type { KnowledgeEdge, KnowledgeNode } from "@bkg/schema/src/knowledge.js";
import type { MethodChainRuntime } from "@bkg/schema/src/method-chain-runtime.js";
import type { Collection } from "@bkg/schema/src/runtime.js";
import type { SourceSpan } from "@bkg/schema/src/source.js";
import type { ViewIndex } from "@bkg/schema/src/view-index.js";
import {
  validateExplorationDataset,
  validateMethodChainContract,
  type ExplorationDataset,
} from "./exploration-contracts.js";

const ROUTE_KEY = "fixture-collection--f00001";

const collection: Collection = {
  id: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
  name: "Fixture Collection",
  description: "占位 Collection 描述。",
  slug: "fixture-collection",
  routeKey: ROUTE_KEY,
  contentLocale: "zh-CN",
  skillName: "fixture-collection",
  skillBrowsePath: `dist/skills/${ROUTE_KEY}`,
  bookKeys: ["alpha"],
  defaultCanvasPresetKey: "full-graph",
  sourceMaintenanceStatus: null,
  schemaVersion: 2,
};

const nodes: KnowledgeNode[] = [
  {
    id: "n_one",
    type: "method",
    title: "第一个知识点",
    summary: "占位概要。",
    bookKey: "alpha",
    sourceKeys: ["alpha/s1"],
    provenance: "author_explicit",
    titleSource: "curated_label",
  },
  {
    id: "n_two",
    type: "method",
    title: "第二个知识点",
    summary: "占位概要。",
    bookKey: "alpha",
    sourceKeys: ["alpha/s1"],
    provenance: "author_explicit",
    titleSource: "curated_label",
  },
];

const edges: KnowledgeEdge[] = [
  {
    id: "e_one",
    from: "n_one",
    to: "n_two",
    type: "followed_by",
    explanation: "占位说明。",
    evidenceSourceKeys: ["alpha/s1"],
    provenance: "author_explicit",
    crossBook: false,
  },
];

const sources: SourceSpan[] = [
  {
    key: "alpha/s1",
    bookKey: "alpha",
    chapterKey: "ch01",
    anchorIds: ["pa_a1"],
    quote: "占位引用。",
    display: { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1, physicalLocation: null },
    referencedByNodeIds: ["n_one", "n_two"],
  },
];

const books: BookRuntime[] = [
  {
    schemaVersion: 3,
    key: "alpha",
    displayIndex: 1,
    title: "Alpha",
    fullTitle: "Alpha Full Title",
    author: "Author",
    language: "zh-CN",
    focusSummary: "占位。",
    colorToken: "book-1",
    localSourceFingerprint: "lsrc_aaaaaa",
    outline: [{ chapterKey: "ch01", title: "第一章", order: 1, digestPath: null, digestState: "unavailable" }],
    themes: [],
    nodeIds: ["n_one", "n_two"],
    internalEdgeIds: ["e_one"],
    canvas: {
      layout: "containers",
      groups: [
        {
          id: "book-alpha",
          key: "alpha",
          bookKey: "alpha",
          parentGroupId: null,
          title: "Alpha",
          order: 1,
          kind: "book",
          placement: null,
          nodeIds: [],
        },
        {
          id: "book-alpha-theme",
          key: "alpha-theme",
          bookKey: "alpha",
          parentGroupId: "book-alpha",
          title: "主题",
          order: 1,
          kind: "semantic",
          placement: null,
          nodeIds: ["n_one", "n_two"],
        },
      ],
      positions: { n_one: { x: 0, y: 0 }, n_two: { x: 100, y: 0 } },
      edgeIds: ["e_one"],
    },
  },
];

const knowledgePresentation: KnowledgePresentation = {
  schemaVersion: 2,
  key: "knowledge-canvas",
  type: "canvas",
  routeKey: ROUTE_KEY,
  layoutFingerprint: "lay_aaaaaaaaaaaaaaaa",
  presets: [
    {
      key: "full-graph",
      kind: "full-graph",
      title: "完整全景",
      reason: "占位。",
      priority: 0,
      requiredForRelease: true,
      groups: [
        {
          id: "book-alpha",
          key: "alpha",
          bookKey: "alpha",
          parentGroupId: null,
          title: "Alpha",
          order: 1,
          kind: "book",
          placement: null,
          nodeIds: [],
        },
        {
          id: "book-alpha-theme",
          key: "alpha-theme",
          bookKey: "alpha",
          parentGroupId: "book-alpha",
          title: "主题",
          order: 1,
          kind: "semantic",
          placement: null,
          nodeIds: ["n_one", "n_two"],
        },
      ],
      focusNodeIds: ["n_one"],
      highlightEdgeIds: ["e_one"],
      layoutEdgeIds: ["e_one"],
      supportLinks: [],
      positions: { n_one: { x: 0, y: 0 }, n_two: { x: 100, y: 0 } },
      fitNodeIds: ["n_one", "n_two"],
      fitPadding: 48,
      dimNonFocus: false,
      quickAccess: true,
      guide: null,
    },
  ],
};

const viewIndex: ViewIndex = {
  schemaVersion: 2,
  routeKey: ROUTE_KEY,
  books: [{ bookKey: "alpha", title: "Alpha", displayIndex: 1 }],
  totalNodeCount: 2,
  entries: [
    {
      viewKey: "knowledge-canvas",
      presetKey: "full-graph",
      type: "canvas",
      kind: "full-graph",
      title: "完整全景",
      priority: 0,
      requiredForRelease: true,
      quickAccess: true,
      conclusion: null,
      reason: "占位。",
      bookKeys: ["alpha"],
      nodeIds: ["n_one", "n_two"],
      nodeCount: 2,
      relationTypes: ["followed_by"],
    },
    {
      viewKey: "fixture-chain",
      presetKey: null,
      type: "method-chain",
      kind: null,
      title: "占位链路",
      priority: 1,
      requiredForRelease: true,
      quickAccess: false,
      conclusion: "按主链推进。",
      reason: "占位目标。",
      bookKeys: ["alpha"],
      nodeIds: ["n_one", "n_two"],
      nodeCount: 2,
      relationTypes: ["followed_by"],
    },
  ],
};

function dataset(overrides: Partial<ExplorationDataset> = {}): ExplorationDataset {
  return { collection, books, nodes, edges, sources, knowledgePresentation, viewIndex, ...overrides };
}

describe("validateExplorationDataset", () => {
  it("accepts a fully cross-referentially consistent dataset", () => {
    expect(() => validateExplorationDataset(dataset())).not.toThrow();
  });

  it("rejects a knowledge-canvas.json whose routeKey does not match collection.json", () => {
    expect(() =>
      validateExplorationDataset(
        dataset({ knowledgePresentation: { ...knowledgePresentation, routeKey: "other--f00002" } }),
      ),
    ).toThrow(/knowledge-canvas\.json/);
  });

  it("rejects a views/index.json whose routeKey does not match collection.json", () => {
    expect(() =>
      validateExplorationDataset(dataset({ viewIndex: { ...viewIndex, routeKey: "other--f00002" } })),
    ).toThrow(/views\/index\.json/);
  });

  it("rejects a collection.bookKeys entry with no matching BookRuntime", () => {
    expect(() =>
      validateExplorationDataset(dataset({ collection: { ...collection, bookKeys: ["alpha", "missing-book"] } })),
    ).toThrow(/collection\.json.*missing-book|missing-book.*collection\.json/);
  });

  it("rejects a book whose nodeIds reference a node absent from nodes.json", () => {
    const badBooks = [{ ...books[0]!, nodeIds: [...books[0]!.nodeIds, "n_phantom"] }];
    expect(() => validateExplorationDataset(dataset({ books: badBooks }))).toThrow(
      /books\/alpha\.json.*n_phantom|n_phantom.*books\/alpha\.json/,
    );
  });

  it("rejects a book whose internalEdgeIds reference an edge absent from edges.json", () => {
    const badBooks = [{ ...books[0]!, internalEdgeIds: ["e_phantom"] }];
    expect(() => validateExplorationDataset(dataset({ books: badBooks }))).toThrow(/e_phantom/);
  });

  it("rejects a node whose bookKey does not belong to the collection", () => {
    const badNodes = [{ ...nodes[0]!, bookKey: "not-in-collection" }, nodes[1]!];
    expect(() => validateExplorationDataset(dataset({ nodes: badNodes }))).toThrow(/nodes\.json/);
  });

  it("rejects a node whose sourceKeys reference a source absent from sources.json", () => {
    const badNodes = [{ ...nodes[0]!, sourceKeys: ["alpha/phantom-source"] }, nodes[1]!];
    expect(() => validateExplorationDataset(dataset({ nodes: badNodes }))).toThrow(/alpha\/phantom-source/);
  });

  it("rejects an edge whose endpoints reference a node absent from nodes.json", () => {
    const badEdges = [{ ...edges[0]!, to: "n_phantom" }];
    expect(() => validateExplorationDataset(dataset({ edges: badEdges }))).toThrow(
      /edges\.json.*n_phantom|n_phantom.*edges\.json/,
    );
  });

  it("rejects an edge whose evidenceSourceKeys reference a source absent from sources.json", () => {
    const badEdges = [{ ...edges[0]!, evidenceSourceKeys: ["alpha/phantom-source"] }];
    expect(() => validateExplorationDataset(dataset({ edges: badEdges }))).toThrow(/alpha\/phantom-source/);
  });

  it("rejects a preset group referencing a node absent from nodes.json", () => {
    const preset = knowledgePresentation.presets[0]!;
    const badGroups = preset.groups.map((group) =>
      group.kind === "semantic" ? { ...group, nodeIds: [...group.nodeIds, "n_phantom"] } : group,
    );
    const badPresentation = { ...knowledgePresentation, presets: [{ ...preset, groups: badGroups }] };
    expect(() => validateExplorationDataset(dataset({ knowledgePresentation: badPresentation }))).toThrow(
      /n_phantom/,
    );
  });

  it("rejects a preset position referencing a node absent from nodes.json", () => {
    const preset = knowledgePresentation.presets[0]!;
    const badPresentation = {
      ...knowledgePresentation,
      presets: [{ ...preset, positions: { ...preset.positions, n_phantom: { x: 1, y: 1 } } }],
    };
    expect(() => validateExplorationDataset(dataset({ knowledgePresentation: badPresentation }))).toThrow(
      /n_phantom/,
    );
  });

  it("rejects a preset focusNodeIds entry absent from nodes.json", () => {
    const preset = knowledgePresentation.presets[0]!;
    const badPresentation = { ...knowledgePresentation, presets: [{ ...preset, focusNodeIds: ["n_phantom"] }] };
    expect(() => validateExplorationDataset(dataset({ knowledgePresentation: badPresentation }))).toThrow(
      /n_phantom/,
    );
  });

  it("rejects a preset fitNodeIds entry absent from nodes.json", () => {
    const preset = knowledgePresentation.presets[0]!;
    const badPresentation = {
      ...knowledgePresentation,
      presets: [{ ...preset, fitNodeIds: [...preset.fitNodeIds, "n_phantom"] }],
    };
    expect(() => validateExplorationDataset(dataset({ knowledgePresentation: badPresentation }))).toThrow(
      /n_phantom/,
    );
  });

  it("rejects a preset layoutEdgeIds entry absent from edges.json", () => {
    const preset = knowledgePresentation.presets[0]!;
    const badPresentation = { ...knowledgePresentation, presets: [{ ...preset, layoutEdgeIds: ["e_phantom"] }] };
    expect(() => validateExplorationDataset(dataset({ knowledgePresentation: badPresentation }))).toThrow(
      /e_phantom/,
    );
  });

  it("rejects a preset highlightEdgeIds entry absent from edges.json", () => {
    const preset = knowledgePresentation.presets[0]!;
    const badPresentation = { ...knowledgePresentation, presets: [{ ...preset, highlightEdgeIds: ["e_phantom"] }] };
    expect(() => validateExplorationDataset(dataset({ knowledgePresentation: badPresentation }))).toThrow(
      /e_phantom/,
    );
  });

  it("rejects a preset supportLink endpoint absent from nodes.json", () => {
    const preset = knowledgePresentation.presets[0]!;
    const badPresentation = {
      ...knowledgePresentation,
      presets: [{ ...preset, supportLinks: [{ fromNodeId: "n_one", toSynthesisNodeId: "n_phantom" }] }],
    };
    expect(() => validateExplorationDataset(dataset({ knowledgePresentation: badPresentation }))).toThrow(
      /n_phantom/,
    );
  });

  it("rejects a views/index.json canvas entry whose presetKey is absent from knowledge-canvas.json", () => {
    const badIndex: ViewIndex = {
      ...viewIndex,
      entries: [{ ...viewIndex.entries[0]!, presetKey: "phantom-preset" }],
    };
    expect(() => validateExplorationDataset(dataset({ viewIndex: badIndex }))).toThrow(/phantom-preset/);
  });

  it("rejects tampered Canvas discovery metadata and inventory", () => {
    const first = viewIndex.entries[0]!;
    const tamperedEntries = [
      { ...first, nodeIds: [], nodeCount: 0 },
      { ...first, nodeCount: 1 },
      { ...first, bookKeys: [] },
      { ...first, relationTypes: [] },
      { ...first, viewKey: "tampered-view" },
      { ...first, presetKey: "tampered-preset" },
      { ...first, title: "篡改标题" },
      { ...first, reason: "篡改理由" },
      { ...first, priority: 1 },
      { ...first, requiredForRelease: false },
      { ...first, quickAccess: false },
    ];
    for (const entry of tamperedEntries) {
      expect(() => validateExplorationDataset(dataset({ viewIndex: { ...viewIndex, entries: [entry, ...viewIndex.entries.slice(1)] } }))).toThrow(/views\/index\.json/);
    }
    expect(() => validateExplorationDataset(dataset({ viewIndex: { ...viewIndex, totalNodeCount: 3 } }))).toThrow(/views\/index\.json/);
    expect(() => validateExplorationDataset(dataset({ viewIndex: { ...viewIndex, entries: [...viewIndex.entries, first] } }))).toThrow(/views\/index\.json/);
    expect(() => validateExplorationDataset(dataset({ viewIndex: { ...viewIndex, entries: viewIndex.entries.slice(1) } }))).toThrow(/views\/index\.json/);
  });
});

const chain: MethodChainRuntime = {
  schemaVersion: 2,
  type: "method-chain",
  key: "fixture-chain",
  title: "占位链路",
  goal: "占位目标。",
  requiredForRelease: true,
  entryNodeIds: ["n_one"],
  steps: [
    { nodeId: "n_one", role: "judgment" },
    { nodeId: "n_two", role: "action" },
  ],
  transitions: [{ fromNodeId: "n_one", toNodeId: "n_two", edgeId: "e_one" }],
  branches: [],
  phases: [],
  guide: {
    summary: "说明方法链。",
    conclusion: "按主链推进。",
    steps: [
      { key: "step-one", title: "步骤一", explanation: "解释一。", why: "原因一。", how: ["执行一"], nodeIds: ["n_one"], edgeIds: [], sourceKeys: ["alpha/s1"] },
      { key: "step-two", title: "步骤二", explanation: "解释二。", why: "原因二。", how: ["执行二"], nodeIds: ["n_two"], edgeIds: [], sourceKeys: ["alpha/s1"] },
    ],
    conditions: [{ text: "条件。", sourceKeys: ["alpha/s1"] }],
    limitations: [{ text: "限制。", sourceKeys: ["alpha/s1"] }],
  },
};

describe("validateMethodChainContract", () => {
  const methodChainContext = (expectedViewKey = chain.key) => ({
    expectedViewKey,
    nodes,
    edges,
    sources,
    knowledgePresentation,
    viewIndex,
  });

  it("accepts a method chain whose references all resolve", () => {
    expect(() => validateMethodChainContract(chain, methodChainContext())).not.toThrow();
  });

  it("rejects an entryNodeIds entry absent from nodes.json", () => {
    expect(() =>
      validateMethodChainContract({ ...chain, entryNodeIds: ["n_phantom"] }, methodChainContext()),
    ).toThrow(/n_phantom/);
  });

  it("rejects a steps entry absent from nodes.json", () => {
    expect(() =>
      validateMethodChainContract(
        { ...chain, steps: [...chain.steps, { nodeId: "n_phantom", role: "action" }] },
        methodChainContext(),
      ),
    ).toThrow(/n_phantom/);
  });

  it("rejects a transitions edgeId absent from edges.json", () => {
    expect(() =>
      validateMethodChainContract(
        { ...chain, transitions: [{ fromNodeId: "n_one", toNodeId: "n_two", edgeId: "e_phantom" }] },
        methodChainContext(),
      ),
    ).toThrow(/e_phantom/);
  });

  it("rejects a transition whose edge endpoints disagree with fromNodeId and toNodeId", () => {
    expect(() =>
      validateMethodChainContract(
        { ...chain, transitions: [{ fromNodeId: "n_two", toNodeId: "n_one", edgeId: "e_one" }] },
        methodChainContext(),
      ),
    ).toThrow(/端点/);
  });

  it("rejects a branches fromNodeId absent from nodes.json", () => {
    expect(() =>
      validateMethodChainContract(
        {
          ...chain,
          branches: [{ when: "占位", fromNodeId: "n_phantom", nodeIds: ["n_one", "n_two"], edgeIds: ["e_one"] }],
        },
        methodChainContext(),
      ),
    ).toThrow(/n_phantom/);
  });

  it("rejects a branches edgeIds entry absent from edges.json", () => {
    expect(() =>
      validateMethodChainContract(
        {
          ...chain,
          branches: [{ when: "占位", fromNodeId: "n_one", nodeIds: ["n_one", "n_two"], edgeIds: ["e_phantom"] }],
        },
        methodChainContext(),
      ),
    ).toThrow(/e_phantom/);
  });

  it("rejects a branch whose edge count disagrees with its node sequence", () => {
    expect(() =>
      validateMethodChainContract(
        {
          ...chain,
          branches: [{ when: "占位", fromNodeId: "n_one", nodeIds: ["n_one", "n_two"], edgeIds: [] }],
        },
        methodChainContext(),
      ),
    ).toThrow(/边数量/);
  });

  it("rejects a branch edge whose endpoints disagree with adjacent branch nodes", () => {
    expect(() =>
      validateMethodChainContract(
        {
          ...chain,
          branches: [{ when: "占位", fromNodeId: "n_one", nodeIds: ["n_two", "n_one"], edgeIds: ["e_one"] }],
        },
        methodChainContext(),
      ),
    ).toThrow(/端点/);
  });

  it("rejects a phases nodeIds entry absent from nodes.json", () => {
    expect(() =>
      validateMethodChainContract(
        { ...chain, phases: [{ key: "phase-one", title: "阶段一", nodeIds: ["n_phantom"] }] },
        methodChainContext(),
      ),
    ).toThrow(/n_phantom/);
  });

  it("includes the method chain's file name in every failure message", () => {
    const error = (() => {
      try {
        validateMethodChainContract({ ...chain, entryNodeIds: ["n_phantom"] }, methodChainContext());
        return null;
      } catch (caught) {
        return caught as Error;
      }
    })();
    expect(error?.message).toContain("views/fixture-chain.json");
  });

  it("binds the loaded JSON to the requested view path and unique index entry", () => {
    const secondEntry = { ...viewIndex.entries[1]!, viewKey: "second-chain" };
    const index = { ...viewIndex, entries: [...viewIndex.entries, secondEntry] };
    expect(() => validateMethodChainContract(
      { ...chain, key: "second-chain" },
      { ...methodChainContext("first-chain"), viewIndex: index },
    )).toThrow(/views\/first-chain\.json/);

    expect(() => validateMethodChainContract(
      chain,
      {
        ...methodChainContext(),
        viewIndex: {
          ...viewIndex,
          entries: viewIndex.entries.map((entry) => entry.type === "method-chain" ? { ...entry, priority: 99 } : entry),
        },
      },
    )).toThrow(/views\/fixture-chain\.json/);

    expect(() => validateMethodChainContract(
      chain,
      { ...methodChainContext(), viewIndex: { ...viewIndex, entries: [viewIndex.entries[0]!] } },
    )).toThrow(/views\/index\.json/);

    expect(() => validateMethodChainContract(
      chain,
      {
        ...methodChainContext(),
        viewIndex: {
          ...viewIndex,
          entries: [...viewIndex.entries, { ...viewIndex.entries[1]!, viewKey: chain.key }],
        },
      },
    )).toThrow(/views\/index\.json/);
  });
});
