import type { BookRuntime, Collection, LocalSourceChapter, SourceSpan } from "@bkg/schema";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, type LoaderFunctionArgs, useLoaderData, useSearchParams } from "react-router-dom";
import { ChapterReader } from "../components/ChapterReader.js";
import { BookPicker } from "../components/BookPicker.js";
import { Overlay } from "../components/Overlay.js";
import { PageStatus } from "../components/PageStatus.js";
import { SourceOutline } from "../components/SourceOutline.js";
import { isAbortError } from "../data/fetch-json.js";
import {
  getLocalSourceAvailability,
  loadLocalChapter,
  type LocalSourceAvailability,
} from "../data/local-source-availability.js";
import { loadBook, loadCollection, loadSources } from "../data/runtime-data.js";
import { useMediaQuery } from "../hooks/use-media-query.js";

export type SourceBrowserLoaderData = {
  readonly routeKey: string;
  readonly collection: Collection;
  readonly books: readonly BookRuntime[];
  readonly sources: readonly SourceSpan[];
};

export async function loader({ params, request }: LoaderFunctionArgs): Promise<SourceBrowserLoaderData> {
  const routeKey = params.routeKey!;
  const signal = request.signal;
  const collection = await loadCollection(routeKey, signal);
  const [books, sources] = await Promise.all([
    Promise.all(collection.bookKeys.map((bookKey) => loadBook(bookKey, signal))),
    loadSources(routeKey, signal),
  ]);
  return { routeKey, collection, books, sources };
}

type BookResolution =
  | { readonly status: "resolving" }
  | { readonly status: "resolved"; readonly bookKey: string; readonly availability: LocalSourceAvailability }
  | { readonly status: "none-ready" }
  | { readonly status: "error" };

type ChapterState =
  | { readonly status: "idle" }
  | { readonly status: "loading" }
  | { readonly status: "loaded"; readonly chapter: LocalSourceChapter }
  | { readonly status: "error" };

/**
 * P0-E1 按章浏览来源正文。loader 只取 portable collection/books/sources，从不预取章节
 * 正文——正文只在用户实际选定 book+chapter 后按需请求一份（规格 §8.7/§6.10）。
 */
export function SourceBrowserPage() {
  const { t } = useTranslation();
  const { routeKey, collection, books, sources } = useLoaderData() as SourceBrowserLoaderData;
  const [searchParams, setSearchParams] = useSearchParams();
  const [outlineOpen, setOutlineOpen] = useState(false);
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const chapterTitleRef = useRef<HTMLHeadingElement>(null);

  const bookByKey = useMemo(() => new Map(books.map((book) => [book.key, book])), [books]);
  const requestedBookKey = searchParams.get("book");
  const requestedChapterKey = searchParams.get("chapter");
  const requestedSourceKey = searchParams.get("source");

  const [bookResolution, setBookResolution] = useState<BookResolution>({ status: "resolving" });

  // 有 ?book= 且是 Collection 成员：只探测这一本，尊重用户的显式选择（哪怕它不是 ready）。
  // 没有或无效：按 collection.bookKeys 顺序逐本探测，命中第一个 ready 就停，不必探测全部。
  useEffect(() => {
    let cancelled = false;
    setBookResolution({ status: "resolving" });

    async function resolve(): Promise<void> {
      try {
        if (requestedBookKey !== null && bookByKey.has(requestedBookKey)) {
          const book = bookByKey.get(requestedBookKey)!;
          const availability = await getLocalSourceAvailability(requestedBookKey, book.localSourceFingerprint);
          if (!cancelled) setBookResolution({ status: "resolved", bookKey: requestedBookKey, availability });
          return;
        }
        for (const bookKey of collection.bookKeys) {
          const book = bookByKey.get(bookKey);
          if (!book) continue;
          const availability = await getLocalSourceAvailability(bookKey, book.localSourceFingerprint);
          if (cancelled) return;
          if (availability.state === "ready") {
            setBookResolution({ status: "resolved", bookKey, availability });
            return;
          }
        }
        if (!cancelled) setBookResolution({ status: "none-ready" });
      } catch {
        if (!cancelled) setBookResolution({ status: "error" });
      }
    }

    void resolve();
    return () => {
      cancelled = true;
    };
  }, [requestedBookKey, bookByKey, collection.bookKeys]);

  const activeBook = bookResolution.status === "resolved" ? (bookByKey.get(bookResolution.bookKey) ?? null) : null;
  const ready =
    bookResolution.status === "resolved" && bookResolution.availability.state === "ready"
      ? bookResolution.availability
      : null;

  const chapters = ready?.index.chapters ?? [];
  const validChapterKeys = useMemo(() => new Set(chapters.map((chapter) => chapter.chapterKey)), [chapters]);
  const isInvalidChapter = ready !== null && requestedChapterKey !== null && !validChapterKeys.has(requestedChapterKey);
  const activeChapterKey =
    ready === null
      ? null
      : requestedChapterKey !== null && !isInvalidChapter
        ? requestedChapterKey
        : (chapters[0]?.chapterKey ?? null);
  const activeChapter = chapters.find((chapter) => chapter.chapterKey === activeChapterKey) ?? null;

  // 规范化 book/chapter：只有当解析结果和 URL 已声明的不一致时才 replace，避免每次渲染都写
  // history；没有任何 ready 书时不写 book，保留“暂无可用本地原文”这一诚实状态。
  useEffect(() => {
    if (bookResolution.status !== "resolved") return;
    const needsBookFix = requestedBookKey !== bookResolution.bookKey;
    const needsChapterFix = ready !== null && requestedChapterKey !== activeChapterKey;
    if (!needsBookFix && !needsChapterFix) return;
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set("book", bookResolution.bookKey);
        if (activeChapterKey !== null) next.set("chapter", activeChapterKey);
        else next.delete("chapter");
        return next;
      },
      { replace: true },
    );
  }, [bookResolution, requestedBookKey, requestedChapterKey, activeChapterKey, ready, setSearchParams]);

  const [chapterState, setChapterState] = useState<ChapterState>({ status: "idle" });

  // 只有选定 book/chapter 之后才请求一份 chapter JSON；effect cleanup abort 上一个请求，
  // 章节切换时不会预取旧章节的残留响应，AbortError 不写错误 state。
  useEffect(() => {
    if (ready === null || activeChapterKey === null) {
      setChapterState({ status: "idle" });
      return;
    }
    const controller = new AbortController();
    setChapterState({ status: "loading" });
    loadLocalChapter(ready, activeChapterKey, controller.signal)
      .then((chapter) => setChapterState({ status: "loaded", chapter }))
      .catch((error: unknown) => {
        if (isAbortError(error)) return;
        setChapterState({ status: "error" });
      });
    return () => controller.abort();
  }, [ready, activeChapterKey]);

  const activeSource = useMemo(() => {
    if (chapterState.status !== "loaded" || activeChapterKey === null || activeBook === null) return null;
    if (requestedSourceKey === null) return null;
    const span = sources.find((candidate) => candidate.key === requestedSourceKey);
    if (!span || span.bookKey !== activeBook.key || span.chapterKey !== activeChapterKey) return null;
    return span;
  }, [chapterState.status, activeChapterKey, activeBook, requestedSourceKey, sources]);

  // 无效/不一致的 source（不存在，或引用了当前 book/chapter 之外的内容）只清掉这一个参数，
  // 不影响已经选定的 book/chapter。
  useEffect(() => {
    if (chapterState.status !== "loaded" || requestedSourceKey === null || activeSource !== null) return;
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete("source");
        return next;
      },
      { replace: true },
    );
  }, [chapterState.status, requestedSourceKey, activeSource, setSearchParams]);

  useEffect(() => {
    if (activeSource === null) return;
    const anchorId = activeSource.anchorIds[0];
    const element = anchorId ? document.getElementById(anchorId) : null;
    element?.scrollIntoView({ block: "center", behavior: prefersReducedMotion ? "auto" : "smooth" });
    chapterTitleRef.current?.focus();
  }, [activeSource, prefersReducedMotion]);

  // 多个 portable source span 命中同一 anchor 时对 node id 去重，不能把重叠证据的知识点算两次。
  const referencingNodeIds = useMemo(() => {
    if (activeSource === null) return [];
    const anchorSet = new Set(activeSource.anchorIds);
    const nodeIds = new Set<string>();
    for (const span of sources) {
      if (span.bookKey !== activeSource.bookKey || span.chapterKey !== activeSource.chapterKey) continue;
      if (!span.anchorIds.some((anchorId) => anchorSet.has(anchorId))) continue;
      for (const nodeId of span.referencedByNodeIds) nodeIds.add(nodeId);
    }
    return [...nodeIds].sort();
  }, [activeSource, sources]);

  function handleSelectChapter(chapterKey: string): void {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set("chapter", chapterKey);
      next.delete("source");
      return next;
    });
    setOutlineOpen(false);
  }

  function handleSelectBook(bookKey: string): void {
    if (activeBook?.key === bookKey) return;
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set("book", bookKey);
      next.delete("chapter");
      next.delete("source");
      return next;
    });
    setOutlineOpen(false);
  }

  if (bookResolution.status === "resolving") {
    return (
      <div data-testid="page-sources">
        <h1>{t("navigation:page.sources")}</h1>
        <p role="status">{t("common:loading")}</p>
      </div>
    );
  }

  if (bookResolution.status === "error") {
    return (
      <div data-testid="page-sources">
        <h1>{t("navigation:page.sources")}</h1>
        <PageStatus
          variant="error"
          title={t("common:nodeDetails.sourceCorrupted")}
          action={<Link to={`/collections/${routeKey}`}>{t("common:sourceBrowser.backToOverview")}</Link>}
        />
      </div>
    );
  }

  if (bookResolution.status === "none-ready") {
    return (
      <div data-testid="page-sources">
        <h1>{t("navigation:page.sources")}</h1>
        <PageStatus
          variant="empty"
          title={t("common:sourceBrowser.noReadyBook")}
          action={<Link to={`/collections/${routeKey}`}>{t("common:sourceBrowser.backToOverview")}</Link>}
        />
      </div>
    );
  }

  if (ready === null || activeBook === null) {
    const messageKey =
      bookResolution.availability.state === "mismatch" ? "common:nodeDetails.sourceMismatch" : "common:nodeDetails.sourceUnavailable";
    return (
      <div data-testid="page-sources">
        <h1>{t("navigation:page.sources")}</h1>
        <div className="source-unavailable-book-picker">
          <BookPicker
            books={books}
            activeBookKey={bookResolution.bookKey}
            label={t("common:sourceBrowser.bookSwitcherLabel")}
            searchPlaceholder={t("common:sourceBrowser.bookSwitcherPlaceholder")}
            placement="desktop"
            onSelectBook={handleSelectBook}
          />
          <BookPicker
            books={books}
            activeBookKey={bookResolution.bookKey}
            label={t("common:sourceBrowser.bookSwitcherLabel")}
            searchPlaceholder={t("common:sourceBrowser.bookSwitcherPlaceholder")}
            placement="mobile"
            onSelectBook={handleSelectBook}
          />
        </div>
        <PageStatus
          variant="empty"
          title={t(messageKey)}
          action={
            <Link to={`/collections/${routeKey}/books/${encodeURIComponent(bookResolution.bookKey)}`}>
              {t("common:sourceBrowser.backToBookMap")}
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div data-testid="page-sources">
      <h1>{t("navigation:page.sources")}</h1>

      <div className="source-mobile-context" data-testid="source-mobile-context">
        <BookPicker
          books={books}
          activeBookKey={activeBook.key}
          label={t("common:sourceBrowser.bookSwitcherLabel")}
          searchPlaceholder={t("common:sourceBrowser.bookSwitcherPlaceholder")}
          placement="mobile"
          onSelectBook={handleSelectBook}
        />
        <button
          type="button"
          className="book-outline-toggle"
          aria-label={t("common:sourceBrowser.viewOutline")}
          onClick={() => setOutlineOpen(true)}
        >
          <span className="source-mobile-context-chapter">{activeChapter?.title ?? ""}</span>
          <span className="source-mobile-context-action">{t("common:sourceBrowser.viewOutline")}</span>
        </button>
      </div>

      <Overlay
        placement="side"
        open={outlineOpen}
        labelledBy="source-outline-heading"
        onClose={() => setOutlineOpen(false)}
      >
        <h2 id="source-outline-heading">{t("common:sourceBrowser.outlineLabel")}</h2>
        <SourceOutline
          bookTitle={activeBook.title}
          chapters={chapters}
          activeChapterKey={activeChapterKey}
          onSelectChapter={handleSelectChapter}
        />
      </Overlay>

      <div className="book-map-layout">
        <div className="book-outline-desktop">
          <BookPicker
            books={books}
            activeBookKey={activeBook.key}
            label={t("common:sourceBrowser.bookSwitcherLabel")}
            searchPlaceholder={t("common:sourceBrowser.bookSwitcherPlaceholder")}
            placement="desktop"
            onSelectBook={handleSelectBook}
          />
          <SourceOutline
            bookTitle={activeBook.title}
            chapters={chapters}
            activeChapterKey={activeChapterKey}
            onSelectChapter={handleSelectChapter}
          />
        </div>

        <div className="book-map-content">
          {chapterState.status === "loading" ? <p role="status">{t("common:loading")}</p> : null}
          {chapterState.status === "error" ? (
            <PageStatus variant="error" title={t("common:nodeDetails.contextLoadFailed")} />
          ) : null}
          {chapterState.status === "loaded" ? (
            <>
              <ChapterReader
                chapter={chapterState.chapter}
                highlightedAnchorIds={activeSource?.anchorIds ?? []}
                titleRef={chapterTitleRef}
              />
              {activeSource ? (
                <div className="source-reference-info" data-testid="source-reference-info">
                  <p role="status">{t("common:sourceBrowser.referencedByCount", { count: referencingNodeIds.length })}</p>
                  {referencingNodeIds.length === 1 ? (
                    <Link to={`/collections/${routeKey}/books/${encodeURIComponent(activeBook.key)}?node=${encodeURIComponent(referencingNodeIds[0]!)}`}>
                      {t("common:sourceBrowser.viewReferencingNode")}
                    </Link>
                  ) : referencingNodeIds.length > 1 ? (
                    <ul data-testid="referencing-node-list">
                      {referencingNodeIds.map((nodeId, index) => (
                        <li key={nodeId}>
                          <Link to={`/collections/${routeKey}/books/${encodeURIComponent(activeBook.key)}?node=${encodeURIComponent(nodeId)}`}>
                            {t("common:sourceBrowser.viewReferencingNodeOrdinal", { index: index + 1 })}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
