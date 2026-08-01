import { z } from "zod";
import {
  bookRuntimeSchema,
  collectionOverviewSchema,
  collectionSchema,
  distIndexSchema,
  knowledgeEdgeSchema,
  knowledgeNodeSchema,
  sourceSpanSchema,
  type BookRuntime,
  type Collection,
  type CollectionOverview,
  type DistIndex,
  type KnowledgeEdge,
  type KnowledgeNode,
  type SourceSpan,
} from "@bkg/schema";
import { DIST_DATA_BASE } from "../data-paths.js";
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
