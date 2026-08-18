import type { BookRuntime, KnowledgeEdge, KnowledgeNode, SourceSpan } from "@bkg/schema";
import type { KnowledgePresentation } from "@bkg/schema/src/canvas-runtime.js";
import type { MethodChainRuntime } from "@bkg/schema/src/method-chain-runtime.js";
import type { Collection } from "@bkg/schema/src/runtime.js";
import type { ViewIndex } from "@bkg/schema/src/view-index.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, type LoaderFunctionArgs, useLoaderData, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { NodeDetails, type NodeDetailsOpenContext, type NodeDetailsSequence } from "../components/NodeDetails.js";
import { buildRelations, type RelationView } from "../components/node-details-model.js";
import { validateExplorationDataset, validateMethodChainContract } from "../data/exploration-contracts.js";
import {
  loadBook,
  loadCollection,
  loadEdges,
  loadKnowledgePresentation,
  loadMethodChain,
  loadNodes,
  loadSources,
  loadViewIndex,
} from "../data/runtime-data.js";
import { graphAliasTarget, singleBookRedirectTarget } from "../explore/explore-routing.js";
import { KnowledgePanorama } from "../explore/KnowledgePanorama.js";
import { buildNodeViewReferences } from "../explore/node-view-references.js";
import { buildPanoramaRelationUrl, resolvePanoramaRoute } from "../explore/panorama-routing.js";
import { buildMethodChainModel } from "../explore/method-chain-model.js";
import { GuidedPathView } from "../explore/GuidedPathView.js";
import { QuestionReadingView } from "../explore/QuestionReadingView.js";
import { buildCanvasGuidedReadingModel, buildMethodGuidedReadingModel, resolveGuidedEntry } from "../explore/guided-reading-model.js";
import { buildViewGuideEvidenceModel } from "../explore/view-guide-model.js";
import { exploreSurfaceStats } from "../explore/explore-index-model.js";

type ExploreDataset = {
  readonly routeKey: string;
  readonly collection: Collection;
  readonly books: readonly BookRuntime[];
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly sources: readonly SourceSpan[];
  readonly viewIndex: ViewIndex;
  readonly knowledgePresentation: KnowledgePresentation;
  /** Non-null exactly when the requested viewKey resolved to a real MethodChain entry. */
  readonly chain: MethodChainRuntime | null;
};

export type ExplorePageLoaderData = { readonly kind: "redirect"; readonly targetPath: string } | ({ readonly kind: "dataset" } & ExploreDataset);

function resolveNodeSequence(
  nodeId: string,
  orderedNodeIds: readonly string[] | null,
  nodeById: ReadonlyMap<string, KnowledgeNode>,
): NodeDetailsSequence | undefined {
  if (orderedNodeIds === null) return undefined;
  const index = orderedNodeIds.indexOf(nodeId);
  if (index < 0) return undefined;
  return {
    previous: orderedNodeIds.slice(0, index).map((id) => nodeById.get(id)).filter((node): node is KnowledgeNode => node !== undefined),
    current: nodeById.get(nodeId)!,
    next: orderedNodeIds.slice(index + 1).map((id) => nodeById.get(id)).filter((node): node is KnowledgeNode => node !== undefined),
  };
}

/**
 * 统一探索页（规格 §4.3/§6.6）。单书 Collection 没有第二套探索入口，任何 `/explore/*` 深链
 * 都 replace 到这本书自己的 canonical Book Map；完全不认识的 viewKey 同样 replace 到
 * `/graph` 别名的固定目标。数据集用 Task 4 的跨文件校验器整体验证一次——Canvas 分支复用
 * 已加载的 knowledge-canvas.json，MethodChain 分支按 viewKey 单独取它自己的 JSON 并单独
 * 校验——任何坏引用都在这里失败，组件永远不会收到部分损坏的数据。
 */
export async function loader({ params, request }: LoaderFunctionArgs): Promise<ExplorePageLoaderData> {
  const routeKey = params.routeKey!;
  const viewKey = params.viewKey!;
  const signal = request.signal;

  const collection = await loadCollection(routeKey, signal);
  const singleBookTarget = singleBookRedirectTarget(collection);
  if (singleBookTarget) return { kind: "redirect", targetPath: singleBookTarget };

  const [books, nodes, edges, sources, knowledgePresentation, viewIndex] = await Promise.all([
    Promise.all(collection.bookKeys.map((bookKey) => loadBook(bookKey, signal))),
    loadNodes(routeKey, signal),
    loadEdges(routeKey, signal),
    loadSources(routeKey, signal),
    loadKnowledgePresentation(routeKey, signal),
    loadViewIndex(routeKey, signal),
  ]);

  validateExplorationDataset({ collection, books, nodes, edges, sources, knowledgePresentation, viewIndex });

  const base = { routeKey, collection, books, nodes, edges, sources, viewIndex, knowledgePresentation } as const;

  if (viewKey === "knowledge-canvas") {
    return { kind: "dataset", ...base, chain: null };
  }

  const entry = viewIndex.entries.find((candidate) => candidate.type === "method-chain" && candidate.viewKey === viewKey);
  if (!entry) return { kind: "redirect", targetPath: graphAliasTarget(routeKey) };

  const chain = await loadMethodChain(routeKey, viewKey, signal);
  validateMethodChainContract(chain, {
    expectedViewKey: viewKey,
    nodes,
    edges,
    sources,
    knowledgePresentation,
    viewIndex,
  });

  return { kind: "dataset", ...base, chain };
}

export function ExplorePage() {
  const { t } = useTranslation();
  const data = useLoaderData() as ExplorePageLoaderData;
  const { routeKey } = useParams<{ routeKey: string; viewKey: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const nodeDetailsTriggerRef = useRef<HTMLElement | null>(null);
  const [nodeDetailsInitialDisclosure, setNodeDetailsInitialDisclosure] = useState<"sources" | "relations" | "views">("sources");
  const [nodeDetailsSequenceIds, setNodeDetailsSequenceIds] = useState<readonly string[] | null>(null);

  const isCanvasView = data.kind === "dataset" && data.chain === null;
  const requestedPresetKey = searchParams.get("preset");

  const canvasEntryExists = useMemo(() => {
    if (data.kind !== "dataset" || !isCanvasView) return false;
    return data.viewIndex.entries.some((entry) => entry.type === "canvas" && entry.presetKey === requestedPresetKey);
  }, [data, isCanvasView, requestedPresetKey]);
  const isInvalidPreset = isCanvasView && !canvasEntryExists;
  const hasStrayMethodChainPreset = data.kind === "dataset" && !isCanvasView && requestedPresetKey !== null;

  useEffect(() => {
    if (data.kind !== "dataset" || !isInvalidPreset) return;
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set("preset", data.collection.defaultCanvasPresetKey);
        return next;
      },
      { replace: true },
    );
  }, [data, isInvalidPreset, setSearchParams]);

  useEffect(() => {
    if (!hasStrayMethodChainPreset) return;
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete("preset");
        return next;
      },
      { replace: true },
    );
  }, [hasStrayMethodChainPreset, setSearchParams]);

  const nodeById = useMemo(
    () => (data.kind === "dataset" ? new Map(data.nodes.map((node) => [node.id, node])) : new Map<string, KnowledgeNode>()),
    [data],
  );
  const bookByKey = useMemo(
    () => (data.kind === "dataset" ? new Map(data.books.map((book) => [book.key, book])) : new Map<string, BookRuntime>()),
    [data],
  );
  const bookTitleByKey = useMemo(
    () => new Map([...bookByKey].map(([key, book]) => [key, book.title])),
    [bookByKey],
  );
  const sourceBySpanKey = useMemo(
    () => (data.kind === "dataset" ? new Map(data.sources.map((source) => [source.key, source])) : new Map<string, SourceSpan>()),
    [data],
  );
  const edgeById = useMemo(
    () => (data.kind === "dataset" ? new Map(data.edges.map((edge) => [edge.id, edge])) : new Map<string, KnowledgeEdge>()),
    [data],
  );
  const methodChainModel = useMemo(
    () => (data.kind === "dataset" && data.chain ? buildMethodChainModel(data.chain, nodeById, edgeById) : null),
    [data, nodeById, edgeById],
  );
  const effectivePresetKey = isInvalidPreset ? data.collection.defaultCanvasPresetKey : requestedPresetKey;
  const activePreset = isCanvasView
    ? data.knowledgePresentation.presets.find((preset) => preset.key === effectivePresetKey)
    : undefined;
  const isPanorama = isCanvasView && activePreset?.kind === "full-graph";

  useEffect(() => {
    if (data.kind !== "dataset" || (isCanvasView && activePreset?.kind === "full-graph")) return;
    if (!searchParams.has("book") && !searchParams.has("relation")) return;
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("book");
      next.delete("relation");
      return next;
    }, { replace: true });
  }, [activePreset?.kind, data, isCanvasView, searchParams, setSearchParams]);

  const fullGraphEntry = data.kind === "dataset"
    ? data.viewIndex.entries.find((entry) => entry.type === "canvas" && entry.presetKey === "full-graph")
    : undefined;
  const panoramaRoute = useMemo(() => {
    if (!isCanvasView || activePreset?.kind !== "full-graph" || !fullGraphEntry || data.kind !== "dataset") return null;
    try {
      return { kind: "valid" as const, value: resolvePanoramaRoute({ search: searchParams, books: data.books, nodes: data.nodes, edges: data.edges, fullGraphEntry }) };
    } catch (error) {
      return { kind: "invalid" as const, message: error instanceof Error ? error.message : "invalid panorama route" };
    }
  }, [activePreset?.kind, data, fullGraphEntry, isCanvasView, searchParams]);

  useEffect(() => {
    if (panoramaRoute === null) return;
    const rawBookKeys = searchParams.getAll("book");
    const rawRelationId = searchParams.get("relation");
    if (panoramaRoute.kind === "invalid") {
      if (rawBookKeys.length === 0 && rawRelationId === null) return;
      setSearchParams((previous) => {
        const next = new URLSearchParams(previous);
        next.delete("book");
        next.delete("relation");
        return next;
      }, { replace: true });
      return;
    }
    if (rawBookKeys.length === 0 && rawRelationId === null) return;
    const canonicalBooks = panoramaRoute.value.bookKeys;
    const booksMatch = rawBookKeys.length === canonicalBooks.length && rawBookKeys.every((bookKey, index) => bookKey === canonicalBooks[index]);
    const relationMatch = rawRelationId === null
      ? panoramaRoute.value.relationId === null
      : rawRelationId === panoramaRoute.value.relationId;
    if (booksMatch && relationMatch) return;
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("book");
      canonicalBooks.forEach((bookKey) => next.append("book", bookKey));
      next.delete("relation");
      if (rawRelationId !== null && panoramaRoute.value.relationId !== null) next.set("relation", panoramaRoute.value.relationId);
      return next;
    }, { replace: true });
  }, [panoramaRoute, searchParams, setSearchParams]);

  const requestedNodeId = searchParams.get("node");
  const openNode = requestedNodeId !== null ? nodeById.get(requestedNodeId) : undefined;
  const isInvalidNode = requestedNodeId !== null && openNode === undefined;
  /**
   * 关系条目末尾的「在矩阵里看这一格」。只有跨书关系在矩阵里才有对应的格；
   * 同书关系没有，返回 null 就不渲染。单书地图整页不传这个函数。
   */
  const relationMatrixHref = useCallback((relation: RelationView): string | null => {
    const currentBookKey = openNode?.bookKey ?? null;
    const otherBookKey = relation.otherNode.bookKey;
    if (currentBookKey === null || otherBookKey === null || otherBookKey === currentBookKey) return null;
    const params = new URLSearchParams();
    params.set("preset", "full-graph");
    [currentBookKey, otherBookKey].sort().forEach((bookKey) => params.append("book", bookKey));
    params.set("relation", relation.edgeId);
    return `/collections/${routeKey!}/explore/knowledge-canvas?${params.toString()}`;
  }, [openNode, routeKey]);

  const openNodeViewReferences = openNode && data.kind === "dataset"
    ? buildNodeViewReferences(routeKey!, openNode.id, data.viewIndex)
    : undefined;
  const openNodeSequence = useMemo(() => {
    if (!openNode) return undefined;

    const contextualSequence = resolveNodeSequence(openNode.id, nodeDetailsSequenceIds, nodeById);
    if (contextualSequence) return contextualSequence;
    if (!isPanorama || data.kind !== "dataset") return undefined;

    // The URL is the durable selection state. Reconstruct the authored theme sequence when a
    // Panorama node is opened by deep link, refresh, or browser history rather than relying on
    // the in-memory click context alone.
    const authoredNodeIds = data.books
      .flatMap((book) => book.themes)
      .find((theme) => theme.nodeIds.includes(openNode.id))
      ?.nodeIds ?? null;
    return resolveNodeSequence(openNode.id, authoredNodeIds, nodeById);
  }, [data, isPanorama, nodeById, nodeDetailsSequenceIds, openNode]);

  // 返回按钮点名去处（「← 返回『主题名』」）。主题归属从 data.books[].themes 查，
  // 和 openNodeSequence 用的是同一条线索。
  const openNodeThemeTitle = useMemo(() => {
    if (!openNode || data.kind !== "dataset") return null;
    return data.books.flatMap((book) => book.themes).find((theme) => theme.nodeIds.includes(openNode.id))?.title ?? null;
  }, [data, openNode]);


  useEffect(() => {
    if (!isInvalidNode) return;
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete("node");
        return next;
      },
      { replace: true },
    );
  }, [isInvalidNode, setSearchParams]);

  function handleOpenNode(nodeId: string, context?: NodeDetailsOpenContext): void {
    // Keep the first external trigger for the whole Drawer session. Relation buttons inside an
    // already-open NodeDetails replace its content and then unmount, so they are never a valid
    // final focus-restoration target.
    if (requestedNodeId === null) {
      nodeDetailsTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    setNodeDetailsInitialDisclosure(context?.initialDisclosure ?? "sources");
    setNodeDetailsSequenceIds(context?.sequence ?? null);
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set("node", nodeId);
        return next;
      },
      { replace: false },
    );
  }

  function handleCloseNode(): void {
    setNodeDetailsInitialDisclosure("sources");
    setNodeDetailsSequenceIds(null);
    if (requestedNodeId === null) return;
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete("node");
        return next;
      },
      { replace: true },
    );
  }

  function handleOpenRelation(edgeId: string, _bookKeys: readonly [string, string]): void {
    if (data.kind !== "dataset" || !fullGraphEntry) return;
    const edge = edgeById.get(edgeId);
    if (!edge) return;
    navigate(buildPanoramaRelationUrl({ routeKey: routeKey!, edge, nodes: data.nodes, books: data.books, fullGraphEntry }));
  }

  function handleClearRelation(): void {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("relation");
      return next;
    }, { replace: true });
  }

  if (data.kind === "redirect") return <Navigate to={data.targetPath} replace />;

  // props 只组装一次，两种壳共用：全景页把详情内联进右侧面板（设计样张的形态），
  // 其余探索视图（问题导读、方法路径）没有那个面板，仍旧用浮层。
  const nodeDetailProps = openNode === undefined ? null : {
    node: openNode,
    bookTitle: openNode.bookKey === null ? null : (bookByKey.get(openNode.bookKey)?.title ?? null),
    relations: buildRelations(openNode, data.edges, nodeById, "unified-canvas", null),
    sources: openNode.sourceKeys.map((sourceKey) => sourceBySpanKey.get(sourceKey)!),
    localSourceFingerprint:
      openNode.bookKey === null ? null : (bookByKey.get(openNode.bookKey)?.localSourceFingerprint ?? null),
    routeKey: routeKey!,
    onClose: handleCloseNode,
    onOpenNode: handleOpenNode,
    restoreFocusTo: nodeDetailsTriggerRef.current,
    initialDisclosure: nodeDetailsInitialDisclosure,
    bookTitleByKey,
    relationMatrixHref,
    themeTitle: openNodeThemeTitle,
    ...(openNodeSequence ? { sequence: openNodeSequence } : {}),
    ...(openNodeViewReferences !== undefined ? { viewReferences: openNodeViewReferences } : {}),
  };

  const mainContent = isPanorama && activePreset ? (
    <KnowledgePanorama
      routeKey={routeKey!}
      collectionTitle={data.collection.name}
      collectionDescription={data.collection.description}
      sources={data.sources}
      viewIndex={data.viewIndex}
      books={data.books}
      nodes={data.nodes}
      edges={data.edges}
      preset={activePreset}
      {...exploreSurfaceStats(data.viewIndex)}
      onOpenNode={handleOpenNode}
      onClearNode={handleCloseNode}
      activeBookKeys={panoramaRoute?.kind === "valid"
        && (searchParams.getAll("book").length > 0 || searchParams.has("relation"))
        ? panoramaRoute.value.bookKeys
        : null}
      activeRelationId={panoramaRoute?.kind === "valid" ? panoramaRoute.value.relationId : null}
      activeRelationBookKeys={panoramaRoute?.kind === "valid" && panoramaRoute.value.relationId !== null
        ? panoramaRoute.value.bookKeys as readonly [string, string]
        : null}
      onOpenRelation={handleOpenRelation}
      {...(nodeDetailProps === null ? {} : { nodeDetail: <NodeDetails {...nodeDetailProps} placement="inline" />, nodeDetailNodeId: openNode?.id ?? null })}
      onClearRelation={handleClearRelation}
    />
  ) : isCanvasView && activePreset?.guide ? (() => {
    const guide = buildViewGuideEvidenceModel(activePreset.guide, { routeKey: routeKey!, nodesById: nodeById, sourcesByKey: sourceBySpanKey, booksByKey: bookByKey });
    const entry = resolveGuidedEntry(data.viewIndex, { type: "canvas", presetKey: activePreset.key });
    const model = buildCanvasGuidedReadingModel({ entry, preset: activePreset, guide, nodesById: nodeById, edgesById: edgeById, booksByKey: bookByKey });
    return model.category === "question" ? <QuestionReadingView model={model} nodes={data.nodes} edges={data.edges} books={data.books} onOpenNode={handleOpenNode} /> : <GuidedPathView model={model} onOpenNode={handleOpenNode} />;
  })() : data.kind === "dataset" && data.chain && methodChainModel ? (() => {
    const guide = buildViewGuideEvidenceModel(data.chain.guide, { routeKey: routeKey!, nodesById: nodeById, sourcesByKey: sourceBySpanKey, booksByKey: bookByKey });
    const entry = resolveGuidedEntry(data.viewIndex, { type: "method-chain", viewKey: data.chain.key });
    const model = buildMethodGuidedReadingModel({ entry, chain: data.chain, chainModel: methodChainModel, guide, booksByKey: bookByKey });
    return <GuidedPathView model={model} onOpenNode={handleOpenNode} />;
  })() : null;

  return (
    <div data-testid="page-explore">
      <h1 className="visually-hidden">{t("navigation:page.explore")}</h1>
      {mainContent}

      {nodeDetailProps !== null && !isPanorama ? <NodeDetails {...nodeDetailProps} /> : null}
    </div>
  );
}
