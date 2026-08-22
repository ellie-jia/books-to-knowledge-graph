/**
 * Deterministic added/modified/renamed/removed/unchanged/rebuild-required classification.
 * See product-spec.md §11.1 for the fixed priority order this implements exactly.
 *
 * A pure function over two already-captured snapshots — no filesystem or Parser access here.
 * `previous` comes from the last published SourceManifest's `files[]`; `current` comes from a
 * fresh `captureSourceSnapshot()`. Both must already be deduplicated by `relativePath`.
 */

import { hashCanonical } from "../fingerprint.js";

export class ChangeSetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChangeSetError";
  }
}

export type PreviousSourceFile = {
  readonly relativePath: string;
  readonly sha256: string;
  readonly bookKey: string;
};

export type CurrentSourceFile = {
  readonly relativePath: string;
  readonly sha256: string;
};

export type UnchangedEntry = {
  readonly kind: "unchanged";
  readonly path: string;
  readonly sha256: string;
  readonly bookKey: string;
  readonly parseRequired: false;
};

export type ModifiedEntry = {
  readonly kind: "modified";
  readonly path: string;
  readonly previousSha256: string;
  readonly currentSha256: string;
  readonly bookKey: string;
  readonly parseRequired: true;
};

export type RenamedEntry = {
  readonly kind: "renamed";
  readonly previousPath: string;
  readonly currentPath: string;
  readonly sha256: string;
  readonly bookKey: string;
  readonly parseRequired: false;
};

export type AddedEntry = {
  readonly kind: "added";
  readonly path: string;
  readonly sha256: string;
  readonly parseDecision: "pending_assignment";
};

export type RemovedEntry = {
  readonly kind: "removed";
  readonly path: string;
  readonly sha256: string;
  readonly bookKey: string;
};

export type RebuildReason = "descriptor_drift" | "explicit_rebuild";

export type RebuildRequiredEntry = {
  readonly kind: "rebuild-required";
  readonly previousPath: string;
  readonly currentPath: string;
  readonly sha256: string;
  readonly bookKey: string;
  readonly reason: RebuildReason;
  readonly parseRequired: true;
};

export type ChangeSet = {
  readonly unchanged: readonly UnchangedEntry[];
  readonly modified: readonly ModifiedEntry[];
  readonly renamed: readonly RenamedEntry[];
  readonly added: readonly AddedEntry[];
  readonly removed: readonly RemovedEntry[];
  readonly rebuildRequired: readonly RebuildRequiredEntry[];
  /** Hashes where duplicate content on either side made a confident rename pairing impossible. */
  readonly ambiguousRenameHashes: readonly string[];
};

export type ClassifyChangesOptions = {
  /**
   * True when Parser fingerprint, Book Package schema version, or Anchor Resolver fingerprint
   * changed since `previous` was captured. Promotes every `unchanged` AND `renamed` entry (hash
   * unchanged either way) to `rebuild-required` — the Book Package must be regenerated against
   * the new toolchain even though the source bytes themselves didn't change.
   */
  readonly toolchainDrift?: boolean;
  /**
   * Already validated against the target Collection's `bookKeys`, deduplicated, and sorted by
   * the caller (see `normalizeRebuildBookKeys`). Promotes only entries that are otherwise
   * `unchanged` — never `renamed` — to `rebuild-required` with reason `explicit_rebuild`.
   */
  readonly explicitRebuildBookKeys?: readonly string[];
  /**
   * bookKeys whose own `sourceFormat + parserProfile` fingerprint has drifted since this book was
   * last analyzed (see `parser-worker.ts`'s per-book capability comparison) — independent of the
   * collection-wide `toolchainDrift` sweep, which promotes every book regardless of format.
   * Promotes only the listed bookKeys' `unchanged`/`renamed` entries to `rebuild-required` with
   * reason `descriptor_drift`; a key that's already `modified` or `removed` is left alone, since
   * those already carry their own classification and don't need special promotion.
   */
  readonly descriptorDriftBookKeys?: readonly string[];
};

function sortByKey<T>(items: readonly T[], key: (item: T) => string): T[] {
  return [...items].sort((left, right) => {
    const a = key(left);
    const b = key(right);
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

function assertNoDuplicateRelativePaths(files: readonly { readonly relativePath: string }[], label: string): void {
  const seen = new Set<string>();
  for (const file of files) {
    if (seen.has(file.relativePath)) {
      throw new ChangeSetError(`${label} 中存在重复的 relativePath：${file.relativePath}`);
    }
    seen.add(file.relativePath);
  }
}

function assertPreviousBookKeysAreValidAndUnique(previous: readonly PreviousSourceFile[]): void {
  const seenBookKeys = new Map<string, string>();
  for (const file of previous) {
    if (!file.bookKey) {
      throw new ChangeSetError(`previous file 缺少 bookKey，无法作为变更判定的基线：${file.relativePath}`);
    }
    const existingPath = seenBookKeys.get(file.bookKey);
    if (existingPath && existingPath !== file.relativePath) {
      throw new ChangeSetError(
        `previous 中 bookKey ${file.bookKey} 同时绑定 ${existingPath} 与 ${file.relativePath}，无法唯一推导`,
      );
    }
    seenBookKeys.set(file.bookKey, file.relativePath);
  }
}

function groupByHash<T extends { readonly sha256: string }>(files: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const file of files) {
    const bucket = groups.get(file.sha256);
    if (bucket) bucket.push(file);
    else groups.set(file.sha256, [file]);
  }
  return groups;
}

/**
 * Validates `--rebuild` book keys against the target Collection before a run is even created:
 * dedupes, sorts, and rejects any key that isn't one of `collectionBookKeys`. This does not check
 * whether the key is currently `unchanged` — that cross-check happens inside `classifyChanges`,
 * since only there is the actual change-set known.
 */
export function normalizeRebuildBookKeys(
  requested: readonly string[],
  collectionBookKeys: readonly string[],
): readonly string[] {
  const allowed = new Set(collectionBookKeys);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const key of requested) {
    if (seen.has(key)) continue;
    seen.add(key);
    if (!allowed.has(key)) {
      throw new ChangeSetError(`--rebuild ${key} 不属于目标 Collection`);
    }
    result.push(key);
  }
  return sortByKey(result, (key) => key);
}

export function classifyChanges(
  previous: readonly PreviousSourceFile[],
  current: readonly CurrentSourceFile[],
  options: ClassifyChangesOptions = {},
): ChangeSet {
  assertNoDuplicateRelativePaths(previous, "previous");
  assertNoDuplicateRelativePaths(current, "current");
  assertPreviousBookKeysAreValidAndUnique(previous);

  const previousByPath = new Map(previous.map((file) => [file.relativePath, file] as const));
  const currentByPath = new Map(current.map((file) => [file.relativePath, file] as const));

  // Step 1: pair by identical relativePath.
  const matchedPreviousPaths = new Set<string>();
  const matchedCurrentPaths = new Set<string>();
  const unchangedByPath: UnchangedEntry[] = [];
  const modified: ModifiedEntry[] = [];
  for (const [path, prevFile] of previousByPath) {
    const currFile = currentByPath.get(path);
    if (!currFile) continue;
    matchedPreviousPaths.add(path);
    matchedCurrentPaths.add(path);
    if (currFile.sha256 === prevFile.sha256) {
      unchangedByPath.push({ kind: "unchanged", path, sha256: prevFile.sha256, bookKey: prevFile.bookKey, parseRequired: false });
    } else {
      modified.push({
        kind: "modified",
        path,
        previousSha256: prevFile.sha256,
        currentSha256: currFile.sha256,
        bookKey: prevFile.bookKey,
        parseRequired: true,
      });
    }
  }

  const remainingPrevious = previous.filter((file) => !matchedPreviousPaths.has(file.relativePath));
  const remainingCurrent = current.filter((file) => !matchedCurrentPaths.has(file.relativePath));

  // Steps 2-3: unique-hash rename among the remainder; duplicate hash on either side is ambiguous.
  const remainingPreviousByHash = groupByHash(remainingPrevious);
  const remainingCurrentByHash = groupByHash(remainingCurrent);
  const allRemainingHashes = new Set([...remainingPreviousByHash.keys(), ...remainingCurrentByHash.keys()]);

  const renamed: RenamedEntry[] = [];
  const ambiguousRenameHashes: string[] = [];
  const renamedPreviousPaths = new Set<string>();
  const renamedCurrentPaths = new Set<string>();

  for (const hash of allRemainingHashes) {
    const prevGroup = remainingPreviousByHash.get(hash) ?? [];
    const currGroup = remainingCurrentByHash.get(hash) ?? [];
    if (prevGroup.length === 1 && currGroup.length === 1) {
      const prevFile = prevGroup[0]!;
      const currFile = currGroup[0]!;
      renamed.push({
        kind: "renamed",
        previousPath: prevFile.relativePath,
        currentPath: currFile.relativePath,
        sha256: hash,
        bookKey: prevFile.bookKey,
        parseRequired: false,
      });
      renamedPreviousPaths.add(prevFile.relativePath);
      renamedCurrentPaths.add(currFile.relativePath);
    } else if (prevGroup.length >= 1 && currGroup.length >= 1) {
      // Both sides had a candidate but not a clean 1:1 — never guess a pairing.
      ambiguousRenameHashes.push(hash);
    }
  }

  // Step 4: anything left over is added/removed.
  const added: AddedEntry[] = remainingCurrent
    .filter((file) => !renamedCurrentPaths.has(file.relativePath))
    .map((file) => ({ kind: "added", path: file.relativePath, sha256: file.sha256, parseDecision: "pending_assignment" }));
  const removed: RemovedEntry[] = remainingPrevious
    .filter((file) => !renamedPreviousPaths.has(file.relativePath))
    .map((file) => ({ kind: "removed", path: file.relativePath, sha256: file.sha256, bookKey: file.bookKey }));

  // explicit_rebuild: only promotes entries that are otherwise `unchanged`.
  const explicitRebuildBookKeys = options.explicitRebuildBookKeys ?? [];
  const rebuildRequired: RebuildRequiredEntry[] = [];
  let unchanged = unchangedByPath;
  if (explicitRebuildBookKeys.length > 0) {
    const explicitSet = new Set(explicitRebuildBookKeys);
    const remainingUnchanged: UnchangedEntry[] = [];
    for (const entry of unchangedByPath) {
      if (explicitSet.has(entry.bookKey)) {
        rebuildRequired.push({
          kind: "rebuild-required",
          previousPath: entry.path,
          currentPath: entry.path,
          sha256: entry.sha256,
          bookKey: entry.bookKey,
          reason: "explicit_rebuild",
          parseRequired: true,
        });
      } else {
        remainingUnchanged.push(entry);
      }
    }
    unchanged = remainingUnchanged;

    const promotedBookKeys = new Set(rebuildRequired.map((entry) => entry.bookKey));
    const removedBookKeys = new Set(removed.map((entry) => entry.bookKey));
    for (const key of explicitRebuildBookKeys) {
      if (promotedBookKeys.has(key)) continue;
      if (removedBookKeys.has(key)) {
        throw new ChangeSetError(`--rebuild ${key} 对应的来源在本次更新中被标记为 removed，无法重建`);
      }
      throw new ChangeSetError(`--rebuild ${key} 不是本次 unchanged 的来源，无法重建`);
    }
  }

  // descriptor_drift: promotes unchanged/renamed entries that need a fresh Parser pass even
  // though their source bytes didn't change — either every book (collection-wide toolchainDrift,
  // e.g. Book Package schema or Anchor Resolver fingerprint changed) or just the specific books
  // whose own format+profile fingerprint drifted (descriptorDriftBookKeys). toolchainDrift alone
  // already covers everything, so the two options simply combine without conflict.
  const descriptorDriftBookKeys = new Set(options.descriptorDriftBookKeys ?? []);
  const needsDescriptorRebuild = (bookKey: string): boolean =>
    options.toolchainDrift === true || descriptorDriftBookKeys.has(bookKey);

  const remainingUnchanged: UnchangedEntry[] = [];
  for (const entry of unchanged) {
    if (needsDescriptorRebuild(entry.bookKey)) {
      rebuildRequired.push({
        kind: "rebuild-required",
        previousPath: entry.path,
        currentPath: entry.path,
        sha256: entry.sha256,
        bookKey: entry.bookKey,
        reason: "descriptor_drift",
        parseRequired: true,
      });
    } else {
      remainingUnchanged.push(entry);
    }
  }
  unchanged = remainingUnchanged;

  const finalRenamed: RenamedEntry[] = [];
  for (const entry of renamed) {
    if (needsDescriptorRebuild(entry.bookKey)) {
      rebuildRequired.push({
        kind: "rebuild-required",
        previousPath: entry.previousPath,
        currentPath: entry.currentPath,
        sha256: entry.sha256,
        bookKey: entry.bookKey,
        reason: "descriptor_drift",
        parseRequired: true,
      });
    } else {
      finalRenamed.push(entry);
    }
  }

  return {
    unchanged: sortByKey(unchanged, (entry) => entry.path),
    modified: sortByKey(modified, (entry) => entry.path),
    renamed: sortByKey(finalRenamed, (entry) => entry.currentPath),
    added: sortByKey(added, (entry) => entry.path),
    removed: sortByKey(removed, (entry) => entry.path),
    rebuildRequired: sortByKey(rebuildRequired, (entry) => entry.currentPath),
    ambiguousRenameHashes: sortByKey(ambiguousRenameHashes, (hash) => hash),
  };
}

/**
 * Canonical hash of a computed change-set, stored on the workflow run (`changeSetHash` in
 * `@bkg/schema`'s `workflowRunSchema`) so a resume can detect that re-scanning would now produce
 * a different plan — any such drift invalidates the run's confirmations and forces `stale`.
 */
export function computeChangeSetHash(changeSet: ChangeSet): string {
  return hashCanonical(changeSet);
}

/**
 * Every bookKey a change-set implies the Agent may need to semantically review: `modified`,
 * `rebuild-required`, and `removed` all carry a bookKey already; `added` entries don't (identity
 * isn't decided until bookKey assignment), so the caller passes those in separately once known.
 * `unchanged`/`renamed` never appear here — nothing about their content changed. An empty result
 * means the update is a pure rename with no semantic impact at all (see product-spec §8.1 "需要
 * 语义修改时进入 awaiting_curation，否则进入 ready_to_publish").
 */
export function computeAffectedBookKeys(
  changeSet: ChangeSet,
  additionalBookKeys: readonly string[] = [],
): readonly string[] {
  const keys = new Set<string>(additionalBookKeys);
  for (const entry of changeSet.modified) keys.add(entry.bookKey);
  for (const entry of changeSet.rebuildRequired) keys.add(entry.bookKey);
  for (const entry of changeSet.removed) keys.add(entry.bookKey);
  return sortByKey([...keys], (key) => key);
}
