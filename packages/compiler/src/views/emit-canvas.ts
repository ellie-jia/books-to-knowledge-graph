import type {
  CanvasLayout,
  CanvasPresetKind,
  CanvasRuntimePreset,
  Grouping,
  KnowledgePresentation,
} from "@bkg/schema";
import type { CompileInput } from "../compile-input.js";
import type { DistData } from "../emit-dist-data.js";
import { buildSupportLinks } from "../synthesis-nodes.js";
import { normalizeGrouping, type NormalizableGrouping } from "./grouping.js";
import { computeLayoutFingerprint, layoutPreset } from "./layout.js";
import { FIT_PADDING } from "./layout-config.js";
import { buildRefIndex, resolveEdgeRefs, resolveNodeRefs } from "./resolve-refs.js";
import { buildViewGuide } from "./emit-view-guide.js";
import type { ViewPreset } from "./load-views.js";

type PreparedPreset = NormalizableGrouping & {
  readonly title: string;
  readonly reason: string;
  readonly priority: number;
  readonly requiredForRelease: boolean;
  readonly subject?: string;
  readonly layout: CanvasLayout;
  readonly focusNodeKeys: readonly string[];
  readonly highlightEdgeKeys: readonly string[];
  readonly guide: import("@bkg/schema").ViewGuideCuration | null;
};

function fullGraphPreset(input: CompileInput): PreparedPreset {
  return {
    key: "full-graph",
    kind: "full-graph",
    title: "完整全景",
    reason: "查看当前 Collection 中全部书内逻辑骨架与跨书关系。",
    priority: 0,
    requiredForRelease: true,
    grouping: {
      type: "book-structure",
      groupRefs: input.books.flatMap((book) =>
        book.bookMap.themes.map((theme) => `${book.manifest.bookKey}/${theme.key}`),
      ),
    },
    layout: "containers",
    focusNodeKeys: [],
    highlightEdgeKeys: [],
    guide: null,
  };
}

function bridgeGrouping(input: CompileInput): Grouping {
  return {
    type: "book-columns",
    bookKeys: [...input.collection.bookKeys],
  };
}

function prepareAuthoredPreset(input: CompileInput, preset: ViewPreset): PreparedPreset {
  if (preset.authoring === "canvas-preset") {
    return {
      key: preset.key,
      kind: preset.kind,
      title: preset.title,
      reason: preset.reason,
      priority: preset.priority,
      requiredForRelease: preset.requiredForRelease,
      ...(preset.subject ? { subject: preset.subject } : {}),
      grouping: preset.grouping,
      layout: preset.layout,
      focusNodeKeys: preset.focusNodeKeys,
      highlightEdgeKeys: preset.highlightEdgeKeys,
      guide: preset.guide,
    };
  }

  return {
    key: preset.key,
    kind: "local-bridge",
    title: preset.title,
    reason: preset.reason,
    priority: preset.priority,
    requiredForRelease: preset.requiredForRelease,
    grouping: bridgeGrouping(input),
    layout: "containers",
    focusNodeKeys: preset.defaultContext.nodeKeys,
    highlightEdgeKeys: preset.coreEdgeKeys,
    guide: preset.guide,
  };
}

function assertPresetSet(input: CompileInput, presets: readonly PreparedPreset[]): void {
  if (presets.length > 8) {
    throw new Error(`Canvas 预设最多 8 个，当前为 ${presets.length} 个`);
  }

  const seen = new Set<string>();
  const seenPriorities = new Set<number>();
  for (const preset of presets) {
    if (seen.has(preset.key)) throw new Error(`Canvas 预设 key 重复：${preset.key}`);
    seen.add(preset.key);
    if (seenPriorities.has(preset.priority)) {
      throw new Error(`Canvas 预设 priority 重复：${preset.priority}`);
    }
    seenPriorities.add(preset.priority);
  }

  if (!seen.has(input.collection.defaultCanvasPresetKey)) {
    throw new Error(
      `defaultCanvasPresetKey 未解析到已编译预设：${input.collection.defaultCanvasPresetKey}`,
    );
  }
}

function sortPresets(left: PreparedPreset, right: PreparedPreset): number {
  return left.priority - right.priority || left.key.localeCompare(right.key);
}

const FOCUS_ONLY_KINDS = new Set<CanvasPresetKind>([
  "common-question",
  "multi-perspective",
  "local-bridge",
]);

function pruneGroupsToVisibleNodes(
  groups: readonly CanvasRuntimePreset["groups"][number][],
  visibleNodeIds: ReadonlySet<string>,
): CanvasRuntimePreset["groups"] {
  const filtered = groups.map((group) => ({
    ...group,
    nodeIds: group.nodeIds.filter((nodeId) => visibleNodeIds.has(nodeId)),
  }));
  const retainedGroupIds = new Set(
    filtered.filter((group) => group.nodeIds.length > 0).map((group) => group.id),
  );

  let changed = true;
  while (changed) {
    changed = false;
    for (const group of filtered) {
      if (
        group.parentGroupId !== null &&
        retainedGroupIds.has(group.id) &&
        !retainedGroupIds.has(group.parentGroupId)
      ) {
        retainedGroupIds.add(group.parentGroupId);
        changed = true;
      }
    }
  }

  return filtered.filter((group) => retainedGroupIds.has(group.id));
}

export async function buildCanvas(
  input: CompileInput,
  data: DistData,
): Promise<KnowledgePresentation> {
  const prepared = [
    fullGraphPreset(input),
    ...input.views.presets.map((preset) => prepareAuthoredPreset(input, preset)),
  ].sort(sortPresets);
  assertPresetSet(input, prepared);

  const refIndex = buildRefIndex(input);
  const groupingContext = {
    nodes: data.nodes,
    bookKeys: input.collection.bookKeys,
    bookTitles: new Map(data.books.map((book) => [book.key, book.title])),
    refIndex,
  };
  const allSupportLinks = buildSupportLinks(data.nodes);
  const runtimePresets: CanvasRuntimePreset[] = [];

  for (const [index, preset] of prepared.entries()) {
    const allGroups = normalizeGrouping(preset, groupingContext);
    const focusNodeIds = resolveNodeRefs(
      refIndex,
      preset.focusNodeKeys,
      `预设 ${preset.key} 的 focusNodeKeys`,
    );
    const highlightEdgeIds = resolveEdgeRefs(
      refIndex,
      preset.highlightEdgeKeys,
      `预设 ${preset.key} 的 highlightEdgeKeys`,
    );
    const focusedNodeIds = new Set(focusNodeIds);
    const supportLinks = preset.kind === "common-question"
      ? allSupportLinks.filter((link) => focusedNodeIds.has(link.toSynthesisNodeId))
      : [];
    if (preset.kind === "common-question" && supportLinks.length === 0) {
      throw new Error(`共答聚焦预设 ${preset.key} 必须聚焦至少一个有书内节点支持的综合节点`);
    }
    const visibleNodeIds = new Set(
      FOCUS_ONLY_KINDS.has(preset.kind) ? focusNodeIds : data.nodes.map((node) => node.id),
    );
    for (const link of supportLinks) {
      visibleNodeIds.add(link.fromNodeId);
      visibleNodeIds.add(link.toSynthesisNodeId);
    }
    const highlightedEdges = data.edges.filter((edge) => highlightEdgeIds.includes(edge.id));
    for (const edge of highlightedEdges) {
      visibleNodeIds.add(edge.from);
      visibleNodeIds.add(edge.to);
    }
    const groups = FOCUS_ONLY_KINDS.has(preset.kind)
      ? pruneGroupsToVisibleNodes(allGroups, visibleNodeIds)
      : allGroups;
    const visibleEdges = data.edges.filter(
      (edge) => visibleNodeIds.has(edge.from) && visibleNodeIds.has(edge.to),
    );
    const laidOut = await layoutPreset(
      {
        kind: preset.kind,
        layout: preset.layout,
        highlightEdgeIds,
      },
      groups,
      { edges: visibleEdges, supportLinks },
    );
    const fitNodeIds = focusNodeIds.length > 0
      ? data.nodes.filter((node) => visibleNodeIds.has(node.id)).map((node) => node.id)
      : data.nodes.map((node) => node.id);
    const runtimeFocusNodeIds = FOCUS_ONLY_KINDS.has(preset.kind) ? fitNodeIds : focusNodeIds;

    runtimePresets.push({
      key: preset.key,
      kind: preset.kind,
      title: preset.title,
      reason: preset.reason,
      priority: preset.priority,
      requiredForRelease: preset.requiredForRelease,
      ...(preset.subject ? { subject: preset.subject } : {}),
      groups,
      focusNodeIds: runtimeFocusNodeIds,
      highlightEdgeIds,
      layoutEdgeIds: visibleEdges.map((edge) => edge.id).sort(),
      supportLinks,
      positions: laidOut.positions,
      fitNodeIds,
      fitPadding: FIT_PADDING,
      dimNonFocus: focusNodeIds.length > 0,
      quickAccess: index < 5,
      ...(laidOut.centerPosition ? { centerPosition: laidOut.centerPosition } : {}),
      guide: preset.guide === null ? null : buildViewGuide(preset.guide, refIndex, {
        nodesById: new Map(data.nodes.map((node) => [node.id, node])),
        edgesById: new Map(data.edges.map((edge) => [edge.id, edge])),
      }),
    });
  }

  return {
    schemaVersion: 2,
    key: "knowledge-canvas",
    type: "canvas",
    routeKey: input.routeKey,
    layoutFingerprint: computeLayoutFingerprint(),
    presets: runtimePresets,
  };
}
