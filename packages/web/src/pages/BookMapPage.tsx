import type { BookRuntime, KnowledgeEdge, KnowledgeNode, SourceSpan } from "@bkg/schema";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, type LoaderFunctionArgs, useLoaderData, useSearchParams } from "react-router-dom";
import { BookOutline } from "../components/BookOutline.js";
import { ChapterDigest } from "../components/ChapterDigest.js";
import type { NodeCardModel } from "../components/KnowledgeNodeCard.js";
import { NodeDetails } from "../components/NodeDetails.js";
import { buildRelations } from "../components/node-details-model.js";
import { Overlay } from "../components/Overlay.js";
import { ThemeNodeGrid, type ReadingThemeGroup } from "../components/ThemeNodeGrid.js";
import { loadBook, loadCollection, loadEdges, loadNodes, loadSources } from "../data/runtime-data.js";
import { BookKnowledgeCanvas, buildBookCanvasPreset } from "../explore/BookKnowledgeCanvas.js";
import { MobileKnowledgeCanvas } from "../explore/MobileKnowledgeCanvas.js";
import { useMediaQuery } from "../hooks/use-media-query.js";

export type BookMapLoaderData = {
  readonly routeKey: string;
  readonly book: BookRuntime;
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly sources: readonly SourceSpan[];
};

export async function loader({ params, request }: LoaderFunctionArgs): Promise<BookMapLoaderData> {
  const routeKey = params.routeKey!;
  const bookKey = params.bookKey!;
  const signal = request.signal;

  const [collection, book, nodes, edges, sources] = await Promise.all([
    loadCollection(routeKey, signal),
    loadBook(bookKey, signal),
    loadNodes(routeKey, signal),
    loadEdges(routeKey, signal),
    loadSources(routeKey, signal),
  ]);

  if (!collection.bookKeys.includes(bookKey)) {
    throw new Response("Not Found", { status: 404 });
  }

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  for (const nodeId of book.nodeIds) {
    if (!nodeById.has(nodeId)) {
      throw new Error(`单书地图引用了不存在的节点：${bookKey}/${nodeId}`);
    }
  }
  const sourceKeys = new Set(sources.map((source) => source.key));
  for (const nodeId of book.nodeIds) {
    for (const sourceKey of nodeById.get(nodeId)!.sourceKeys) {
      if (!sourceKeys.has(sourceKey)) {
        throw new Error(`节点 ${nodeId} 引用了不存在的来源：${sourceKey}`);
      }
    }
  }

  // 只校验触及本书节点的关系——节点详情面板会渲染这些关系的另一端，边界校验必须在这里
  // 而不是渲染期间静默跳过（规格"路由 loader 负责边界校验，组件只接收可渲染模型"）。
  const bookNodeIdSet = new Set(book.nodeIds);
  for (const edge of edges) {
    if (!bookNodeIdSet.has(edge.from) && !bookNodeIdSet.has(edge.to)) continue;
    if (!nodeById.has(edge.from)) throw new Error(`关系 ${edge.id} 引用了不存在的节点：${edge.from}`);
    if (!nodeById.has(edge.to)) throw new Error(`关系 ${edge.id} 引用了不存在的节点：${edge.to}`);
  }

  return { routeKey, book, nodes, edges, sources };
}

function toCardModel(node: KnowledgeNode, book: BookRuntime): NodeCardModel {
  return {
    id: node.id,
    type: node.type,
    title: node.title,
    summary: node.summary,
    bookTitle: node.bookKey === null ? null : book.title,
    displayIndex: node.bookKey === null ? null : book.displayIndex,
    provenance: node.provenance,
    titleSource: node.titleSource,
  };
}

/**
 * P0-E1 的主题分组卡片单书地图。不读取 book.canvas 或任何 knowledge-canvas runtime——那是
 * P0-E2 的图形化呈现，同一批节点和书内关系届时才会交给 KnowledgeCanvas（规格 §6.3）。
 */
export function BookMapPage() {
  const { t } = useTranslation();
  const { routeKey, book, nodes, edges, sources } = useLoaderData() as BookMapLoaderData;
  const [searchParams, setSearchParams] = useSearchParams();
  const [outlineOpen, setOutlineOpen] = useState(false);
  const nodeDetailsTriggerRef = useRef<HTMLElement | null>(null);

  const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const sourceBySpanKey = useMemo(() => new Map(sources.map((source) => [source.key, source])), [sources]);
  const chapterKeyBySourceKey = useMemo(
    () => new Map(sources.map((source) => [source.key, source.chapterKey])),
    [sources],
  );
  const validChapterKeys = useMemo(() => new Set(book.outline.map((entry) => entry.chapterKey)), [book.outline]);
  const bookNodeIdSet = useMemo(() => new Set(book.nodeIds), [book.nodeIds]);

  const requestedChapter = searchParams.get("chapter");
  const isInvalidChapter = requestedChapter !== null && !validChapterKeys.has(requestedChapter);
  const activeChapter = isInvalidChapter ? null : requestedChapter;

  // chapter 不在 book outline 中：replace 清除参数，不请求 local sources，只显示一次非阻断状态
  // ——本次渲染仍然算"那一次"，参数清除后重渲染就不再满足 isInvalidChapter。
  useEffect(() => {
    if (!isInvalidChapter) return;
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete("chapter");
        return next;
      },
      { replace: true },
    );
  }, [isInvalidChapter, setSearchParams]);

  const requestedNodeId = searchParams.get("node");
  // 有效 node 必须属于本书自己的策展节点集合——本页是"这本书的地图"，不代理渲染别的书的
  // 节点详情；跨书关系另一端节点通过独立的链接跳到它自己的书页（见 NodeDetails）。
  const isInvalidNode = requestedNodeId !== null && !bookNodeIdSet.has(requestedNodeId);
  const openNode = requestedNodeId !== null && !isInvalidNode ? nodeById.get(requestedNodeId) : undefined;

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

  const isDesktop = useMediaQuery("(min-width: 48rem)");
  const requestedView = searchParams.get("view");
  // 图形结构只在没有 chapter 时可用；来源章节关联不属于 Canvas 布局合同（规格 §6.3 决定六）。
  const isValidGraphView = requestedView === "graph" && activeChapter === null;
  const isInvalidViewParam = requestedView !== null && !isValidGraphView;
  const showGraph = isValidGraphView;

  // 非法值或与 chapter 冲突的 view=graph 都用 replace 规范化删除——不产生可回退的历史记录，
  // 也不把来源章节关联伪装成图布局。
  useEffect(() => {
    if (!isInvalidViewParam) return;
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete("view");
        return next;
      },
      { replace: true },
    );
  }, [isInvalidViewParam, setSearchParams]);

  function handleSelectView(view: "cards" | "graph"): void {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      if (view === "graph") next.set("view", "graph");
      else next.delete("view");
      return next;
    });
  }

  const bookCanvasPreset = useMemo(() => buildBookCanvasPreset(book), [book]);

  function nodeMatchesChapter(node: KnowledgeNode): boolean {
    if (activeChapter === null) return true;
    return node.sourceKeys.some((sourceKey) => chapterKeyBySourceKey.get(sourceKey) === activeChapter);
  }

  // 主题顺序=themes[] 原序；主题内顺序=theme.nodeIds 原序；过滤只看 SourceSpan.chapterKey，
  // 关系和主题顺序都不参与过滤（规格 §6.3 决定三）。过滤后空主题不进入结果。
  const themeGroups: ReadingThemeGroup[] = book.themes
    .map((theme) => ({
      key: theme.key,
      title: theme.title,
      summary: theme.summary,
      nodes: theme.nodeIds
        .map((nodeId) => nodeById.get(nodeId))
        .filter((node): node is KnowledgeNode => node !== undefined)
        .filter(nodeMatchesChapter)
        .map((node) => toCardModel(node, book)),
    }))
    .filter((group) => group.nodes.length > 0);

  function updateChapterParam(chapterKey: string | null): void {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      if (chapterKey === null) next.delete("chapter");
      else next.set("chapter", chapterKey);
      return next;
    });
  }

  function handleSelectChapter(chapterKey: string): void {
    updateChapterParam(chapterKey);
    setOutlineOpen(false);
  }

  function handleOpenNode(nodeId: string): void {
    nodeDetailsTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set("node", nodeId);
        return next;
      },
      { replace: false },
    );
  }

  // 关闭意图（关闭按钮、Escape、backdrop）和无效 node 规范化都用 replace 删除参数：直接深链
  // ?node= 打开后关闭，必须停在当前书页，不触发 navigate(-1) 跳到深链之前不存在的历史记录。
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

  const activeChapterEntry =
    activeChapter !== null ? book.outline.find((entry) => entry.chapterKey === activeChapter) : undefined;

  return (
    <div data-testid="page-book">
      <h1>{book.title}</h1>

      {isInvalidChapter ? (
        <p role="status" data-testid="invalid-chapter-notice">
          {t("common:bookMap.invalidChapter")}
        </p>
      ) : null}

      <button type="button" className="book-outline-toggle" onClick={() => setOutlineOpen(true)}>
        {t("common:bookMap.viewOutline")}
      </button>

      <Overlay
        placement="side"
        open={outlineOpen}
        labelledBy="book-outline-heading"
        onClose={() => setOutlineOpen(false)}
      >
        <h2 id="book-outline-heading">{t("common:bookMap.outlineHeading")}</h2>
        <BookOutline chapters={book.outline} activeChapterKey={activeChapter} onSelectChapter={handleSelectChapter} />
      </Overlay>

      <div className="book-map-layout">
        <div className="book-outline-desktop">
          <BookOutline chapters={book.outline} activeChapterKey={activeChapter} onSelectChapter={handleSelectChapter} />
        </div>

        <div className="book-map-content">
          {activeChapterEntry ? <h2 data-testid="chapter-title">{activeChapterEntry.title}</h2> : null}
          {activeChapterEntry ? (
            <ChapterDigest
              bookKey={book.key}
              chapter={activeChapterEntry}
              routeKey={routeKey}
              availableSourceKeys={new Set(sourceBySpanKey.keys())}
              onOpenNode={handleOpenNode}
            />
          ) : null}

          {/* 两个切换项通向完全不同的呈现（按主题分组 vs. 节点间关系图），标题本身不足以让用户
              预判差别——每个按钮下追加一行可见副标题说明"选它能看到什么"。副标题不进 accessible
              name（会念成一整句没有停顿的话），改用 aria-describedby 挂成独立的 description，
              和 ViewPicker 卡片预览是同一个模式。 */}
          <div className="book-map-view-toggle" role="group" aria-label={t("common:bookMap.viewToggleLabel")}>
            <button
              type="button"
              aria-pressed={!showGraph}
              aria-label={t("common:bookMap.viewCards")}
              aria-describedby="book-map-view-cards-hint"
              onClick={() => handleSelectView("cards")}
            >
              <span aria-hidden="true">{t("common:bookMap.viewCards")}</span>
              <span id="book-map-view-cards-hint" className="book-map-view-toggle-hint">
                {t("common:bookMap.viewCardsHint")}
              </span>
            </button>
            <button
              type="button"
              aria-pressed={showGraph}
              aria-label={t("common:bookMap.viewGraph")}
              aria-describedby="book-map-view-graph-hint"
              disabled={activeChapter !== null}
              onClick={() => handleSelectView("graph")}
            >
              <span aria-hidden="true">{t("common:bookMap.viewGraph")}</span>
              <span id="book-map-view-graph-hint" className="book-map-view-toggle-hint">
                {t("common:bookMap.viewGraphHint")}
              </span>
            </button>
          </div>

          {showGraph ? (
            isDesktop ? (
              <BookKnowledgeCanvas book={book} nodes={nodes} edges={edges} onOpenNode={handleOpenNode} />
            ) : (
              <MobileKnowledgeCanvas
                preset={bookCanvasPreset}
                nodes={nodes.filter((node) => bookNodeIdSet.has(node.id))}
                edges={edges.filter((edge) => book.internalEdgeIds.includes(edge.id))}
                books={[book]}
                onOpenNode={handleOpenNode}
              />
            )
          ) : themeGroups.length === 0 ? (
            <p data-testid="theme-node-grid-empty">
              {activeChapter !== null
                ? t("common:bookMap.chapterEmpty")
                : t("common:bookMap.bookEmpty")}
            </p>
          ) : (
            <ThemeNodeGrid variant="reading" themes={themeGroups} onOpenNode={handleOpenNode} />
          )}

          {activeChapterEntry ? (
            <Link
              to={`/collections/${routeKey}/sources?book=${encodeURIComponent(book.key)}&chapter=${encodeURIComponent(activeChapterEntry.chapterKey)}`}
            >
              {t("common:bookMap.viewFullChapter")}
            </Link>
          ) : null}
        </div>
      </div>

      {openNode ? (
        <NodeDetails
          node={openNode}
          bookTitle={openNode.bookKey === null ? null : book.title}
          relations={buildRelations(openNode, edges, nodeById, "single-book", book.key)}
          sources={openNode.sourceKeys.map((sourceKey) => sourceBySpanKey.get(sourceKey)!)}
          localSourceFingerprint={book.localSourceFingerprint}
          routeKey={routeKey}
          onClose={handleCloseNode}
          onOpenNode={handleOpenNode}
          restoreFocusTo={nodeDetailsTriggerRef.current}
        />
      ) : null}
    </div>
  );
}
