import { z } from "zod";
import { semanticKeySchema, sha256Schema } from "./primitives.js";
import { collectionIdSchema, routeKeySchema } from "./runtime.js";

/**
 * Isolated Collection build storage contracts. `current.json` is the only mutable authority for
 * an existing Collection; everything under `builds/<buildId>/` is immutable once sealed.
 * See `docs/superpowers/plans/2026-08-28-collection-isolated-direct-build-infrastructure.md`.
 */

export const packageIdSchema = z.string().regex(/^pkg_[0-9a-f]{64}$/);
export const occurrenceIdSchema = z.string().regex(/^occ_[0-9a-f]{64}$/);
export const collectionBuildIdSchema = z.string().regex(/^build_[0-9a-f]{64}$/);

/** Keep array ordering aligned with compiler manifests for non-BMP Unicode path segments. */
function compareCodePoints(left: string, right: string): number {
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    const leftPoint = left.codePointAt(leftIndex)!;
    const rightPoint = right.codePointAt(rightIndex)!;
    if (leftPoint !== rightPoint) return leftPoint < rightPoint ? -1 : 1;
    leftIndex += leftPoint > 0xffff ? 2 : 1;
    rightIndex += rightPoint > 0xffff ? 2 : 1;
  }
  return leftIndex === left.length ? (rightIndex === right.length ? 0 : -1) : 1;
}

function strictlySortedUnique<T>(values: readonly T[], key: (value: T) => string): boolean {
  return values.every((value, index) => {
    if (index === 0) return true;
    const previous = key(values[index - 1]!);
    const current = key(value);
    return compareCodePoints(previous, current) < 0;
  });
}

function sortedUniqueArray<T extends z.ZodTypeAny>(schema: T, key: (value: z.infer<T>) => string) {
  return z.array(schema).superRefine((values, ctx) => {
    if (!strictlySortedUnique(values, key)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "数组必须按 key 稳定排序且不含重复值" });
    }
  });
}

/** `current.json`: binds a Collection's route to exact, hash-verifiable build bytes. */
export const collectionCurrentPointerSchema = z
  .object({
    schemaVersion: z.literal(1),
    collectionId: collectionIdSchema,
    routeKey: routeKeySchema,
    buildId: collectionBuildIdSchema,
    manifestHash: sha256Schema,
  })
  .strict();

/**
 * How this build settled on `packageId` for this exact `sourceSha256` (ADR 0001, plan Task 7):
 * `reuse` — the hash matched the prior build, reuse was automatic; `reparse_and_regenerate` — the
 * hash changed and the whole book was reparsed; `reuse_explicitly` — the hash changed but the
 * update request chose `keep_previous`, pinning the prior package instead. Optional so every
 * existing Plan A build manifest (sealed before this decision existed) keeps validating unchanged.
 */
export const bookSourceReuseDecisionSchema = z.enum(["reuse", "reparse_and_regenerate", "reuse_explicitly"]);

/** One book's exact, immutable inputs pinned into a Collection build. */
export const collectionBuildBookSchema = z
  .object({
    bookKey: semanticKeySchema,
    relativePath: z.string().min(1),
    sourceSha256: sha256Schema,
    sourceFormat: z.enum(["epub", "pdf", "docx", "html", "text", "rtf", "calibre_ebook"]),
    parserProfile: z.string().min(1),
    parserFingerprint: z.string().min(1),
    packageId: packageIdSchema,
    packageTreeHash: sha256Schema,
    occurrenceId: occurrenceIdSchema,
    sourceReuseDecision: bookSourceReuseDecisionSchema.optional(),
  })
  .strict();

export const collectionBuildArtifactHashesSchema = z
  .object({
    authority: sha256Schema,
    runtime: sha256Schema,
    skill: sha256Schema,
  })
  .strict();

/**
 * Sealed builds only exist once every check has passed, so `passed` is a literal, not a bool —
 * a sealed manifest can never describe a failed validation.
 */
export const collectionBuildValidationSchema = z
  .object({
    passed: z.literal(true),
    checkedRules: sortedUniqueArray(z.string().min(1), (value) => value),
  })
  .strict();

/**
 * `builds/<buildId>/build-manifest.json`. Owns no `local-sources` hash: that mirror is derived
 * from `books[].packageId` at activation time and never retained inside an immutable build.
 * `buildId` names the build directory and is derived from this content plus the artifact tree
 * hashes it references, so it is deliberately not a field here — a value can't hash itself.
 */
export const collectionBuildManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    collectionId: collectionIdSchema,
    routeKey: routeKeySchema,
    curationDescriptorFingerprint: sha256Schema,
    sourceInputs: z.array(z.string().min(1)),
    books: sortedUniqueArray(collectionBuildBookSchema, (book) => book.bookKey),
    artifacts: collectionBuildArtifactHashesSchema,
    validation: collectionBuildValidationSchema,
  })
  .strict();

export type CollectionCurrentPointer = z.infer<typeof collectionCurrentPointerSchema>;
export type CollectionBuildBook = z.infer<typeof collectionBuildBookSchema>;
export type CollectionBuildArtifactHashes = z.infer<typeof collectionBuildArtifactHashesSchema>;
export type CollectionBuildValidation = z.infer<typeof collectionBuildValidationSchema>;
export type CollectionBuildManifest = z.infer<typeof collectionBuildManifestSchema>;
