import type { KnowledgeEdge, KnowledgeNode } from "@bkg/schema/src/knowledge.js";
import type { MethodChainRuntime } from "@bkg/schema/src/method-chain-runtime.js";
import type { MethodChainRole } from "@bkg/schema/src/presentation.js";

/** 原理 → 判断 → 方法 → 行动：桌面按 role 分栏时的固定列序（规格 §6.6.2）。 */
const ROLE_ORDER: readonly MethodChainRole[] = ["principle", "judgment", "method", "action"];

/** Distinguishes "no section opened yet" from "currently inside a null-phase (ungrouped) span". */
const NONE_OPEN = Symbol("none-open");

export type MethodChainStepView = {
  readonly node: KnowledgeNode;
  readonly role: MethodChainRole;
  readonly isEntry: boolean;
};

export type MethodChainRoleColumn = {
  readonly role: MethodChainRole;
  readonly steps: readonly MethodChainStepView[];
};

/**
 * 一个连续的 phase 分组，或一个未被任何 phase 覆盖的独立步骤（`phaseTitle: null`）。
 * `steps` 保持 `chain.steps` 声明顺序，供移动端纵向列表直接使用；`roleColumns` 是同一批
 * 步骤按 role 重新分栏的视图，供桌面使用，两者共享同一组 `MethodChainStepView` 对象。
 */
export type MethodChainSection = {
  readonly key: string;
  readonly phaseTitle: string | null;
  readonly steps: readonly MethodChainStepView[];
  readonly roleColumns: readonly MethodChainRoleColumn[];
};

export type MethodChainTransitionView = {
  readonly from: KnowledgeNode;
  readonly to: KnowledgeNode;
  readonly edge: KnowledgeEdge;
};

export type MethodChainBranchStepView = {
  readonly node: KnowledgeNode;
  /** null only for a branch's first step — its link from `fromNode` isn't edge-referenced data. */
  readonly incomingEdge: KnowledgeEdge | null;
};

export type MethodChainBranchView = {
  readonly when: string;
  readonly fromNode: KnowledgeNode;
  readonly steps: readonly MethodChainBranchStepView[];
};

export type MethodChainModel = {
  readonly title: string;
  readonly goal: string;
  readonly sections: readonly MethodChainSection[];
  readonly transitions: readonly MethodChainTransitionView[];
  readonly branches: readonly MethodChainBranchView[];
};

function buildRoleColumns(steps: readonly MethodChainStepView[]): MethodChainRoleColumn[] {
  const byRole = new Map<MethodChainRole, MethodChainStepView[]>();
  for (const step of steps) {
    const bucket = byRole.get(step.role);
    if (bucket) bucket.push(step);
    else byRole.set(step.role, [step]);
  }
  return ROLE_ORDER.filter((role) => byRole.has(role)).map((role) => ({ role, steps: byRole.get(role)! }));
}

/**
 * 纯投影：`chain.steps` 声明顺序和 role 原样保留，前后依赖只来自 `transitions`/`branches`，
 * 绝不从语义相似度或位置重新推断（规格 §6.6.2「链路生成规则」）。不读 Canvas positions，
 * 不调用 React Flow。
 */
export function buildMethodChainModel(
  chain: MethodChainRuntime,
  nodeById: ReadonlyMap<string, KnowledgeNode>,
  edgeById: ReadonlyMap<string, KnowledgeEdge>,
): MethodChainModel {
  const entryNodeIds = new Set(chain.entryNodeIds);
  const steps: MethodChainStepView[] = chain.steps.map((step) => ({
    node: nodeById.get(step.nodeId)!,
    role: step.role,
    isEntry: entryNodeIds.has(step.nodeId),
  }));

  const phaseKeyByNodeId = new Map<string, string>();
  const phaseTitleByKey = new Map<string, string>();
  for (const phase of chain.phases) {
    phaseTitleByKey.set(phase.key, phase.title);
    for (const nodeId of phase.nodeIds) phaseKeyByNodeId.set(nodeId, phase.key);
  }

  // Walk steps in declaration order, opening a new section whenever the phase changes — including
  // between two different "no phase" spans, though *consecutive* ungrouped steps share one section
  // since there's no real boundary between them. A phase that reappears later after an
  // interruption opens a second, separate section rather than merging back into the first (phases
  // are not required to be contiguous, and this stays correct either way).
  const rawSections: { key: string; phaseTitle: string | null; steps: MethodChainStepView[] }[] = [];
  let openPhaseKey: string | null | typeof NONE_OPEN = NONE_OPEN;
  let ungroupedSectionCount = 0;
  for (const step of steps) {
    const phaseKey = phaseKeyByNodeId.get(step.node.id) ?? null;
    const current = rawSections[rawSections.length - 1];
    if (phaseKey === openPhaseKey && current) {
      current.steps.push(step);
    } else {
      if (phaseKey === null) ungroupedSectionCount += 1;
      rawSections.push({
        key: phaseKey ?? `ungrouped-${ungroupedSectionCount}`,
        phaseTitle: phaseKey !== null ? (phaseTitleByKey.get(phaseKey) ?? phaseKey) : null,
        steps: [step],
      });
      openPhaseKey = phaseKey;
    }
  }

  const sections: MethodChainSection[] = rawSections.map((section) => ({
    ...section,
    roleColumns: buildRoleColumns(section.steps),
  }));

  const transitions: MethodChainTransitionView[] = chain.transitions.map((transition) => ({
    from: nodeById.get(transition.fromNodeId)!,
    to: nodeById.get(transition.toNodeId)!,
    edge: edgeById.get(transition.edgeId)!,
  }));

  const branches: MethodChainBranchView[] = chain.branches.map((branch) => ({
    when: branch.when,
    fromNode: nodeById.get(branch.fromNodeId)!,
    steps: branch.nodeIds.map((nodeId, index) => ({
      node: nodeById.get(nodeId)!,
      incomingEdge: index === 0 ? null : (edgeById.get(branch.edgeIds[index - 1]!) ?? null),
    })),
  }));

  return { title: chain.title, goal: chain.goal, sections, transitions, branches };
}
