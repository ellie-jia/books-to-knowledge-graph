import type { BookMap, TitleSource } from "@bkg/schema";

/**
 * Plan B's narrow migration seed importer (plan Task 9, Step 1) — distinct from the older, much
 * heavier Plan A `import-legacy-seeds.ts`, which replays a whole legacy Collection through
 * `completeDirectBuild`. This module does none of that: it reads a legacy Book Map's items and
 * projects them into optional, non-authoritative hints a later Book Knowledge generation step MAY
 * consult for continuity (e.g. "this book previously had an author-confirmed term here").
 *
 * Deliberately narrow, per the plan: no views, guides, relation layouts, receipts, publication
 * state, or legacy authority/identity locks are imported. This function never touches any ledger —
 * it has no notion of "retired key" at all, so a seed can never collide with or be validated
 * against the legacy retired-key set. It never calls a model.
 */

export type ProtectedSeedNode = {
  readonly legacyItemKey: string;
  readonly title: string;
  readonly titleSource: TitleSource;
  readonly summary: string;
};

/** One legacy Book Map item per seed, in the Book Map's own item order. Never filtered, never
 * ranked, never checked against anything — purely a mechanical projection. */
export function importBaselineSeeds(bookMap: BookMap): readonly ProtectedSeedNode[] {
  return bookMap.items.map((item) => ({
    legacyItemKey: item.key,
    title: item.title,
    titleSource: item.titleSource,
    summary: item.summary,
  }));
}
