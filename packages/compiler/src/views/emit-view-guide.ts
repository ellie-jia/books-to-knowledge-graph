import type { KnowledgeEdge, KnowledgeNode, MethodChain, ViewGuideCuration, ViewGuideRuntime } from "@bkg/schema";
import type { RefIndex } from "./resolve-refs.js";
import { resolveEdgeRefs, resolveNodeRefs, resolveSourceRef } from "./resolve-refs.js";

type GuideEvidenceContext = {
  readonly nodesById: ReadonlyMap<string, KnowledgeNode>;
  readonly edgesById: ReadonlyMap<string, KnowledgeEdge>;
};

function leafSources(nodeId: string, context: GuideEvidenceContext, seen = new Set<string>()): Set<string> {
  if (seen.has(nodeId)) throw new Error(`导读证据闭包发现 synthesis 循环：${nodeId}`);
  seen.add(nodeId);
  const node = context.nodesById.get(nodeId);
  if (!node) throw new Error(`导读引用的节点不存在：${nodeId}`);
  if (node.provenance !== "ai_synthesis") return new Set(node.sourceKeys);
  return new Set((node.supportedBy ?? []).flatMap((supportedBy) => [...leafSources(supportedBy, context)]));
}

function validateEvidenceClosure(
  guide: ViewGuideCuration,
  projected: ViewGuideRuntime,
  context: GuideEvidenceContext,
): void {
  const declaredByStep = new Set<string>();
  for (const [index, step] of guide.steps.entries()) {
    const runtimeStep = projected.steps[index]!;
    const closure = new Set<string>();
    for (const nodeId of runtimeStep.nodeIds) {
      const node = context.nodesById.get(nodeId)!;
      const nodeSources = leafSources(nodeId, context);
      if (node.provenance !== "ai_synthesis" && nodeSources.size === 0) {
        throw new Error(`导读步骤 ${step.key} 引用的 Book 节点没有来源`);
      }
      for (const source of nodeSources) closure.add(source);
      if (node.provenance === "ai_synthesis" && (node.supportedBy ?? []).some((child) => leafSources(child, context).size === 0)) {
        throw new Error(`导读步骤 ${step.key} 的 synthesis supportedBy 分支没有叶节点来源`);
      }
    }
    for (const edgeId of runtimeStep.edgeIds) {
      const edge = context.edgesById.get(edgeId);
      if (!edge) throw new Error(`导读步骤 ${step.key} 引用的边不存在：${edgeId}`);
      if (edge.evidenceSourceKeys.length === 0) throw new Error(`导读步骤 ${step.key} 引用的边没有证据来源`);
      edge.evidenceSourceKeys.forEach((source) => closure.add(source));
    }
    for (const source of runtimeStep.sourceKeys) {
      if (!closure.has(source)) throw new Error(`导读步骤 ${step.key} 的来源不属于证据闭包：${source}`);
      declaredByStep.add(source);
    }
  }
  for (const statement of [...projected.conditions, ...projected.limitations]) {
    for (const source of statement.sourceKeys) {
      if (!declaredByStep.has(source)) throw new Error(`导读 statement 的来源未在步骤中声明：${source}`);
    }
  }
}

export function buildViewGuide(
  guide: ViewGuideCuration,
  refs: RefIndex,
  context: GuideEvidenceContext,
): ViewGuideRuntime {
  const projected: ViewGuideRuntime = {
    summary: guide.summary,
    conclusion: guide.conclusion,
    steps: guide.steps.map((step) => ({
      key: step.key,
      title: step.title,
      explanation: step.explanation,
      why: step.why,
      how: [...step.how],
      nodeIds: resolveNodeRefs(refs, step.nodeKeys, `导读步骤 ${step.key} 的 nodeKeys`),
      edgeIds: resolveEdgeRefs(refs, step.edgeKeys, `导读步骤 ${step.key} 的 edgeKeys`),
      sourceKeys: step.sourceRefs.map((ref) => resolveSourceRef(refs, ref, `导读步骤 ${step.key} 的 sourceRefs`)),
    })),
    conditions: guide.conditions.map((statement) => ({
      text: statement.text,
      sourceKeys: statement.sourceRefs.map((ref) => resolveSourceRef(refs, ref, "导读 condition 的 sourceRefs")),
    })),
    limitations: guide.limitations.map((statement) => ({
      text: statement.text,
      sourceKeys: statement.sourceRefs.map((ref) => resolveSourceRef(refs, ref, "导读 limitation 的 sourceRefs")),
    })),
  };
  validateEvidenceClosure(guide, projected, context);
  return projected;
}

export function assertMethodChainGuideCoverage(chain: MethodChain, guide: ViewGuideCuration): void {
  const expected = chain.steps.map((step) => step.nodeKey);
  const actual = guide.steps.flatMap((step) => step.nodeKeys);
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`方法链 ${chain.key} 的 guide 主链顺序或覆盖不一致`);
  }
  const mainEdges = new Set(chain.transitions.map((transition) => transition.edgeKey));
  for (const step of guide.steps) {
    for (const edgeKey of step.edgeKeys) {
      if (!mainEdges.has(edgeKey)) throw new Error(`方法链 ${chain.key} 的 guide 不得引用分支边：${edgeKey}`);
    }
  }
}
