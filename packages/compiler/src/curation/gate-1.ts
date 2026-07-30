import type { Gate1Assessment } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import type { LoadedCuration } from "./load-curation.js";

export const NEGOTIATION_DEMO_GATE_FLOOR = {
  minNodeCount: 12,
  minCrossBookEdgeCount: 3,
} as const;

/** 「都在谈判」不是增量：这四种关系类型才被认为对 MethodChain 有直接产品价值。 */
export const HIGH_VALUE_TYPES = new Set([
  "complementary_combination",
  "condition_limits",
  "diverges",
  "knowledge_to_action",
]);

/** 只反映"同领域/结论趋同"，不提供可执行增量——passing 集合中不能占多数。 */
export const WEAK_TYPES = new Set(["shared_domain", "convergent_conclusion"]);

export const GATE1_EVALUATOR_ALGORITHM_VERSION = "1.0.0";

export function computeGateEvaluatorFingerprint(): string {
  return hashCanonical({
    algorithmVersion: GATE1_EVALUATOR_ALGORITHM_VERSION,
    assessmentSchemaVersion: 1,
    gateProfile: "negotiation-demo-v1",
    demoFloor: NEGOTIATION_DEMO_GATE_FLOOR,
    highValueTypes: [...HIGH_VALUE_TYPES].sort(),
    weakTypes: [...WEAK_TYPES].sort(),
  });
}

/**
 * 输入本身不合法：assessment 与已加载的快照根本不是同一个对象（collectionId/routeKey/
 * curationFingerprint 不一致）。这与"assessment 语义上不满足 Gate 1"是两类不同的错误——
 * 前者是程序契约错误（CLI 退出 2），后者是产品结论（CLI 退出 1，`Gate1Result.passed=false`）。
 */
export class Gate1InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Gate1InputError";
  }
}

export type Gate1FailureCode =
  | "demo_release_floor"
  | "release_node_floor"
  | "release_connection_floor"
  | "missing_high_value_relation"
  | "weak_relation_majority"
  | "missing_executable_path"
  | "assessment_set_mismatch"
  | "semantic_assessment_failed";

export type Gate1Failure = {
  readonly code: Gate1FailureCode;
  readonly message: string;
  readonly refs?: readonly string[];
};

export type Gate1Result = {
  readonly passed: boolean;
  readonly gateProfile: "negotiation-demo-v1";
  readonly gateEvaluatorFingerprint: string;
  readonly assessedConnectionCount: number;
  readonly passingConnectionKeys: readonly string[];
  readonly typeDistribution: Readonly<Record<string, number>>;
  readonly hasHighValueRelationType: boolean;
  readonly hasExecutablePath: boolean;
  readonly failures: readonly Gate1Failure[];
};

function scopedRefBook(ref: string): string {
  const separator = ref.indexOf("/");
  return separator > 0 ? ref.slice(0, separator) : "";
}

function scopedRefLocalKey(ref: string): string {
  const separator = ref.indexOf("/");
  return separator > 0 ? ref.slice(separator + 1) : ref;
}

/** 一个节点在跨书 Gate 1 语境下是否"可用"：全部 sourceRefs 都解析到当前非隔离锁。 */
function computeUsableItemCount(loaded: LoadedCuration): number {
  const isolated = new Set(loaded.isolatedSourceRefs);
  let usable = 0;
  for (const book of loaded.books) {
    for (const item of book.bookMap.items) {
      const allResolved = item.sourceRefs.every(
        (label) => !isolated.has(`${book.manifest.bookKey}/${label}`),
      );
      if (allResolved) usable += 1;
    }
  }
  return usable;
}

export function evaluateGate1(loaded: LoadedCuration, assessment: Gate1Assessment): Gate1Result {
  if (assessment.collectionId !== loaded.collection.id) {
    throw new Gate1InputError(
      `assessment.collectionId（${assessment.collectionId}）与已加载的 Collection（${loaded.collection.id}）不一致`,
    );
  }
  if (assessment.routeKey !== loaded.routeKey) {
    throw new Gate1InputError(
      `assessment.routeKey（${assessment.routeKey}）与已加载的 routeKey（${loaded.routeKey}）不一致`,
    );
  }
  if (assessment.curationFingerprint !== loaded.curationFingerprint) {
    throw new Gate1InputError(
      "assessment.curationFingerprint 与当前 curation 快照不一致；curation 内容自评估写入后发生了变化，" +
        "请重新计算 curationFingerprint 并更新 assessment",
    );
  }

  const gateEvaluatorFingerprint = computeGateEvaluatorFingerprint();
  const failures: Gate1Failure[] = [];

  if (
    loaded.collection.releasePolicy.minNodeCount < NEGOTIATION_DEMO_GATE_FLOOR.minNodeCount ||
    loaded.collection.releasePolicy.minCrossBookEdgeCount <
      NEGOTIATION_DEMO_GATE_FLOOR.minCrossBookEdgeCount
  ) {
    failures.push({
      code: "demo_release_floor",
      message:
        `negotiation-demo-v1 要求 releasePolicy 至少为 ` +
        `${NEGOTIATION_DEMO_GATE_FLOOR.minNodeCount} 节点 / ` +
        `${NEGOTIATION_DEMO_GATE_FLOOR.minCrossBookEdgeCount} 条跨书关系，` +
        `当前为 ${loaded.collection.releasePolicy.minNodeCount} / ` +
        `${loaded.collection.releasePolicy.minCrossBookEdgeCount}`,
    });
  }

  const usableItemCount = computeUsableItemCount(loaded);
  if (usableItemCount < loaded.collection.releasePolicy.minNodeCount) {
    failures.push({
      code: "release_node_floor",
      message:
        `可用节点数 ${usableItemCount} 低于 releasePolicy.minNodeCount` +
        `（${loaded.collection.releasePolicy.minNodeCount}）`,
    });
  }

  // --- 逐 connection 对齐：assessment 的 key 集合必须与 connections.yaml 完全相同 ---
  const formalConnectionKeys = loaded.connections.connections.map((connection) => connection.key);
  const formalConnectionByKey = new Map(
    loaded.connections.connections.map((connection) => [connection.key, connection]),
  );
  const formalKeySet = new Set(formalConnectionKeys);

  const seenAssessmentKeys = new Set<string>();
  const duplicateAssessmentKeys = new Set<string>();
  const unknownAssessmentKeys: string[] = [];
  for (const entry of assessment.connections) {
    if (seenAssessmentKeys.has(entry.connectionKey)) duplicateAssessmentKeys.add(entry.connectionKey);
    seenAssessmentKeys.add(entry.connectionKey);
    if (!formalKeySet.has(entry.connectionKey)) unknownAssessmentKeys.push(entry.connectionKey);
  }
  const missingAssessmentKeys = formalConnectionKeys.filter((key) => !seenAssessmentKeys.has(key));

  const setMismatchRefs = [
    ...duplicateAssessmentKeys,
    ...unknownAssessmentKeys,
    ...missingAssessmentKeys,
  ];
  if (setMismatchRefs.length > 0) {
    failures.push({
      code: "assessment_set_mismatch",
      message:
        "assessment.connections 的 key 集合必须与 connections.yaml 完全一致（不重复、不遗漏、不引用未知 key）",
      refs: setMismatchRefs,
    });
  }

  const isolatedRefs = new Set(loaded.isolatedSourceRefs);
  const passingConnectionKeys: string[] = [];
  const typeDistribution: Record<string, number> = {};

  for (const entry of assessment.connections) {
    const connection = formalConnectionByKey.get(entry.connectionKey);
    if (!connection) continue; // 已在 assessment_set_mismatch 中报告

    const hasIsolatedEvidence = connection.evidenceSourceRefs.some((ref) => isolatedRefs.has(ref));
    const semanticallyPassing =
      entry.relationTypeSupportedBySources &&
      entry.endpointMeaningVerified.from &&
      entry.endpointMeaningVerified.to &&
      entry.incrementalContribution.verified &&
      entry.explanationStatesIncrement;

    if (!semanticallyPassing) {
      failures.push({
        code: "semantic_assessment_failed",
        message: `连接 ${entry.connectionKey} 未通过语义评估`,
        refs: [entry.connectionKey],
      });
      continue;
    }
    if (hasIsolatedEvidence) {
      failures.push({
        code: "semantic_assessment_failed",
        message: `连接 ${entry.connectionKey} 的证据来源中存在隔离状态的锁，暂不能作为 passing 关系`,
        refs: [entry.connectionKey],
      });
      continue;
    }

    passingConnectionKeys.push(entry.connectionKey);
    typeDistribution[connection.type] = (typeDistribution[connection.type] ?? 0) + 1;
  }
  passingConnectionKeys.sort();

  if (passingConnectionKeys.length < loaded.collection.releasePolicy.minCrossBookEdgeCount) {
    failures.push({
      code: "release_connection_floor",
      message:
        `通过评估的跨书关系数 ${passingConnectionKeys.length} 低于 releasePolicy.minCrossBookEdgeCount` +
        `（${loaded.collection.releasePolicy.minCrossBookEdgeCount}）`,
    });
  }

  const passingCount = passingConnectionKeys.length;
  let highValueCount = 0;
  let weakCount = 0;
  for (const key of passingConnectionKeys) {
    const type = formalConnectionByKey.get(key)!.type;
    if (HIGH_VALUE_TYPES.has(type)) highValueCount += 1;
    if (WEAK_TYPES.has(type)) weakCount += 1;
  }
  const hasHighValueRelationType = highValueCount > 0;
  if (!hasHighValueRelationType) {
    failures.push({
      code: "missing_high_value_relation",
      message:
        "passing 关系中至少要有一条属于 complementary_combination / condition_limits / diverges / " +
        "knowledge_to_action",
    });
  }
  if (passingCount > 0 && weakCount * 2 > passingCount) {
    failures.push({
      code: "weak_relation_majority",
      message: `passing 关系中 shared_domain / convergent_conclusion 占比过半（${weakCount}/${passingCount}）`,
    });
  }

  const hasExecutablePath = evaluateExecutablePath(loaded, assessment, new Set(passingConnectionKeys), failures);

  const passed = failures.length === 0;

  return {
    passed,
    gateProfile: "negotiation-demo-v1",
    gateEvaluatorFingerprint,
    assessedConnectionCount: assessment.connections.length,
    passingConnectionKeys,
    typeDistribution: sortRecord(typeDistribution),
    hasHighValueRelationType,
    hasExecutablePath,
    failures,
  };
}

function sortRecord(record: Record<string, number>): Record<string, number> {
  const sorted: Record<string, number> = {};
  for (const key of Object.keys(record).sort()) sorted[key] = record[key]!;
  return sorted;
}

/**
 * 把 executablePath 当 MethodChain 校验：每一步都必须是当前真实存在的节点，相邻节点之间
 * 必须恰好有一条方向一致的 transition，book 内 edgeRef 必须解析到当前书内关系且方向一致，
 * collection edgeRef 必须解析到一条 passing 跨书关系，且至少一条 transition 跨书；
 * 每条 transition 必须显式记录 dependency.verified=true。语义是否为真由 Agent 负责，
 * 这里只校验引用是否存在、方向是否声明、Agent 是否显式完成了检查。
 */
function evaluateExecutablePath(
  loaded: LoadedCuration,
  assessment: Gate1Assessment,
  passingConnectionKeys: ReadonlySet<string>,
  failures: Gate1Failure[],
): boolean {
  const path = assessment.executablePath;
  if (!path) {
    failures.push({ code: "missing_executable_path", message: "assessment.executablePath 缺失" });
    return false;
  }

  const validNodeRefs = new Set<string>();
  const relationByBookAndKey = new Map<string, { readonly from: string; readonly to: string }>();
  for (const book of loaded.books) {
    for (const item of book.bookMap.items) {
      validNodeRefs.add(`${book.manifest.bookKey}/${item.key}`);
    }
    for (const relation of book.bookMap.relations) {
      relationByBookAndKey.set(`${book.manifest.bookKey}/${relation.key}`, {
        from: `${book.manifest.bookKey}/${relation.from}`,
        to: `${book.manifest.bookKey}/${relation.to}`,
      });
    }
  }

  const problems: string[] = [];
  for (const step of path.steps) {
    if (!validNodeRefs.has(step.nodeRef)) problems.push(`step 引用了不存在的节点：${step.nodeRef}`);
  }
  if (problems.length > 0) {
    failures.push({ code: "missing_executable_path", message: problems.join("；"), refs: problems });
    return false;
  }

  if (path.transitions.length !== path.steps.length - 1) {
    failures.push({
      code: "missing_executable_path",
      message: `transitions 数量（${path.transitions.length}）必须恰好等于相邻节点对数量（${path.steps.length - 1}）`,
    });
    return false;
  }

  let hasPassingCollectionTransition = false;
  for (let index = 0; index < path.steps.length - 1; index += 1) {
    const from = path.steps[index]!.nodeRef;
    const to = path.steps[index + 1]!.nodeRef;
    const matching = path.transitions.filter((transition) => transition.from === from && transition.to === to);
    if (matching.length !== 1) {
      problems.push(
        `${from} → ${to} 之间没有恰好一条方向一致的 transition（找到 ${matching.length} 条）`,
      );
      continue;
    }
    const transition = matching[0]!;

    if (!transition.dependency.verified) {
      problems.push(`${from} → ${to} 的 dependency.verified 必须为 true`);
      continue;
    }

    const edgeScope = scopedRefBook(transition.edgeRef);
    const edgeLocalKey = scopedRefLocalKey(transition.edgeRef);
    if (edgeScope === "collection") {
      if (!passingConnectionKeys.has(edgeLocalKey)) {
        problems.push(`${from} → ${to} 的 edgeRef 引用的跨书关系 ${edgeLocalKey} 不是当前 passing 关系`);
        continue;
      }
      const connection = loaded.connections.connections.find((c) => c.key === edgeLocalKey)!;
      if (connection.from !== from || connection.to !== to) {
        problems.push(`${from} → ${to} 与跨书关系 ${edgeLocalKey} 声明的方向不一致`);
        continue;
      }
      hasPassingCollectionTransition = true;
    } else {
      const relation = relationByBookAndKey.get(transition.edgeRef);
      if (!relation) {
        problems.push(`${from} → ${to} 的 edgeRef 引用了不存在的书内关系：${transition.edgeRef}`);
        continue;
      }
      if (relation.from !== from || relation.to !== to) {
        problems.push(`${from} → ${to} 与书内关系 ${transition.edgeRef} 声明的方向不一致`);
        continue;
      }
    }
  }

  if (!hasPassingCollectionTransition) {
    problems.push("executablePath 中至少要有一条 transition 使用 passing 的跨书关系");
  }

  if (problems.length > 0) {
    failures.push({ code: "missing_executable_path", message: problems.join("；"), refs: problems });
    return false;
  }
  return true;
}
