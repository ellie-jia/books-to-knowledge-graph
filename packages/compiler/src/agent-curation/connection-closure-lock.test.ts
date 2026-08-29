import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stringify as stringifyYaml } from "yaml";
import type { BookMap, Connection, ConnectionCandidate, ConnectionClosureLock, ConnectionDisposition, ConnectionDispositionReceipt } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { deriveThemeDocuments } from "./theme-documents.js";
import { generateConnectionCandidates } from "./connection-candidates.js";
import { buildConnectionDispositionReceipt } from "./connection-disposition.js";
import {
  assertConnectionClosureLockHash,
  buildConnectionClosureLock,
  computeConnectionClosureLockHash,
  readConnectionClosureLock,
  rebaseConnectionClosureLock,
  replayConnectionClosureLock,
  writeConnectionClosureLock,
} from "./connection-closure-lock.js";
import type { PriorConnection } from "./prior-connections.js";

const routeKey = "fixture-route--a00001";
const runId = "run_11111111111111111111111111111111";
const priorAuthoritySnapshotHash = `sha256:${"b".repeat(64)}`;

function bookMap(bookKey: "alpha" | "beta" | "gamma", options: { readonly bridgeText?: string } = {}): BookMap {
  const bridgeText = options.bridgeText ?? "shared rare bridge action feedback";
  return {
    book: bookKey,
    short_title: bookKey,
    focus_summary: `${bookKey} focus ${bridgeText}`,
    sources: {
      source: {
        chapterHint: "Chapter 1",
        rangeHint: "1-2",
        quoteHint: `${bookKey} quote hint`,
      },
    },
    themes: [{
      key: "practice",
      title: `${bookKey} practice`,
      summary: "这个主题展示持续观察如何转成行动反馈，便于跨书比较。它保留来源边界并支持稳定重放。",
      sourceRefs: ["source"],
      itemRefs: ["node"],
    }],
    items: [{
      key: "node",
      type: "method",
      title: `${bookKey} node`,
      summary: "用可观察证据推动下一步行动。",
      sourceRefs: ["source"],
      provenance: "author_explicit",
      titleSource: "curated_label",
      details: bridgeText,
    }],
    relations: [],
    retiredKeys: { items: [], relations: [], sources: [] },
  };
}

const acceptedConnection: Connection = {
  key: "alpha-beta",
  title: "共同实践",
  from: "alpha/node",
  to: "beta/node",
  type: "supports",
  explanation: "两端都把观察转化为可复用的行动反馈。",
  evidenceSourceRefs: ["alpha/source", "beta/source"],
};

const priorConnection: PriorConnection = {
  ref: { routeKey: "prior-route--a00001", connectionKey: "historical-alpha-beta", connectionHash: hashCanonical({ ...acceptedConnection, key: "historical-alpha-beta" }) },
  connection: { ...acceptedConnection, key: "historical-alpha-beta" },
};

function collection(bookKeys: readonly string[] = ["alpha", "beta"]) {
  return {
    id: "018f6d47-9c4a-7b2c-9f8e-123456789abc",
    name: "Fixture Collection",
    description: "Fixture collection for connection closure replay.",
    skill_name: "fixture-collection",
    slug: "fixture-collection",
    contentLocale: "zh-CN",
    bookKeys: [...bookKeys],
    sourceInputs: ["fixtures"],
    skillOutputPath: ".agents/skills/fixture-collection",
    purpose: "test replay",
    depth: "study",
    curationProfile: "standard",
    defaultCanvasPresetKey: "default",
    releasePolicy: {
      minNodeCount: 0,
      minCrossBookEdgeCount: 0,
      minChapterDigestCoverageRatio: 0,
    },
  } as const;
}

function buildCandidates(maps: readonly BookMap[]): readonly ConnectionCandidate[] {
  const candidateSet = generateConnectionCandidates({ documents: deriveThemeDocuments(maps), exhaustiveThemePairLimit: 0 });
  return candidateSet.candidates;
}

function candidatePairKey(candidate: ConnectionCandidate): string {
  return candidate.themeRefs.map((ref) => `${ref.bookKey}/${ref.themeKey}`).join("|");
}

function candidateForPair(candidates: readonly ConnectionCandidate[], pair: string): ConnectionCandidate {
  const candidate = candidates.find((entry) => candidatePairKey(entry) === pair);
  if (!candidate) throw new Error(`missing candidate pair fixture: ${pair}`);
  return candidate;
}

function rejectedDisposition(candidate: ConnectionCandidate): ConnectionDisposition {
  return {
    candidateKey: candidate.candidateKey,
    priorRef: null,
    supplementThemeRefs: null,
    disposition: "rejected",
    proposedConnection: null,
    reason: "Not accepted in this fixture.",
  };
}

function receiptFor(input: {
  readonly mode?: "exhaustive" | "retrieval";
  readonly candidates: readonly ConnectionCandidate[];
  readonly deterministicCandidateSetHash: string;
  readonly priorConnections?: readonly PriorConnection[];
  readonly dispositions: readonly ConnectionDisposition[];
  readonly acceptedConnections: readonly Connection[];
}): ConnectionDispositionReceipt {
  return buildConnectionDispositionReceipt({
    mode: input.mode ?? "retrieval",
    deterministicCandidateSetHash: input.deterministicCandidateSetHash,
    agentSupplementThemePairs: [],
    priorAuthoritySnapshotHash,
    candidates: input.candidates,
    priorConnections: input.priorConnections ?? [],
    dispositions: [...input.dispositions],
    acceptedConnections: input.acceptedConnections,
  });
}

function withHash(lock: ConnectionClosureLock): ConnectionClosureLock {
  return { ...lock, lockHash: computeConnectionClosureLockHash(lock) };
}

async function writeWorkspace(root: string, maps: readonly BookMap[], connections: readonly Connection[]): Promise<{ readonly bookMapSha256: Record<string, string>; readonly connectionsSha256: string }> {
  const bookMapSha256: Record<string, string> = {};
  for (const map of maps) {
    const relativeDir = join(root, "curation", "books", map.book);
    await mkdir(relativeDir, { recursive: true });
    const raw = stringifyYaml(map);
    await writeFile(join(relativeDir, "book-map.yaml"), raw, "utf8");
    bookMapSha256[map.book] = `sha256:${createHash("sha256").update(raw, "utf8").digest("hex")}`;
  }
  const collectionDir = join(root, "curation", "collections", routeKey);
  await mkdir(collectionDir, { recursive: true });
  await writeFile(join(collectionDir, "collection.yaml"), stringifyYaml(collection(maps.map((map) => map.book))), "utf8");
  const connectionsRaw = stringifyYaml({ connections });
  await writeFile(join(collectionDir, "connections.yaml"), connectionsRaw, "utf8");
  const connectionsSha256 = `sha256:${createHash("sha256").update(connectionsRaw, "utf8").digest("hex")}`;
  return { bookMapSha256, connectionsSha256 };
}

describe("connection closure authority lock", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-connection-closure-lock-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("builds, hashes, atomically publishes a missing lock, reads, and replays a healthy closure", async () => {
    const maps = [bookMap("alpha"), bookMap("beta")];
    const candidates = buildCandidates(maps);
    const deterministicCandidateSetHash = hashCanonical(candidates.map((candidate) => candidate.candidateKey));
    const disposition: ConnectionDisposition = {
      candidateKey: candidates[0]!.candidateKey,
      priorRef: null,
      supplementThemeRefs: null,
      disposition: "accepted",
      proposedConnection: acceptedConnection,
      reason: "Agent reason stays in the run-private receipt only.",
    };
    const rejectedPrior: ConnectionDisposition = {
      candidateKey: null,
      priorRef: { routeKey: priorConnection.ref.routeKey, connectionKey: priorConnection.ref.connectionKey },
      supplementThemeRefs: null,
      disposition: "rejected",
      proposedConnection: null,
      reason: "Historical edge is superseded.",
    };
    const hashes = await writeWorkspace(root, maps, [acceptedConnection]);
    const receipt = receiptFor({
      candidates,
      deterministicCandidateSetHash,
      priorConnections: [priorConnection],
      dispositions: [disposition, rejectedPrior],
      acceptedConnections: [acceptedConnection],
    });
    const lock = buildConnectionClosureLock({
      routeKey,
      collectionBookKeys: ["alpha", "beta"],
      bookMapSha256: hashes.bookMapSha256,
      connectionsSha256: hashes.connectionsSha256,
      sourceRunId: runId,
      receipt,
      candidates,
      priorConnections: [priorConnection],
      acceptedConnections: [acceptedConnection],
    });

    expect(assertConnectionClosureLockHash(lock)).toEqual(lock);
    expect(JSON.stringify(lock.dispositions)).not.toContain("Agent reason");
    await expect(replayConnectionClosureLock({ root, routeKey, lock })).resolves.toMatchObject({
      acceptedConnections: [acceptedConnection],
    });
    const renamedRouteKey = "renamed-route--a00001";
    await rename(join(root, "curation", "collections", routeKey), join(root, "curation", "collections", renamedRouteKey));
    const rebased = rebaseConnectionClosureLock(lock, routeKey, renamedRouteKey);
    expect(rebased.routeKey).toBe(renamedRouteKey);
    expect(rebased.lockHash).not.toBe(lock.lockHash);
    await expect(replayConnectionClosureLock({ root, routeKey: renamedRouteKey, lock: rebased })).resolves.toMatchObject({
      acceptedConnections: [acceptedConnection],
    });
    await rename(join(root, "curation", "collections", renamedRouteKey), join(root, "curation", "collections", routeKey));

    await writeConnectionClosureLock(root, routeKey, lock);
    const persisted = await readConnectionClosureLock(root, routeKey);
    expect(persisted).toEqual(lock);
    const lockPath = join(root, "curation", "collections", routeKey, "connection-closure.lock.json");
    expect(await readFile(lockPath, "utf8")).toBe(canonicalJsonFile(lock));
    expect((await readdir(dirname(lockPath))).filter((entry) => entry.startsWith(".connection-closure.lock.json.")).length).toBe(0);

    await rm(lockPath);
    const outsideLeaf = join(root, "outside-lock.json");
    await writeFile(outsideLeaf, "do-not-touch\n", "utf8");
    await symlink(outsideLeaf, lockPath);
    await expect(writeConnectionClosureLock(root, routeKey, lock)).rejects.toThrow(/symlink|symbolic|regular file/i);
    expect(await readFile(outsideLeaf, "utf8")).toBe("do-not-touch\n");
    await rm(lockPath);
    const routeDirectory = dirname(lockPath);
    const outsideDirectory = join(root, "outside-lock-parent");
    await mkdir(outsideDirectory);
    await rm(routeDirectory, { recursive: true });
    await symlink(outsideDirectory, routeDirectory);
    await expect(writeConnectionClosureLock(root, routeKey, lock)).rejects.toThrow(/symlink|symbolic|路径/i);
    expect(await readdir(outsideDirectory)).toEqual([]);
  });

  it("rejects a forged lock when maps and connections are mutated even if public hashes are recomputed", async () => {
    const maps = [bookMap("alpha"), bookMap("beta")];
    const candidates = buildCandidates(maps);
    const deterministicCandidateSetHash = hashCanonical(candidates.map((candidate) => candidate.candidateKey));
    const hashes = await writeWorkspace(root, maps, [acceptedConnection]);
    const originalDisposition: ConnectionDisposition = {
      candidateKey: candidates[0]!.candidateKey,
      priorRef: null,
      supplementThemeRefs: null,
      disposition: "accepted",
      proposedConnection: acceptedConnection,
      reason: "Original accepted relation.",
    };
    const original = buildConnectionClosureLock({
      routeKey,
      collectionBookKeys: ["alpha", "beta"],
      bookMapSha256: hashes.bookMapSha256,
      connectionsSha256: hashes.connectionsSha256,
      sourceRunId: runId,
      receipt: receiptFor({
        candidates,
        deterministicCandidateSetHash,
        dispositions: [originalDisposition],
        acceptedConnections: [acceptedConnection],
      }),
      candidates,
      priorConnections: [],
      acceptedConnections: [acceptedConnection],
    });

    const mutatedMaps = [bookMap("alpha", { bridgeText: "isolated alpha wording" }), bookMap("beta", { bridgeText: "isolated beta wording" })];
    const recomputedHashes = await writeWorkspace(root, mutatedMaps, []);
    const forged = withHash({
      ...original,
      bookMapSha256: recomputedHashes.bookMapSha256,
      connectionsSha256: recomputedHashes.connectionsSha256,
    });

    await expect(replayConnectionClosureLock({ root, routeKey, lock: forged })).rejects.toThrow(/candidate|closure|accepted|hash/i);
  });

  it("rejects a forged route-outside accepted connection even when public hashes and lockHash are recomputed", async () => {
    const maps = [bookMap("alpha"), bookMap("beta")];
    const candidates = buildCandidates(maps);
    const deterministicCandidateSetHash = hashCanonical(candidates.map((candidate) => candidate.candidateKey));
    const originalDisposition: ConnectionDisposition = {
      candidateKey: candidates[0]!.candidateKey,
      priorRef: null,
      supplementThemeRefs: null,
      disposition: "accepted",
      proposedConnection: acceptedConnection,
      reason: "Original accepted relation.",
    };
    const hashes = await writeWorkspace(root, maps, [acceptedConnection]);
    const original = buildConnectionClosureLock({
      routeKey,
      collectionBookKeys: ["alpha", "beta"],
      bookMapSha256: hashes.bookMapSha256,
      connectionsSha256: hashes.connectionsSha256,
      sourceRunId: runId,
      receipt: receiptFor({
        candidates,
        deterministicCandidateSetHash,
        dispositions: [originalDisposition],
        acceptedConnections: [acceptedConnection],
      }),
      candidates,
      priorConnections: [],
      acceptedConnections: [acceptedConnection],
    });

    const routeOutsideConnection: Connection = {
      ...acceptedConnection,
      to: "gamma/node",
      evidenceSourceRefs: ["alpha/source", "gamma/source"],
    };
    const forgedHashes = await writeWorkspace(root, maps, [routeOutsideConnection]);
    const forged = withHash({
      ...original,
      connectionsSha256: forgedHashes.connectionsSha256,
      acceptedConnections: [routeOutsideConnection],
      dispositions: original.dispositions.map((disposition) =>
        disposition.candidateKey === candidates[0]!.candidateKey
          ? { ...disposition, proposedConnection: routeOutsideConnection }
          : disposition,
      ),
    });

    await expect(replayConnectionClosureLock({ root, routeKey, lock: forged })).rejects.toThrow(/route 外|candidate theme pair|unknown/i);
  });

  it("rejects a forged route-in accepted connection bound to the wrong candidate pair after all public hashes are recomputed", async () => {
    const maps = [bookMap("alpha"), bookMap("beta"), bookMap("gamma")];
    const candidateSet = generateConnectionCandidates({ documents: deriveThemeDocuments(maps) });
    const candidates = candidateSet.candidates;
    const alphaBeta = candidateForPair(candidates, "alpha/practice|beta/practice");
    const deterministicCandidateSetHash = hashCanonical(candidates.map((candidate) => candidate.candidateKey));
    const originalDispositions: ConnectionDisposition[] = candidates.map((candidate) =>
      candidate.candidateKey === alphaBeta.candidateKey
        ? {
          candidateKey: candidate.candidateKey,
          priorRef: null,
          supplementThemeRefs: null,
          disposition: "accepted",
          proposedConnection: acceptedConnection,
          reason: "Original accepted relation.",
        }
        : rejectedDisposition(candidate),
    );
    const hashes = await writeWorkspace(root, maps, [acceptedConnection]);
    const original = buildConnectionClosureLock({
      routeKey,
      collectionBookKeys: ["alpha", "beta", "gamma"],
      bookMapSha256: hashes.bookMapSha256,
      connectionsSha256: hashes.connectionsSha256,
      sourceRunId: runId,
      receipt: receiptFor({
        mode: candidateSet.mode,
        candidates,
        deterministicCandidateSetHash,
        dispositions: originalDispositions,
        acceptedConnections: [acceptedConnection],
      }),
      candidates,
      priorConnections: [],
      acceptedConnections: [acceptedConnection],
    });

    const wrongPairConnection: Connection = {
      ...acceptedConnection,
      key: "alpha-gamma",
      to: "gamma/node",
      evidenceSourceRefs: ["alpha/source", "gamma/source"],
    };
    const forgedHashes = await writeWorkspace(root, maps, [wrongPairConnection]);
    const forged = withHash({
      ...original,
      connectionsSha256: forgedHashes.connectionsSha256,
      acceptedConnections: [wrongPairConnection],
      dispositions: original.dispositions.map((disposition) =>
        disposition.candidateKey === alphaBeta.candidateKey
          ? { ...disposition, proposedConnection: wrongPairConnection }
          : disposition,
      ),
    });

    await expect(replayConnectionClosureLock({ root, routeKey, lock: forged })).rejects.toThrow(/candidate theme pair|对应 candidate theme/i);
  });

  it("fails closed for oversized raw locks and reports missing locks clearly", async () => {
    await mkdir(join(root, "curation", "collections", routeKey), { recursive: true });
    await expect(readConnectionClosureLock(root, routeKey)).rejects.toThrow(/connection_closure_lock_missing/);
    await writeFile(
      join(root, "curation", "collections", routeKey, "connection-closure.lock.json"),
      `{ "padding": "${"x".repeat(16_777_217)}" }`,
      "utf8",
    );
    await expect(readConnectionClosureLock(root, routeKey)).rejects.toThrow(/exceeds|bytes/i);
  });
});
