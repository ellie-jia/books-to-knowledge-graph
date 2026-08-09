import type { BookMap, Connections, Gate1Assessment } from "@bkg/schema";
import type { CompileInput } from "../compile-input.js";
import { hashCanonical } from "../fingerprint.js";
import type { LoadedBook, LoadedCuration } from "./load-curation.js";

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

/** evaluateGate1 与 evaluateProjectedGate1 共用的语义评估输入面：两者的具体承载类型
 *  （LoadedCuration 与 CompileInput/PublicationProjection）结构上都满足它。 */
type Gate1EvaluationSubject = {
  readonly collection: { readonly releasePolicy: { readonly minNodeCount: number; readonly minCrossBookEdgeCount: number } };
  readonly books: readonly LoadedBook[];
  readonly connections: Connections;
  readonly isolatedSourceRefs: readonly string[];
};

/** 一个节点在跨书 Gate 1 语境下是否"可用"：全部 sourceRefs 都解析到当前非隔离锁。 */
function computeUsableItemCount(subject: Gate1EvaluationSubject): number {
  const isolated = new Set(subject.isolatedSourceRefs);
  let usable = 0;
  for (const book of subject.books) {
    for (const item of book.bookMap.items) {
      const allResolved = item.sourceRefs.every(
        (label) => !isolated.has(`${book.manifest.bookKey}/${label}`),
      );
      if (allResolved) usable += 1;
    }
  }
  return usable;
}

/**
 * evaluateGate1（精确 curationFingerprint 匹配）与 evaluateProjectedGate1（漂移感知语义匹配）
 * 共用的核心：release floor、逐 connection 对齐与语义通过、relation 类型分布、executable path。
 * 两个入口各自负责在调用前完成自己的身份/fingerprint 校验与 assessment.connections 过滤；
 * 这里只管"给定一个 curation 语义快照和一组要评估的 connection assessment，结果是什么"。
 */
function evaluateGateSemantics(
  subject: Gate1EvaluationSubject,
  assessmentConnections: readonly Gate1Assessment["connections"][number][],
  executablePath: Gate1Assessment["executablePath"],
): Gate1Result {
  const gateEvaluatorFingerprint = computeGateEvaluatorFingerprint();
  const failures: Gate1Failure[] = [];

  if (
    subject.collection.releasePolicy.minNodeCount < NEGOTIATION_DEMO_GATE_FLOOR.minNodeCount ||
    subject.collection.releasePolicy.minCrossBookEdgeCount <
      NEGOTIATION_DEMO_GATE_FLOOR.minCrossBookEdgeCount
  ) {
    failures.push({
      code: "demo_release_floor",
      message:
        `negotiation-demo-v1 要求 releasePolicy 至少为 ` +
        `${NEGOTIATION_DEMO_GATE_FLOOR.minNodeCount} 节点 / ` +
        `${NEGOTIATION_DEMO_GATE_FLOOR.minCrossBookEdgeCount} 条跨书关系，` +
        `当前为 ${subject.collection.releasePolicy.minNodeCount} / ` +
        `${subject.collection.releasePolicy.minCrossBookEdgeCount}`,
    });
  }

  const usableItemCount = computeUsableItemCount(subject);
  if (usableItemCount < subject.collection.releasePolicy.minNodeCount) {
    failures.push({
      code: "release_node_floor",
      message:
        `可用节点数 ${usableItemCount} 低于 releasePolicy.minNodeCount` +
        `（${subject.collection.releasePolicy.minNodeCount}）`,
    });
  }

  // --- 逐 connection 对齐：assessment 的 key 集合必须与（可能已按 projection 过滤的）connections 完全相同 ---
  const formalConnectionKeys = subject.connections.connections.map((connection) => connection.key);
  const formalConnectionByKey = new Map(
    subject.connections.connections.map((connection) => [connection.key, connection]),
  );
  const formalKeySet = new Set(formalConnectionKeys);

  const seenAssessmentKeys = new Set<string>();
  const duplicateAssessmentKeys = new Set<string>();
  const unknownAssessmentKeys: string[] = [];
  for (const entry of assessmentConnections) {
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

  const isolatedRefs = new Set(subject.isolatedSourceRefs);
  const passingConnectionKeys: string[] = [];
  const typeDistribution: Record<string, number> = {};

  for (const entry of assessmentConnections) {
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

  if (passingConnectionKeys.length < subject.collection.releasePolicy.minCrossBookEdgeCount) {
    failures.push({
      code: "release_connection_floor",
      message:
        `通过评估的跨书关系数 ${passingConnectionKeys.length} 低于 releasePolicy.minCrossBookEdgeCount` +
        `（${subject.collection.releasePolicy.minCrossBookEdgeCount}）`,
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

  const hasExecutablePath = evaluateExecutablePath(subject, executablePath, new Set(passingConnectionKeys), failures);

  const passed = failures.length === 0;

  return {
    passed,
    gateProfile: "negotiation-demo-v1",
    gateEvaluatorFingerprint,
    assessedConnectionCount: assessmentConnections.length,
    passingConnectionKeys,
    typeDistribution: sortRecord(typeDistribution),
    hasHighValueRelationType,
    hasExecutablePath,
    failures,
  };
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

  return evaluateGateSemantics(loaded, assessment.connections, assessment.executablePath);
}

/**
 * Book Map 的语义身份：去掉 chapterHint/rangeHint 这类随迁移/重新解析而漂移的展示坐标，
 * 只保留 quoteHint 与其余纯语义字段（items/relations/themes 均已不含 anchor 派生内容）。
 */
function gateRelevantSourceLabels(bookKey: string, bookMap: BookMap, connections: Connections): ReadonlySet<string> {
  const labels = new Set<string>();
  for (const item of bookMap.items) for (const label of item.sourceRefs) labels.add(label);
  for (const relation of bookMap.relations) for (const label of relation.evidenceSourceRefs) labels.add(label);
  for (const theme of bookMap.themes) for (const label of theme.sourceRefs) labels.add(label);
  for (const connection of connections.connections) {
    for (const ref of connection.evidenceSourceRefs) {
      if (scopedRefBook(ref) === bookKey) labels.add(scopedRefLocalKey(ref));
    }
  }
  return labels;
}

function semanticBookMap(bookMap: BookMap, relevantSources: ReadonlySet<string>): unknown {
  const { short_title: shortTitle, ...semanticFields } = bookMap;
  void shortTitle;
  return {
    ...semanticFields,
    sources: Object.fromEntries(
      Object.entries(bookMap.sources)
        .filter(([label]) => relevantSources.has(label))
        .map(([label, declaration]) => [label, { quoteHint: declaration.quoteHint }]),
    ),
  };
}

/** bookKey + sourceLabel + 有序 confirmed textHashes——decision ten 定义的"稳定语义身份"。 */
function confirmedSourceIdentity(
  book: Pick<LoadedBook, "bookMap" | "anchorsLock">,
  relevantSources: ReadonlySet<string>,
): Readonly<Record<string, readonly string[]>> {
  const identity: Record<string, readonly string[]> = {};
  for (const label of [...relevantSources].sort()) {
    const entry = book.anchorsLock[label];
    identity[label] = entry ? entry.confirmed.anchors.map((anchor) => anchor.textHash) : [];
  }
  return identity;
}

export type Gate1SemanticFingerprintSubject = {
  readonly books: readonly Pick<LoadedBook, "manifest" | "bookMap" | "anchorsLock">[];
  readonly connections: Connections;
};

/**
 * Decision ten 的漂移感知语义 fingerprint：覆盖 Book Map/connection 语义、端点、evidence refs
 * 和上一版 confirmed 来源的稳定语义身份，但排除 anchorId、display range、sourceSha、
 * Parser/Resolver fingerprint、migration.status 与候选诊断。一次纯粹的地址迁移（anchorId 变了
 * 但 confirmed textHash 序列不变）或一次只改变 migration 诊断的重新锁定，都不会改变这个值；
 * 一次真实的内容重新确认（confirmed textHash 序列变化）或 Book Map/connection 语义变化会。
 */
export function computeGate1SemanticFingerprint(subject: Gate1SemanticFingerprintSubject): string {
  const books = [...subject.books]
    .map((book) => {
      const relevantSources = gateRelevantSourceLabels(book.manifest.bookKey, book.bookMap, subject.connections);
      return {
        bookKey: book.manifest.bookKey,
        bookMap: semanticBookMap(book.bookMap, relevantSources),
        confirmedSourceIdentity: confirmedSourceIdentity(book, relevantSources),
      };
    })
    .sort((left, right) => (left.bookKey < right.bookKey ? -1 : left.bookKey > right.bookKey ? 1 : 0));
  return hashCanonical({ books, connections: subject.connections });
}

export type EvaluateProjectedGate1Input = {
  readonly original: LoadedCuration;
  readonly projected: CompileInput;
  readonly assessment: Gate1Assessment;
  readonly mode: "normal" | "degraded";
};

/**
 * 漂移感知 Gate 1 绑定（decision ten）：完整 curationFingerprint 因地址迁移、Parser/Resolver
 * 元数据或 migration diagnostics 变化而不再逐字节匹配 evaluateGate1 的精确比对时，用它代替。
 *
 * 执行顺序：
 *   1. assessment.gate1SemanticFingerprint 必须匹配 original 当前的语义快照——这一步独立于
 *      anchorId/display range/migration 状态，所以纯地址迁移或诊断变化不会让它失配；
 *   2. `original` 必须经过 loadCuration，它已经对每个非隔离来源做过当前 exact lock/text/
 *      context 校验（不匹配会直接抛错，而不是静默降级），所以 projection 保留的来源天然满足
 *      "projection 保留 source 通过当前校验"，这里不需要重复校验；
 *   3. 把 assessment.connections 过滤到 projection 实际保留下来的 connection key 集合；
 *   4. 对过滤后的剩余关系重新执行 release floor、type distribution 和 executable path
 *      （复用 evaluateGate1 的同一套核心逻辑，只是喂给它 projected 而不是 original）。
 *
 * `mode` 由调用方显式声明并在这里校验，防止一次真正发生了隔离的发布被误标成 normal，
 * 或者反过来，一次什么都没隔离的发布被要求走 degraded 路径。
 */
export function evaluateProjectedGate1(input: EvaluateProjectedGate1Input): Gate1Result {
  const { original, projected, assessment, mode } = input;

  if (assessment.collectionId !== original.collection.id) {
    throw new Gate1InputError(
      `assessment.collectionId（${assessment.collectionId}）与已加载的 Collection（${original.collection.id}）不一致`,
    );
  }
  if (assessment.routeKey !== original.routeKey) {
    throw new Gate1InputError(
      `assessment.routeKey（${assessment.routeKey}）与已加载的 routeKey（${original.routeKey}）不一致`,
    );
  }
  if (projected.isolatedSourceRefs.length > 0) {
    throw new Gate1InputError("evaluateProjectedGate1 需要一个已投影的 publication projection（isolatedSourceRefs 必须为空）");
  }

  const currentSemanticFingerprint = computeGate1SemanticFingerprint(original);
  if (assessment.gate1SemanticFingerprint !== currentSemanticFingerprint) {
    throw new Gate1InputError(
      "assessment.gate1SemanticFingerprint 与当前 curation 的语义快照不一致；Book Map、connection 语义、" +
        "端点、evidence refs 或上一版 confirmed 来源身份发生了变化，请重新评估 Gate 1",
    );
  }

  const actuallyIsolated = original.isolatedSourceRefs.length > 0;
  if (mode === "normal" && actuallyIsolated) {
    throw new Gate1InputError("mode=normal 但 original.isolatedSourceRefs 非空；应使用 mode=degraded");
  }
  if (mode === "degraded" && !actuallyIsolated) {
    throw new Gate1InputError("mode=degraded 但 original 没有隔离任何来源；应使用 mode=normal");
  }

  const survivingConnectionKeys = new Set(projected.connections.connections.map((connection) => connection.key));
  const filteredAssessmentConnections = assessment.connections.filter((entry) =>
    survivingConnectionKeys.has(entry.connectionKey),
  );

  return evaluateGateSemantics(projected, filteredAssessmentConnections, assessment.executablePath);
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
  subject: Gate1EvaluationSubject,
  executablePath: Gate1Assessment["executablePath"],
  passingConnectionKeys: ReadonlySet<string>,
  failures: Gate1Failure[],
): boolean {
  const path = executablePath;
  if (!path) {
    failures.push({ code: "missing_executable_path", message: "assessment.executablePath 缺失" });
    return false;
  }

  const validNodeRefs = new Set<string>();
  const relationByBookAndKey = new Map<string, { readonly from: string; readonly to: string }>();
  for (const book of subject.books) {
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
      const connection = subject.connections.connections.find((c) => c.key === edgeLocalKey)!;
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
