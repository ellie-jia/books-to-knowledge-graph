import type { BookRuntime, KnowledgeEdge, KnowledgeNode, SourceSpan } from "@bkg/schema";
import type { KnowledgePresentation } from "@bkg/schema/src/canvas-runtime.js";
import type { MethodChainRuntime } from "@bkg/schema/src/method-chain-runtime.js";
import type { Collection } from "@bkg/schema/src/runtime.js";
import type { ViewIndex } from "@bkg/schema/src/view-index.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, type LoaderFunctionArgs, useLoaderData, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ViewPicker } from "../components/ViewPicker.js";
import { NodeDetails } from "../components/NodeDetails.js";
import { buildRelations } from "../components/node-details-model.js";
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
import { KnowledgeCanvas } from "../explore/KnowledgeCanvas.js";
import { buildMethodChainModel } from "../explore/method-chain-model.js";
import { MethodChainView } from "../explore/MethodChainView.js";
import { MobileKnowledgeCanvas } from "../explore/MobileKnowledgeCanvas.js";
import { ViewGuide } from "../explore/ViewGuide.js";
import { buildViewGuideEvidenceModel } from "../explore/view-guide-model.js";
import { useMediaQuery } from "../hooks/use-media-query.js";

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

/**
 * 统一探索页（规格 §4.3/§6.6）。单书 Collection 没有第二套探索入口，任何 `/explore/*` 深链
 * 都 replace 到这本书自己的 Book Map 图形视图；完全不认识的 viewKey 同样 replace 到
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
  const { routeKey, viewKey } = useParams<{ routeKey: string; viewKey: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isDesktop = useMediaQuery("(min-width: 48rem)");
  const nodeDetailsTriggerRef = useRef<HTMLElement | null>(null);
  const [activeGuideStepKey, setActiveGuideStepKey] = useState<string | null>(null);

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
  const previewByPresetKey = useMemo(
    () =>
      data.kind === "dataset"
        ? new Map(data.knowledgePresentation.presets.map((preset) => [preset.key, preset.reason]))
        : new Map<string, string>(),
    [data],
  );
  const effectivePresetKey = isInvalidPreset ? data.collection.defaultCanvasPresetKey : requestedPresetKey;
  const activePreset = isCanvasView
    ? data.knowledgePresentation.presets.find((preset) => preset.key === effectivePresetKey)
    : undefined;
  const activeGuide = isCanvasView ? activePreset?.guide : data.kind === "dataset" ? data.chain?.guide : null;
  const guideModel = activeGuide
    ? buildViewGuideEvidenceModel(activeGuide, {
        nodesById: nodeById,
        sourcesByKey: sourceBySpanKey,
        booksByKey: bookByKey,
      })
    : null;
  const guideFocus = useMemo(() => {
    const step = guideModel?.steps.find((candidate) => candidate.key === activeGuideStepKey);
    return step
      ? { nodeIds: new Set(step.nodes.map((node) => node.id)), edgeIds: new Set(step.edgeIds) }
      : undefined;
  }, [activeGuideStepKey, guideModel]);

  const requestedNodeId = searchParams.get("node");
  const openNode = requestedNodeId !== null ? nodeById.get(requestedNodeId) : undefined;
  const isInvalidNode = requestedNodeId !== null && openNode === undefined;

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

  function handleOpenNode(nodeId: string): void {
    // Keep the first external trigger for the whole Drawer session. Relation buttons inside an
    // already-open NodeDetails replace its content and then unmount, so they are never a valid
    // final focus-restoration target.
    if (requestedNodeId === null) {
      nodeDetailsTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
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
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete("node");
        return next;
      },
      { replace: true },
    );
  }

  function handleSelectCanvasPreset(presetKey: string): void {
    setActiveGuideStepKey(null);
    const next = new URLSearchParams(searchParams);
    next.set("preset", presetKey);
    navigate({ pathname: `/collections/${encodeURIComponent(routeKey!)}/explore/knowledge-canvas`, search: `?${next.toString()}` });
  }

  function handleSelectMethodChain(nextViewKey: string): void {
    setActiveGuideStepKey(null);
    const next = new URLSearchParams(searchParams);
    next.delete("preset");
    const search = next.toString();
    navigate({
      pathname: `/collections/${encodeURIComponent(routeKey!)}/explore/${encodeURIComponent(nextViewKey)}`,
      search: search ? `?${search}` : "",
    });
  }

  if (data.kind === "redirect") return <Navigate to={data.targetPath} replace />;

  const guideElement = guideModel ? (
    <ViewGuide
      model={guideModel}
      activeStepKey={activeGuideStepKey}
      onSelectStep={setActiveGuideStepKey}
      onOpenNode={handleOpenNode}
    />
  ) : null;

  const mainContent = isCanvasView && activePreset ? (
    isDesktop ? (
      <KnowledgeCanvas
        preset={activePreset}
        nodes={data.nodes}
        edges={data.edges}
        books={data.books}
        onOpenNode={handleOpenNode}
        {...(guideFocus ? { guideFocus } : {})}
      />
    ) : (
      <MobileKnowledgeCanvas preset={activePreset} nodes={data.nodes} edges={data.edges} books={data.books} onOpenNode={handleOpenNode} />
    )
  ) : methodChainModel && data.kind === "dataset" ? (
    <MethodChainView
      model={methodChainModel}
      books={data.books}
      onOpenNode={handleOpenNode}
      {...(guideFocus ? { activeNodeIds: guideFocus.nodeIds } : {})}
    />
  ) : null;

  // A guide's whole point is narrating what to look at next in the content beside it — on desktop,
  // stacking them means clicking a step and the highlight it produces are never on screen together.
  // The two-column layout only kicks in when there's a guide to read alongside something; otherwise
  // this is exactly the previous flat structure.
  const useGuideSplitLayout = isDesktop && guideElement !== null;

  return (
    <div data-testid="page-explore">
      <h1 className="visually-hidden">{t("navigation:page.explore")}</h1>
      <ViewPicker
        entries={data.viewIndex.entries}
        activeViewKey={viewKey!}
        activePresetKey={isCanvasView ? (effectivePresetKey ?? null) : null}
        previewByPresetKey={previewByPresetKey}
        onSelectCanvas={handleSelectCanvasPreset}
        onSelectMethodChain={handleSelectMethodChain}
      />

      {useGuideSplitLayout ? (
        <div className="explore-guide-canvas-grid">
          <div className="explore-guide-panel">{guideElement}</div>
          <div className="explore-canvas-panel">{mainContent}</div>
        </div>
      ) : (
        <>
          {guideElement}
          {mainContent}
        </>
      )}

      {openNode ? (
        <NodeDetails
          node={openNode}
          bookTitle={openNode.bookKey === null ? null : (bookByKey.get(openNode.bookKey)?.title ?? null)}
          relations={buildRelations(openNode, data.edges, nodeById, "unified-canvas", null)}
          sources={openNode.sourceKeys.map((sourceKey) => sourceBySpanKey.get(sourceKey)!)}
          localSourceFingerprint={
            openNode.bookKey === null ? null : (bookByKey.get(openNode.bookKey)?.localSourceFingerprint ?? null)
          }
          routeKey={routeKey!}
          onClose={handleCloseNode}
          onOpenNode={handleOpenNode}
          restoreFocusTo={nodeDetailsTriggerRef.current}
        />
      ) : null}
    </div>
  );
}
