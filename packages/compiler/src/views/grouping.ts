import type {
  CanvasPresetKind,
  CanvasRuntimeGroup,
  Grouping,
  KnowledgeNode,
  UngroupedPlacement,
} from "@bkg/schema";
import { resolveGroupRefs, resolveNodeRefs, type RefIndex } from "./resolve-refs.js";

export type GroupingContext = {
  readonly nodes: readonly KnowledgeNode[];
  /** collection.bookKeys 的声明顺序，决定 full-graph 书籍容器的输出顺序。 */
  readonly bookKeys: readonly string[];
  readonly bookTitles: ReadonlyMap<string, string>;
  readonly refIndex: RefIndex;
};

/**
 * `normalizeGrouping` 的输入不是 `AuthoredCanvasPreset` 本身：full-graph 由 Compiler
 * 合成（决定四），永远不会出现在 Agent 写的 views/*.yaml 里，但它仍然需要走同一套
 * 分组规范化逻辑，所以这里只取分组计算真正需要的字段。
 */
export type NormalizableGrouping = {
  readonly key: string;
  readonly kind: CanvasPresetKind;
  readonly grouping: Grouping;
};

/** 决定九的默认表：未声明 ungrouped.placement 时，按预设 kind 取值。 */
const DEFAULT_CONTEXT_PLACEMENT: Record<CanvasPresetKind, UngroupedPlacement> = {
  "full-graph": "context-periphery",
  "common-question": "side-column",
  layered: "trailing-band",
  "multi-perspective": "context-periphery",
  "local-bridge": "context-periphery",
};

/** 只有这两种 kind 把 bookKey=null 的 ai_synthesis 节点固定送进汇聚区（决定八）。 */
const CONVERGENCE_KINDS = new Set<CanvasPresetKind>(["full-graph", "common-question"]);

type DraftGroup = Omit<CanvasRuntimeGroup, "order">;

function resolveThemeNodeIds(
  refIndex: RefIndex,
  bookKey: string,
  itemRefs: readonly string[],
  presetLabel: string,
): string[] {
  return itemRefs.map((itemKey) => {
    const ref = `${bookKey}/${itemKey}`;
    const nodeId = refIndex.nodeIdByRef.get(ref);
    if (!nodeId) {
      throw new Error(`${presetLabel} 的主题引用了不存在的节点：${ref}`);
    }
    return nodeId;
  });
}

function buildBookStructureGroups(
  grouping: Extract<Grouping, { type: "book-structure" }>,
  kind: CanvasPresetKind,
  context: GroupingContext,
  presetLabel: string,
): { drafts: DraftGroup[]; assigned: Set<string> } {
  const targets = resolveGroupRefs(context.refIndex, grouping.groupRefs, `${presetLabel} 的 grouping.groupRefs`);
  const assigned = new Set<string>();
  const drafts: DraftGroup[] = [];

  if (kind === "full-graph") {
    // 决定八：full-graph 必须把不同书的同名主题分别嵌套在各自的书籍容器下，不能扁平化。
    const touchedBooks = [...new Set(targets.map((target) => target.bookKey))].sort(
      (left, right) => context.bookKeys.indexOf(left) - context.bookKeys.indexOf(right),
    );
    for (const bookKey of touchedBooks) {
      drafts.push({
        id: bookKey,
        key: bookKey,
        bookKey,
        parentGroupId: null,
        title: context.bookTitles.get(bookKey) ?? bookKey,
        kind: "book",
        placement: null,
        nodeIds: [],
      });
      for (const target of targets.filter((candidate) => candidate.bookKey === bookKey)) {
        const nodeIds = resolveThemeNodeIds(context.refIndex, bookKey, target.theme.itemRefs, presetLabel);
        for (const nodeId of nodeIds) assigned.add(nodeId);
        drafts.push({
          id: `${bookKey}/${target.theme.key}`,
          key: target.theme.key,
          bookKey,
          parentGroupId: bookKey,
          title: target.theme.title,
          kind: "semantic",
          placement: null,
          nodeIds,
        });
      }
    }
    return { drafts, assigned };
  }

  for (const target of targets) {
    const nodeIds = resolveThemeNodeIds(context.refIndex, target.bookKey, target.theme.itemRefs, presetLabel);
    for (const nodeId of nodeIds) assigned.add(nodeId);
    drafts.push({
      id: `${target.bookKey}/${target.theme.key}`,
      key: target.theme.key,
      bookKey: target.bookKey,
      parentGroupId: null,
      title: target.theme.title,
      kind: "semantic",
      placement: null,
      nodeIds,
    });
  }
  return { drafts, assigned };
}

function buildBookColumnsGroups(
  grouping: Extract<Grouping, { type: "book-columns" }>,
  context: GroupingContext,
  presetLabel: string,
): { drafts: DraftGroup[]; assigned: Set<string> } {
  const known = new Set(context.bookKeys);
  for (const bookKey of grouping.bookKeys) {
    if (!known.has(bookKey)) {
      throw new Error(`${presetLabel} 的 grouping.bookKeys 引用了不属于当前 Collection 的书籍：${bookKey}`);
    }
  }

  const assigned = new Set<string>();
  const drafts: DraftGroup[] = grouping.bookKeys.map((bookKey) => {
    const nodeIds = context.nodes.filter((node) => node.bookKey === bookKey).map((node) => node.id);
    for (const nodeId of nodeIds) assigned.add(nodeId);
    return {
      id: bookKey,
      key: bookKey,
      bookKey,
      parentGroupId: null,
      title: context.bookTitles.get(bookKey) ?? bookKey,
      kind: "semantic",
      placement: null,
      nodeIds,
    };
  });
  return { drafts, assigned };
}

function buildCustomGroups(
  grouping: Extract<Grouping, { type: "custom" }>,
  context: GroupingContext,
  presetLabel: string,
): { drafts: DraftGroup[]; assigned: Set<string> } {
  const assigned = new Set<string>();
  const drafts: DraftGroup[] = [...grouping.groups]
    .sort((left, right) => left.order - right.order)
    .map((group) => {
      const nodeIds = resolveNodeRefs(
        context.refIndex,
        group.nodeKeys,
        `${presetLabel} 的 grouping.groups[${group.key}].nodeKeys`,
      );
      for (const nodeId of nodeIds) {
        if (assigned.has(nodeId)) {
          throw new Error(`${presetLabel} 中节点重复归组：${nodeId}`);
        }
        assigned.add(nodeId);
      }
      return {
        id: group.key,
        key: group.key,
        bookKey: null,
        parentGroupId: null,
        title: group.title,
        ...(group.summary ? { summary: group.summary } : {}),
        kind: "semantic" as const,
        placement: null,
        nodeIds,
      };
    });
  return { drafts, assigned };
}

function buildSemanticGroups(
  preset: NormalizableGrouping,
  context: GroupingContext,
  presetLabel: string,
): { drafts: DraftGroup[]; assigned: Set<string> } {
  switch (preset.grouping.type) {
    case "book-structure":
      return buildBookStructureGroups(preset.grouping, preset.kind, context, presetLabel);
    case "book-columns":
      return buildBookColumnsGroups(preset.grouping, context, presetLabel);
    case "custom":
      return buildCustomGroups(preset.grouping, context, presetLabel);
  }
}

/**
 * 未被语义分组收录的节点，归入系统上下文分组或（仅 full-graph/common-question）汇聚分组。
 * 空的系统分组不输出。
 */
function buildSystemGroups(
  preset: NormalizableGrouping,
  context: GroupingContext,
  assigned: ReadonlySet<string>,
): DraftGroup[] {
  const unassigned = context.nodes.filter((node) => !assigned.has(node.id));
  const usesConvergence = CONVERGENCE_KINDS.has(preset.kind);
  const synthesisPlacement =
    preset.grouping.ungrouped?.overrides?.find((override) => override.match === "ai-synthesis")
      ?.placement ?? (usesConvergence ? "below-convergence" : null);
  const synthesisUnassigned = synthesisPlacement !== null
    ? unassigned.filter((node) => node.provenance === "ai_synthesis")
    : [];
  const restUnassigned = synthesisPlacement !== null
    ? unassigned.filter((node) => node.provenance !== "ai_synthesis")
    : unassigned;

  const drafts: DraftGroup[] = [];
  const ungrouped = preset.grouping.ungrouped;

  if (restUnassigned.length > 0) {
    drafts.push({
      id: "system/context",
      key: "context",
      bookKey: null,
      parentGroupId: null,
      title: ungrouped?.title ?? "其他",
      kind: "context",
      placement: ungrouped?.placement ?? DEFAULT_CONTEXT_PLACEMENT[preset.kind],
      nodeIds: restUnassigned.map((node) => node.id),
    });
  }

  if (synthesisUnassigned.length > 0) {
    drafts.push({
      id: "system/convergence",
      key: "convergence",
      bookKey: null,
      parentGroupId: null,
      title: "综合结论",
      kind: "convergence",
      placement: synthesisPlacement,
      nodeIds: synthesisUnassigned.map((node) => node.id),
    });
  }

  return drafts;
}

/**
 * 把一个预设的语义分组声明规范化为完整、确定性的运行时分组列表：每个运行时节点最终
 * 都落在恰好一个分组里（语义分组或系统生成的上下文/汇聚分组），见决定八。
 */
export function normalizeGrouping(
  preset: NormalizableGrouping,
  context: GroupingContext,
): CanvasRuntimeGroup[] {
  const presetLabel = `预设 ${preset.key}`;
  const { drafts, assigned } = buildSemanticGroups(preset, context, presetLabel);
  const systemDrafts = buildSystemGroups(preset, context, assigned);

  return [...drafts, ...systemDrafts].map((draft, index) => ({ ...draft, order: index + 1 }));
}
