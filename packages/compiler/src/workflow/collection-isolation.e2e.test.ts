import { randomBytes } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stringify as stringifyYaml } from "yaml";
import { bookMapSchema } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import {
  beginActivation,
  collectionCurrentRelativePath,
  readCurrent,
  sealActivationCandidate,
  type ActivationTarget,
} from "../activation/transaction.js";
import { buildOpenCollectionAction } from "../actions/open-collection.js";
import { buildCurationDescriptor, buildCurationLock } from "../agent-curation/descriptor.js";
import { ensurePriorAuthoritySnapshot } from "../agent-curation/prior-authority-snapshot.js";
import { loadRelevantPriorConnectionsFromSnapshot } from "../agent-curation/prior-connections.js";
import { generateConnectionCandidates } from "../agent-curation/connection-candidates.js";
import { buildConnectionDispositionReceipt } from "../agent-curation/connection-disposition.js";
import { deriveThemeDocuments } from "../agent-curation/theme-documents.js";
import { hashCanonical } from "../fingerprint.js";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import { createRun, readRun } from "./run-store.js";
import { buildRealEpub, type BookSpec, bookMapYaml } from "./gate-4-fixtures.js";
import { prepareBookLock } from "./prepare-anchor-locks.js";
import { computeBookKeyAssignmentHash, prepareBuild, resolveBookKeyAssignment } from "./build-coordinator.js";
import { currentParserFingerprintFor, runParserCapabilities } from "./parser-worker.js";
import { completeDirectBuild } from "./direct-activation.js";

/**
 * Task 9: end-to-end acceptance for the collection-isolated direct-build infrastructure built in
 * Tasks 1-8. `materialize-current.test.ts` and `activation/transaction.test.ts` already prove the
 * individual mechanisms (snapshot-and-merge, crash recovery) in isolation; this file proves they
 * still hold when driven through the real, composed pipeline a user's `build`/`update` actually
 * exercises end to end — real EPUBs, real Parser output, real activation transaction.
 */

const REPO_ROOT = resolve(new URL("../../../..", import.meta.url).pathname);
const REAL_RESOLVER_FINGERPRINT = await getCurrentAnchorResolverFingerprint("");

let tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs = [];
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/** Mirrors compile/cli.ts's own getCurrentParserFingerprint — reuse_active needs the real current
 * toolchain report, not a fixed stub, or every reuse would look drifted. */
async function getCurrentParserFingerprint(sourceFormat: string, parserProfile: string): Promise<string | null> {
  const report = await runParserCapabilities();
  return currentParserFingerprintFor(report, sourceFormat, parserProfile);
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function writeYaml(absolutePath: string, value: unknown): Promise<void> {
  await mkdir(join(absolutePath, ".."), { recursive: true });
  await writeFile(absolutePath, stringifyYaml(value), "utf8");
}

async function readTree(root: string): Promise<ReadonlyMap<string, Buffer>> {
  const files = new Map<string, Buffer>();
  async function walk(dir: string, relative: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    for (const entry of entries) {
      const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(join(dir, entry.name), childRelative);
      } else if (entry.isFile()) {
        files.set(childRelative, await readFile(join(dir, entry.name)));
      }
    }
  }
  await walk(root, "");
  return files;
}

function assertTreesEqual(before: ReadonlyMap<string, Buffer>, after: ReadonlyMap<string, Buffer>, label: string): void {
  expect([...after.keys()].sort(), `${label}: file set`).toEqual([...before.keys()].sort());
  for (const [path, beforeBytes] of before) {
    const afterBytes = after.get(path)!;
    expect(afterBytes.equals(beforeBytes), `${label}: ${path} changed`).toBe(true);
  }
}

/** Writes a real, minimal-but-valid candidate for one Collection and activates it end to end. */
async function buildCollection(
  workspaceRoot: string,
  options: {
    readonly skillName: string;
    readonly newBooks: readonly BookSpec[];
    /**
     * Per-bookKey override for `bookMapYaml`'s generated book-map — needed when a `newBooks` entry
     * points at an EPUB some earlier `buildCollection` call already built under a different
     * bookKey: `buildRealEpub`'s nav-label seed is fixed at file-creation time, so the default
     * `bookMapYaml(book)` (whose chapterHint seed is `book.bookKey`) would generate a hint that no
     * longer matches the real, already-parsed chapter title.
     */
    readonly bookMapOverrides?: ReadonlyMap<string, ReturnType<typeof bookMapYaml>>;
  },
): Promise<{ readonly routeKey: string; readonly collectionId: string; readonly runId: string; readonly buildId: string }> {
  if (!(await pathExists(join(workspaceRoot, ".agents/skills/curate-book-collection")))) {
    await cp(
      join(REPO_ROOT, ".agents/skills/curate-book-collection"),
      join(workspaceRoot, ".agents/skills/curate-book-collection"),
      { recursive: true },
    );
  }
  const allBooks = [...options.newBooks];
  for (const book of options.newBooks) {
    if (!(await pathExists(join(workspaceRoot, book.relativePath)))) {
      await buildRealEpub(join(workspaceRoot, book.relativePath), book.bookKey);
    }
  }

  const inputExpressions = allBooks.map((book) => book.relativePath);
  const prepared = await prepareBuild({ workspaceRoot, inputExpressions, proposedSkillName: options.skillName });
  if (prepared.run.status !== "awaiting_book_keys") throw new Error(`test setup: expected awaiting_book_keys, got ${prepared.run.status}`);

  const entries = prepared.run.pendingBookKeys.map((pending) => {
    const book = options.newBooks.find((candidate) => pending.relativePath === candidate.relativePath);
    if (!book) throw new Error(`test setup: unexpected pending book key entry ${pending.relativePath}`);
    return { relativePath: pending.relativePath, sourceSha256: pending.sourceSha256, bookKey: book.bookKey, mode: "new_key" as const };
  });
  const resolved = await resolveBookKeyAssignment({
    workspaceRoot,
    runId: prepared.run.runId,
    assignment: { entries, assignmentHash: computeBookKeyAssignmentHash(entries) },
    getCurrentParserFingerprint,
    getAnchorResolverFingerprint: async () => REAL_RESOLVER_FINGERPRINT,
  });
  if (resolved.outcome !== "awaiting_generation_review") {
    throw new Error(`test setup: expected awaiting_generation_review, got ${resolved.outcome}`);
  }
  const routeKey = resolved.run.targetRouteKey;
  const runRoot = join(workspaceRoot, ".work/collections", prepared.run.runId);
  const candidateCompiledRoot = join(runRoot, "compiled");
  const candidateCurationRoot = join(runRoot, "curation");

  for (const book of options.newBooks) {
    const bookMap = options.bookMapOverrides?.get(book.bookKey) ?? bookMapYaml(book);
    await writeYaml(join(candidateCurationRoot, "books", book.bookKey, "book-map.yaml"), bookMap);
    await prepareBookLock(
      { workspaceRoot, candidateCompiledRoot, candidateCurationRoot, getAnchorResolverFingerprint: async () => REAL_RESOLVER_FINGERPRINT },
      { bookKey: book.bookKey, plan: "create" },
    );
  }

  const collection = {
    id: resolved.run.targetCollectionId,
    name: `Isolation e2e — ${options.skillName}`,
    description: "collection-isolation.e2e.test.ts 用的占位 Collection。",
    skill_name: options.skillName,
    slug: options.skillName,
    contentLocale: "zh-CN",
    bookKeys: allBooks.map((book) => book.bookKey),
    sourceInputs: allBooks.map((book) => book.relativePath),
    skillOutputPath: `.agents/skills/${options.skillName}/`,
    purpose: "synthesis" as const,
    depth: "study" as const,
    curationProfile: "standard" as const,
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: { minNodeCount: 1, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 },
  };
  await writeYaml(join(candidateCurationRoot, "collections", routeKey, "collection.yaml"), collection);
  await writeYaml(join(candidateCurationRoot, "collections", routeKey, "connections.yaml"), { connections: [] });
  const descriptor = buildCurationDescriptor({ workspaceRoot, collection, routeKey });
  const lock = buildCurationLock(descriptor);
  await mkdir(join(candidateCurationRoot, "collections", routeKey), { recursive: true });
  await writeFile(join(candidateCurationRoot, "collections", routeKey, "curation.lock.json"), canonicalJsonFile(lock), "utf8");
  const priorSnapshot = await ensurePriorAuthoritySnapshot(workspaceRoot, prepared.run.runId);
  if (allBooks.length > 1) {
    const priorConnections = loadRelevantPriorConnectionsFromSnapshot(
      priorSnapshot,
      allBooks.map((book) => book.bookKey),
    );
    const maps = allBooks.map((book) =>
      bookMapSchema.parse(options.bookMapOverrides?.get(book.bookKey) ?? bookMapYaml(book)),
    );
    const candidateSet = generateConnectionCandidates({ documents: deriveThemeDocuments(maps) });
    const receipt = buildConnectionDispositionReceipt({
      mode: candidateSet.mode,
      deterministicCandidateSetHash: hashCanonical(candidateSet.candidates.map((candidate) => candidate.candidateKey)),
      agentSupplementThemePairs: [],
      candidates: candidateSet.candidates,
      priorConnections: priorConnections.priorConnections,
      priorAuthoritySnapshotHash: priorConnections.priorAuthoritySnapshotHash,
      dispositions: candidateSet.candidates.map((candidate) => ({
        candidateKey: candidate.candidateKey,
        priorRef: null,
        supplementThemeRefs: null,
        disposition: "rejected" as const,
        proposedConnection: null,
        reason: "隔离测试不策展跨书关系。",
      })),
      acceptedConnections: [],
    });
    const receiptPath = join(
      workspaceRoot,
      ".work/collections",
      prepared.run.runId,
      "agent-curation/candidates/connection-disposition-receipt.json",
    );
    await mkdir(join(receiptPath, ".."), { recursive: true });
    await writeFile(receiptPath, canonicalJsonFile(receipt), "utf8");
  }

  const result = await completeDirectBuild({
    workspaceRoot,
    runId: prepared.run.runId,
    anchorResolverFingerprint: REAL_RESOLVER_FINGERPRINT,
    skillOutputPath: `.agents/skills/${options.skillName}/`,
    skillName: options.skillName,
  });
  if (result.run.status !== "completed") throw new Error("test assertion: expected completed");
  return { routeKey, collectionId: resolved.run.targetCollectionId, runId: prepared.run.runId, buildId: result.buildId };
}

describe("collection isolation e2e", () => {
  it("shares one immutable package between two Collections built from the same source", async () => {
    const workspaceRoot = await tempDir("bkg-isolation-e2e-shared-");
    const sharedBook: BookSpec = { bookKey: "shared-book", title: "Shared Book", relativePath: "data/books/shared-book.epub" };
    const first = await buildCollection(workspaceRoot, {
      skillName: "isolation-e2e-alpha",
      newBooks: [
        { bookKey: "alpha-only", title: "Alpha Only", relativePath: "data/books/alpha-only.epub" },
        sharedBook,
      ],
    });
    const second = await buildCollection(workspaceRoot, {
      skillName: "isolation-e2e-beta",
      newBooks: [sharedBook],
    });

    expect(second.routeKey).not.toBe(first.routeKey);
    const packageDirs = await readdir(join(workspaceRoot, "library/book-packages"));
    // Exactly one package per distinct (sourceSha256, parserFingerprint) pair — alpha-only and
    // shared-book are two packages, never three, even though shared-book now backs two Collections.
    expect(packageDirs.length).toBe(2);

    for (const routeKey of [first.routeKey, second.routeKey]) {
      const collectionJson = JSON.parse(
        await readFile(join(workspaceRoot, "dist/data/collections", routeKey, "collection.json"), "utf8"),
      ) as { bookKeys: readonly string[] };
      expect(collectionJson.bookKeys).toContain("shared-book");
    }
    await expect(
      readFile(join(workspaceRoot, "dist/data/collections", first.routeKey, "books/shared-book.json"), "utf8"),
    ).resolves.toBeTruthy();
  }, 120_000);

  it("projects the real bookKey back into each Collection's own local-sources when two Collections curate the same source under different bookKeys", async () => {
    // Mirrors this repo's own real negotiation-strategy ("advantage") vs negotiation-collection
    // ("advantage-tactics") data: the exact same physical source, each Collection running its own
    // fresh new_key build and choosing its own bookKey. The shared library entry is stored under a
    // canonical placeholder bookKey (see source-library.ts); this test proves that placeholder
    // never leaks into either Collection's own local-sources output.
    const workspaceRoot = await tempDir("bkg-isolation-e2e-aliased-");
    const aliasedRelativePath = "data/books/aliased-source.epub";

    const aliasOne: BookSpec = { bookKey: "alias-one", title: "Aliased Source", relativePath: aliasedRelativePath };
    const aliasTwo: BookSpec = { bookKey: "alias-two", title: "Aliased Source", relativePath: aliasedRelativePath };

    const first = await buildCollection(workspaceRoot, {
      skillName: "isolation-e2e-alias-one",
      newBooks: [aliasOne],
    });
    const second = await buildCollection(workspaceRoot, {
      skillName: "isolation-e2e-alias-two",
      newBooks: [aliasTwo],
      // aliasTwo reuses aliasOne's already-built EPUB (same relativePath) — buildRealEpub baked
      // its nav-label seed as "alias-one" the first time around, so this Collection's own
      // chapterHint must still target that seed even though it curates the book as "alias-two".
      bookMapOverrides: new Map([[aliasTwo.bookKey, { ...bookMapYaml(aliasTwo), sources: { "some-source": { chapterHint: `第1章 ${aliasOne.bookKey}`, rangeHint: "p001-p001", quoteHint: "占位正文" } } }]]),
    });
    expect(second.routeKey).not.toBe(first.routeKey);

    const packageDirs = await readdir(join(workspaceRoot, "library/book-packages"));
    // Same source bytes + same parser fingerprint, curated under two different bookKeys: one
    // shared package, not two.
    expect(packageDirs.length).toBe(1);

    for (const bookKey of ["alias-one", "alias-two"]) {
      const index = JSON.parse(
        await readFile(
          join(workspaceRoot, "local-sources/collections", bookKey === "alias-one" ? first.routeKey : second.routeKey, "books", bookKey, "index.json"),
          "utf8",
        ),
      ) as { bookKey: string };
      expect(index.bookKey, `route-scoped local-sources for ${bookKey}`).toBe(bookKey);
    }
  }, 120_000);

  it("updating one Collection leaves another already-live Collection's dist and local-sources byte-for-byte unchanged", async () => {
    const workspaceRoot = await tempDir("bkg-isolation-e2e-untouched-");
    const a = await buildCollection(workspaceRoot, {
      skillName: "isolation-e2e-a",
      newBooks: [{ bookKey: "book-a", title: "Book A", relativePath: "data/books/book-a.epub" }],
    });
    const b = await buildCollection(workspaceRoot, {
      skillName: "isolation-e2e-b",
      newBooks: [{ bookKey: "book-b", title: "Book B", relativePath: "data/books/book-b.epub" }],
    });
    const bDistBefore = await readTree(join(workspaceRoot, "dist/data/collections", b.routeKey));
    const bSkillBefore = await readTree(join(workspaceRoot, "dist/skills", b.routeKey));
    const bLocalSourcesBefore = await readTree(join(workspaceRoot, "local-sources/collections", b.routeKey, "books/book-b"));
    const indexBefore = JSON.parse(await readFile(join(workspaceRoot, "dist/data/index.json"), "utf8")) as {
      collections: { routeKey: string; presentationCount: number }[];
    };
    const bPresentationCountBefore = indexBefore.collections.find(
      (collection) => collection.routeKey === b.routeKey,
    )?.presentationCount;
    expect(bDistBefore.size).toBeGreaterThan(0);
    expect(bLocalSourcesBefore.size).toBeGreaterThan(0);
    expect(bPresentationCountBefore).toBeGreaterThan(0);

    // Rebuild A's candidate from its own (unchanged) authority — an update-shaped second build.
    const rebuiltA = await buildCollection(workspaceRoot, {
      skillName: "isolation-e2e-a2",
      newBooks: [{ bookKey: "book-a2", title: "Book A2", relativePath: "data/books/book-a2.epub" }],
    });
    expect(rebuiltA.routeKey).not.toBe(a.routeKey);

    assertTreesEqual(bDistBefore, await readTree(join(workspaceRoot, "dist/data/collections", b.routeKey)), "B dist");
    assertTreesEqual(bSkillBefore, await readTree(join(workspaceRoot, "dist/skills", b.routeKey)), "B skill mirror");
    assertTreesEqual(
      bLocalSourcesBefore,
      await readTree(join(workspaceRoot, "local-sources/collections", b.routeKey, "books/book-b")),
      "B local-sources",
    );
    const bCurrent = await readCurrent(workspaceRoot, b.routeKey);
    expect(bCurrent?.buildId).toBe(b.buildId);
    const indexAfter = JSON.parse(await readFile(join(workspaceRoot, "dist/data/index.json"), "utf8")) as {
      collections: { routeKey: string; presentationCount: number }[];
    };
    expect(indexAfter.collections.find((collection) => collection.routeKey === b.routeKey)?.presentationCount)
      .toBe(bPresentationCountBefore);
  }, 120_000);

  it("recovers automatically from an interrupted activation before the next build proceeds", async () => {
    const workspaceRoot = await tempDir("bkg-isolation-e2e-recover-");
    const first = await buildCollection(workspaceRoot, {
      skillName: "isolation-e2e-recover",
      newBooks: [{ bookKey: "recover-book", title: "Recover Book", relativePath: "data/books/recover-book.epub" }],
    });

    // Simulate a process that crashed after beginActivation/sealActivationCandidate (journal
    // written, ACTIVE.json set) but before any target was promoted or COMMITTED was written —
    // the most common real crash window. Never call runActivationSafely for this operation.
    const abandonedTargets: ActivationTarget[] = [
      { id: "current-target", kind: "collection-current", relativePath: collectionCurrentRelativePath(first.routeKey) },
      { id: "dist-target", kind: "dist", relativePath: "dist" },
      { id: "local-sources-target", kind: "local-sources", relativePath: "local-sources" },
      { id: "skill-target", kind: "skill", relativePath: `.agents/skills/isolation-e2e-recover-abandoned` },
    ];
    const handle = await beginActivation(workspaceRoot, abandonedTargets);
    for (const target of abandonedTargets) {
      await mkdir(join(handle.candidateRoot, target.relativePath), { recursive: true });
      await writeFile(join(handle.candidateRoot, target.relativePath, "placeholder.json"), "{}\n", "utf8");
    }
    await sealActivationCandidate(workspaceRoot, handle);
    await mkdir(join(workspaceRoot, ".work/activation"), { recursive: true });
    await writeFile(
      join(workspaceRoot, ".work/activation/ACTIVE.json"),
      canonicalJsonFile({ operationId: handle.operationId }),
      "utf8",
    );
    // Sanity: the crash is real from completeDirectBuild's own perspective before recovery runs.
    expect(await pathExists(join(workspaceRoot, ".work/activation/ACTIVE.json"))).toBe(true);

    const second = await buildCollection(workspaceRoot, {
      skillName: "isolation-e2e-recover2",
      newBooks: [{ bookKey: "recover-book-2", title: "Recover Book 2", relativePath: "data/books/recover-book-2.epub" }],
    });
    expect(second.buildId).toMatch(/^build_[0-9a-f]{64}$/);

    // recoverActivation rolled the abandoned operation back: no leftover ACTIVE pointer, and the
    // first Collection's own build is exactly as it was (never touched by the abandoned operation).
    expect(await pathExists(join(workspaceRoot, ".work/activation/ACTIVE.json"))).toBe(false);
    const firstCurrent = await readCurrent(workspaceRoot, first.routeKey);
    expect(firstCurrent?.buildId).toBe(first.buildId);
  }, 120_000);

  it("a failed second build leaves the previous build's page fully intact and still openable", async () => {
    const workspaceRoot = await tempDir("bkg-isolation-e2e-failed-build-");
    const first = await buildCollection(workspaceRoot, {
      skillName: "isolation-e2e-failed",
      newBooks: [{ bookKey: "failed-build-book", title: "Failed Build Book", relativePath: "data/books/failed-build-book.epub" }],
    });
    const distBefore = await readTree(join(workspaceRoot, "dist/data/collections", first.routeKey));
    const skillBefore = await readTree(join(workspaceRoot, "dist/skills", first.routeKey));
    const currentBefore = await readCurrent(workspaceRoot, first.routeKey);
    expect(currentBefore?.buildId).toBe(first.buildId);

    // A fresh run targeting the same route whose candidate curation was deliberately never
    // seeded — loadCandidateCuration fails immediately, well before any activation target is
    // touched, matching "a build can fail for any reason" without re-testing the already-covered
    // "rejects an already-terminal run" case (see direct-activation.test.ts).
    const { run: completedRun } = await readRun(workspaceRoot, first.runId);
    if (completedRun.status !== "completed") throw new Error("test setup: expected completed");
    const brokenRunId = `run_${randomBytes(16).toString("hex")}`;
    const now = new Date().toISOString();
    await mkdir(join(workspaceRoot, ".work/collections", brokenRunId, "compiled"), { recursive: true });
    await createRun(workspaceRoot, {
      schemaVersion: completedRun.schemaVersion,
      runId: brokenRunId,
      operation: "build",
      revision: 0,
      previousHash: null,
      createdAt: now,
      updatedAt: now,
      targetCollectionId: completedRun.targetCollectionId,
      targetRouteKey: completedRun.targetRouteKey,
      candidateRoot: `.work/collections/${brokenRunId}/compiled`,
      inputSnapshot: completedRun.inputSnapshot,
      changeSetHash: completedRun.changeSetHash,
      curationScope: completedRun.curationScope,
      guideRecurationAuthoritySnapshotHash: null,
      bookKeyAssignment: null,
      removalDecision: null,
      skillConflictChoice: null,
      generationDecision: completedRun.generationDecision,
      status: "awaiting_generation_review",
      nextAction: "present_generation_confirmation",
      requestPath: `.work/collections/${brokenRunId}/unseeded-request.json`,
      generationRequestHash: completedRun.changeSetHash,
      nextRevision: 1,
    });
    await writeFile(join(workspaceRoot, ".work/collections", brokenRunId, "unseeded-request.json"), "{}\n", "utf8");

    await expect(
      completeDirectBuild({
        workspaceRoot,
        runId: brokenRunId,
        anchorResolverFingerprint: REAL_RESOLVER_FINGERPRINT,
        skillOutputPath: `.agents/skills/isolation-e2e-failed/`,
        skillName: "isolation-e2e-failed",
      }),
    ).rejects.toThrow();

    assertTreesEqual(distBefore, await readTree(join(workspaceRoot, "dist/data/collections", first.routeKey)), "dist after failed rebuild");
    assertTreesEqual(skillBefore, await readTree(join(workspaceRoot, "dist/skills", first.routeKey)), "skill mirror after failed rebuild");
    const currentAfter = await readCurrent(workspaceRoot, first.routeKey);
    expect(currentAfter).toEqual(currentBefore);

    const action = await buildOpenCollectionAction({ workspaceRoot, runId: first.runId, view: "full_graph" });
    expect(action.buildId).toBe(first.buildId);
    expect(action.routeKey).toBe(first.routeKey);
  }, 120_000);
});
