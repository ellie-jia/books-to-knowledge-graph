import type { BookRuntime, Collection, KnowledgeEdge, KnowledgeNode, SourceSpan, ViewIndex } from "@bkg/schema";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { type LoaderFunctionArgs, useLoaderData, useSearchParams } from "react-router-dom";
import { NodeDetails, type NodeDetailsSequence } from "../components/NodeDetails.js";
import { buildRelations } from "../components/node-details-model.js";
import { loadBook, loadCollection, loadEdges, loadNodes, loadSources, loadViewIndex } from "../data/runtime-data.js";
import { BookMapHeader } from "../book-map/BookMapHeader.js";
import { buildBookMapReadingModel, type BookMapChapterRow } from "../book-map/book-map-model.js";
import { BookThemeReading } from "../book-map/BookThemeReading.js";
import { BookThemeStrand } from "../book-map/BookThemeStrand.js";

export type BookMapLoaderData = {
  readonly routeKey: string;
  readonly collection: Collection;
  readonly book: BookRuntime;
  readonly bookRoster: readonly BookRuntime[];
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly sources: readonly SourceSpan[];
  readonly viewIndex: ViewIndex;
};

function sameIdentity(left: BookRuntime, right: ViewIndex["books"][number]): boolean {
  return left.key === right.bookKey && left.title === right.title && left.displayIndex === right.displayIndex;
}

function validateBookMapRoster(
  routeKey: string,
  collection: Collection,
  bookKey: string,
  bookRoster: readonly BookRuntime[],
  viewIndex: ViewIndex,
): BookRuntime {
  if (collection.routeKey !== routeKey) throw new Error(`collection.json：routeKey 与 URL 不一致：${collection.routeKey}`);
  if (viewIndex.routeKey !== routeKey) throw new Error(`views/index.json：routeKey 与 URL 不一致：${viewIndex.routeKey}`);
  if (bookRoster.length !== collection.bookKeys.length) throw new Error("BookRuntime roster 必须完整匹配 collection.bookKeys");
  const rosterKeys = bookRoster.map((book) => book.key);
  if (new Set(rosterKeys).size !== rosterKeys.length) throw new Error("BookRuntime roster identity 不得重复");
  if (rosterKeys.some((key, index) => key !== collection.bookKeys[index])) {
    throw new Error("BookRuntime roster 顺序必须匹配 collection.bookKeys");
  }
  if (new Set(viewIndex.books.map((book) => book.bookKey)).size !== viewIndex.books.length) {
    throw new Error("ViewIndex.books identity 不得重复");
  }
  if (viewIndex.books.length !== bookRoster.length) throw new Error("ViewIndex.books 必须完整匹配 BookRuntime roster");
  for (const [index, book] of bookRoster.entries()) {
    const viewBook = viewIndex.books[index];
    if (!viewBook || !sameIdentity(book, viewBook)) {
      throw new Error(`ViewIndex.books 与 BookRuntime 身份或顺序不一致：${book.key}`);
    }
  }
  const activeBook = bookRoster.find((book) => book.key === bookKey);
  if (!activeBook) throw new Response("Not Found", { status: 404 });
  return activeBook;
}

export async function loader({ params, request }: LoaderFunctionArgs): Promise<BookMapLoaderData> {
  const routeKey = params.routeKey!;
  const bookKey = params.bookKey!;
  const signal = request.signal;
  const collection = await loadCollection(routeKey, signal);
  if (!collection.bookKeys.includes(bookKey)) throw new Response("Not Found", { status: 404 });

  const [bookRoster, viewIndex, nodes, edges, sources] = await Promise.all([
    Promise.all(collection.bookKeys.map((key) => loadBook(key, signal))),
    loadViewIndex(routeKey, signal),
    loadNodes(routeKey, signal),
    loadEdges(routeKey, signal),
    loadSources(routeKey, signal),
  ]);
  const book = validateBookMapRoster(routeKey, collection, bookKey, bookRoster, viewIndex);

  // Build once in the loader as a cross-file validation pass. The page builds the same pure
  // projection for rendering; neither pass reads Digest bodies.
  buildBookMapReadingModel({ routeKey, collection, activeBook: book, books: bookRoster, nodes, sources, relations: edges, viewIndex });
  return { routeKey, collection, book, bookRoster, nodes, edges, sources, viewIndex };
}

function sourceLabels(sources: readonly SourceSpan[]): ReadonlyMap<string, { readonly chapterLabel: string; readonly paragraphStart: number; readonly paragraphEnd: number }> {
  return new Map(sources.map((source) => [source.key, {
    chapterLabel: source.display.chapterLabel,
    paragraphStart: source.display.paragraphStart,
    paragraphEnd: source.display.paragraphEnd,
  }]));
}

export function BookMapPage() {
  const { t } = useTranslation();
  const { routeKey, collection, book, bookRoster, nodes, edges, sources, viewIndex } = useLoaderData() as BookMapLoaderData;
  const [searchParams, setSearchParams] = useSearchParams();
  const [nodeDetailsTrigger, setNodeDetailsTrigger] = useState<HTMLElement | null>(null);
  const model = useMemo(
    () => buildBookMapReadingModel({ routeKey, collection, activeBook: book, books: bookRoster, nodes, sources, relations: edges, viewIndex }),
    [book, bookRoster, collection, edges, nodes, routeKey, sources, viewIndex],
  );
  const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const validChapterKeys = useMemo(() => new Set(book.outline.map((entry) => entry.chapterKey)), [book.outline]);
  const outlineByChapterKey = useMemo(() => new Map(book.outline.map((entry) => [entry.chapterKey, entry])), [book.outline]);
  const themeByKey = useMemo(() => new Map(model.themes.map((theme) => [theme.key, theme])), [model.themes]);
  const chapterThemeKey = useMemo(() => {
    const chapterKey = searchParams.get("chapter");
    if (chapterKey === null || !validChapterKeys.has(chapterKey)) return null;
    return model.themes.find((theme) => theme.rows.some((row) => row.kind === "chapter" && row.chapterKey === chapterKey))?.key ?? null;
  }, [model.themes, searchParams, validChapterKeys]);
  const requestedThemeKey = searchParams.get("theme");
  const requestedChapterKey = searchParams.get("chapter");
  const isInvalidTheme = requestedThemeKey !== null && !themeByKey.has(requestedThemeKey);
  const isInvalidChapter = requestedChapterKey !== null && !validChapterKeys.has(requestedChapterKey);
  const activeTheme = useMemo(() => {
    const baseTheme = (requestedChapterKey !== null && chapterThemeKey !== null
      ? themeByKey.get(chapterThemeKey)
      : requestedThemeKey !== null && !isInvalidTheme
        ? themeByKey.get(requestedThemeKey)
        : model.themes[0]) ?? null;
    if (!baseTheme || requestedChapterKey === null || isInvalidChapter || chapterThemeKey !== null) return baseTheme;
    const chapter = outlineByChapterKey.get(requestedChapterKey);
    if (!chapter || baseTheme.rows.some((row) => row.kind === "chapter" && row.chapterKey === chapter.chapterKey)) return baseTheme;
    const emptyChapter: BookMapChapterRow = {
      kind: "chapter",
      chapterKey: chapter.chapterKey,
      title: chapter.title,
      order: chapter.order,
      digest: { chapterKey: chapter.chapterKey, digestState: chapter.digestState, digestPath: chapter.digestPath },
      nodeIds: [],
      nodes: [],
      relationAnnotations: [],
    };
    const rowOrder = (row: (typeof baseTheme.rows)[number]): number => row.kind === "chapter"
      ? row.order
      : (outlineByChapterKey.get(row.fromChapterKey)?.order ?? 0) + 0.5;
    const rows = [...baseTheme.rows];
    const insertAt = rows.findIndex((row) => rowOrder(row) > chapter.order);
    rows.splice(insertAt < 0 ? rows.length : insertAt, 0, emptyChapter);
    return { ...baseTheme, rows };
  }, [chapterThemeKey, isInvalidChapter, isInvalidTheme, model.themes, outlineByChapterKey, requestedChapterKey, requestedThemeKey, themeByKey]);
  const activeChapterKey = activeTheme?.rows.some((row) => row.kind === "chapter" && row.chapterKey === requestedChapterKey) && !isInvalidChapter
    ? requestedChapterKey
    : null;
  const requestedNodeId = searchParams.get("node");
  const selectedNode = requestedNodeId === null ? undefined : nodeById.get(requestedNodeId);
  const isInvalidNode = requestedNodeId !== null && (!selectedNode || !book.nodeIds.includes(requestedNodeId));
  const selectedNodeSequence = useMemo<NodeDetailsSequence | undefined>(() => {
    if (!selectedNode || isInvalidNode) return undefined;
    const theme = model.themes.find((candidate) => candidate.nodeIds.includes(selectedNode.id));
    if (!theme) return undefined;
    const orderedNodeIds = theme.rows.flatMap((row) => row.kind === "chapter" ? row.nodes.map((node) => node.nodeId) : []);
    const index = orderedNodeIds.indexOf(selectedNode.id);
    if (index < 0) return undefined;
    return {
      previous: orderedNodeIds.slice(0, index).map((nodeId) => nodeById.get(nodeId)).filter((node): node is KnowledgeNode => node !== undefined),
      current: selectedNode,
      next: orderedNodeIds.slice(index + 1).map((nodeId) => nodeById.get(nodeId)).filter((node): node is KnowledgeNode => node !== undefined),
    };
  }, [isInvalidNode, model.themes, nodeById, selectedNode]);

  useEffect(() => {
    const next = new URLSearchParams(searchParams);
    let changed = false;
    if (isInvalidTheme) {
      next.delete("theme");
      changed = true;
    }
    if (isInvalidChapter) {
      next.delete("chapter");
      changed = true;
    } else if (requestedChapterKey !== null && chapterThemeKey !== null && next.get("theme") !== chapterThemeKey) {
      next.set("theme", chapterThemeKey);
      changed = true;
    }
    if (isInvalidNode) {
      next.delete("node");
      changed = true;
    }
    if (searchParams.get("view") === "graph") {
      next.delete("view");
      changed = true;
    }
    if (changed) setSearchParams(next, { replace: true });
  }, [chapterThemeKey, isInvalidChapter, isInvalidNode, isInvalidTheme, requestedChapterKey, searchParams, setSearchParams]);

  function selectTheme(themeKey: string): void {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set("theme", themeKey);
      next.delete("chapter");
      return next;
    });
  }

  function changeChapter(chapterKey: string | null): void {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      if (chapterKey === null) next.delete("chapter");
      else next.set("chapter", chapterKey);
      return next;
    });
  }

  function openNode(nodeId: string): void {
    if (searchParams.get("node") === null) {
      setNodeDetailsTrigger(document.activeElement instanceof HTMLElement ? document.activeElement : null);
    }
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set("node", nodeId);
      return next;
    });
  }

  function closeNode(): void {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("node");
      return next;
    }, { replace: true });
  }

  return (
    <div className="book-map-page" data-testid="page-book">
      <BookMapHeader book={model.book} backHref={`/collections/${encodeURIComponent(routeKey)}`} />
      {isInvalidChapter ? <p role="status" data-testid="invalid-chapter-notice">{t("common:bookMap.invalidChapter")}</p> : null}
      <div className="book-map-reading-layout">
        <BookThemeStrand themes={model.themes} activeThemeKey={activeTheme?.key ?? null} onSelectTheme={selectTheme} />
        {activeTheme ? (
          <BookThemeReading
            theme={activeTheme}
            bookKey={book.key}
            routeKey={routeKey}
            authoredViewLinks={model.authoredViewLinks}
            activeChapterKey={activeChapterKey}
            availableSourceKeys={new Set(sources.map((source) => source.key))}
            sourceLabels={sourceLabels(sources)}
            nodeLabels={new Map(nodes.map((node) => [node.id, node.title]))}
            onChapterChange={changeChapter}
            onOpenNode={openNode}
          />
        ) : <p data-testid="book-map-empty">{t("common:bookMap.bookEmpty")}</p>}
      </div>
      {selectedNode && !isInvalidNode ? (
        <NodeDetails
          node={selectedNode}
          bookTitle={selectedNode.bookKey === null ? null : book.title}
          relations={buildRelations(selectedNode, edges, nodeById, "single-book", book.key)}
          sources={selectedNode.sourceKeys.map((sourceKey) => sources.find((source) => source.key === sourceKey)!).filter(Boolean)}
          localSourceFingerprint={selectedNode.bookKey === null ? null : book.localSourceFingerprint}
          routeKey={routeKey}
          onClose={closeNode}
          onOpenNode={openNode}
          restoreFocusTo={nodeDetailsTrigger}
          initialDisclosure="sources"
          {...(selectedNodeSequence ? { sequence: selectedNodeSequence } : {})}
        />
      ) : null}
    </div>
  );
}
