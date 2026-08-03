import type { LoaderFunctionArgs } from "react-router-dom";
import { Navigate, useLoaderData } from "react-router-dom";
import { loadCollection, loadKnowledgePresentation } from "../data/runtime-data.js";
import { graphAliasTarget, singleBookRedirectTarget } from "../explore/explore-routing.js";

export type GraphAliasLoaderData = { readonly targetPath: string };

/**
 * `/graph`（规格 §4.3）是纯别名路由：自己不渲染画布，只解析 replace 去处，再交给
 * `<Navigate replace>` 完成——不用 loader `redirect()`，那是服务端式 302 语义，不是浏览器
 * history replace（规格 §6.4）。单书 Collection 去它自己的图形化 Book Map；多书 Collection
 * 固定去 full-graph 预设，哪怕 `defaultCanvasPresetKey` 指向其他合法预设也不借用。
 */
export async function loader({ params, request }: LoaderFunctionArgs): Promise<GraphAliasLoaderData> {
  const routeKey = params.routeKey!;
  const signal = request.signal;

  const collection = await loadCollection(routeKey, signal);
  const singleBookTarget = singleBookRedirectTarget(collection);
  if (singleBookTarget) return { targetPath: singleBookTarget };

  const presentation = await loadKnowledgePresentation(routeKey, signal);
  const hasFullGraph = presentation.presets.some(
    (preset) => preset.key === "full-graph" && preset.kind === "full-graph",
  );
  if (!hasFullGraph) throw new Error(`Collection ${routeKey} 缺少 full-graph 预设`);

  return { targetPath: graphAliasTarget(routeKey) };
}

export function GraphAliasPage() {
  const { targetPath } = useLoaderData() as GraphAliasLoaderData;
  return <Navigate to={targetPath} replace />;
}
