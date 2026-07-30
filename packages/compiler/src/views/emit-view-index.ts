import type {
  KnowledgePresentation,
  MethodChainRuntime,
  ViewIndex,
} from "@bkg/schema";
import type { CompileInput } from "../compile-input.js";

export function presentationKeys(
  canvas: KnowledgePresentation,
  methodChains: readonly MethodChainRuntime[],
): string[] {
  const keys = [...canvas.presets.map((preset) => preset.key), ...methodChains.map((chain) => chain.key)];
  if (new Set(keys).size !== keys.length) {
    throw new Error("Collection 展示 key 重复：Canvas preset 与 MethodChain 必须共享唯一命名空间");
  }
  return keys;
}

export function buildViewIndex(
  input: CompileInput,
  canvas: KnowledgePresentation,
  methodChains: readonly MethodChainRuntime[],
): ViewIndex {
  presentationKeys(canvas, methodChains);
  const maxCanvasPriority = Math.max(...canvas.presets.map((preset) => preset.priority));
  const entries: ViewIndex["entries"] = [
    ...canvas.presets.map((preset) => ({
      viewKey: "knowledge-canvas" as const,
      presetKey: preset.key,
      type: "canvas" as const,
      kind: preset.kind,
      title: preset.title,
      priority: preset.priority,
      requiredForRelease: preset.requiredForRelease,
      quickAccess: preset.quickAccess,
    })),
    ...methodChains
      .slice()
      .sort((left, right) => left.key.localeCompare(right.key))
      .map((chain, index) => ({
        viewKey: chain.key,
        presetKey: null,
        type: "method-chain" as const,
        kind: null,
        title: chain.title,
        // MethodChain 不进入 Canvas quick access；该值只提供稳定的索引排序。
        priority: maxCanvasPriority + index + 1,
        requiredForRelease: chain.requiredForRelease,
        quickAccess: false,
      })),
  ];
  return { schemaVersion: 1, routeKey: input.routeKey, entries };
}
