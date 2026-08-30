import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import {
  bookKnowledgeSchema,
  collectionLearningSynthesisSchema,
  type BookKnowledge,
  type CollectionLearningSynthesis,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { containedJoin } from "../collection-storage/paths.js";
import { readBookPackageFiles } from "../curation/load-curation.js";
import { LIBRARY_BOOK_KNOWLEDGE_DIR, LIBRARY_COLLECTION_SYNTHESIS_DIR } from "../paths.js";
import { createSemanticLibraryStore } from "../semantic-library/store.js";
import { bookKnowledgeContractFingerprint, type BookKnowledgeGenerationContract } from "../book-knowledge/contract.js";
import { bookKnowledgeRequestKey } from "../book-knowledge/generate.js";
import type { CollectionSynthesisGenerationContract } from "../collection-synthesis/contract.js";
import { collectionSynthesisRequestKey, type SynthesisInputBook } from "../collection-synthesis/generate.js";
import { assignUnplacedToBookSpecificAreas } from "../collection-synthesis/coverage-fallback.js";
import {
  assembleBookKnowledgeCandidate,
  bindAgentRequest,
  bookKnowledgeAgentCandidateSchema,
  collectionSynthesisAgentCandidateSchema,
  verifyAgentRequest,
} from "./contracts.js";

function workspaceRelative(workspaceRoot: string, absolutePath: string): string {
  const value = relative(resolve(workspaceRoot), resolve(absolutePath)).split("\\").join("/");
  if (!value || value === ".." || value.startsWith("../")) throw new Error("learning_path_escape");
  return value;
}

async function writeBoundRequest(workspaceRoot: string, path: string, request: unknown): Promise<void> {
  const absolute = containedJoin(workspaceRoot, path);
  await mkdir(dirname(absolute), { recursive: true });
  const contents = canonicalJsonFile(request);
  try {
    await writeFile(absolute, contents, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const existing = await readFile(absolute, "utf8");
    if (existing !== contents) throw new Error(`learning_request_already_bound:${path}`, { cause: error });
  }
}

const bookStore = (workspaceRoot: string) => createSemanticLibraryStore<BookKnowledge>({
  workspaceRoot, libraryRoot: LIBRARY_BOOK_KNOWLEDGE_DIR, idPrefix: "bk",
});
const synthesisStore = (workspaceRoot: string) => createSemanticLibraryStore<CollectionLearningSynthesis>({
  workspaceRoot, libraryRoot: LIBRARY_COLLECTION_SYNTHESIS_DIR, idPrefix: "cs",
});

export async function prepareBookKnowledgeAgentRequest(options: {
  workspaceRoot: string; runId: string; bookSlug: string; title: string; packageId: string;
  packageRoot: string; contract: BookKnowledgeGenerationContract;
}): Promise<{ status: "reused"; knowledgeId: string; knowledge: BookKnowledge } | { status: "needs_input"; requestPath: string; candidatePath: string }> {
  const requestKey = bookKnowledgeRequestKey(options.packageId, options.contract);
  const existing = await bookStore(options.workspaceRoot).lookup(requestKey);
  if (existing) return { status: "reused", knowledgeId: existing.contentId, knowledge: bookKnowledgeSchema.parse(existing.content) };

  const loaded = await readBookPackageFiles(resolve(options.packageRoot));
  if (loaded.manifest.bookPackageSchemaVersion !== 4) throw new Error("book_package_schema_not_v4");
  const root = `.work/collections/${options.runId}/learning-curation/books/${options.bookSlug}`;
  const requestPath = `${root}/request.json`;
  const candidatePath = `${root}/candidate.json`;
  const content = {
    schemaVersion: 1 as const, kind: "book_knowledge" as const, runId: options.runId,
    bookSlug: options.bookSlug, title: options.title, packageId: options.packageId,
    packageRoot: workspaceRelative(options.workspaceRoot, options.packageRoot),
    chapterKeys: loaded.chapters.chapters.map((chapter) => chapter.chapterKey).sort(),
    candidatePath, contract: options.contract,
  };
  await writeBoundRequest(options.workspaceRoot, requestPath, bindAgentRequest(content));
  return { status: "needs_input", requestPath, candidatePath };
}

export async function completeBookKnowledgeAgentRequest(
  workspaceRoot: string, requestPath: string, generatedAt = new Date().toISOString(),
): Promise<{ knowledgeId: string; knowledge: BookKnowledge }> {
  const request = verifyAgentRequest(JSON.parse(await readFile(containedJoin(workspaceRoot, requestPath), "utf8")));
  if (request.kind !== "book_knowledge") throw new Error("wrong_learning_request_kind");
  const requestKey = bookKnowledgeRequestKey(request.packageId, request.contract);
  const existing = await bookStore(workspaceRoot).lookup(requestKey);
  if (existing) {
    return { knowledgeId: existing.contentId, knowledge: bookKnowledgeSchema.parse(existing.content) };
  }
  const candidate = bookKnowledgeAgentCandidateSchema.parse(
    JSON.parse(await readFile(containedJoin(workspaceRoot, request.candidatePath), "utf8")),
  );
  const expectedChapters = [...request.chapterKeys].sort();
  const actualChapters = candidate.chapterDigests.map((digest) => digest.chapterKey).sort();
  if (JSON.stringify(actualChapters) !== JSON.stringify(expectedChapters)) throw new Error("incomplete_book_chapter_coverage");
  const loaded = await readBookPackageFiles(containedJoin(workspaceRoot, request.packageRoot));
  const anchorChapter = new Map(loaded.anchors.anchors.map((anchor) => [anchor.anchorId, anchor.chapterKey]));
  const nodesByKey = new Map(candidate.nodes.map((node) => [node.itemKey, node]));
  const digestMembership = new Map<string, string>();
  for (const digest of candidate.chapterDigests) {
    for (const itemKey of digest.itemKeys) {
      const node = nodesByKey.get(itemKey);
      if (!node || node.chapterKey !== digest.chapterKey || digestMembership.has(itemKey)) {
        throw new Error(`invalid_digest_item_membership:${digest.chapterKey}:${itemKey}`);
      }
      digestMembership.set(itemKey, digest.chapterKey);
    }
  }
  for (const node of candidate.nodes) {
    if (!request.chapterKeys.includes(node.chapterKey) || digestMembership.get(node.itemKey) !== node.chapterKey) {
      throw new Error(`book_knowledge_node_not_in_chapter_digest:${node.itemKey}`);
    }
  }
  for (const node of candidate.nodes) for (const evidence of node.evidenceRefs) {
    if (evidence.chapterKey !== node.chapterKey || evidence.anchorIds.some((id) => anchorChapter.get(id) !== node.chapterKey)) {
      throw new Error(`invalid_book_knowledge_evidence:${node.itemKey}`);
    }
  }
  const knowledge = assembleBookKnowledgeCandidate(
    request.packageId,
    bookKnowledgeContractFingerprint(request.contract),
    request.contract.provider,
    request.contract.model,
    generatedAt,
    candidate,
  );
  const sealed = await bookStore(workspaceRoot).seal(requestKey, knowledge);
  return { knowledgeId: sealed.contentId, knowledge: bookKnowledgeSchema.parse(sealed.content) };
}

export async function prepareCollectionSynthesisAgentRequest(options: {
  workspaceRoot: string; runId: string; collectionName: string; focus?: string;
  books: readonly SynthesisInputBook[]; contract: CollectionSynthesisGenerationContract;
}): Promise<{ status: "reused"; synthesisId: string; synthesis: CollectionLearningSynthesis } | { status: "needs_input"; requestPath: string; candidatePath: string }> {
  const requestKey = collectionSynthesisRequestKey(options.books.map((book) => book.knowledgeId), options.contract, options.focus ?? null);
  const existing = await synthesisStore(options.workspaceRoot).lookup(requestKey);
  if (existing) return { status: "reused", synthesisId: existing.contentId, synthesis: collectionLearningSynthesisSchema.parse(existing.content) };
  const root = `.work/collections/${options.runId}/learning-curation/synthesis`;
  const requestPath = `${root}/request.json`;
  const candidatePath = `${root}/candidate.json`;
  const content = {
    schemaVersion: 1 as const, kind: "collection_synthesis" as const, runId: options.runId,
    collectionName: options.collectionName, focus: options.focus ?? null, candidatePath,
    books: options.books.map((book) => ({
      bookSlug: book.bookSlug, title: book.title, knowledgeId: book.knowledgeId,
      knowledgePath: `${LIBRARY_BOOK_KNOWLEDGE_DIR}/objects/${book.knowledgeId}/content.json`,
    })).sort((a, b) => a.bookSlug.localeCompare(b.bookSlug)),
    contract: options.contract,
  };
  await writeBoundRequest(options.workspaceRoot, requestPath, bindAgentRequest(content));
  return { status: "needs_input", requestPath, candidatePath };
}

export async function completeCollectionSynthesisAgentRequest(
  workspaceRoot: string, requestPath: string,
): Promise<{ synthesisId: string; synthesis: CollectionLearningSynthesis }> {
  const request = verifyAgentRequest(JSON.parse(await readFile(containedJoin(workspaceRoot, requestPath), "utf8")));
  if (request.kind !== "collection_synthesis") throw new Error("wrong_learning_request_kind");
  const requestKey = collectionSynthesisRequestKey(request.books.map((book) => book.knowledgeId), request.contract, request.focus);
  const existing = await synthesisStore(workspaceRoot).lookup(requestKey);
  if (existing) {
    return { synthesisId: existing.contentId, synthesis: collectionLearningSynthesisSchema.parse(existing.content) };
  }
  const knowledgeStore = bookStore(workspaceRoot);
  const books = await Promise.all(request.books.map(async (book) => {
    const expectedPath = `${LIBRARY_BOOK_KNOWLEDGE_DIR}/objects/${book.knowledgeId}/content.json`;
    if (book.knowledgePath !== expectedPath) throw new Error(`invalid_book_knowledge_path:${book.bookSlug}`);
    return {
      bookSlug: book.bookSlug,
      title: book.title,
      knowledgeId: book.knowledgeId,
      knowledge: bookKnowledgeSchema.parse(await knowledgeStore.readObject(book.knowledgeId)),
    };
  }));
  const draft = collectionSynthesisAgentCandidateSchema.parse(
    JSON.parse(await readFile(containedJoin(workspaceRoot, request.candidatePath), "utf8")),
  );
  const expectedRoleIds = request.books.map((book) => book.knowledgeId).sort();
  const actualRoleIds = draft.bookRoles.map((role) => role.knowledgeId).sort();
  if (JSON.stringify(actualRoleIds) !== JSON.stringify(expectedRoleIds)) {
    throw new Error("incomplete_collection_book_roles");
  }
  for (const relation of draft.crossBookRelations) {
    if (new Set(relation.memberRefs.map((ref) => ref.knowledgeId)).size < 2) {
      throw new Error(`cross_book_relation_requires_multiple_books:${relation.key}`);
    }
  }
  const synthesis = assignUnplacedToBookSpecificAreas(draft, books.map((book) => ({
    bookSlug: book.bookSlug, title: book.title, knowledgeId: book.knowledgeId,
    itemKeys: book.knowledge.nodes.map((node) => node.itemKey),
  })));
  const sealed = await synthesisStore(workspaceRoot).seal(requestKey, collectionLearningSynthesisSchema.parse(synthesis));
  return { synthesisId: sealed.contentId, synthesis: collectionLearningSynthesisSchema.parse(sealed.content) };
}
