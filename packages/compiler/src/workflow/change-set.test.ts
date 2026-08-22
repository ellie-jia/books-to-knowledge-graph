import { describe, expect, it } from "vitest";
import {
  ChangeSetError,
  classifyChanges,
  computeAffectedBookKeys,
  normalizeRebuildBookKeys,
  type CurrentSourceFile,
  type PreviousSourceFile,
} from "./change-set.js";

const HASH = `sha256:${"a".repeat(64)}`;
const OTHER_HASH = `sha256:${"b".repeat(64)}`;
const THIRD_HASH = `sha256:${"c".repeat(64)}`;
const FOURTH_HASH = `sha256:${"e".repeat(64)}`;

function prev(relativePath: string, sha256: string, bookKey: string): PreviousSourceFile {
  return { relativePath, sha256, bookKey };
}

function curr(relativePath: string, sha256: string): CurrentSourceFile {
  return { relativePath, sha256 };
}

describe("classifyChanges — basic buckets", () => {
  it("classifies unchanged, modified, added, and removed", () => {
    const previous = [prev("same.epub", HASH, "book-same"), prev("gone.epub", OTHER_HASH, "book-gone"), prev("edited.epub", THIRD_HASH, "book-edited")];
    const current = [curr("same.epub", HASH), curr("new.epub", FOURTH_HASH), curr("edited.epub", `sha256:${"d".repeat(64)}`)];

    const result = classifyChanges(previous, current);

    expect(result.unchanged).toEqual([{ kind: "unchanged", path: "same.epub", sha256: HASH, bookKey: "book-same", parseRequired: false }]);
    expect(result.modified).toEqual([
      {
        kind: "modified",
        path: "edited.epub",
        previousSha256: THIRD_HASH,
        currentSha256: `sha256:${"d".repeat(64)}`,
        bookKey: "book-edited",
        parseRequired: true,
      },
    ]);
    expect(result.added).toEqual([{ kind: "added", path: "new.epub", sha256: FOURTH_HASH, parseDecision: "pending_assignment" }]);
    expect(result.removed).toEqual([{ kind: "removed", path: "gone.epub", sha256: OTHER_HASH, bookKey: "book-gone" }]);
    expect(result.renamed).toEqual([]);
    expect(result.rebuildRequired).toEqual([]);
    expect(result.ambiguousRenameHashes).toEqual([]);
  });

  it("treats mtime-only differences as unchanged — mtime is not part of the classified fact set", () => {
    // PreviousSourceFile/CurrentSourceFile carry no mtime field at all, so a caller that only
    // changed mtime (not bytes) upstream produces byte-identical classify inputs here.
    const previous = [prev("a.epub", HASH, "book-a")];
    const current = [curr("a.epub", HASH)];
    const first = classifyChanges(previous, current);
    const second = classifyChanges(previous, current);
    expect(first).toEqual(second);
    expect(first.unchanged).toHaveLength(1);
  });
});

describe("classifyChanges — rename detection", () => {
  it("detects a unique rename, inherits the previous bookKey, and does not require parsing", () => {
    const previousNamedA = [prev("a.epub", HASH, "book-a")];
    const currentSameBytesNamedB = [curr("b.epub", HASH)];

    expect(classifyChanges(previousNamedA, currentSameBytesNamedB).renamed).toEqual([
      expect.objectContaining({ previousPath: "a.epub", currentPath: "b.epub", bookKey: "book-a", parseRequired: false }),
    ]);
  });

  it("never guesses a pairing when the same hash appears more than once on either side", () => {
    const previous = [prev("a.epub", HASH, "book-a")];
    const currentWithTwoCopiesOfSameHash = [curr("b.epub", HASH), curr("c.epub", HASH)];

    expect(classifyChanges(previous, currentWithTwoCopiesOfSameHash)).toMatchObject({
      renamed: [],
      added: expect.any(Array),
      removed: expect.any(Array),
      ambiguousRenameHashes: [HASH],
    });
  });

  it("puts every ambiguous-hash file into added/removed, never silently drops one", () => {
    const previous = [prev("a.epub", HASH, "book-a")];
    const current = [curr("b.epub", HASH), curr("c.epub", HASH)];

    const result = classifyChanges(previous, current);

    expect(result.removed.map((entry) => entry.path)).toEqual(["a.epub"]);
    expect(result.added.map((entry) => entry.path).sort()).toEqual(["b.epub", "c.epub"]);
  });

  it("flags ambiguity symmetrically when the previous side has the duplicate instead of current", () => {
    const previous = [prev("a.epub", HASH, "book-a"), prev("b.epub", HASH, "book-b")];
    const current = [curr("c.epub", HASH)];

    const result = classifyChanges(previous, current);

    expect(result.renamed).toEqual([]);
    expect(result.ambiguousRenameHashes).toEqual([HASH]);
    expect(result.removed.map((entry) => entry.path).sort()).toEqual(["a.epub", "b.epub"]);
    expect(result.added.map((entry) => entry.path)).toEqual(["c.epub"]);
  });

  it("does not flag a duplicate hash as ambiguous when there is no counterpart on the other side at all", () => {
    // Two brand-new files that happen to share content — nothing to rename FROM, so this is just
    // two ordinary `added` entries, not a rename ambiguity.
    const previous: PreviousSourceFile[] = [];
    const current = [curr("b.epub", HASH), curr("c.epub", HASH)];

    const result = classifyChanges(previous, current);

    expect(result.ambiguousRenameHashes).toEqual([]);
    expect(result.added).toHaveLength(2);
  });

  it("repeated runs over the same input produce a deep-equal change-set", () => {
    const previous = [prev("a.epub", HASH, "book-a"), prev("z.epub", OTHER_HASH, "book-z")];
    const current = [curr("b.epub", HASH), curr("z.epub", OTHER_HASH)];
    expect(classifyChanges(previous, current)).toEqual(classifyChanges(previous, current));
  });
});

describe("classifyChanges — explicit rebuild", () => {
  it("promotes only the requested, otherwise-unchanged bookKey to rebuild-required", () => {
    const previous = [prev("a.epub", HASH, "book-a"), prev("b.epub", OTHER_HASH, "book-b")];
    const current = [curr("a.epub", HASH), curr("b.epub", OTHER_HASH)];

    const result = classifyChanges(previous, current, { explicitRebuildBookKeys: ["book-a"] });

    expect(result.unchanged).toEqual([{ kind: "unchanged", path: "b.epub", sha256: OTHER_HASH, bookKey: "book-b", parseRequired: false }]);
    expect(result.rebuildRequired).toEqual([
      {
        kind: "rebuild-required",
        previousPath: "a.epub",
        currentPath: "a.epub",
        sha256: HASH,
        bookKey: "book-a",
        reason: "explicit_rebuild",
        parseRequired: true,
      },
    ]);
  });

  it("does not fabricate a source hash change for an explicit rebuild", () => {
    const previous = [prev("a.epub", HASH, "book-a")];
    const current = [curr("a.epub", HASH)];
    const result = classifyChanges(previous, current, { explicitRebuildBookKeys: ["book-a"] });
    expect(result.rebuildRequired[0]!.sha256).toBe(HASH);
  });

  it("throws when the requested bookKey corresponds to a removed source, not an unchanged one", () => {
    const previous = [prev("a.epub", HASH, "book-a")];
    const current: CurrentSourceFile[] = [];
    expect(() => classifyChanges(previous, current, { explicitRebuildBookKeys: ["book-a"] })).toThrow(
      /removed/,
    );
  });

  it("throws when the requested bookKey does not correspond to any unchanged source at all", () => {
    const previous = [prev("a.epub", HASH, "book-a")];
    const current = [curr("a.epub", HASH)];
    expect(() => classifyChanges(previous, current, { explicitRebuildBookKeys: ["book-unknown"] })).toThrow(
      ChangeSetError,
    );
  });

  it("throws for a bookKey that is renamed rather than unchanged — explicit_rebuild never touches renamed", () => {
    const previous = [prev("a.epub", HASH, "book-a")];
    const current = [curr("b.epub", HASH)];
    expect(() => classifyChanges(previous, current, { explicitRebuildBookKeys: ["book-a"] })).toThrow();
  });
});

describe("classifyChanges — toolchain drift", () => {
  it("promotes every unchanged entry to rebuild-required with reason descriptor_drift", () => {
    const previous = [prev("a.epub", HASH, "book-a")];
    const current = [curr("a.epub", HASH)];

    const result = classifyChanges(previous, current, { toolchainDrift: true });

    expect(result.unchanged).toEqual([]);
    expect(result.rebuildRequired).toEqual([
      {
        kind: "rebuild-required",
        previousPath: "a.epub",
        currentPath: "a.epub",
        sha256: HASH,
        bookKey: "book-a",
        reason: "descriptor_drift",
        parseRequired: true,
      },
    ]);
  });

  it("does not misreport a real content change as descriptor_drift — modified stays modified", () => {
    const previous = [prev("a.epub", HASH, "book-a")];
    const current = [curr("a.epub", OTHER_HASH)];

    const result = classifyChanges(previous, current, { toolchainDrift: true });

    expect(result.modified).toEqual([
      { kind: "modified", path: "a.epub", previousSha256: HASH, currentSha256: OTHER_HASH, bookKey: "book-a", parseRequired: true },
    ]);
    expect(result.rebuildRequired).toEqual([]);
  });

  it("also promotes a renamed (hash-unchanged) entry to rebuild-required, keeping its new path", () => {
    const previous = [prev("a.epub", HASH, "book-a")];
    const current = [curr("b.epub", HASH)];

    const result = classifyChanges(previous, current, { toolchainDrift: true });

    expect(result.renamed).toEqual([]);
    expect(result.rebuildRequired).toEqual([
      {
        kind: "rebuild-required",
        previousPath: "a.epub",
        currentPath: "b.epub",
        sha256: HASH,
        bookKey: "book-a",
        reason: "descriptor_drift",
        parseRequired: true,
      },
    ]);
  });
});

describe("classifyChanges — per-book descriptor drift", () => {
  it("promotes only the matching bookKey's unchanged entry, leaving other books unchanged", () => {
    const previous = [prev("a.epub", HASH, "book-a"), prev("b.pdf", OTHER_HASH, "book-b")];
    const current = [curr("a.epub", HASH), curr("b.pdf", OTHER_HASH)];

    const result = classifyChanges(previous, current, { descriptorDriftBookKeys: ["book-b"] });

    expect(result.unchanged.map((entry) => entry.bookKey)).toEqual(["book-a"]);
    expect(result.rebuildRequired).toEqual([
      {
        kind: "rebuild-required",
        previousPath: "b.pdf",
        currentPath: "b.pdf",
        sha256: OTHER_HASH,
        bookKey: "book-b",
        reason: "descriptor_drift",
        parseRequired: true,
      },
    ]);
  });

  it("also promotes a renamed (hash-unchanged) entry for a drifted bookKey", () => {
    const previous = [prev("a.pdf", HASH, "book-a")];
    const current = [curr("renamed.pdf", HASH)];

    const result = classifyChanges(previous, current, { descriptorDriftBookKeys: ["book-a"] });

    expect(result.renamed).toEqual([]);
    expect(result.rebuildRequired).toEqual([
      {
        kind: "rebuild-required",
        previousPath: "a.pdf",
        currentPath: "renamed.pdf",
        sha256: HASH,
        bookKey: "book-a",
        reason: "descriptor_drift",
        parseRequired: true,
      },
    ]);
  });

  it("does not affect a modified or removed bookKey — those already carry their own classification", () => {
    const previous = [prev("a.epub", HASH, "book-a"), prev("b.pdf", OTHER_HASH, "book-b")];
    const current = [curr("a.epub", THIRD_HASH)];

    const result = classifyChanges(previous, current, { descriptorDriftBookKeys: ["book-a", "book-b"] });

    expect(result.modified).toEqual([
      { kind: "modified", path: "a.epub", previousSha256: HASH, currentSha256: THIRD_HASH, bookKey: "book-a", parseRequired: true },
    ]);
    expect(result.removed).toEqual([{ kind: "removed", path: "b.pdf", sha256: OTHER_HASH, bookKey: "book-b" }]);
    expect(result.rebuildRequired).toEqual([]);
  });

  it("is a no-op when empty or omitted — same result as not passing the option at all", () => {
    const previous = [prev("a.epub", HASH, "book-a")];
    const current = [curr("a.epub", HASH)];

    const withoutOption = classifyChanges(previous, current);
    const withEmptyArray = classifyChanges(previous, current, { descriptorDriftBookKeys: [] });

    expect(withEmptyArray).toEqual(withoutOption);
    expect(withoutOption.unchanged).toHaveLength(1);
  });

  it("combined with toolchainDrift, still promotes everything (collection-wide sweep already covers it)", () => {
    const previous = [prev("a.epub", HASH, "book-a"), prev("b.pdf", OTHER_HASH, "book-b")];
    const current = [curr("a.epub", HASH), curr("b.pdf", OTHER_HASH)];

    const result = classifyChanges(previous, current, { toolchainDrift: true, descriptorDriftBookKeys: ["book-b"] });

    expect(result.unchanged).toEqual([]);
    expect(result.rebuildRequired.map((entry) => entry.bookKey).sort()).toEqual(["book-a", "book-b"]);
  });
});

describe("classifyChanges — input validation", () => {
  it("rejects a previous file with no bookKey", () => {
    expect(() => classifyChanges([{ relativePath: "a.epub", sha256: HASH, bookKey: "" }], [])).toThrow(
      ChangeSetError,
    );
  });

  it("rejects duplicate relativePath within either list", () => {
    expect(() =>
      classifyChanges([prev("a.epub", HASH, "book-a"), prev("a.epub", OTHER_HASH, "book-b")], []),
    ).toThrow(ChangeSetError);
    expect(() => classifyChanges([], [curr("a.epub", HASH), curr("a.epub", OTHER_HASH)])).toThrow(
      ChangeSetError,
    );
  });
});

describe("computeAffectedBookKeys", () => {
  it("collects modified, rebuild-required, and removed bookKeys, sorted and deduplicated", () => {
    const previous = [
      prev("mod.epub", HASH, "book-mod"),
      prev("gone.epub", OTHER_HASH, "book-gone"),
      prev("rebuild.epub", THIRD_HASH, "book-rebuild"),
    ];
    const current = [curr("mod.epub", FOURTH_HASH), curr("rebuild.epub", THIRD_HASH)];
    const changeSet = classifyChanges(previous, current, { explicitRebuildBookKeys: ["book-rebuild"] });

    expect(computeAffectedBookKeys(changeSet)).toEqual(["book-gone", "book-mod", "book-rebuild"]);
  });

  it("never includes unchanged or renamed bookKeys — nothing about their content changed", () => {
    const previous = [prev("a.epub", HASH, "book-a"), prev("stays.epub", OTHER_HASH, "book-stays")];
    const current = [curr("b.epub", HASH), curr("stays.epub", OTHER_HASH)];
    const changeSet = classifyChanges(previous, current);

    expect(changeSet.renamed).toHaveLength(1);
    expect(changeSet.unchanged).toHaveLength(1);
    expect(computeAffectedBookKeys(changeSet)).toEqual([]);
  });

  it("merges in additionally-supplied bookKeys (e.g. just-resolved added entries) and still dedupes", () => {
    const previous = [prev("mod.epub", HASH, "book-mod")];
    const current = [curr("mod.epub", OTHER_HASH)];
    const changeSet = classifyChanges(previous, current);

    expect(computeAffectedBookKeys(changeSet, ["book-new", "book-mod"])).toEqual(["book-mod", "book-new"]);
  });

  it("returns empty for a pure rename — the update has no semantic impact at all", () => {
    const previous = [prev("a.epub", HASH, "book-a")];
    const current = [curr("b.epub", HASH)];
    const changeSet = classifyChanges(previous, current);

    expect(computeAffectedBookKeys(changeSet)).toEqual([]);
  });
});

describe("normalizeRebuildBookKeys", () => {
  it("dedupes and sorts by code point", () => {
    expect(normalizeRebuildBookKeys(["harvard", "advantage", "harvard"], ["advantage", "harvard"])).toEqual([
      "advantage",
      "harvard",
    ]);
  });

  it("rejects a key that does not belong to the target Collection", () => {
    expect(() => normalizeRebuildBookKeys(["unknown"], ["advantage"])).toThrow(ChangeSetError);
  });
});
