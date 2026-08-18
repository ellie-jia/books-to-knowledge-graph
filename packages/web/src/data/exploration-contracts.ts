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

function sortedUnique<T extends string>(values: readonly T[]): T[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function nodeMetadata(
  nodeIds: readonly string[],
  nodes: ReadonlyMap<string, KnowledgeNode>,
  file: string,
): { readonly bookKeys: string[]; readonly nodeIds: string[] } {
  const resolved = nodeIds.map((nodeId) => {
    const node = nodes.get(nodeId);
    if (!node) fail(file, `ViewIndex 引用了不存在的节点：${nodeId}`);
    return node;
  });
  return {
    bookKeys: sortedUnique(
      resolved.flatMap((node) => node.bookKey === null ? [] : [node.bookKey]),
    ),
    nodeIds: sortedUnique(nodeIds),
  };
}

function relationTypes(
  edgeIds: readonly string[],
  edges: ReadonlyMap<string, KnowledgeEdge>,
  file: string,
): KnowledgeEdge["type"][] {
  return sortedUnique(edgeIds.map((edgeId) => {
    const edge = edges.get(edgeId);
    if (!edge) fail(file, `ViewIndex 引用了不存在的边：${edgeId}`);
    return edge.type;
  }));
}

function canonicalCanvasEntry(
  preset: KnowledgePresentation["presets"][number],
  nodes: ReadonlyMap<string, KnowledgeNode>,
  edges: ReadonlyMap<string, KnowledgeEdge>,
): ViewIndex["entries"][number] {
  const nodeIds = sortedUnique(Object.keys(preset.positions));
  const metadata = nodeMetadata(nodeIds, nodes, `knowledge-canvas.json（preset=${preset.key}）`);
  return {
    viewKey: "knowledge-canvas",
    presetKey: preset.key,
    type: "canvas",
    kind: preset.kind,
    title: preset.title,
    priority: preset.priority,
    requiredForRelease: preset.requiredForRelease,
    quickAccess: preset.quickAccess,
    conclusion: preset.guide?.conclusion ?? null,
    reason: preset.reason,
    bookKeys: metadata.bookKeys,
    nodeIds: metadata.nodeIds,
    nodeCount: metadata.nodeIds.length,
    relationTypes: relationTypes(preset.layoutEdgeIds, edges, `knowledge-canvas.json（preset=${preset.key}）`),
  };
}

function assertJsonEqual(file: string, label: string, actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(file, `${label} 与运行时规范重建结果不一致`);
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
  if (bookByKey.size !== books.length) fail("books/*.json", "BookRuntime 的 bookKey 不得重复");
  for (const bookKey of collection.bookKeys) {
    if (!bookByKey.has(bookKey)) fail("collection.json", `bookKeys 引用了不存在的书籍：${bookKey}`);
  }
  if (bookByKey.size !== collection.bookKeys.length || [...bookByKey.keys()].some((key) => !bookKeySet.has(key))) {
    fail("collection.json", "bookKeys 必须与已加载的 BookRuntime 集合完全一致");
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

  const expectedBooks = books
    .map((book) => ({ bookKey: book.key, title: book.title, displayIndex: book.displayIndex }))
    .sort((left, right) => left.displayIndex - right.displayIndex || left.bookKey.localeCompare(right.bookKey));
  assertJsonEqual("views/index.json", "books", viewIndex.books, expectedBooks);
  if (viewIndex.totalNodeCount !== nodes.length) {
    fail("views/index.json", `totalNodeCount 必须等于 nodes.json.length：${viewIndex.totalNodeCount} ≠ ${nodes.length}`);
  }

  const presetKeys = new Set(knowledgePresentation.presets.map((preset) => preset.key));
  for (const entry of viewIndex.entries) {
    if (entry.type === "canvas" && (entry.presetKey === null || !presetKeys.has(entry.presetKey))) {
      fail("views/index.json", `entry 引用了不存在的 Canvas preset：${entry.presetKey}`);
    }
  }
  const actualCanvasEntries = viewIndex.entries.filter((entry) => entry.type === "canvas");
  const expectedCanvasEntries = knowledgePresentation.presets.map((preset) =>
    canonicalCanvasEntry(preset, new Map(nodes.map((node) => [node.id, node])), new Map(edges.map((edge) => [edge.id, edge]))),
  );
  if (actualCanvasEntries.length !== expectedCanvasEntries.length) {
    fail("views/index.json", "Canvas entry inventory 与 knowledge-canvas.json 不一致");
  }
  for (const expected of expectedCanvasEntries) {
    const actual = actualCanvasEntries.find((entry) => entry.presetKey === expected.presetKey);
    if (!actual) fail("views/index.json", `缺少 Canvas entry：${expected.presetKey}`);
    assertJsonEqual("views/index.json", `Canvas entry ${expected.presetKey}`, actual, expected);
  }
}

/**
 * A MethodChain is fetched independently, per viewKey, so it is validated separately from the
 * rest of the dataset rather than folded into `validateExplorationDataset`.
 */
export function validateMethodChainContract(
  chain: MethodChainRuntime,
  dataset: Pick<ExplorationDataset, "nodes" | "edges" | "sources" | "knowledgePresentation" | "viewIndex"> & {
    readonly expectedViewKey: string;
  },
): void {
  const nodeIds = new Set(dataset.nodes.map((node) => node.id));
  const edgeById = new Map(dataset.edges.map((edge) => [edge.id, edge]));
  const file = `views/${dataset.expectedViewKey}.json`;
  const sourceKeys = new Set(dataset.sources.map((source) => source.key));

  if (chain.key !== dataset.expectedViewKey) {
    fail(file, `chain.key 与请求路径不一致：${chain.key} ≠ ${dataset.expectedViewKey}`);
  }
  if (dataset.viewIndex.routeKey !== dataset.knowledgePresentation.routeKey) {
    fail("views/index.json", "routeKey 与 knowledge-canvas.json 不一致");
  }
  const matchingEntries = dataset.viewIndex.entries.filter(
    (entry) => entry.type === "method-chain" && entry.viewKey === dataset.expectedViewKey,
  );
  if (matchingEntries.length !== 1) {
    fail("views/index.json", `MethodChain entry 数量必须为 1：${dataset.expectedViewKey}`);
  }

  for (const nodeId of chain.entryNodeIds) {
    if (!nodeIds.has(nodeId)) fail(file, `entryNodeIds 引用了不存在的节点：${nodeId}`);
  }
  for (const step of chain.steps) {
    if (!nodeIds.has(step.nodeId)) fail(file, `steps 引用了不存在的节点：${step.nodeId}`);
  }
  const mainStepIds = chain.steps.map((step) => step.nodeId);
  if (new Set(mainStepIds).size !== mainStepIds.length) fail(file, "steps 的 nodeId 必须唯一");
  if (new Set(chain.entryNodeIds).size !== chain.entryNodeIds.length) fail(file, "entryNodeIds 必须唯一");
  for (const entryNodeId of chain.entryNodeIds) {
    if (!mainStepIds.includes(entryNodeId)) fail(file, `entryNodeIds 必须属于 steps：${entryNodeId}`);
  }
  if (chain.transitions.length !== Math.max(0, chain.steps.length - 1)) fail(file, "transitions 数量必须等于 steps.length - 1");
  chain.transitions.forEach((transition, index) => {
    if (transition.fromNodeId !== mainStepIds[index] || transition.toNodeId !== mainStepIds[index + 1]) {
      fail(file, `transition ${transition.edgeId} 必须连接主链相邻步骤，端点顺序不一致`);
    }
  });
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
  const branchNodeIds = chain.branches.flatMap((branch) => branch.nodeIds);
  if (new Set(branchNodeIds).size !== branchNodeIds.length) fail(file, "branch nodeIds 必须全局唯一");
  const branchNodeSet = new Set(branchNodeIds);
  for (const [branchIndex, branch] of chain.branches.entries()) {
    if (!nodeIds.has(branch.fromNodeId)) fail(file, `branches 引用了不存在的节点：${branch.fromNodeId}`);
    if (!mainStepIds.includes(branch.fromNodeId) && !branchNodeSet.has(branch.fromNodeId)) fail(file, `branch ${branchIndex} 的 origin 不属于主链或分支节点：${branch.fromNodeId}`);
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
  if (branchNodeIds.some((nodeId) => mainStepIds.includes(nodeId))) fail(file, "branch nodeIds 不得与主链 steps 重叠");
  const phaseNodeIds = new Set<string>();
  const phaseKeys = new Set<string>();
  for (const phase of chain.phases) {
    if (phaseKeys.has(phase.key)) fail(file, `phase key 不得重复：${phase.key}`);
    phaseKeys.add(phase.key);
    for (const nodeId of phase.nodeIds) {
      if (!nodeIds.has(nodeId)) fail(file, `phases 引用了不存在的节点：${nodeId}`);
      if (!mainStepIds.includes(nodeId)) fail(file, `phase nodeId 必须属于主链：${nodeId}`);
      if (phaseNodeIds.has(nodeId)) fail(file, `phase nodeId 不得重复：${nodeId}`);
      phaseNodeIds.add(nodeId);
    }
  }
  validateViewGuideContract(chain.guide, file, nodeIds, edgeById, sourceKeys);
  const guideMainStepIds = chain.guide.steps.flatMap((step) => step.nodeIds.filter((nodeId) => mainStepIds.includes(nodeId)));
  if (guideMainStepIds.length !== mainStepIds.length || new Set(guideMainStepIds).size !== mainStepIds.length || guideMainStepIds.some((nodeId, index) => nodeId !== mainStepIds[index])) {
    fail(file, "guide.steps 必须按声明顺序完整覆盖 MethodChain 主链，允许相邻节点归入同一 guide block");
  }
  const branchOriginIndexes = new Map<string, number[]>();
  chain.branches.forEach((branch, index) => {
    const bucket = branchOriginIndexes.get(branch.fromNodeId) ?? [];
    bucket.push(index);
    branchOriginIndexes.set(branch.fromNodeId, bucket);
  });
  const branchVisiting = new Set<number>();
  const branchVisited = new Set<number>();
  const visitBranch = (index: number): void => {
    if (branchVisiting.has(index)) fail(file, `branch origin 图存在环：${index}`);
    if (branchVisited.has(index)) return;
    branchVisiting.add(index);
    for (const nodeId of chain.branches[index]!.nodeIds) for (const nested of branchOriginIndexes.get(nodeId) ?? []) visitBranch(nested);
    branchVisiting.delete(index);
    branchVisited.add(index);
  };
  chain.branches.forEach((branch, index) => { if (mainStepIds.includes(branch.fromNodeId)) visitBranch(index); });
  if (branchVisited.size !== chain.branches.length) fail(file, "存在无法从主链到达的分支");
  if (chain.phases.length > 0 && phaseNodeIds.size !== mainStepIds.length) fail(file, "非空 phases 必须恰好覆盖每个主链节点一次");

  const methodNodeIds = sortedUnique([
    ...chain.steps.map((step) => step.nodeId),
    ...chain.branches.flatMap((branch) => branch.nodeIds),
  ]);
  const methodEdgeIds = sortedUnique([
    ...chain.transitions.map((transition) => transition.edgeId),
    ...chain.branches.flatMap((branch) => branch.edgeIds),
  ]);
  const metadata = nodeMetadata(methodNodeIds, new Map(dataset.nodes.map((node) => [node.id, node])), file);
  const canvasPriorities = dataset.knowledgePresentation.presets.map((preset) => preset.priority);
  const methodKeys = dataset.viewIndex.entries
    .filter((entry) => entry.type === "method-chain")
    .map((entry) => entry.viewKey)
    .sort((left, right) => left.localeCompare(right));
  const methodIndex = methodKeys.indexOf(dataset.expectedViewKey);
  if (methodIndex < 0) fail("views/index.json", `缺少 MethodChain 排序位置：${dataset.expectedViewKey}`);
  const expectedEntry: ViewIndex["entries"][number] = {
    viewKey: dataset.expectedViewKey,
    presetKey: null,
    type: "method-chain",
    kind: null,
    title: chain.title,
    priority: Math.max(...canvasPriorities) + 1 + methodIndex,
    requiredForRelease: chain.requiredForRelease,
    quickAccess: false,
    conclusion: chain.guide.conclusion,
    reason: chain.goal,
    bookKeys: metadata.bookKeys,
    nodeIds: metadata.nodeIds,
    nodeCount: metadata.nodeIds.length,
    relationTypes: relationTypes(methodEdgeIds, edgeById, file),
  };
  assertJsonEqual(file, `MethodChain entry ${dataset.expectedViewKey}`, matchingEntries[0], expectedEntry);
}
