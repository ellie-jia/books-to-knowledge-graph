import { z } from "zod";
import { sha256Schema, semanticKeySchema } from "./primitives.js";
import { collectionIdSchema, routeKeySchema } from "./runtime.js";
import { collectionBuildIdSchema, packageIdSchema } from "./collection-storage.js";

/**
 * `.work/legacy-seed-imports/<routeKey>.json` schema — the one-way, non-semantic migration
 * record `migration/import-legacy-seeds.ts` writes after mechanically carrying a pre-isolation
 * Collection's already-authoritative `curation/` content through the normal build+activation
 * pipeline (Tasks 4–6) for the first time. It is deliberately narrow: no legacy-to-new semantic
 * field comparison, no second migration state machine — just enough to make a rerun idempotent
 * and to give a human an audit trail of exactly what got imported and into which build.
 * See `docs/superpowers/plans/2026-08-28-collection-isolated-direct-build-infrastructure.md` Task 7.
 */
export const LEGACY_SEED_IMPORT_MANIFEST_SCHEMA_VERSION = 1;

const isoDateTimeSchema = z.string().datetime({ offset: true });

/** Mirrors workflow-run.ts's own private copy — each schema module owns this tiny primitive. */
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
    return compareCodePoints(key(values[index - 1]!), key(value)) < 0;
  });
}

function sortedUniqueArray<T extends z.ZodTypeAny>(schema: T, key: (value: z.infer<T>) => string, minLength = 0) {
  return z.array(schema).superRefine((values, ctx) => {
    if (values.length < minLength) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `数组至少需要 ${minLength} 项` });
      return;
    }
    if (!strictlySortedUnique(values, key)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "数组必须按 key 稳定排序且不含重复值" });
    }
  });
}

const legacySeedImportBookSchema = z
  .object({
    bookKey: semanticKeySchema,
    /** Workspace-relative path to the original source file this book was (re-)ingested from. */
    sourceRelativePath: z.string().min(1),
    sourceSha256: sha256Schema,
    packageId: packageIdSchema,
  })
  .strict();

export const legacySeedImportManifestSchema = z
  .object({
    schemaVersion: z.literal(LEGACY_SEED_IMPORT_MANIFEST_SCHEMA_VERSION),
    routeKey: routeKeySchema,
    collectionId: collectionIdSchema,
    collectionName: z.string().min(1),
    skillName: semanticKeySchema,
    books: sortedUniqueArray(legacySeedImportBookSchema, (book) => book.bookKey, 1),
    /** Combined content hash of the `curation/collections/<routeKey>` + each book's
     * `curation/books/<bookKey>` tree at the moment it was copied into the candidate — an audit
     * fingerprint of exactly what "tracked legacy curation" this import carried forward. */
    legacyAuthorityTreeHash: sha256Schema,
    /** The immutable build this import produced — look it up via the normal `current.json` /
     * build-storage path, this record never duplicates build content itself. */
    buildId: collectionBuildIdSchema,
    importedAt: isoDateTimeSchema,
  })
  .strict();

export type LegacySeedImportBook = z.infer<typeof legacySeedImportBookSchema>;
export type LegacySeedImportManifest = z.infer<typeof legacySeedImportManifestSchema>;
