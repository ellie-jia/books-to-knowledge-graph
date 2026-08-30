import { z } from "zod";
import {
  bookKnowledgeChapterDigestSchema,
  bookKnowledgeNodeSchema,
  bookKnowledgeRelationSchema,
  bookKnowledgeIdSchema,
  bookKnowledgeSchema,
  collectionLearningSynthesisSchema,
  crossBookRelationSchema,
  packageIdSchema,
  runIdSchema,
  semanticKeySchema,
  synthesisThemeSchema,
  synthesisViewSchema,
  bookRoleSchema,
  workspaceRelativePathSchema,
  type BookKnowledge,
  type CollectionLearningSynthesis,
} from "@bkg/schema";
import { bookKnowledgeGenerationContractSchema } from "../book-knowledge/contract.js";
import { collectionSynthesisGenerationContractSchema } from "../collection-synthesis/contract.js";
import { hashCanonical } from "../fingerprint.js";

const requestHashSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/);

function requireSortedUnique(
  values: readonly string[],
  path: (string | number)[],
  context: z.RefinementCtx,
): void {
  if (new Set(values).size !== values.length || values.some((value, index) => index > 0 && values[index - 1]!.localeCompare(value) >= 0)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path, message: "必须按稳定键排序且不得重复" });
  }
}

export const bookKnowledgeAgentCandidateSchema = z.object({
  schemaVersion: z.literal(1),
  chapterDigests: z.array(bookKnowledgeChapterDigestSchema),
  nodes: z.array(bookKnowledgeNodeSchema),
  relations: z.array(bookKnowledgeRelationSchema),
}).strict().superRefine((candidate, context) => {
  requireSortedUnique(candidate.chapterDigests.map((digest) => digest.chapterKey), ["chapterDigests"], context);
  requireSortedUnique(candidate.nodes.map((node) => node.itemKey), ["nodes"], context);
  requireSortedUnique(
    candidate.relations.map((relation) => `${relation.fromItemKey}\0${relation.toItemKey}\0${relation.type}`),
    ["relations"],
    context,
  );
  candidate.chapterDigests.forEach((digest, index) => requireSortedUnique(digest.itemKeys, ["chapterDigests", index, "itemKeys"], context));
  candidate.nodes.forEach((node, nodeIndex) => {
    requireSortedUnique(node.evidenceRefs.map((ref) => ref.chapterKey), ["nodes", nodeIndex, "evidenceRefs"], context);
    node.evidenceRefs.forEach((ref, refIndex) => requireSortedUnique(ref.anchorIds, ["nodes", nodeIndex, "evidenceRefs", refIndex, "anchorIds"], context));
  });
});

export const collectionSynthesisAgentCandidateSchema = z.object({
  schemaVersion: z.literal(1),
  overview: z.string().min(1),
  themes: z.array(synthesisThemeSchema),
  bookRoles: z.array(bookRoleSchema),
  crossBookRelations: z.array(crossBookRelationSchema),
  views: z.array(synthesisViewSchema),
}).strict().superRefine((candidate, context) => {
  requireSortedUnique(candidate.themes.map((theme) => theme.key), ["themes"], context);
  requireSortedUnique(candidate.bookRoles.map((role) => role.knowledgeId), ["bookRoles"], context);
  requireSortedUnique(candidate.crossBookRelations.map((relation) => relation.key), ["crossBookRelations"], context);
  requireSortedUnique(candidate.views.map((view) => view.key), ["views"], context);
});

const bookKnowledgeRequestContentSchema = z.object({
  schemaVersion: z.literal(1),
  kind: z.literal("book_knowledge"),
  runId: runIdSchema,
  bookSlug: semanticKeySchema,
  title: z.string().min(1),
  packageId: packageIdSchema,
  packageRoot: workspaceRelativePathSchema,
  chapterKeys: z.array(semanticKeySchema).min(1),
  candidatePath: workspaceRelativePathSchema,
  contract: bookKnowledgeGenerationContractSchema,
}).strict();

const collectionSynthesisRequestContentSchema = z.object({
  schemaVersion: z.literal(1),
  kind: z.literal("collection_synthesis"),
  runId: runIdSchema,
  collectionName: z.string().min(1),
  focus: z.string().min(1).nullable(),
  books: z.array(z.object({
    bookSlug: semanticKeySchema,
    title: z.string().min(1),
    knowledgeId: bookKnowledgeIdSchema,
    knowledgePath: workspaceRelativePathSchema,
  }).strict()).min(1),
  candidatePath: workspaceRelativePathSchema,
  contract: collectionSynthesisGenerationContractSchema,
}).strict();

export const bookKnowledgeAgentRequestSchema = bookKnowledgeRequestContentSchema.extend({
  requestHash: requestHashSchema,
}).strict();

export const collectionSynthesisAgentRequestSchema = collectionSynthesisRequestContentSchema.extend({
  requestHash: requestHashSchema,
}).strict();

export function bindAgentRequest<T extends z.infer<typeof bookKnowledgeRequestContentSchema> | z.infer<typeof collectionSynthesisRequestContentSchema>>(
  content: T,
): T & { readonly requestHash: string } {
  return { ...content, requestHash: hashCanonical(content) };
}

export function verifyAgentRequest(raw: unknown) {
  const request = z.union([bookKnowledgeAgentRequestSchema, collectionSynthesisAgentRequestSchema]).parse(raw);
  const { requestHash, ...content } = request;
  if (hashCanonical(content) !== requestHash) throw new Error("learning_request_hash_mismatch");
  return request;
}

export function assembleBookKnowledgeCandidate(
  packageId: string,
  contractFingerprint: string,
  provider: string,
  model: string,
  generatedAt: string,
  raw: z.infer<typeof bookKnowledgeAgentCandidateSchema>,
): BookKnowledge {
  return bookKnowledgeSchema.parse({
    schemaVersion: 1,
    packageId,
    chapterDigests: raw.chapterDigests,
    nodes: raw.nodes,
    relations: raw.relations,
    coverage: {
      chapterCount: raw.chapterDigests.length,
      coveredChapterCount: raw.chapterDigests.length,
      nodeCount: raw.nodes.length,
    },
    generator: { contractFingerprint, provider, model, generatedAt },
  });
}

export function validateCompletedSynthesis(value: unknown): CollectionLearningSynthesis {
  return collectionLearningSynthesisSchema.parse(value);
}

export type BookKnowledgeAgentCandidate = z.infer<typeof bookKnowledgeAgentCandidateSchema>;
export type CollectionSynthesisAgentCandidate = z.infer<typeof collectionSynthesisAgentCandidateSchema>;
export type BookKnowledgeAgentRequest = z.infer<typeof bookKnowledgeAgentRequestSchema>;
export type CollectionSynthesisAgentRequest = z.infer<typeof collectionSynthesisAgentRequestSchema>;
