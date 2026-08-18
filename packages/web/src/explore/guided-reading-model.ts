import type { BookRuntime, CanvasRuntimePreset, KnowledgeEdge, KnowledgeNode, MethodChainRole, MethodChainRuntime, ViewIndex } from "@bkg/schema";
import type { MethodChainModel } from "./method-chain-model.js";
import type { GuidedBookRef, GuidedNodeRef, ViewGuideEvidenceModel } from "./view-guide-model.js";

export type GuidedReadingCategory = "question" | "cross-book" | "method";

type GuidedCoverage<C extends GuidedReadingCategory> = C extends "question"
  ? { readonly kind: "question"; readonly nodeCount: number }
  : C extends "cross-book"
    ? { readonly kind: "cross-book"; readonly coreNodeCount: number; readonly contextNodeCount: number }
    : { readonly kind: "method"; readonly stepCount: number };

export type GuidedReadingBase<C extends GuidedReadingCategory = GuidedReadingCategory> = {
  readonly category: C;
  readonly title: string;
  readonly purpose: string;
  readonly requiredForRelease: boolean;
  readonly coverage: GuidedCoverage<C>;
  readonly books: readonly GuidedBookRef[];
  readonly conclusion: string;
  readonly summary: string;
  readonly roleShape: readonly { readonly role: MethodChainRole; readonly count: number }[];
  readonly conditions: ViewGuideEvidenceModel["conditions"];
  readonly limitations: ViewGuideEvidenceModel["limitations"];
};

export type QuestionReadingModel = GuidedReadingBase<"question"> & {
  readonly category: "question";
  readonly steps: ViewGuideEvidenceModel["steps"];
  readonly figurePreset: CanvasRuntimePreset;
};

export type PathTransition = {
  readonly edgeId: string;
  readonly fromNodeId: string;
  readonly toNodeId: string;
  readonly type: KnowledgeEdge["type"];
  readonly explanation: string;
  readonly fromNodeTitle: string;
  readonly toNodeTitle: string;
  readonly fromBook: GuidedBookRef | null;
  readonly toBook: GuidedBookRef | null;
  readonly crossBook: boolean;
};

export type GuidedMethodBranch = {
  readonly when: string;
  readonly fromNode: GuidedNodeRef;
  readonly steps: readonly GuidedMethodBranchStep[];
};

export type GuidedMethodBranchStep = {
  readonly node: GuidedNodeRef;
  readonly incomingTransition: PathTransition | null;
  readonly branches: readonly GuidedMethodBranch[];
};

export type MethodPathNode = {
  readonly node: GuidedNodeRef;
  readonly role: MethodChainRole;
  readonly isEntry: boolean;
  readonly phase: { readonly key: string; readonly title: string } | null;
  readonly transitionsAfter: readonly PathTransition[];
  readonly branches: readonly GuidedMethodBranch[];
};

export type GuidedPathBlock = ViewGuideEvidenceModel["steps"][number] & {
  readonly index: number;
  readonly methodNodes: readonly MethodPathNode[];
  readonly transitionsAfter: readonly PathTransition[];
};

export type PathReadingModel = (GuidedReadingBase<"cross-book"> | GuidedReadingBase<"method">) & {
  readonly blocks: readonly GuidedPathBlock[];
  readonly contextNodes: readonly GuidedNodeRef[];
};

function dataError(message: string): never {
  throw new Error(`导读数据契约错误：${message}`);
}

function resolveBooks(entry: ViewIndex["entries"][number], booksByKey: ReadonlyMap<string, BookRuntime>): GuidedBookRef[] {
  return entry.bookKeys
    .map((key) => {
      const book = booksByKey.get(key);
      if (!book) dataError(`entry ${entry.viewKey} 缺少书籍 ${key}`);
      return {
        key: book.key,
        title: book.title,
        displayIndex: book.displayIndex,
        colorToken: book.colorToken,
      };
    })
    .sort((left, right) => left.displayIndex - right.displayIndex || left.key.localeCompare(right.key));
}

function resolveNode(id: string, nodesById: ReadonlyMap<string, KnowledgeNode>, booksByKey: ReadonlyMap<string, BookRuntime>): GuidedNodeRef {
  const node = nodesById.get(id);
  if (!node) dataError(`缺少节点 ${id}`);
  if (node.bookKey === null) return { id, title: node.title, summary: node.summary, book: null };
  const book = booksByKey.get(node.bookKey);
  if (!book) dataError(`节点 ${id} 缺少书籍 ${node.bookKey}`);
  return {
    id,
    title: node.title,
    summary: node.summary,
    book: { key: book.key, title: book.title, displayIndex: book.displayIndex, colorToken: book.colorToken },
  };
}

function transition(
  edgeId: string,
  fromNodeId: string,
  toNodeId: string,
  edgesById: ReadonlyMap<string, KnowledgeEdge>,
  nodesById: ReadonlyMap<string, KnowledgeNode>,
  booksByKey: ReadonlyMap<string, BookRuntime>,
): PathTransition {
  const edge = edgesById.get(edgeId);
  if (!edge) dataError(`缺少关系 ${edgeId}`);
  if (!((edge.from === fromNodeId && edge.to === toNodeId) || (edge.from === toNodeId && edge.to === fromNodeId))) {
    dataError(`关系 ${edgeId} 未连接声明的节点 ${fromNodeId} 与 ${toNodeId}`);
  }
  const from = resolveNode(fromNodeId, nodesById, booksByKey);
  const to = resolveNode(toNodeId, nodesById, booksByKey);
  return {
    edgeId,
    fromNodeId,
    toNodeId,
    type: edge.type,
    explanation: edge.explanation,
    fromNodeTitle: from.title,
    toNodeTitle: to.title,
    fromBook: from.book,
    toBook: to.book,
    crossBook: from.book?.key !== to.book?.key,
  };
}

function baseFields(
  category: "question" | "cross-book",
  entry: ViewIndex["entries"][number],
  guide: ViewGuideEvidenceModel,
  books: readonly GuidedBookRef[],
): GuidedReadingBase<"question"> | GuidedReadingBase<"cross-book"> {
  return {
    category,
    title: entry.title,
    purpose: entry.reason,
    requiredForRelease: entry.requiredForRelease,
    coverage: category === "question"
      ? { kind: "question", nodeCount: 0 }
      : { kind: "cross-book", coreNodeCount: 0, contextNodeCount: 0 },
    books,
    conclusion: guide.conclusion,
    summary: guide.summary,
    roleShape: [],
    conditions: guide.conditions,
    limitations: guide.limitations,
  } as GuidedReadingBase<"question"> | GuidedReadingBase<"cross-book">;
}

export function resolveGuidedEntry(
  viewIndex: ViewIndex,
  target: { readonly type: "canvas"; readonly presetKey: string } | { readonly type: "method-chain"; readonly viewKey: string },
): ViewIndex["entries"][number] {
  const matches = viewIndex.entries.filter((entry) => target.type === "canvas"
    ? entry.type === "canvas" && entry.presetKey === target.presetKey
    : entry.type === "method-chain" && entry.viewKey === target.viewKey);
  if (matches.length !== 1) dataError(`target ${target.type}:${target.type === "canvas" ? target.presetKey : target.viewKey} 应恰好匹配一个 ViewIndex entry，实际 ${matches.length}`);
  return matches[0]!;
}

export function buildCanvasGuidedReadingModel(args: {
  readonly entry: ViewIndex["entries"][number];
  readonly preset: CanvasRuntimePreset;
  readonly guide: ViewGuideEvidenceModel;
  readonly nodesById: ReadonlyMap<string, KnowledgeNode>;
  readonly edgesById: ReadonlyMap<string, KnowledgeEdge>;
  readonly booksByKey: ReadonlyMap<string, BookRuntime>;
}): QuestionReadingModel | PathReadingModel {
  const { entry, preset, guide, nodesById, edgesById, booksByKey } = args;
  const books = resolveBooks(entry, booksByKey);
  const category = preset.kind === "common-question" || preset.kind === "multi-perspective"
    ? "question"
    : preset.kind === "local-bridge" || preset.kind === "layered" ? "cross-book" : null;
  if (!category) dataError(`Canvas kind ${preset.kind} 不能作为 guided reading target`);
  const base = baseFields(category, entry, guide, books);
  if (category === "question") {
    return { ...base, category, coverage: { kind: "question", nodeCount: Object.keys(preset.positions).length }, steps: guide.steps, figurePreset: preset };
  }

  const coreIds = new Set<string>();
  for (const step of guide.steps) {
    for (const id of step.nodes.map((node) => node.id)) {
      const raw = nodesById.get(id);
      if (!raw) dataError(`guide context 缺少节点 ${id}`);
      if (raw.provenance !== "ai_synthesis") coreIds.add(id);
    }
  }
  const positionedIds = new Set(Object.keys(preset.positions));
  const contextNodes = [...positionedIds]
    .filter((id) => !coreIds.has(id))
    .map((id) => resolveNode(id, nodesById, booksByKey))
    .filter((node) => node.book !== null);
  const blockDrafts = guide.steps.map((step, index) => {
    const next = guide.steps[index + 1];
    const currentIds = new Set(step.nodes.map((node) => node.id));
    const nextIds = new Set(next?.nodes.map((node) => node.id) ?? []);
    const candidateEdgeIds = new Set([...(step.edgeIds ?? []), ...(next?.edgeIds ?? [])]);
    for (const edgeId of candidateEdgeIds) if (!edgesById.has(edgeId)) dataError(`guide context 缺少关系 ${edgeId}`);
    const transitionsAfter = [...candidateEdgeIds]
      .map((edgeId) => edgesById.get(edgeId))
      .filter((edge): edge is KnowledgeEdge => edge !== undefined)
      .filter((edge) => (currentIds.has(edge.from) && nextIds.has(edge.to)) || (currentIds.has(edge.to) && nextIds.has(edge.from)))
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((edge) => {
        const fromNodeId = currentIds.has(edge.from) ? edge.from : edge.to;
        const toNodeId = fromNodeId === edge.from ? edge.to : edge.from;
        return transition(edge.id, fromNodeId, toNodeId, edgesById, nodesById, booksByKey);
      });
    return { ...step, index, methodNodes: [], transitionsAfter };
  });
  return {
    ...base,
    category,
    coverage: { kind: "cross-book", coreNodeCount: coreIds.size, contextNodeCount: contextNodes.length },
    blocks: blockDrafts,
    contextNodes,
  };
}

export function buildMethodGuidedReadingModel(args: {
  readonly entry: ViewIndex["entries"][number];
  readonly chain: MethodChainRuntime;
  readonly chainModel: MethodChainModel;
  readonly guide: ViewGuideEvidenceModel;
  readonly booksByKey: ReadonlyMap<string, BookRuntime>;
}): PathReadingModel {
  const { entry, chain, chainModel, guide, booksByKey } = args;
  const books = resolveBooks(entry, booksByKey);
  const allGuideNodes = new Map(guide.steps.flatMap((step) => step.nodes).map((node) => [node.id, node]));
  const methodNodeIds = new Set(chain.steps.map((step) => step.nodeId));
  const blockByNodeId = new Map<string, number>();
  const blockDrafts = guide.steps.map((step, index) => {
    const runtimeSteps = chain.steps.filter((runtimeStep) => step.nodes.some((node) => node.id === runtimeStep.nodeId));
    for (const runtimeStep of runtimeSteps) {
      if (blockByNodeId.has(runtimeStep.nodeId)) dataError(`方法节点 ${runtimeStep.nodeId} 被多个 guide block 覆盖`);
      blockByNodeId.set(runtimeStep.nodeId, index);
    }
    return { ...step, index, methodNodeIds: runtimeSteps.map((runtimeStep) => runtimeStep.nodeId) };
  });
  for (const nodeId of methodNodeIds) if (!blockByNodeId.has(nodeId)) dataError(`方法节点 ${nodeId} 没有 guide block 覆盖`);

  const edgeById = new Map<string, KnowledgeEdge>();
  for (const item of chainModel.transitions) edgeById.set(item.edge.id, item.edge);
  for (const item of chainModel.branches) for (const step of item.steps) if (step.incomingEdge) edgeById.set(step.incomingEdge.id, step.incomingEdge);
  const pathTransition = (edgeId: string, fromNodeId: string, toNodeId: string): PathTransition => {
    const edge = edgeById.get(edgeId);
    if (!edge) dataError(`缺少方法关系 ${edgeId}`);
    if (!((edge.from === fromNodeId && edge.to === toNodeId) || (edge.from === toNodeId && edge.to === fromNodeId))) dataError(`方法关系 ${edgeId} 未连接声明的节点`);
    const from = allGuideNodes.get(fromNodeId);
    const to = allGuideNodes.get(toNodeId);
    if (!from || !to) dataError(`方法关系 ${edgeId} 缺少 guide 节点`);
    return {
      edgeId,
      fromNodeId,
      toNodeId,
      type: edge.type,
      explanation: edge.explanation,
      fromNodeTitle: from.title,
      toNodeTitle: to.title,
      fromBook: from.book,
      toBook: to.book,
      crossBook: from.book?.key !== to.book?.key,
    };
  };

  const phaseByNodeId = new Map<string, { key: string; title: string }>();
  for (const phase of chain.phases) for (const nodeId of phase.nodeIds) {
    if (phaseByNodeId.has(nodeId)) dataError(`方法节点 ${nodeId} 重复属于阶段`);
    phaseByNodeId.set(nodeId, { key: phase.key, title: phase.title });
  }
  const allBranchNodeIds = new Set<string>();
  for (const branch of chain.branches) for (const nodeId of branch.nodeIds) {
    if (allBranchNodeIds.has(nodeId) || methodNodeIds.has(nodeId)) dataError(`分支节点 ${nodeId} 重复或与主链重叠`);
    allBranchNodeIds.add(nodeId);
  }
  const branchOrigins = new Map<string, number[]>();
  chain.branches.forEach((branch, index) => {
    if (!methodNodeIds.has(branch.fromNodeId) && !allBranchNodeIds.has(branch.fromNodeId)) dataError(`分支 ${index} 的 origin ${branch.fromNodeId} 不存在`);
    const bucket = branchOrigins.get(branch.fromNodeId) ?? [];
    bucket.push(index);
    branchOrigins.set(branch.fromNodeId, bucket);
    for (const nodeId of branch.nodeIds) if (!allGuideNodes.has(nodeId)) dataError(`分支节点 ${nodeId} 缺少 guide 节点`);
  });
  const visiting = new Set<number>();
  const visited = new Set<number>();
  const projectBranch = (branchIndex: number): GuidedMethodBranch => {
    if (visiting.has(branchIndex)) dataError(`分支 origin 图存在环：${branchIndex}`);
    if (visited.has(branchIndex)) dataError(`分支 ${branchIndex} 被重复投影`);
    visiting.add(branchIndex);
    const branch = chain.branches[branchIndex]!;
    const steps: GuidedMethodBranchStep[] = branch.nodeIds.map((nodeId, index) => {
      const node = allGuideNodes.get(nodeId);
      if (!node) dataError(`分支节点 ${nodeId} 缺少 guide 节点`);
      return {
        node,
        incomingTransition: index === 0 ? null : pathTransition(branch.edgeIds[index - 1]!, branch.nodeIds[index - 1]!, nodeId),
        branches: (branchOrigins.get(nodeId) ?? []).map(projectBranch),
      };
    });
    visiting.delete(branchIndex);
    visited.add(branchIndex);
    const fromNode = allGuideNodes.get(branch.fromNodeId);
    if (!fromNode) dataError(`分支 ${branchIndex} 的 origin 缺少 guide 节点`);
    return { when: branch.when, fromNode, steps };
  };
  const rootBranchesByNode = new Map<string, GuidedMethodBranch[]>();
  chain.branches.forEach((branch, index) => {
    if (!methodNodeIds.has(branch.fromNodeId)) return;
    const bucket = rootBranchesByNode.get(branch.fromNodeId) ?? [];
    bucket.push(projectBranch(index));
    rootBranchesByNode.set(branch.fromNodeId, bucket);
  });
  if (visited.size !== chain.branches.length) dataError("存在无法从主链到达的分支");

  const entryIds = new Set(chain.entryNodeIds);
  const methodNodeById = new Map<string, MethodPathNode & { transitionsAfter: PathTransition[] }>();
  const methodNodesByBlock = new Map<number, MethodPathNode[]>();
  for (const block of blockDrafts) {
    const runtimeSteps = chain.steps.filter((runtimeStep) => block.methodNodeIds.includes(runtimeStep.nodeId));
    const methodNodes = runtimeSteps.map((runtimeStep): MethodPathNode & { transitionsAfter: PathTransition[] } => {
      const node = allGuideNodes.get(runtimeStep.nodeId);
      if (!node) dataError(`方法节点 ${runtimeStep.nodeId} 缺少 guide 节点`);
      const projected: MethodPathNode & { transitionsAfter: PathTransition[] } = {
        node,
        role: runtimeStep.role,
        isEntry: entryIds.has(runtimeStep.nodeId),
        phase: phaseByNodeId.get(runtimeStep.nodeId) ?? null,
        transitionsAfter: [],
        branches: rootBranchesByNode.get(runtimeStep.nodeId) ?? [],
      };
      methodNodeById.set(runtimeStep.nodeId, projected);
      return projected;
    });
    methodNodesByBlock.set(block.index, methodNodes);
  }
  for (const runtimeTransition of chain.transitions) {
    const fromNode = methodNodeById.get(runtimeTransition.fromNodeId);
    if (!fromNode) dataError(`转换 ${runtimeTransition.edgeId} 的起点不在方法路径`);
    const path = pathTransition(runtimeTransition.edgeId, runtimeTransition.fromNodeId, runtimeTransition.toNodeId);
    fromNode.transitionsAfter.push(path);
  }
  const finalBlocks: GuidedPathBlock[] = blockDrafts.map(({ methodNodeIds: _methodNodeIds, ...block }) => ({
    ...block,
    methodNodes: methodNodesByBlock.get(block.index) ?? [],
    transitionsAfter: [],
  }));
  const roleShape: { role: MethodChainRole; count: number }[] = [];
  for (const step of chain.steps) {
    const previous = roleShape[roleShape.length - 1];
    if (previous?.role === step.role) previous.count += 1;
    else roleShape.push({ role: step.role, count: 1 });
  }
  const methodBase: GuidedReadingBase<"method"> = {
    category: "method",
    title: chain.title,
    purpose: chain.goal,
    requiredForRelease: chain.requiredForRelease,
    coverage: { kind: "method", stepCount: chain.steps.length },
    books,
    conclusion: guide.conclusion,
    summary: guide.summary,
    roleShape,
    conditions: guide.conditions,
    limitations: guide.limitations,
  };
  return { ...methodBase, blocks: finalBlocks, contextNodes: [] };
}
