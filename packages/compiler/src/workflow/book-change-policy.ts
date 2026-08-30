/**
 * Whole-book hash invalidation (ADR 0001). The complete source file's SHA-256 is the entire
 * change test — never chapter, paragraph, edition, or semantic diffing. A changed hash defaults
 * to a complete reparse and regeneration of that book; only an explicit `keep_previous` choice,
 * present in the update request before generation starts, pins the update to the prior immutable
 * package instead. The new file is never silently treated as equivalent to the old one.
 */

export type PreviousBookPackage = {
  readonly sourceSha256: string;
  readonly packageId: string;
};

export type BookUpdateChoice = "keep_previous";

export type BookUpdateDecision =
  | { readonly action: "reuse"; readonly packageId: string }
  | { readonly action: "reparse_and_regenerate" }
  | { readonly action: "reuse_explicitly"; readonly packageId: string };

export function planBookUpdate(
  previous: PreviousBookPackage,
  currentSourceSha256: string,
  choice?: BookUpdateChoice,
): BookUpdateDecision {
  if (currentSourceSha256 === previous.sourceSha256) {
    return { action: "reuse", packageId: previous.packageId };
  }
  if (choice === "keep_previous") {
    return { action: "reuse_explicitly", packageId: previous.packageId };
  }
  return { action: "reparse_and_regenerate" };
}
