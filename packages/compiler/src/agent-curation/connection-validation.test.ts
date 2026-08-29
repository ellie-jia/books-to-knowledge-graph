import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import {
  bookMapSchema,
  collectionCurationSchema,
  connectionsSchema,
  type BookMap,
  type CollectionCuration,
  type Connection,
  type ConnectionCandidate,
  type ConnectionClosureLock,
  type ConnectionDisposition,
  type ConnectionDispositionReceipt,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { generateConnectionCandidates } from "./connection-candidates.js";
import {
  buildConnectionClosureLock,
  writeConnectionClosureLock,
} from "./connection-closure-lock.js";
import { buildConnectionDispositionReceipt } from "./connection-disposition.js";
import {
  readCandidateBookMaps,
  readCandidateCollection,
} from "./candidate-validation.js";
import { validateStageCandidateConnections } from "./connection-validation.js";
import type { PriorAuthoritySnapshot } from "./prior-authority-snapshot.js";
import { loadRelevantPriorConnectionsFromSnapshot } from "./prior-connections.js";
import { deriveThemeDocuments } from "./theme-documents.js";

const routeKey = "fixture-route--a00001";
const runId = "run_11111111111111111111111111111111";
const priorAuthoritySnapshotHash = hashCanonical([]);
const emptyPrior = (bookKeys: readonly string[]) => ({
  collectionBookKeys: [...bookKeys],
  priorConnections: [],
  priorAuthoritySnapshotHash,
});

let root = "";

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

function sha256Bytes(bytes: Uint8Array): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

function sha256Utf8(raw: string): string {
  return `sha256:${createHash("sha256").update(raw, "utf8").digest("hex")}`;
}

async function sha256File(path: string): Promise<string> {
  return sha256Bytes(await readFile(path));
}

function collection(bookKeys: readonly string[]): CollectionCuration {
  return collectionCurationSchema.parse({
    id: "018f6d47-9c4a-7b2c-9f8e-123456789abc",
    name: "Fixture Collection",
    description: "Fixture collection for candidate connection validation.",
    skill_name: "fixture-collection",
    slug: "fixture-collection",
    contentLocale: "zh-CN",
    bookKeys: [...bookKeys],
    sourceInputs: ["fixtures"],
    skillOutputPath: ".agents/skills/fixture-collection",
    purpose: "test candidate connection validation",
    depth: "study",
    curationProfile: "standard",
    defaultCanvasPresetKey: "default",
    releasePolicy: {
      minNodeCount: 0,
      minCrossBookEdgeCount: 0,
      minChapterDigestCoverageRatio: 0,
    },
  });
}

function bookMap(bookKey: string, bridgeText = "shared rare bridge action feedback"): BookMap {
  return bookMapSchema.parse({
    book: bookKey,
    short_title: bookKey,
    focus_summary: `${bookKey} focus ${bridgeText}`,
    sources: {
      "core-source": {
        chapterHint: "Chapter 1",
        rangeHint: "1-2",
        quoteHint: `${bookKey} quote hint`,
      },
    },
    themes: [{
      key: "practice",
      title: `${bookKey} practice`,
      summary: "这个主题展示持续观察如何转成行动反馈，便于跨书比较。它保留来源边界并支持稳定重放。",
      sourceRefs: ["core-source"],
      itemRefs: ["core-method", "supporting-claim"],
    }],
    items: [{
      key: "core-method",
      type: "method",
      title: `${bookKey} method`,
      summary: "用证据推动持续行动。",
      sourceRefs: ["core-source"],
      provenance: "author_explicit",
      titleSource: "curated_label",
      details: bridgeText,
    }, {
      key: "supporting-claim",
      type: "claim",
      title: `${bookKey} claim`,
      summary: "行动反馈需要定期复盘。",
      sourceRefs: ["core-source"],
      provenance: "author_implied",
      titleSource: "curated_label",
    }],
    relations: [{
      key: "method-supports-claim",
      from: "core-method",
      to: "supporting-claim",
      type: "supports",
      explanation: "方法为复盘主张提供操作路径。",
      provenance: "agent_curated",
      evidenceSourceRefs: ["core-source"],
    }],
    retiredKeys: { items: [], relations: [], sources: [] },
  });
}

function acceptedConnection(): Connection {
  return connectionsSchema.parse({
    connections: [{
      key: "alpha-beta",
      title: "共同实践",
      from: "alpha/core-method",
      to: "beta/core-method",
      type: "supports",
      explanation: "两端都把观察转化为可复用的行动反馈。",
      evidenceSourceRefs: ["alpha/core-source", "beta/core-source"],
    }],
  }).connections[0]!;
}

function candidatePairKey(candidate: ConnectionCandidate): string {
  return candidate.themeRefs.map((ref) => `${ref.bookKey}/${ref.themeKey}`).join("|");
}

function acceptedDisposition(candidate: ConnectionCandidate, connection: Connection): ConnectionDisposition {
  return {
    candidateKey: candidate.candidateKey,
    priorRef: null,
    supplementThemeRefs: null,
    disposition: "accepted",
    proposedConnection: connection,
    reason: "Accepted by the test fixture.",
  };
}

function rejectedDisposition(candidate: ConnectionCandidate): ConnectionDisposition {
  return {
    candidateKey: candidate.candidateKey,
    priorRef: null,
    supplementThemeRefs: null,
    disposition: "rejected",
    proposedConnection: null,
    reason: "Not accepted by the test fixture.",
  };
}

function receiptFor(input: {
  readonly mode: "exhaustive" | "retrieval";
  readonly candidates: readonly ConnectionCandidate[];
  readonly deterministicCandidateSetHash: string;
  readonly dispositions: readonly ConnectionDisposition[];
  readonly acceptedConnections: readonly Connection[];
}): ConnectionDispositionReceipt {
  return buildConnectionDispositionReceipt({
    mode: input.mode,
    deterministicCandidateSetHash: input.deterministicCandidateSetHash,
    agentSupplementThemePairs: [],
    priorAuthoritySnapshotHash,
    candidates: input.candidates,
    priorConnections: [],
    dispositions: input.dispositions,
    acceptedConnections: input.acceptedConnections,
  });
}

async function writeWorkspace(
  maps: readonly BookMap[],
  connections: readonly Connection[],
): Promise<{ readonly bookMapSha256: Record<string, string>; readonly connectionsSha256: string }> {
  const bookMapSha256: Record<string, string> = {};
  for (const map of maps) {
    const relativeDir = join(root, "curation", "books", map.book);
    await mkdir(relativeDir, { recursive: true });
    const parsed = bookMapSchema.parse(map);
    const raw = stringifyYaml(parsed);
    await writeFile(join(relativeDir, "book-map.yaml"), raw, "utf8");
    bookMapSha256[map.book] = sha256Utf8(raw);
  }
  const collectionDir = join(root, "curation", "collections", routeKey);
  await mkdir(collectionDir, { recursive: true });
  await writeFile(join(collectionDir, "collection.yaml"), stringifyYaml(collection(maps.map((map) => map.book))), "utf8");
  const parsedConnections = connectionsSchema.parse({ connections: [...connections] });
  const connectionsRaw = stringifyYaml(parsedConnections);
  await writeFile(join(collectionDir, "connections.yaml"), connectionsRaw, "utf8");
  return { bookMapSha256, connectionsSha256: sha256Utf8(connectionsRaw) };
}

async function writeLockFor(
  maps: readonly BookMap[],
  connections: readonly Connection[],
): Promise<ConnectionClosureLock> {
  const hashes = await writeWorkspace(maps, connections);
  const candidateSet = generateConnectionCandidates({
    documents: deriveThemeDocuments(maps),
    exhaustiveThemePairLimit: 0,
  });
  const candidates = candidateSet.candidates;
  const alphaBeta = candidates.find((candidate) => candidatePairKey(candidate) === "alpha/practice|beta/practice");
  if (!alphaBeta) throw new Error("fixture failed to generate alpha/beta candidate");
  const accepted = connections[0]!;
  const dispositions = candidates.map((candidate) =>
    candidate.candidateKey === alphaBeta.candidateKey
      ? acceptedDisposition(candidate, accepted)
      : rejectedDisposition(candidate),
  );
  const deterministicCandidateSetHash = hashCanonical(candidates.map((candidate) => candidate.candidateKey));
  const lock = buildConnectionClosureLock({
    routeKey,
    collectionBookKeys: maps.map((map) => map.book),
    bookMapSha256: hashes.bookMapSha256,
    connectionsSha256: hashes.connectionsSha256,
    sourceRunId: runId,
    receipt: receiptFor({
      mode: candidateSet.mode,
      candidates,
      deterministicCandidateSetHash,
      dispositions,
      acceptedConnections: connections,
    }),
    candidates,
    priorConnections: [],
    acceptedConnections: connections,
  });
  await writeConnectionClosureLock(root, routeKey, lock);
  return lock;
}

describe("stage candidate connection validation", () => {
  it("inherits closure only from the frozen prior snapshot", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-connection-validation-"));
    const maps = [bookMap("alpha"), bookMap("beta")];
    await writeLockFor(maps, [acceptedConnection()]);
    const parsedCollection = await readCandidateCollection(root, routeKey);
    const parsedMaps = await readCandidateBookMaps(root, parsedCollection.bookKeys);
    const connectionsPath = join(root, "curation", "collections", routeKey, "connections.yaml");
    const parsedConnections = connectionsSchema.parse(parseYaml(await readFile(connectionsPath, "utf8")));
    const relativePaths = [
      `collections/${routeKey}/collection.yaml`,
      `collections/${routeKey}/connections.yaml`,
      `collections/${routeKey}/connection-closure.lock.json`,
      ...maps.map((map) => `books/${map.book}/book-map.yaml`),
    ];
    const files = await Promise.all(relativePaths.map(async (relativePath) => {
      const contentsUtf8 = await readFile(join(root, "curation", relativePath), "utf8");
      return { relativePath, contentsUtf8, sha256: hashCanonical(contentsUtf8) };
    }));
    const snapshotContent = {
      schemaVersion: 1 as const,
      runId,
      entries: [{
        routeKey,
        collectionId: parsedCollection.id,
        buildId: `build_${"1".repeat(64)}`,
        manifestHash: `sha256:${"2".repeat(64)}`,
        files,
      }],
    };
    const priorSnapshot: PriorAuthoritySnapshot = {
      ...snapshotContent,
      snapshotHash: hashCanonical(snapshotContent),
    };
    const priorConnections = loadRelevantPriorConnectionsFromSnapshot(priorSnapshot, parsedCollection.bookKeys);
    await rm(join(root, "curation", "collections", routeKey, "connection-closure.lock.json"));

    await expect(validateStageCandidateConnections({
      stageInputs: {
        workspaceRoot: root,
        routeKey,
        collection: parsedCollection,
        bookMaps: parsedMaps,
        connections: parsedConnections,
        connectionsSha256: await sha256File(connectionsPath),
      },
      runRoot: join(root, ".work", "collections", runId),
      priorSnapshot,
      priorConnections,
    })).resolves.toMatchObject({ proofKind: "authority_lock" });
  });

  it("accepts changed stage inputs from a current run receipt and exposes provisional closure facts", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-connection-validation-"));
    const maps = [bookMap("alpha"), bookMap("beta")];
    const candidateSet = generateConnectionCandidates({ documents: deriveThemeDocuments(maps) });
    const accepted = acceptedConnection();
    const chosen = candidateSet.candidates[0];
    if (!chosen) throw new Error("fixture failed to generate a connection candidate");
    const dispositions = candidateSet.candidates.map((candidate) =>
      candidate.candidateKey === chosen.candidateKey
        ? acceptedDisposition(candidate, accepted)
        : rejectedDisposition(candidate),
    );
    const receipt = receiptFor({
      mode: candidateSet.mode,
      candidates: candidateSet.candidates,
      deterministicCandidateSetHash: hashCanonical(candidateSet.candidates.map((candidate) => candidate.candidateKey)),
      dispositions,
      acceptedConnections: [accepted],
    });
    const runRoot = join(root, ".work", "collections", runId);
    await mkdir(join(runRoot, "agent-curation", "candidates"), { recursive: true });
    await writeFile(
      join(runRoot, "agent-curation", "candidates", "connection-disposition-receipt.json"),
      canonicalJsonFile(receipt),
      "utf8",
    );
    const rawMaps = maps.map((map) => ({
      bookKey: map.book,
      bookMap: map,
      bookMapSha256: sha256Utf8(stringifyYaml(map)),
    }));
    const parsedConnections = connectionsSchema.parse({ connections: [accepted] });
    const connectionsRaw = stringifyYaml(parsedConnections);

    const facts = await validateStageCandidateConnections({
      stageInputs: {
        workspaceRoot: root,
        routeKey,
        collection: collection(maps.map((map) => map.book)),
        bookMaps: rawMaps,
        connections: parsedConnections,
        connectionsSha256: sha256Utf8(connectionsRaw),
      },
      runRoot,
      priorConnections: emptyPrior(maps.map((map) => map.book)),
    });

    expect(facts?.proofKind).toBe("run_receipt");
    expect(facts?.closureLock).not.toBeNull();
    expect(facts?.acceptedConnectionKeys).toEqual(["alpha-beta"]);
  });

  it("rejects a symlinked workspace ancestor before reading a run receipt", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-connection-validation-"));
    const maps = [bookMap("alpha"), bookMap("beta")];
    await writeLockFor(maps, [acceptedConnection()]);
    const parsedCollection = await readCandidateCollection(root, routeKey);
    const parsedMaps = await readCandidateBookMaps(root, parsedCollection.bookKeys);
    const connectionsPath = join(root, "curation", "collections", routeKey, "connections.yaml");
    const parsedConnections = connectionsSchema.parse(parseYaml(await readFile(connectionsPath, "utf8")));
    const outside = await mkdtemp(join(tmpdir(), "bkg-connection-validation-outside-"));
    await mkdir(join(outside, "collections", runId), { recursive: true });
    try {
      await symlink(outside, join(root, ".work"));
    } catch {
      await rm(outside, { recursive: true, force: true });
      return;
    }

    await expect(validateStageCandidateConnections({
      stageInputs: {
        workspaceRoot: root,
        routeKey,
        collection: parsedCollection,
        bookMaps: parsedMaps.map((entry, index) => index === 0
          ? { ...entry, bookMapSha256: `sha256:${"f".repeat(64)}` }
          : entry),
        connections: parsedConnections,
        connectionsSha256: await sha256File(connectionsPath),
      },
      runRoot: join(root, ".work", "collections", runId),
      priorConnections: emptyPrior(maps.map((map) => map.book)),
    })).rejects.toThrow(/symlink|符号链接/i);
    await rm(outside, { recursive: true, force: true });
  });
});
