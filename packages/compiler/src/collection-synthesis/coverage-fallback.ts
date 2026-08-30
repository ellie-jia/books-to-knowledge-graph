import {
  collectionLearningSynthesisSchema,
  COLLECTION_LEARNING_SYNTHESIS_SCHEMA_VERSION,
  type BookKnowledgeNodeRef,
  type BookRole,
  type CollectionLearningSynthesis,
  type CrossBookRelation,
  type SynthesisTheme,
  type SynthesisView,
} from "@bkg/schema";

/**
 * Deterministic coverage fallback (ADR 0003, plan Task 6 Step 3). The model derives themes, book
 * roles, cross-book relations, and views from every pinned Book Knowledge baseline, but is never
 * required to reach zero omissions itself — inventing a low-quality theme just to place a stray
 * node would be worse than leaving it for a named, reviewable fallback area. This module is the
 * deterministic step that runs *after* the model and *before* hard schema validation: it assigns
 * every node the model left unplaced to a stable, per-book fallback theme, so the schema's own
 * "every baseline ref is placed xor fallback-assigned, never unreachable" invariant
 * (collection-learning-synthesis.ts) can actually be satisfied before validation ever runs.
 */

export type PinnedBookForSynthesis = {
  /** Stable, Collection-local kebab-case slug for this pinned book — not a runtime bookKey (ADR 0006). */
  readonly bookSlug: string;
  readonly knowledgeId: string;
  readonly title: string;
  readonly itemKeys: readonly string[];
};

/** What the model actually produces — coverage/review are compiler-computed, never model-authored. */
export type ModelSynthesisDraft = {
  readonly overview: string;
  readonly themes: readonly SynthesisTheme[];
  readonly bookRoles: readonly BookRole[];
  readonly crossBookRelations: readonly CrossBookRelation[];
  readonly views: readonly SynthesisView[];
};

export class CoverageFallbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CoverageFallbackError";
  }
}

function refKey(ref: BookKnowledgeNodeRef): string {
  return `${ref.knowledgeId}::${ref.itemKey}`;
}

function sortedRefs(refs: readonly BookKnowledgeNodeRef[]): BookKnowledgeNodeRef[] {
  return [...refs].sort((a, b) => refKey(a).localeCompare(refKey(b)));
}

/** Every book gets exactly one fallback area, named from its own identity — "create or reuse". */
function bookSpecificAreaKey(bookSlug: string): string {
  return `${bookSlug}-specific-content`;
}

/**
 * Assigns every model-unplaced baseline node to its book's fallback area and produces the
 * complete, ready-to-validate synthesis (schemaVersion, coverage, and review all populated). If
 * the model already produced a theme under the fallback key for a book — unlikely, but the "reuse"
 * half of "create or reuse" — the unplaced refs merge into it instead of creating a duplicate key.
 */
export function assignUnplacedToBookSpecificAreas(
  modelResult: ModelSynthesisDraft,
  pinnedBooks: readonly PinnedBookForSynthesis[],
): CollectionLearningSynthesis {
  const bookBySlug = new Map(pinnedBooks.map((book) => [book.bookSlug, book] as const));
  const bookByKnowledgeId = new Map(pinnedBooks.map((book) => [book.knowledgeId, book] as const));
  if (bookBySlug.size !== pinnedBooks.length) throw new CoverageFallbackError("pinnedBooks 中出现重复的 bookSlug");
  if (bookByKnowledgeId.size !== pinnedBooks.length) throw new CoverageFallbackError("pinnedBooks 中出现重复的 knowledgeId");

  const baselineRefs = sortedRefs(
    pinnedBooks.flatMap((book) => book.itemKeys.map((itemKey) => ({ knowledgeId: book.knowledgeId, itemKey }))),
  );

  const placedKeys = new Set<string>();
  for (const theme of modelResult.themes) for (const ref of theme.memberRefs) placedKeys.add(refKey(ref));
  for (const view of modelResult.views) for (const ref of view.memberRefs) placedKeys.add(refKey(ref));
  for (const relation of modelResult.crossBookRelations) for (const ref of relation.memberRefs) placedKeys.add(refKey(ref));

  const unplaced = baselineRefs.filter((ref) => !placedKeys.has(refKey(ref)));

  const unplacedByBookSlug = new Map<string, BookKnowledgeNodeRef[]>();
  for (const ref of unplaced) {
    // Safe non-null: every unplaced ref came from baselineRefs, which is built from pinnedBooks
    // itself above, and the duplicate checks already ruled out an ambiguous knowledgeId.
    const book = bookByKnowledgeId.get(ref.knowledgeId)!;
    const bucket = unplacedByBookSlug.get(book.bookSlug) ?? [];
    bucket.push(ref);
    unplacedByBookSlug.set(book.bookSlug, bucket);
  }

  const existingThemesByKey = new Map(modelResult.themes.map((theme) => [theme.key, theme] as const));
  const updatedThemes = new Map(existingThemesByKey);
  const fallbackNotes: { readonly ref: BookKnowledgeNodeRef; readonly reason: string }[] = [];

  for (const [bookSlug, refs] of unplacedByBookSlug) {
    const book = bookBySlug.get(bookSlug)!;
    const key = bookSpecificAreaKey(bookSlug);
    const existing = updatedThemes.get(key);
    const mergedMemberRefs = sortedRefs([...(existing?.memberRefs ?? []), ...refs]);
    updatedThemes.set(key, {
      key,
      title: existing?.title ?? `《${book.title}》特有内容`,
      summary: existing?.summary ?? `模型未能归入任何主题的《${book.title}》节点，按书籍归入此处以保证完整可达。`,
      memberRefs: mergedMemberRefs,
    });
    for (const ref of sortedRefs(refs)) {
      fallbackNotes.push({ ref, reason: `模型未能将该节点归入任何主题，已归入《${book.title}》特有内容` });
    }
  }

  const themes = [...updatedThemes.values()].sort((a, b) => a.key.localeCompare(b.key));
  const fallbackAssignedRefs = sortedRefs(unplaced);
  const placedRefs = sortedRefs(baselineRefs.filter((ref) => placedKeys.has(refKey(ref))));

  return {
    schemaVersion: COLLECTION_LEARNING_SYNTHESIS_SCHEMA_VERSION,
    overview: modelResult.overview,
    themes,
    bookRoles: [...modelResult.bookRoles],
    crossBookRelations: [...modelResult.crossBookRelations],
    views: [...modelResult.views],
    coverage: {
      baselineRefs,
      placedRefs,
      fallbackAssignedRefs,
      unreachableRefs: [],
    },
    review: {
      fallbackNotes: fallbackNotes.sort((a, b) => refKey(a.ref).localeCompare(refKey(b.ref))),
    },
  };
}

/**
 * The hard-validation step the plan places *after* fallback: delegates to the schema's own
 * "baseline refs are placed xor fallback-assigned, never unreachable" invariant rather than
 * re-deriving it, so there is exactly one definition of "reachable" in the codebase.
 */
export function assertEveryBaselineNodeReachable(synthesis: CollectionLearningSynthesis): CollectionLearningSynthesis {
  return collectionLearningSynthesisSchema.parse(synthesis);
}
