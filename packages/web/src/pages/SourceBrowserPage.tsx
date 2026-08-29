import type { BookRuntime, Collection, KnowledgeNode, LocalSourceChapter, SourceSpan } from "@bkg/schema";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { loadBook, loadCollection, loadNodes, loadSources } from "../data/runtime-data.js";
import { formatPhysicalLocation } from "../sources/format-physical-location.js";
import {
  buildSourceEvidenceModel,
  resolveSourceEvidenceSelection,
  type SourceEvidenceModel,
} from "../sources/source-evidence-model.js";
import { useMediaQuery } from "../hooks/use-media-query.js";

export type SourceBrowserLoaderData = {
  readonly routeKey: string;
  readonly collection: Collection;
  readonly books: readonly BookRuntime[];
  readonly nodes: readonly KnowledgeNode[];
  readonly sources: readonly SourceSpan[];
};

export async function loader({ params, request }: LoaderFunctionArgs): Promise<SourceBrowserLoaderData> {
  const routeKey = params.routeKey!;
  const signal = request.signal;
  const collection = await loadCollection(routeKey, signal);
  const [books, sources, nodes] = await Promise.all([
    Promise.all(collection.bookKeys.map((bookKey) => loadBook(routeKey, bookKey, signal))),
    loadSources(routeKey, signal),
    loadNodes(routeKey, signal),
  ]);
  return { routeKey, collection, books, nodes, sources };
}

type SourceMode = "reader" | "evidence";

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

function readerHref(routeKey: string, bookKey: string, chapterKey: string, sourceKey: string | null = null): string {
  const params = new URLSearchParams({ mode: "reader", book: bookKey, chapter: chapterKey });
  if (sourceKey !== null) params.set("source", sourceKey);
  return `/collections/${encodeURIComponent(routeKey)}/sources?${params.toString()}`;
}

function bookMapHref(routeKey: string, bookKey: string, chapterKey: string, nodeId: string): string {
  const search = new URLSearchParams({ chapter: chapterKey, node: nodeId });
  return `/collections/${encodeURIComponent(routeKey)}/books/${encodeURIComponent(bookKey)}?${search.toString()}`;
}

function portableChapters(book: SourceEvidenceModel["books"][number] | null) {
  return book?.chapters ?? [];
}

/**
 * Sources has two deliberately separate data boundaries. Reader mode may resolve local full text
 * after a portable selection; evidence mode renders only BookRuntime, SourceSpan, and KnowledgeNode
 * projections and never probes local availability or requests a local chapter.
 */
export function SourceBrowserPage() {
  const { t } = useTranslation();
  const { routeKey, collection, books, nodes, sources } = useLoaderData() as SourceBrowserLoaderData;
  const [searchParams, setSearchParams] = useSearchParams();
  const [outlineOpen, setOutlineOpen] = useState(false);
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const chapterTitleRef = useRef<HTMLHeadingElement>(null);

  const bookByKey = useMemo(() => new Map(books.map((book) => [book.key, book])), [books]);
  const evidenceModel = useMemo(() => buildSourceEvidenceModel({ books, nodes, sources }), [books, nodes, sources]);
  const evidenceBookByKey = useMemo(
    () => new Map(evidenceModel.books.map((book) => [book.bookKey, book])),
    [evidenceModel.books],
  );
  const sourceByKey = useMemo(() => new Map(sources.map((source) => [source.key, source])), [sources]);

  const requestedMode = searchParams.get("mode");
  const mode: SourceMode = requestedMode === "evidence" ? "evidence" : "reader";
  const requestedBookKey = searchParams.get("book");
  const requestedChapterKey = searchParams.get("chapter");
  const requestedSourceKey = searchParams.get("source");
  const requestedBookExists = requestedBookKey !== null && bookByKey.has(requestedBookKey);
  const bookCatalogSignature = collection.bookKeys
    .map((bookKey) => `${bookKey}:${bookByKey.get(bookKey)?.localSourceFingerprint ?? ""}`)
    .join("|");

  const portableSelection = useMemo(
    () =>
      resolveSourceEvidenceSelection(evidenceModel, {
        bookKey: requestedBookKey,
        chapterKey: requestedChapterKey,
        sourceKey: requestedSourceKey,
      }),
    [evidenceModel, requestedBookKey, requestedChapterKey, requestedSourceKey],
  );
  const portableBook = evidenceBookByKey.get(portableSelection.bookKey) ?? evidenceModel.books[0] ?? null;
  const portableChapter = portableBook?.chapters.find((chapter) => chapter.chapterKey === portableSelection.chapterKey) ?? null;

  const [bookResolution, setBookResolution] = useState<BookResolution>({ status: "resolving" });

  useEffect(() => {
    if (mode !== "evidence" || !portableSelection.needsReplace) return;
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        const source = portableSelection.sourceKey;
        next.delete("book");
        next.delete("chapter");
        next.delete("source");
        next.set("book", portableSelection.bookKey);
        next.set("chapter", portableSelection.chapterKey);
        if (source !== null) next.set("source", source);
        return next;
      },
      { replace: true },
    );
  }, [mode, portableSelection, setSearchParams]);

  // Reader resolution remains ordered and availability-aware. Evidence mode never enters this
  // effect, so a portable audit is usable even when every local source probe would fail.
  useEffect(() => {
    let cancelled = false;
    if (mode !== "reader") return () => { cancelled = true; };

    setBookResolution({ status: "resolving" });

    async function resolve(): Promise<void> {
      try {
        if (requestedBookKey !== null && bookByKey.has(requestedBookKey)) {
          const book = bookByKey.get(requestedBookKey)!;
          const availability = await getLocalSourceAvailability(routeKey, requestedBookKey, book.localSourceFingerprint);
          if (!cancelled) setBookResolution({ status: "resolved", bookKey: requestedBookKey, availability });
          return;
        }
        for (const bookKey of collection.bookKeys) {
          const book = bookByKey.get(bookKey);
          if (!book) continue;
          const availability = await getLocalSourceAvailability(routeKey, bookKey, book.localSourceFingerprint);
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
  }, [bookCatalogSignature, mode, requestedBookKey]);

  const readerResolvedBookKey = bookResolution.status === "resolved" ? bookResolution.bookKey : null;
  const readerReadyAvailability =
    bookResolution.status === "resolved" && bookResolution.availability.state === "ready"
      ? bookResolution.availability
      : null;
  const readerReadyIdentity =
    readerReadyAvailability === null
      ? null
      : `${readerReadyAvailability.index.bookKey}:${readerReadyAvailability.index.localSourceFingerprint}`;
  const readerDisplayBookKey =
    readerResolvedBookKey ??
    (requestedBookExists ? requestedBookKey : null) ??
    evidenceModel.books[0]?.bookKey ??
    books[0]?.key ??
    "";
  const activeReaderBook = readerResolvedBookKey === null ? null : bookByKey.get(readerResolvedBookKey) ?? null;
  const readerChapters = readerReadyAvailability?.index.chapters ?? [];
  const readerChapterKeys = useMemo(() => new Set(readerChapters.map((chapter) => chapter.chapterKey)), [readerChapters]);
  const isInvalidReaderChapter =
    mode === "reader" && readerReadyAvailability !== null && requestedChapterKey !== null && !readerChapterKeys.has(requestedChapterKey);
  const activeReaderChapterKey =
    readerReadyAvailability === null
      ? null
      : requestedChapterKey !== null && !isInvalidReaderChapter
        ? requestedChapterKey
        : (readerChapters[0]?.chapterKey ?? null);
  const activeChapterKey = mode === "evidence" ? portableSelection.chapterKey : activeReaderChapterKey;
  const activeChapters = mode === "evidence" ? portableChapters(portableBook) : readerChapters;
  const activeBookTitle = mode === "evidence" ? portableBook?.title ?? "" : activeReaderBook?.title ?? "";

  // Normalization is replace-only. Deliberate mode/book/chapter selection uses push so Back returns
  // to the previous mode identity, including the reader URL that preceded an evidence audit.
  useEffect(() => {
    if (mode !== "reader" || bookResolution.status !== "resolved") return;
    const needsModeFix = requestedMode !== "reader";
    const needsBookFix = requestedBookKey !== readerResolvedBookKey;
    const needsChapterFix = readerReadyAvailability !== null && requestedChapterKey !== activeReaderChapterKey;
    if (!needsModeFix && !needsBookFix && !needsChapterFix) return;
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        const source = next.get("source");
        next.delete("mode");
        next.delete("book");
        next.delete("chapter");
        next.delete("source");
        next.set("mode", "reader");
        next.set("book", readerResolvedBookKey!);
        if (activeReaderChapterKey !== null) next.set("chapter", activeReaderChapterKey);
        else next.delete("chapter");
        if (source !== null) next.set("source", source);
        return next;
      },
      { replace: true },
    );
  }, [activeReaderChapterKey, mode, readerReadyAvailability, readerResolvedBookKey, requestedBookKey, requestedChapterKey, requestedMode, bookResolution.status, setSearchParams]);

  useEffect(() => {
    if (mode !== "reader" || requestedMode === "reader" || bookResolution.status === "resolving" || bookResolution.status === "resolved") return;
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set("mode", "reader");
        return next;
      },
      { replace: true },
    );
  }, [bookResolution.status, mode, requestedMode, setSearchParams]);

  const [chapterState, setChapterState] = useState<ChapterState>({ status: "idle" });

  useEffect(() => {
    if (mode !== "reader" || readerReadyAvailability === null || activeReaderChapterKey === null) {
      setChapterState({ status: "idle" });
      return;
    }
    const controller = new AbortController();
    setChapterState({ status: "loading" });
    loadLocalChapter(readerReadyAvailability, activeReaderChapterKey, controller.signal)
      .then((chapter) => setChapterState({ status: "loaded", chapter }))
      .catch((error: unknown) => {
        if (isAbortError(error)) return;
        setChapterState({ status: "error" });
      });
    return () => controller.abort();
  }, [activeReaderChapterKey, mode, readerReadyIdentity]);

  const activeSource = useMemo(() => {
    if (mode !== "reader" || chapterState.status !== "loaded" || activeReaderChapterKey === null || activeReaderBook === null) return null;
    if (requestedSourceKey === null) return null;
    const span = sources.find((candidate) => candidate.key === requestedSourceKey);
    if (!span || span.bookKey !== activeReaderBook.key || span.chapterKey !== activeReaderChapterKey) return null;
    return span;
  }, [activeReaderBook, activeReaderChapterKey, chapterState.status, mode, requestedSourceKey, sources]);

  useEffect(() => {
    if (mode !== "reader" || chapterState.status !== "loaded" || requestedSourceKey === null || activeSource !== null) return;
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete("source");
        return next;
      },
      { replace: true },
    );
  }, [activeSource, chapterState.status, mode, requestedSourceKey, setSearchParams]);

  useEffect(() => {
    if (activeSource === null) return;
    const anchorId = activeSource.anchorIds[0];
    const element = anchorId ? document.getElementById(anchorId) : null;
    element?.scrollIntoView({ block: "center", behavior: prefersReducedMotion ? "auto" : "smooth" });
    chapterTitleRef.current?.focus();
  }, [activeSource, prefersReducedMotion]);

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

  function handleSelectMode(nextMode: SourceMode): void {
    if (nextMode === mode) return;
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set("mode", nextMode);
        return next;
      },
      { replace: false },
    );
  }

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
    if (mode === "evidence") {
      const nextBook = evidenceBookByKey.get(bookKey);
      if (!nextBook) return;
      setSearchParams((previous) => {
        const next = new URLSearchParams(previous);
        next.set("book", bookKey);
        next.set("chapter", nextBook.chapters[0]!.chapterKey);
        next.delete("source");
        return next;
      });
    } else {
      if (readerDisplayBookKey === bookKey && requestedBookKey === bookKey) return;
      setSearchParams((previous) => {
        const next = new URLSearchParams(previous);
        next.set("book", bookKey);
        next.delete("chapter");
        next.delete("source");
        return next;
      });
    }
    setOutlineOpen(false);
  }

  function renderModeSwitch() {
    return (
      <div className="source-mode-switch" role="group" aria-label={t("common:sources.modeLabel")}>
        <button type="button" aria-pressed={mode === "reader"} onClick={() => handleSelectMode("reader")}>
          <b>{t("common:sources.readerTitle")}</b>
          <span>{t("common:sources.readerDescription")}</span>
        </button>
        <button type="button" aria-pressed={mode === "evidence"} onClick={() => handleSelectMode("evidence")}>
          <b>{t("common:sources.evidenceTitle")}</b>
          <span>{t("common:sources.evidenceDescription")}</span>
        </button>
      </div>
    );
  }

  function renderMobileContext(): ReactNode {
    return (
      <div className="source-mobile-context" data-testid="source-mobile-context">
        <strong>{activeBookTitle}</strong>
        <button type="button" className="book-outline-toggle" aria-label={t("common:sourceBrowser.viewOutline")} onClick={() => setOutlineOpen(true)}>
          <span className="source-mobile-context-chapter">{activeChapters.find((chapter) => chapter.chapterKey === activeChapterKey)?.title ?? ""}</span>
          <span className="source-mobile-context-action">{t("common:sourceBrowser.viewOutline")}</span>
        </button>
      </div>
    );
  }

  function renderChapterWorkspace(content: ReactNode): ReactNode {
    return (
      <>
        {renderMobileContext()}
        <Overlay
          placement="side"
          open={outlineOpen}
          labelledBy="source-outline-heading"
          onClose={() => setOutlineOpen(false)}
        >
          <h2 id="source-outline-heading">{t("common:sourceBrowser.outlineLabel")}</h2>
          <SourceOutline
            bookTitle={activeBookTitle}
            chapters={activeChapters}
            activeChapterKey={activeChapterKey}
            onSelectChapter={handleSelectChapter}
          />
        </Overlay>

        <div className="source-workspace">
          <SourceOutline
            bookTitle={activeBookTitle}
            chapters={activeChapters}
            activeChapterKey={activeChapterKey}
            onSelectChapter={handleSelectChapter}
            className="source-chapter-rail"
          />
          <div className="source-workspace-content">
            <label className="source-chapter-select">
              <span>{t("common:sourceBrowser.outlineLabel")}</span>
              <select aria-label={t("common:sourceBrowser.outlineLabel")} value={activeChapterKey ?? ""} onChange={(event) => handleSelectChapter(event.target.value)}>
                {activeChapters.map((chapter) => (
                  <option key={chapter.chapterKey} value={chapter.chapterKey}>{chapter.title}</option>
                ))}
              </select>
            </label>
            {content}
          </div>
        </div>
      </>
    );
  }

  function renderEvidenceCoverage(): ReactNode {
    return (
      <section className="source-coverage" aria-labelledby="source-coverage-heading" data-testid="source-coverage">
        <h2 id="source-coverage-heading">{t("common:sources.coverageHeading")}</h2>
        {evidenceModel.books.map((book) => (
          <div className="source-coverage-row" data-testid="source-coverage-row" data-color-token={book.colorToken} key={book.bookKey}>
            <div className="source-coverage-head">
              <span className="source-coverage-index">{book.displayIndex}</span>
              <strong>{book.title}</strong>
              <span className="source-coverage-counts">
                {t("common:sources.coverageCounts", { ready: book.readyChapterCount, total: book.totalChapterCount, sources: book.sourceCount })}
              </span>
            </div>
            <div className="source-coverage-bar" aria-hidden="true">
              <i style={{ width: `${book.totalChapterCount === 0 ? 0 : (book.readyChapterCount / book.totalChapterCount) * 100}%` }} />
            </div>
            <p>{t("common:sources.coverageNote", { chapters: book.readyChapterCount, sources: book.sourceCount })}</p>
          </div>
        ))}
      </section>
    );
  }

  function renderEvidenceBody(): ReactNode {
    const chapterSources = portableChapter?.sources ?? [];
    return renderChapterWorkspace(
      <div className="source-evidence-content">
        <div className="source-content-heading">
          <h2>{portableChapter?.title ?? ""}</h2>
          <span>{t("common:sources.coverageCounts", { ready: portableBook?.readyChapterCount ?? 0, total: portableBook?.totalChapterCount ?? 0, sources: chapterSources.length })}</span>
        </div>
        {chapterSources.length === 0 ? (
          <p className="source-evidence-empty" data-testid="source-evidence-empty" role="status">{t("common:sources.noEvidence")}</p>
        ) : (
          <div className="source-evidence-list">
            {chapterSources.map((source) => {
              const span = sourceByKey.get(source.sourceKey);
              if (!span) return null;
              const locationText =
                formatPhysicalLocation(span.display.physicalLocation, t) ??
                t("knowledge:source.paragraphRange", {
                  start: span.display.paragraphStart,
                  end: span.display.paragraphEnd,
                });
              const location = `${span.display.chapterLabel} · ${locationText}`;
              const target = readerHref(routeKey, span.bookKey, span.chapterKey, span.key);
              return (
                <article className="source-evidence-item" data-testid="source-evidence-item" key={source.sourceKey}>
                  <Link className="source-evidence-location" to={target}>{location}</Link>
                  <span className="source-evidence-anchor-count">{t("common:sources.anchorCount", { count: source.anchorIds.length })}</span>
                  <p className="source-evidence-quote">{source.quote}</p>
                  <div className="source-evidence-nodes">
                    <span>{t("common:sourceBrowser.referencedByCount", { count: source.referencedNodes.length })}</span>
                    {source.referencedNodes.map((node) => (
                      <Link key={node.nodeId} to={bookMapHref(routeKey, span.bookKey, span.chapterKey, node.nodeId)}>{node.title}</Link>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>,
    );
  }

  function renderReaderBody(): ReactNode {
    if (bookResolution.status === "resolving") {
      return <p className="source-reader-state" role="status">{t("common:loading")}</p>;
    }
    if (bookResolution.status === "error") {
      return (
        <PageStatus
          variant="error"
          title={t("common:nodeDetails.sourceCorrupted")}
          action={<Link to={`/collections/${routeKey}`}>{t("common:sourceBrowser.backToOverview")}</Link>}
        />
      );
    }
    if (bookResolution.status === "none-ready") {
      return (
        <PageStatus
          variant="empty"
          title={t("common:sourceBrowser.noReadyBook")}
          action={<Link to={`/collections/${routeKey}`}>{t("common:sourceBrowser.backToOverview")}</Link>}
        />
      );
    }
    if (readerReadyAvailability === null || activeReaderBook === null) {
      const messageKey =
        bookResolution.availability.state === "mismatch" ? "common:nodeDetails.sourceMismatch" : "common:nodeDetails.sourceUnavailable";
      return (
        <PageStatus
          variant="empty"
          title={t(messageKey)}
          description={t("common:sources.readerUnavailable")}
          action={<Link to={`/collections/${routeKey}/books/${encodeURIComponent(bookResolution.bookKey)}`}>{t("common:sourceBrowser.backToBookMap")}</Link>}
        />
      );
    }

    return renderChapterWorkspace(
      <div className="source-reader-content">
        {chapterState.status === "loading" ? <p role="status">{t("common:loading")}</p> : null}
        {chapterState.status === "error" ? <PageStatus variant="error" title={t("common:sourceBrowser.chapterLoadFailed")} /> : null}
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
                {referencingNodeIds.length === 1 && activeReaderChapterKey ? (
                  <Link to={bookMapHref(routeKey, activeReaderBook.key, activeReaderChapterKey, referencingNodeIds[0]!)}>{t("common:sourceBrowser.viewReferencingNode")}</Link>
                ) : referencingNodeIds.length > 1 && activeReaderChapterKey ? (
                  <ul data-testid="referencing-node-list">
                    {referencingNodeIds.map((nodeId, index) => (
                      <li key={nodeId}><Link to={bookMapHref(routeKey, activeReaderBook.key, activeReaderChapterKey, nodeId)}>{t("common:sourceBrowser.viewReferencingNodeOrdinal", { index: index + 1 })}</Link></li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
      </div>,
    );
  }

  return (
    <div className="source-browser-page" data-testid="page-sources">
      <header className="source-browser-header">
        <p className="source-browser-eyebrow">{t("navigation:page.sources")}</p>
        <h1>{t("navigation:page.sources")}</h1>
        <p className="source-browser-lede">{t("common:sources.readerDescription")}</p>
      </header>
      {renderModeSwitch()}
      <div className="source-book-strip">
        <BookPicker
          books={books}
          activeBookKey={mode === "evidence" ? portableSelection.bookKey : readerDisplayBookKey}
          label={t("common:sourceBrowser.bookSwitcherLabel")}
          searchPlaceholder={t("common:sourceBrowser.bookSwitcherPlaceholder")}
          placement="desktop"
          variant="strip"
          onSelectBook={handleSelectBook}
        />
      </div>
      <div className="source-mode-body">
        {mode === "evidence" ? (
          <>
            {renderEvidenceCoverage()}
            {renderEvidenceBody()}
          </>
        ) : (
          renderReaderBody()
        )}
      </div>
    </div>
  );
}
