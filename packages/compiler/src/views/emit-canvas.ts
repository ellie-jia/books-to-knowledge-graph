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

function layoutEdgeIdsFor(kind: CanvasPresetKind, data: DistData): string[] {
  // V1 所有预设保留完整 KnowledgeEdge 集合；kind 只改变布局权重和视觉聚焦。
  return data.edges.map((edge) => edge.id).sort();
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
    const groups = normalizeGrouping(preset, groupingContext);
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
    const laidOut = await layoutPreset(
      {
        kind: preset.kind,
        layout: preset.layout,
        highlightEdgeIds,
      },
      groups,
      { edges: data.edges, supportLinks },
    );
    const fitNodeIds = focusNodeIds.length > 0
      ? [...focusNodeIds]
      : data.nodes.map((node) => node.id);

    runtimePresets.push({
      key: preset.key,
      kind: preset.kind,
      title: preset.title,
      reason: preset.reason,
      priority: preset.priority,
      requiredForRelease: preset.requiredForRelease,
      ...(preset.subject ? { subject: preset.subject } : {}),
      groups,
      focusNodeIds,
      highlightEdgeIds,
      layoutEdgeIds: layoutEdgeIdsFor(preset.kind, data),
      supportLinks,
      positions: laidOut.positions,
      fitNodeIds,
      fitPadding: FIT_PADDING,
      dimNonFocus: focusNodeIds.length > 0,
      quickAccess: index < 5,
      ...(laidOut.centerPosition ? { centerPosition: laidOut.centerPosition } : {}),
    });
  }

  return {
    schemaVersion: 1,
    key: "knowledge-canvas",
    type: "canvas",
    routeKey: input.routeKey,
    layoutFingerprint: computeLayoutFingerprint(),
    presets: runtimePresets,
  };
}
