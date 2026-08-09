import { z } from "zod";
// Imported from each schema submodule directly, not the "@bkg/schema" barrel: the barrel's
// `export *` chain also re-exports book-package.ts, which imports node:crypto for a
// parser-fingerprint helper the Web app never calls. Vite still tries to statically validate that
// externalized-for-browser import, and code-splitting across the four lazy E1 routes was enough to
// defeat Rollup's cross-chunk tree-shaking of that dead import, hard-failing `vite build`.
import { bookRuntimeSchema, type BookRuntime } from "@bkg/schema/src/book-runtime.js";
import { knowledgePresentationSchema, type KnowledgePresentation } from "@bkg/schema/src/canvas-runtime.js";
import { collectionOverviewSchema, type CollectionOverview } from "@bkg/schema/src/collection-overview.js";
import { knowledgeEdgeSchema, knowledgeNodeSchema, type KnowledgeEdge, type KnowledgeNode } from "@bkg/schema/src/knowledge.js";
import {
  localSourceBookIndexSchema,
  localSourceRootIndexSchema,
  type LocalSourceBookIndex,
  type LocalSourceRootIndex,
} from "@bkg/schema/src/local-source.js";
import { methodChainRuntimeSchema, type MethodChainRuntime } from "@bkg/schema/src/method-chain-runtime.js";
import { collectionSchema, distIndexSchema, type Collection, type DistIndex } from "@bkg/schema/src/runtime.js";
import { sourceSpanSchema, type SourceSpan } from "@bkg/schema/src/source.js";
import { viewIndexSchema, type ViewIndex } from "@bkg/schema/src/view-index.js";
import { chapterCoverageReportSchema, type ChapterCoverageReport } from "@bkg/schema/src/chapter-coverage.js";
import { chapterDigestRuntimeSchema, type ChapterDigestRuntime } from "@bkg/schema/src/chapter-digest.js";
import { DIST_DATA_BASE, LOCAL_SOURCES_BASE } from "../data-paths.js";
import { fetchJson } from "./fetch-json.js";

const knowledgeNodesSchema = z.array(knowledgeNodeSchema);
const knowledgeEdgesSchema = z.array(knowledgeEdgeSchema);
const sourceSpansSchema = z.array(sourceSpanSchema);

function collectionDir(routeKey: string): string {
  return `${DIST_DATA_BASE}/collections/${encodeURIComponent(routeKey)}`;
}

export function loadDistIndex(signal?: AbortSignal): Promise<DistIndex> {
  return fetchJson(`${DIST_DATA_BASE}/index.json`, distIndexSchema, signal);
}

export function loadCollection(routeKey: string, signal?: AbortSignal): Promise<Collection> {
  return fetchJson(`${collectionDir(routeKey)}/collection.json`, collectionSchema, signal);
}

export function loadBook(bookKey: string, signal?: AbortSignal): Promise<BookRuntime> {
  return fetchJson(`${DIST_DATA_BASE}/books/${encodeURIComponent(bookKey)}.json`, bookRuntimeSchema, signal);
}

export function loadChapterDigest(
  bookKey: string,
  chapterKey: string,
  signal?: AbortSignal,
): Promise<ChapterDigestRuntime> {
  return fetchJson(
    `${DIST_DATA_BASE}/books/${encodeURIComponent(bookKey)}/chapter-digests/${encodeURIComponent(chapterKey)}.json`,
    chapterDigestRuntimeSchema,
    signal,
  );
}

export function loadChapterCoverage(bookKey: string, signal?: AbortSignal): Promise<ChapterCoverageReport> {
  return fetchJson(
    `${DIST_DATA_BASE}/books/${encodeURIComponent(bookKey)}/chapter-coverage.json`,
    chapterCoverageReportSchema,
    signal,
  );
}

export function loadNodes(routeKey: string, signal?: AbortSignal): Promise<readonly KnowledgeNode[]> {
  return fetchJson(`${collectionDir(routeKey)}/nodes.json`, knowledgeNodesSchema, signal);
}

export function loadEdges(routeKey: string, signal?: AbortSignal): Promise<readonly KnowledgeEdge[]> {
  return fetchJson(`${collectionDir(routeKey)}/edges.json`, knowledgeEdgesSchema, signal);
}

export function loadSources(routeKey: string, signal?: AbortSignal): Promise<readonly SourceSpan[]> {
  return fetchJson(`${collectionDir(routeKey)}/sources.json`, sourceSpansSchema, signal);
}

export function loadOverview(routeKey: string, signal?: AbortSignal): Promise<CollectionOverview> {
  return fetchJson(`${collectionDir(routeKey)}/views/overview.json`, collectionOverviewSchema, signal);
}

export function loadKnowledgePresentation(
  routeKey: string,
  signal?: AbortSignal,
): Promise<KnowledgePresentation> {
  return fetchJson(`${collectionDir(routeKey)}/knowledge-canvas.json`, knowledgePresentationSchema, signal);
}

export function loadViewIndex(routeKey: string, signal?: AbortSignal): Promise<ViewIndex> {
  return fetchJson(`${collectionDir(routeKey)}/views/index.json`, viewIndexSchema, signal);
}

export function loadMethodChain(
  routeKey: string,
  viewKey: string,
  signal?: AbortSignal,
): Promise<MethodChainRuntime> {
  return fetchJson(
    `${collectionDir(routeKey)}/views/${encodeURIComponent(viewKey)}.json`,
    methodChainRuntimeSchema,
    signal,
  );
}

export function loadLocalSourceRootIndex(signal?: AbortSignal): Promise<LocalSourceRootIndex> {
  return fetchJson(`${LOCAL_SOURCES_BASE}/index.json`, localSourceRootIndexSchema, signal);
}

export function loadLocalSourceBookIndex(bookKey: string, signal?: AbortSignal): Promise<LocalSourceBookIndex> {
  return fetchJson(
    `${LOCAL_SOURCES_BASE}/books/${encodeURIComponent(bookKey)}/index.json`,
    localSourceBookIndexSchema,
    signal,
  );
}
