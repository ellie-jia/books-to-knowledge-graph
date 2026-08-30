import { createHash } from "node:crypto";
import {
  bookKnowledgeRequestKeySchema,
  bookKnowledgeSchema,
  packageIdSchema,
  type BookKnowledge,
  type BookKnowledgeNode,
} from "@bkg/schema";
import { assembleBookRelations, type RawBookRelation } from "../agent-curation/book-maps.js";
import { assembleChapterDigest, type RawChapterDigest } from "../agent-curation/chapter-digests.js";
import { canonicalJson } from "../canonical-json.js";
import { LIBRARY_BOOK_KNOWLEDGE_DIR } from "../paths.js";
import { createSemanticLibraryStore } from "../semantic-library/store.js";
import { bookKnowledgeContractFingerprint, type BookKnowledgeGenerationContract } from "./contract.js";

export type BookKnowledgeSourceChapter = { readonly chapterKey: string };

/**
 * Produces one chapter's raw digest + nodes — "the model call" for this chapter. In production
 * this coordinates whatever process actually curates the chapter; in tests it is a plain stub.
 * `generateBookKnowledge` never calls this on a request-key cache hit.
 */
export type ChapterGenerator = (chapterKey: string) => Promise<RawChapterDigest>;

/** Produces book-local relations once every chapter's nodes are known — also "a model call". */
export type RelationGenerator = (nodes: readonly BookKnowledgeNode[]) => Promise<readonly RawBookRelation[]>;

export type GenerateBookKnowledgeOptions = {
  readonly workspaceRoot: string;
  readonly packageId: string;
  readonly chapters: readonly BookKnowledgeSourceChapter[];
  readonly contract: BookKnowledgeGenerationContract;
  readonly generateChapter: ChapterGenerator;
  readonly generateRelations: RelationGenerator;
};

/** requestKey = hash(packageId + bookKnowledgeContractFingerprint) — see ADR 0004. */
export function bookKnowledgeRequestKey(packageId: string, contract: BookKnowledgeGenerationContract): string {
  const validPackageId = packageIdSchema.parse(packageId);
  const digest = createHash("sha256")
    .update(canonicalJson({ packageId: validPackageId, contractFingerprint: bookKnowledgeContractFingerprint(contract) }), "utf8")
    .digest("hex");
  return bookKnowledgeRequestKeySchema.parse(`bkreq_${digest}`);
}

function bookKnowledgeStore(workspaceRoot: string) {
  return createSemanticLibraryStore<BookKnowledge>({
    workspaceRoot,
    libraryRoot: LIBRARY_BOOK_KNOWLEDGE_DIR,
    idPrefix: "bk",
  });
}

/**
 * Resolves one book package's complete Book Knowledge baseline (ADR 0002). Reuse-by-request
 * happens before any generation: an existing sealed result for this exact (packageId, contract)
 * pair is validated and returned with zero calls to `generateChapter`/`generateRelations`.
 *
 * A cache miss processes every chapter — the sole budget is complete coverage, there is no
 * partial/sampled mode — then infers relations, validates the assembled candidate, and seals it
 * through the semantic-library store (Task 3). First success wins there: a losing concurrent
 * generation throws `request_result_conflict` rather than silently overwriting the sealed
 * baseline with a different (also possibly valid) result.
 */
export async function generateBookKnowledge(options: GenerateBookKnowledgeOptions): Promise<BookKnowledge> {
  const requestKey = bookKnowledgeRequestKey(options.packageId, options.contract);
  const store = bookKnowledgeStore(options.workspaceRoot);

  const existing = await store.lookup(requestKey);
  if (existing) return bookKnowledgeSchema.parse(existing.content);

  const chapterDigests = [];
  const nodes: BookKnowledgeNode[] = [];
  for (const chapter of options.chapters) {
    const raw = await options.generateChapter(chapter.chapterKey);
    if (raw.chapterKey !== chapter.chapterKey) {
      throw new Error(`generateChapter 返回了错误的 chapterKey：期望 ${chapter.chapterKey}，实际 ${raw.chapterKey}`);
    }
    const assembled = assembleChapterDigest(raw);
    chapterDigests.push(assembled.digest);
    nodes.push(...assembled.nodes);
  }

  const rawRelations = await options.generateRelations(nodes);
  const relations = assembleBookRelations(rawRelations, nodes);

  const candidate = {
    schemaVersion: 1 as const,
    packageId: packageIdSchema.parse(options.packageId),
    chapterDigests,
    nodes,
    relations,
    coverage: {
      chapterCount: options.chapters.length,
      coveredChapterCount: chapterDigests.length,
      nodeCount: nodes.length,
    },
    generator: {
      contractFingerprint: bookKnowledgeContractFingerprint(options.contract),
      provider: options.contract.provider,
      model: options.contract.model,
      generatedAt: new Date().toISOString(),
    },
  };
  const validated = bookKnowledgeSchema.parse(candidate);
  const sealed = await store.seal(requestKey, validated);
  return bookKnowledgeSchema.parse(sealed.content);
}
