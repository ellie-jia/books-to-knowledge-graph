import type { ChapterDigestsLock } from "@bkg/schema";

export type ChapterSnapshot = {
  readonly chapterKey: string;
  readonly contentHash: string;
  readonly plannerFingerprint: string;
  readonly chunkPlanHash: string;
  readonly digestContractFingerprint: string;
  readonly chunkCompletions: readonly {
    readonly chunkKey: string;
    readonly requestHash: string;
    readonly completionHash: string;
  }[];
  readonly mergeReceiptHash: string;
  readonly digestHash: string;
  readonly sourceIdentityHash: string;
};

export type ChapterChangeKind = "unchanged" | "added" | "modified" | "removed" | "renamed";

export type ChapterChange = {
  readonly chapterKey: string;
  readonly previousChapterKey: string | null;
  readonly kind: ChapterChangeKind;
  readonly rebuildRequired: boolean;
  readonly reuseDigest: boolean;
};

export type ChapterChangeSet = {
  readonly changes: readonly ChapterChange[];
  readonly affectedChapterKeys: readonly string[];
  readonly reusableChapterKeys: readonly string[];
};

function codePointSort(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function completionsEqual(
  left: ChapterSnapshot["chunkCompletions"],
  right: ChapterSnapshot["chunkCompletions"],
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function canReuse(previous: ChapterSnapshot, current: ChapterSnapshot): boolean {
  return (
    previous.chapterKey === current.chapterKey &&
    previous.contentHash === current.contentHash &&
    previous.plannerFingerprint === current.plannerFingerprint &&
    previous.chunkPlanHash === current.chunkPlanHash &&
    previous.digestContractFingerprint === current.digestContractFingerprint &&
    previous.mergeReceiptHash === current.mergeReceiptHash &&
    previous.digestHash === current.digestHash &&
    previous.sourceIdentityHash === current.sourceIdentityHash &&
    completionsEqual(previous.chunkCompletions, current.chunkCompletions)
  );
}

function snapshotFromLockEntry(
  entry: ChapterDigestsLock["entries"][number],
  chapter: Omit<ChapterSnapshot, "chunkCompletions" | "mergeReceiptHash" | "digestHash">,
): ChapterSnapshot {
  return {
    ...chapter,
    chunkCompletions: entry.chunkCompletions,
    mergeReceiptHash: entry.mergeReceiptHash,
    digestHash: entry.digestHash,
  };
}

export function buildChapterChangeSet(
  previous: readonly ChapterSnapshot[],
  current: readonly ChapterSnapshot[],
): ChapterChangeSet {
  const previousByKey = new Map(previous.map((chapter) => [chapter.chapterKey, chapter]));
  const currentByKey = new Map(current.map((chapter) => [chapter.chapterKey, chapter]));
  const unmatchedPreviousByContent = new Map<string, ChapterSnapshot[]>();
  const unmatchedCurrentByContent = new Map<string, ChapterSnapshot[]>();
  for (const chapter of previous) {
    if (currentByKey.has(chapter.chapterKey)) continue;
    const matches = unmatchedPreviousByContent.get(chapter.contentHash) ?? [];
    matches.push(chapter);
    unmatchedPreviousByContent.set(chapter.contentHash, matches);
  }
  for (const chapter of current) {
    if (previousByKey.has(chapter.chapterKey)) continue;
    const matches = unmatchedCurrentByContent.get(chapter.contentHash) ?? [];
    matches.push(chapter);
    unmatchedCurrentByContent.set(chapter.contentHash, matches);
  }
  const changes: ChapterChange[] = [];

  for (const chapter of [...current].sort((a, b) => codePointSort(a.chapterKey, b.chapterKey))) {
    const old = previousByKey.get(chapter.chapterKey);
    if (old) {
      const reusable = canReuse(old, chapter);
      changes.push({
        chapterKey: chapter.chapterKey,
        previousChapterKey: chapter.chapterKey,
        kind: reusable ? "unchanged" : "modified",
        rebuildRequired: !reusable,
        reuseDigest: reusable,
      });
      continue;
    }

    const previousMatches = unmatchedPreviousByContent.get(chapter.contentHash) ?? [];
    const currentMatches = unmatchedCurrentByContent.get(chapter.contentHash) ?? [];
    if (previousMatches.length === 1 && currentMatches.length === 1) {
      changes.push({
        chapterKey: chapter.chapterKey,
        previousChapterKey: previousMatches[0]!.chapterKey,
        kind: "renamed",
        rebuildRequired: true,
        reuseDigest: false,
      });
    } else {
      changes.push({
        chapterKey: chapter.chapterKey,
        previousChapterKey: null,
        kind: "added",
        rebuildRequired: true,
        reuseDigest: false,
      });
    }
  }

  for (const chapter of [...previous].sort((a, b) => codePointSort(a.chapterKey, b.chapterKey))) {
    if (currentByKey.has(chapter.chapterKey)) continue;
    const pairedRename = changes.some(
      (change) => change.kind === "renamed" && change.previousChapterKey === chapter.chapterKey,
    );
    if (!pairedRename) {
      changes.push({
        chapterKey: chapter.chapterKey,
        previousChapterKey: chapter.chapterKey,
        kind: "removed",
        rebuildRequired: false,
        reuseDigest: false,
      });
    }
  }

  changes.sort((left, right) => codePointSort(left.chapterKey, right.chapterKey));
  return {
    changes,
    affectedChapterKeys: changes
      .filter((change) => change.rebuildRequired)
      .map((change) => change.chapterKey),
    reusableChapterKeys: changes
      .filter((change) => change.reuseDigest)
      .map((change) => change.chapterKey),
  };
}

export { snapshotFromLockEntry };
