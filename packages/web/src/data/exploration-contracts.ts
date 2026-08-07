import type { BookRuntime } from "@bkg/schema/src/book-runtime.js";
import type { KnowledgePresentation } from "@bkg/schema/src/canvas-runtime.js";
import type { KnowledgeEdge, KnowledgeNode } from "@bkg/schema/src/knowledge.js";
import type { MethodChainRuntime } from "@bkg/schema/src/method-chain-runtime.js";
import type { Collection } from "@bkg/schema/src/runtime.js";
import type { SourceSpan } from "@bkg/schema/src/source.js";
import type { ViewIndex } from "@bkg/schema/src/view-index.js";

/**
 * Everything a unified explore route needs, already Zod-validated file by file. Each file's own
 * schema only proves internal consistency; nothing yet proves an id in one file resolves inside
 * another. That's what `validateExplorationDataset` checks before any renderer sees this data.
 */
export type ExplorationDataset = {
  readonly collection: Collection;
  readonly books: readonly BookRuntime[];
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly sources: readonly SourceSpan[];
  readonly knowledgePresentation: KnowledgePresentation;
  readonly viewIndex: ViewIndex;
};

/** Every failure names the offending file and id so a broken deploy is diagnosable from the message alone. */
function fail(file: string, message: string): never {
  throw new Error(`${file}：${message}`);
}

function validateViewGuideContract(
  guide: NonNullable<KnowledgePresentation["presets"][number]["guide"]>,
  file: string,
  nodeIds: ReadonlySet<string>,
  edgeById: ReadonlyMap<string, KnowledgeEdge>,
  sourceKeys: ReadonlySet<string>,
): void {
  for (const step of guide.steps) {
    for (const nodeId of step.nodeIds) {
      if (!nodeIds.has(nodeId)) fail(file, `guide step ${step.key} 引用了不存在的节点：${nodeId}`);
    }
    for (const edgeId of step.edgeIds) {
      const edge = edgeById.get(edgeId);
      if (!edge) fail(file, `guide step ${step.key} 引用了不存在的边：${edgeId}`);
      if (!step.nodeIds.includes(edge.from) && !step.nodeIds.includes(edge.to)) {
        fail(file, `guide step ${step.key} 的边 ${edgeId} 不接触该步骤节点`);
      }
    }
    for (const sourceKey of step.sourceKeys) {
      if (!sourceKeys.has(sourceKey)) fail(file, `guide step ${step.key} 引用了不存在的来源：${sourceKey}`);
    }
  }
  for (const statement of [...guide.conditions, ...guide.limitations]) {
    for (const sourceKey of statement.sourceKeys) {
      if (!sourceKeys.has(sourceKey)) fail(file, `guide statement 引用了不存在的来源：${sourceKey}`);
    }
  }
}

export function validateExplorationDataset(dataset: ExplorationDataset): void {
  const { collection, books, nodes, edges, sources, knowledgePresentation, viewIndex } = dataset;
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edgeIds = new Set(edges.map((edge) => edge.id));
  const sourceKeys = new Set(sources.map((source) => source.key));
  const bookKeySet = new Set(collection.bookKeys);

  if (knowledgePresentation.routeKey !== collection.routeKey) {
    fail(
      "knowledge-canvas.json",
      `routeKey 与 collection.json 不一致：${knowledgePresentation.routeKey} ≠ ${collection.routeKey}`,
    );
  }
  if (viewIndex.routeKey !== collection.routeKey) {
    fail("views/index.json", `routeKey 与 collection.json 不一致：${viewIndex.routeKey} ≠ ${collection.routeKey}`);
  }

  const bookByKey = new Map(books.map((book) => [book.key, book]));
  for (const bookKey of collection.bookKeys) {
    if (!bookByKey.has(bookKey)) fail("collection.json", `bookKeys 引用了不存在的书籍：${bookKey}`);
  }

  for (const book of books) {
    const file = `books/${book.key}.json`;
    for (const nodeId of book.nodeIds) {
      if (!nodeIds.has(nodeId)) fail(file, `nodeIds 引用了不存在的节点：${nodeId}`);
    }
    for (const edgeId of book.internalEdgeIds) {
      if (!edgeIds.has(edgeId)) fail(file, `internalEdgeIds 引用了不存在的边：${edgeId}`);
    }
    for (const edgeId of book.canvas.edgeIds) {
      if (!edgeIds.has(edgeId)) fail(file, `canvas.edgeIds 引用了不存在的边：${edgeId}`);
    }
  }

  for (const node of nodes) {
    if (node.bookKey !== null && !bookKeySet.has(node.bookKey)) {
      fail("nodes.json", `节点 ${node.id} 引用了不属于本 Collection 的书籍：${node.bookKey}`);
    }
    for (const sourceKey of node.sourceKeys) {
      if (!sourceKeys.has(sourceKey)) fail("nodes.json", `节点 ${node.id} 引用了不存在的来源：${sourceKey}`);
    }
  }

  for (const edge of edges) {
    if (!nodeIds.has(edge.from)) fail("edges.json", `关系 ${edge.id} 引用了不存在的节点：${edge.from}`);
    if (!nodeIds.has(edge.to)) fail("edges.json", `关系 ${edge.id} 引用了不存在的节点：${edge.to}`);
    for (const sourceKey of edge.evidenceSourceKeys) {
      if (!sourceKeys.has(sourceKey)) fail("edges.json", `关系 ${edge.id} 引用了不存在的来源：${sourceKey}`);
    }
  }

  for (const preset of knowledgePresentation.presets) {
    const file = `knowledge-canvas.json（preset=${preset.key}）`;
    for (const group of preset.groups) {
      for (const nodeId of group.nodeIds) {
        if (!nodeIds.has(nodeId)) fail(file, `分组 ${group.key} 引用了不存在的节点：${nodeId}`);
      }
    }
    for (const nodeId of Object.keys(preset.positions)) {
      if (!nodeIds.has(nodeId)) fail(file, `positions 引用了不存在的节点：${nodeId}`);
    }
    for (const nodeId of preset.focusNodeIds) {
      if (!nodeIds.has(nodeId)) fail(file, `focusNodeIds 引用了不存在的节点：${nodeId}`);
    }
    for (const nodeId of preset.fitNodeIds) {
      if (!nodeIds.has(nodeId)) fail(file, `fitNodeIds 引用了不存在的节点：${nodeId}`);
    }
    for (const edgeId of preset.highlightEdgeIds) {
      if (!edgeIds.has(edgeId)) fail(file, `highlightEdgeIds 引用了不存在的边：${edgeId}`);
    }
    for (const edgeId of preset.layoutEdgeIds) {
      if (!edgeIds.has(edgeId)) fail(file, `layoutEdgeIds 引用了不存在的边：${edgeId}`);
    }
    for (const link of preset.supportLinks) {
      if (!nodeIds.has(link.fromNodeId)) {
        fail(file, `supportLinks 引用了不存在的节点：${link.fromNodeId}`);
      }
      if (!nodeIds.has(link.toSynthesisNodeId)) {
        fail(file, `supportLinks 引用了不存在的节点：${link.toSynthesisNodeId}`);
      }
    }
    if (preset.guide !== null) {
      validateViewGuideContract(preset.guide, file, nodeIds, new Map(edges.map((edge) => [edge.id, edge])), sourceKeys);
    }
  }

  const presetKeys = new Set(knowledgePresentation.presets.map((preset) => preset.key));
  for (const entry of viewIndex.entries) {
    if (entry.type === "canvas" && (entry.presetKey === null || !presetKeys.has(entry.presetKey))) {
      fail("views/index.json", `entry 引用了不存在的 Canvas preset：${entry.presetKey}`);
    }
  }
}

/**
 * A MethodChain is fetched independently, per viewKey, so it is validated separately from the
 * rest of the dataset rather than folded into `validateExplorationDataset`.
 */
export function validateMethodChainContract(
  chain: MethodChainRuntime,
  dataset: Pick<ExplorationDataset, "nodes" | "edges"> & Partial<Pick<ExplorationDataset, "sources">>,
): void {
  const nodeIds = new Set(dataset.nodes.map((node) => node.id));
  const edgeById = new Map(dataset.edges.map((edge) => [edge.id, edge]));
  const file = `views/${chain.key}.json`;
  const sourceKeys = new Set((dataset.sources ?? []).map((source) => source.key));

  for (const nodeId of chain.entryNodeIds) {
    if (!nodeIds.has(nodeId)) fail(file, `entryNodeIds 引用了不存在的节点：${nodeId}`);
  }
  for (const step of chain.steps) {
    if (!nodeIds.has(step.nodeId)) fail(file, `steps 引用了不存在的节点：${step.nodeId}`);
  }
  for (const transition of chain.transitions) {
    if (!nodeIds.has(transition.fromNodeId)) {
      fail(file, `transitions 引用了不存在的节点：${transition.fromNodeId}`);
    }
    if (!nodeIds.has(transition.toNodeId)) {
      fail(file, `transitions 引用了不存在的节点：${transition.toNodeId}`);
    }
    const edge = edgeById.get(transition.edgeId);
    if (!edge) fail(file, `transitions 引用了不存在的边：${transition.edgeId}`);
    if (edge.from !== transition.fromNodeId || edge.to !== transition.toNodeId) {
      fail(file, `transition ${transition.edgeId} 的边端点与声明顺序不一致`);
    }
  }
  for (const branch of chain.branches) {
    if (!nodeIds.has(branch.fromNodeId)) fail(file, `branches 引用了不存在的节点：${branch.fromNodeId}`);
    for (const nodeId of branch.nodeIds) {
      if (!nodeIds.has(nodeId)) fail(file, `branches 引用了不存在的节点：${nodeId}`);
    }
    if (branch.edgeIds.length !== Math.max(0, branch.nodeIds.length - 1)) {
      fail(file, "branch 的边数量必须与相邻节点一一对应");
    }
    for (const [index, edgeId] of branch.edgeIds.entries()) {
      const edge = edgeById.get(edgeId);
      if (!edge) fail(file, `branches 引用了不存在的边：${edgeId}`);
      if (edge.from !== branch.nodeIds[index] || edge.to !== branch.nodeIds[index + 1]) {
        fail(file, `branch ${edgeId} 的边端点与节点顺序不一致`);
      }
    }
  }
  for (const phase of chain.phases) {
    for (const nodeId of phase.nodeIds) {
      if (!nodeIds.has(nodeId)) fail(file, `phases 引用了不存在的节点：${nodeId}`);
    }
  }
  validateViewGuideContract(chain.guide, file, nodeIds, edgeById, sourceKeys.size === 0 ? new Set(chain.guide.steps.flatMap((step) => step.sourceKeys)) : sourceKeys);
}
