import type { KnowledgeEdge, MethodChain, MethodChainRuntime } from "@bkg/schema";
import type { CompileInput } from "../compile-input.js";
import type { DistData } from "../emit-dist-data.js";
import { buildRefIndex, resolveEdgeRef, resolveNodeRef } from "./resolve-refs.js";
import { assertMethodChainGuideCoverage, buildViewGuide } from "./emit-view-guide.js";

function assertUnique(values: readonly string[], label: string): void {
  if (new Set(values).size !== values.length) throw new Error(`${label} 存在重复值`);
}

function edgeById(data: DistData): ReadonlyMap<string, KnowledgeEdge> {
  return new Map(data.edges.map((edge) => [edge.id, edge]));
}

function assertEdgeEndpoints(
  edge: KnowledgeEdge | undefined,
  edgeRef: string,
  fromNodeId: string,
  toNodeId: string,
  context: string,
): void {
  if (!edge) throw new Error(`${context} 的边不存在：${edgeRef}`);
  if (edge.from !== fromNodeId || edge.to !== toNodeId) {
    throw new Error(`${context} 的边 ${edgeRef} 端点与声明顺序不一致`);
  }
}

function buildOneMethodChain(
  input: CompileInput,
  data: DistData,
  chain: MethodChain,
): MethodChainRuntime {
  const refs = buildRefIndex(input);
  const edges = edgeById(data);
  const stepRefs = chain.steps.map((step) => step.nodeKey);
  const entryRefs = chain.entryNodeKeys;
  const phaseKeys = chain.phases.map((phase) => phase.key);
  const branchRefs = chain.branches.flatMap((branch) => branch.nodeKeys);

  assertUnique(stepRefs, `方法链 ${chain.key} 的步骤`);
  assertUnique(entryRefs, `方法链 ${chain.key} 的入口`);
  assertUnique(phaseKeys, `方法链 ${chain.key} 的阶段 key`);
  assertUnique(branchRefs, `方法链 ${chain.key} 的分支节点`);

  const stepSet = new Set(stepRefs);
  for (const branchRef of branchRefs) {
    if (stepSet.has(branchRef)) {
      throw new Error(`方法链 ${chain.key} 的节点同时出现在主链和分支：${branchRef}`);
    }
  }

  if (chain.transitions.length !== Math.max(0, chain.steps.length - 1)) {
    throw new Error(`方法链 ${chain.key} 的主链 transition 必须与相邻步骤一一对应`);
  }
  assertMethodChainGuideCoverage(chain, chain.guide);

  const transitions = chain.transitions.map((transition, index) => {
    const expectedFrom = chain.steps[index]!.nodeKey;
    const expectedTo = chain.steps[index + 1]!.nodeKey;
    if (transition.from !== expectedFrom || transition.to !== expectedTo) {
      throw new Error(
        `方法链 ${chain.key} 的主链顺序不一致：第 ${index + 1} 段应为 ${expectedFrom} → ${expectedTo}`,
      );
    }
    const fromNodeId = resolveNodeRef(refs, transition.from, `方法链 ${chain.key} transition.from`);
    const toNodeId = resolveNodeRef(refs, transition.to, `方法链 ${chain.key} transition.to`);
    const edgeId = resolveEdgeRef(refs, transition.edgeKey, `方法链 ${chain.key} transition.edgeKey`);
    assertEdgeEndpoints(edges.get(edgeId), transition.edgeKey, fromNodeId, toNodeId, `方法链 ${chain.key}`);
    return { fromNodeId, toNodeId, edgeId };
  });

  const branches = chain.branches.map((branch, branchIndex) => {
    if (branch.edgeKeys.length !== Math.max(0, branch.nodeKeys.length - 1)) {
      throw new Error(`方法链 ${chain.key} 的第 ${branchIndex + 1} 个分支缺少或多出背书边`);
    }
    assertUnique(branch.edgeKeys, `方法链 ${chain.key} 的第 ${branchIndex + 1} 个分支边`);
    const fromNodeId = resolveNodeRef(refs, branch.fromNodeKey, `方法链 ${chain.key} branch.from`);
    const nodeIds = branch.nodeKeys.map((nodeKey) =>
      resolveNodeRef(refs, nodeKey, `方法链 ${chain.key} branch.nodeKeys`),
    );
    const edgeIds = branch.edgeKeys.map((edgeKey, index) => {
      const edgeId = resolveEdgeRef(refs, edgeKey, `方法链 ${chain.key} branch.edgeKeys`);
      const expectedFrom = nodeIds[index]!;
      const expectedTo = nodeIds[index + 1]!;
      assertEdgeEndpoints(edges.get(edgeId), edgeKey, expectedFrom, expectedTo, `方法链 ${chain.key} 分支`);
      return edgeId;
    });
    return { when: branch.when, fromNodeId, nodeIds, edgeIds };
  });

  const steps = chain.steps.map((step) => ({
    nodeId: resolveNodeRef(refs, step.nodeKey, `方法链 ${chain.key} steps`),
    role: step.role,
  }));
  const stepIds = new Set(steps.map((step) => step.nodeId));
  const entryNodeIds = entryRefs.map((ref) =>
    resolveNodeRef(refs, ref, `方法链 ${chain.key} entryNodeKeys`),
  );
  for (const entryNodeId of entryNodeIds) {
    if (!stepIds.has(entryNodeId)) throw new Error(`方法链 ${chain.key} 的入口不在主链步骤中`);
  }

  const phases = chain.phases.map((phase) => ({
    key: phase.key,
    title: phase.title,
    nodeIds: phase.nodeKeys.map((nodeKey) =>
      resolveNodeRef(refs, nodeKey, `方法链 ${chain.key} phase ${phase.key}`),
    ),
  }));
  if (phases.length > 0) {
    const covered = phases.flatMap((phase) => phase.nodeIds);
    assertUnique(covered, `方法链 ${chain.key} 的阶段节点`);
    if (
      covered.length !== stepIds.size ||
      covered.some((nodeId) => !stepIds.has(nodeId))
    ) {
      throw new Error(`方法链 ${chain.key} 的阶段必须恰好覆盖每个主链步骤一次`);
    }
  }

  return {
    schemaVersion: 2,
    type: "method-chain",
    key: chain.key,
    title: chain.title,
    goal: chain.goal,
    requiredForRelease: chain.requiredForRelease,
    entryNodeIds,
    steps,
    transitions,
    branches,
    phases,
    guide: buildViewGuide(chain.guide, refs, {
      nodesById: new Map(data.nodes.map((node) => [node.id, node])),
      edgesById: new Map(data.edges.map((edge) => [edge.id, edge])),
    }),
  };
}

export function buildMethodChains(
  input: CompileInput,
  data: DistData,
): MethodChainRuntime[] {
  return input.views.methodChains
    .map((chain) => buildOneMethodChain(input, data, chain))
    .sort((left, right) => left.key.localeCompare(right.key));
}
