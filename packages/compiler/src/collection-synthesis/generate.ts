import { createHash } from "node:crypto";
import {
  collectionSynthesisRequestKeySchema,
  type BookKnowledge,
  type CollectionLearningSynthesis,
} from "@bkg/schema";
import { canonicalJson } from "../canonical-json.js";
import { LIBRARY_COLLECTION_SYNTHESIS_DIR } from "../paths.js";
import { createSemanticLibraryStore } from "../semantic-library/store.js";
import {
  assertEveryBaselineNodeReachable,
  assignUnplacedToBookSpecificAreas,
  type ModelSynthesisDraft,
  type PinnedBookForSynthesis,
} from "./coverage-fallback.js";
import { collectionSynthesisContractFingerprint, type CollectionSynthesisGenerationContract } from "./contract.js";

/**
 * One pinned Book Knowledge baseline plus the Collection-local naming it needs but does not
 * itself carry (ADR 0006: Book Knowledge has no title, bookKey, or Collection identity).
 * `knowledgeId` is supplied by the caller — whoever resolved or sealed this baseline (Task 4's
 * `generateBookKnowledge`, or a direct `semantic-library` lookup) already has it.
 */
export type SynthesisInputBook = {
  readonly bookSlug: string;
  readonly title: string;
  readonly knowledgeId: string;
  readonly knowledge: BookKnowledge;
};

/** Produces the model's synthesis draft from every pinned book and an optional focus — "the model call". */
export type SynthesisGenerator = (input: {
  readonly books: readonly SynthesisInputBook[];
  readonly collectionName: string;
  readonly focus: string | null;
}) => Promise<ModelSynthesisDraft>;

export type SynthesizeOptions = {
  readonly workspaceRoot: string;
  readonly collectionName: string;
  readonly knowledge: readonly SynthesisInputBook[];
  /** Additive only — never narrows baseline generation or coverage (ADR 0003). */
  readonly focus?: string;
  readonly contract: CollectionSynthesisGenerationContract;
  readonly generate: SynthesisGenerator;
};

/** synthesisRequestKey = hash(sorted knowledgeIds + collectionSynthesisContractFingerprint + optional focus). */
export function collectionSynthesisRequestKey(
  knowledgeIds: readonly string[],
  contract: CollectionSynthesisGenerationContract,
  focus: string | null,
): string {
  const digest = createHash("sha256")
    .update(
      canonicalJson({
        knowledgeIds: [...knowledgeIds].sort(),
        contractFingerprint: collectionSynthesisContractFingerprint(contract),
        focus,
      }),
      "utf8",
    )
    .digest("hex");
  return collectionSynthesisRequestKeySchema.parse(`csreq_${digest}`);
}

function synthesisStore(workspaceRoot: string) {
  return createSemanticLibraryStore<CollectionLearningSynthesis>({
    workspaceRoot,
    libraryRoot: LIBRARY_COLLECTION_SYNTHESIS_DIR,
    idPrefix: "cs",
  });
}

/**
 * Resolves a Collection's complete learning synthesis over every pinned Book Knowledge baseline
 * (ADR 0003). Reuse-by-request happens before any generation: an existing sealed result for this
 * exact (knowledgeIds, contract, focus) triple is returned with zero calls to `generate`.
 *
 * A cache miss asks the model for a draft, then always considers every pinned baseline node
 * regardless of `focus` — focus only adds a `kind: "focus"` view, it never filters what the
 * baseline covers. Deterministic fallback (coverage-fallback.ts) closes any gap the model left
 * before the result is validated and sealed through the semantic-library store (Task 3).
 */
export async function synthesize(options: SynthesizeOptions): Promise<CollectionLearningSynthesis> {
  const focus = options.focus ?? null;
  const knowledgeIds = options.knowledge.map((book) => book.knowledgeId);
  const requestKey = collectionSynthesisRequestKey(knowledgeIds, options.contract, focus);
  const store = synthesisStore(options.workspaceRoot);

  const existing = await store.lookup(requestKey);
  if (existing) return existing.content;

  const draft = await options.generate({
    books: options.knowledge,
    collectionName: options.collectionName,
    focus,
  });

  const pinnedBooks: PinnedBookForSynthesis[] = options.knowledge.map((book) => ({
    bookSlug: book.bookSlug,
    knowledgeId: book.knowledgeId,
    title: book.title,
    itemKeys: book.knowledge.nodes.map((node) => node.itemKey),
  }));

  const completed = assignUnplacedToBookSpecificAreas(draft, pinnedBooks);
  const validated = assertEveryBaselineNodeReachable(completed);

  const sealed = await store.seal(requestKey, validated);
  return sealed.content;
}
