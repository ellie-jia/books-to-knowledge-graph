import type { ConnectionPresentationTarget } from "@bkg/schema/src/collection-overview.js";
import type { Collection } from "@bkg/schema/src/runtime.js";

/**
 * 单书 Collection 没有第二套 Collection 级探索入口（规格 §4.3）：任何 `/graph` 或
 * `/explore/*` 深链都用 replace 规范化到这本书自己的图形化 Book Map。多书 Collection 返回
 * null——调用方各自决定去处（GraphAliasPage 固定去 full-graph；ExplorePage 按请求的
 * viewKey/preset 渲染）。
 */
export function singleBookRedirectTarget(collection: Collection): string | null {
  if (collection.bookKeys.length > 1) return null;
  const base = `/collections/${encodeURIComponent(collection.routeKey)}`;
  return `${base}/books/${encodeURIComponent(collection.bookKeys[0]!)}?view=graph`;
}

export const KNOWLEDGE_PANORAMA_PRESET_KEY = "full-graph";

export function isKnowledgePanoramaPreset(presetKey: string | null): boolean {
  return presetKey === KNOWLEDGE_PANORAMA_PRESET_KEY;
}

/**
 * `/graph` 与任意无效 `/explore/:viewKey` 深链的共同规范化目标（规格 §6.4）：固定指向
 * full-graph 预设，即使 `collection.defaultCanvasPresetKey` 指向其他合法预设也不借用它。
 */
export function graphAliasTarget(routeKey: string): string {
  return `/collections/${encodeURIComponent(routeKey)}/explore/knowledge-canvas?preset=${KNOWLEDGE_PANORAMA_PRESET_KEY}`;
}

/**
 * Canvas 目标固定走 knowledge-canvas 视图 + preset 查询参数；MethodChain 目标就是它自己的
 * viewKey（规格 §6.2/§6.5）。共享给概览关系行和其他关系消费者，两处的目标解析必须一致。
 */
export function exploreHref(routeKey: string, target: ConnectionPresentationTarget): string {
  const base = `/collections/${encodeURIComponent(routeKey)}/explore`;
  return target.type === "canvas"
    ? `${base}/knowledge-canvas?preset=${encodeURIComponent(target.presetKey)}`
    : `${base}/${encodeURIComponent(target.viewKey)}`;
}
