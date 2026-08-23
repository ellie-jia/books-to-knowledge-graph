import { createHash } from "node:crypto";
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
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
import {
  withPublicationReadLock,
  withPublicationWriteLock,
} from "../publication/publication-lock.js";
import { BookLockContentionError } from "../curation/book-write-lock.js";
import { generateConnectionCandidates } from "./connection-candidates.js";
import {
  buildConnectionClosureLock,
  computeConnectionClosureLockHash,
  replayConnectionClosureLock,
  writeConnectionClosureLock,
} from "./connection-closure-lock.js";
import { buildConnectionDispositionReceipt } from "./connection-disposition.js";
import {
  readCandidateBookMaps,
  readCandidateCollection,
  loadStageCandidateInputs,
  preparePublicationCandidateConnectionClosure,
  validateCandidateBookMaps,
  validatePublicationCandidateConnections,
} from "./candidate-validation.js";
import {
  assertFinalCandidateConnectionClosurePriorsFresh,
  captureStageAuthorityConnectionFactsUnderPublicationLock,
  validatePublicationConnectionAuthorityLock,
  validateStageCandidateConnections,
} from "./connection-validation.js";
import { deriveThemeDocuments } from "./theme-documents.js";
import { writeAgentCurationBookPackageFixture } from "./test-support.js";

const routeKey = "fixture-route--a00001";
const runId = "run_11111111111111111111111111111111";
const priorAuthoritySnapshotHash = hashCanonical([]);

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

async function hashTreeSnapshot(base: string): Promise<string> {
  const entries: { path: string; sha256: string; bytes: number }[] = [];
  async function walk(relativePath: string): Promise<void> {
    const absolutePath = join(base, relativePath);
    const info = await lstat(absolutePath);
    if (info.isDirectory()) {
      for (const child of (await readdir(absolutePath)).sort()) {
        await walk(relativePath.length === 0 ? child : `${relativePath}/${child}`);
      }
      return;
    }
    if (!info.isFile()) return;
    const bytes = await readFile(absolutePath);
    entries.push({ path: relativePath, sha256: sha256Bytes(bytes), bytes: bytes.byteLength });
  }
  await walk("");
  entries.sort((left, right) => left.path.localeCompare(right.path));
  return hashCanonical(entries);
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

function threeBookBridgeText(bookKey: string): string {
  switch (bookKey) {
    case "alpha":
      return "abbridge abtoken ablink agbridge agtoken aglink";
    case "beta":
      return "abbridge abtoken ablink bgbridge bgtoken bglink";
    case "gamma":
      return "agbridge agtoken aglink bgbridge bgtoken bglink";
    default:
      return "shared rare bridge action feedback";
  }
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

describe("publication candidate connection validation", () => {
  it("replays a healthy multi-book authority lock and leaves the candidate snapshot unchanged", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-connection-validation-"));
    const maps = ["alpha", "beta", "gamma"].map((bookKey) => bookMap(bookKey, threeBookBridgeText(bookKey)));
    const lock = await writeLockFor(maps, [acceptedConnection()]);
    await writeFile(join(root, "progress.json"), "{ not valid json", "utf8");
    await writeFile(join(root, "workflow-run.json"), "{ not valid json", "utf8");

    const before = await hashTreeSnapshot(root);
    const bookMapFacts = await validateCandidateBookMaps(root, routeKey);
    const facts = await validatePublicationCandidateConnections(root, routeKey);
    const parsedCollection = await readCandidateCollection(root, routeKey);
    const parsedBookMaps = await readCandidateBookMaps(root, parsedCollection.bookKeys);
    const directFacts = await validatePublicationConnectionAuthorityLock({
      candidateRoot: root,
      routeKey,
      collection: parsedCollection,
      bookMaps: parsedBookMaps,
    });
    const after = await hashTreeSnapshot(root);

    if (facts === null) throw new Error("expected multi-book connection facts");
    expect(bookMapFacts.map((entry) => entry.bookKey)).toEqual(["alpha", "beta", "gamma"]);
    expect(facts).toEqual(directFacts);
    expect(facts.proofKind).toBe("authority_lock");
    if (facts.closureLock === null) throw new Error("expected publication facts to carry an authority lock");
    expect(facts.closureLock.lockHash).toBe(lock.lockHash);
    expect(facts.acceptedConnectionKeys).toEqual(["alpha-beta"]);
    expect(facts.candidateCount).toBe(3);
    expect(facts.priorCount).toBe(0);
    expect(facts.dispositionSubjectCount).toBe(3);
    expect(facts.candidateCountsByBook).toEqual({ alpha: 2, beta: 2, gamma: 2 });
    expect(after).toBe(before);
  });

  it("returns null for a single-book publication candidate without requiring a lock", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-connection-validation-"));
    await writeWorkspace([bookMap("alpha")], []);

    const before = await hashTreeSnapshot(root);
    await expect(validatePublicationCandidateConnections(root, routeKey)).resolves.toBeNull();
    await expect(hashTreeSnapshot(root)).resolves.toBe(before);
  });

  it("fails closed when a multi-book publication candidate is missing the connection closure lock", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-connection-validation-"));
    await writeWorkspace([bookMap("alpha"), bookMap("beta")], []);

    await expect(validatePublicationCandidateConnections(root, routeKey))
      .rejects.toMatchObject({ code: "connection_closure_lock_missing" });
  });

  it("rejects mutated Book Maps and connections even when public hashes and lockHash are forged", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-connection-validation-"));
    const originalMaps = [bookMap("alpha"), bookMap("beta")];
    await writeLockFor(originalMaps, [acceptedConnection()]);

    const alphaPath = join(root, "curation", "books", "alpha", "book-map.yaml");
    const betaPath = join(root, "curation", "books", "beta", "book-map.yaml");
    const parsedAlpha = bookMapSchema.parse(parseYaml(await readFile(alphaPath, "utf8")));
    const parsedBeta = bookMapSchema.parse(parseYaml(await readFile(betaPath, "utf8")));
    const isolatedAlpha = bookMapSchema.parse({
      ...parsedAlpha,
      focus_summary: "alphaonly riverglass cedarfocus velvetmarker",
      themes: parsedAlpha.themes.map((theme) => ({
        ...theme,
        title: "alphaonly riverglass",
        summary: "Alphaonly riverglass cedarfocus orbits velvetmarker. Northgrain pulsefold emberpath keeps solitary anchor.",
      })),
      items: parsedAlpha.items.map((item) => item.key === "core-method"
        ? {
          ...item,
          title: "alphaonly pulsefold",
          summary: "Riverglass practice keeps alpha anchors.",
          details: "alphaonly riverglass cedarfocus velvetmarker",
        }
        : {
          ...item,
          title: "northgrain claim",
          summary: "Emberpath review guards alpha evidence.",
        }),
    });
    const isolatedBeta = bookMapSchema.parse({
      ...parsedBeta,
      focus_summary: "betaonly moonharbor amberfocus quartzmarker",
      themes: parsedBeta.themes.map((theme) => ({
        ...theme,
        title: "betaonly moonharbor",
        summary: "Betaonly moonharbor amberfocus listens quartzmarker. Southgrain wavefold silverpath guards isolated beacon.",
      })),
      items: parsedBeta.items.map((item) => item.key === "core-method"
        ? {
          ...item,
          title: "betaonly wavefold",
          summary: "Moonharbor practice keeps beta anchors.",
          details: "betaonly moonharbor amberfocus quartzmarker",
        }
        : {
          ...item,
          title: "southgrain claim",
          summary: "Silverpath review guards beta evidence.",
        }),
    });
    await writeFile(alphaPath, stringifyYaml(isolatedAlpha), "utf8");
    await writeFile(betaPath, stringifyYaml(isolatedBeta), "utf8");

    const connectionsPath = join(root, "curation", "collections", routeKey, "connections.yaml");
    const currentConnections = connectionsSchema.parse(parseYaml(await readFile(connectionsPath, "utf8")));
    await writeFile(connectionsPath, stringifyYaml(connectionsSchema.parse({
      ...currentConnections,
      connections: [],
    })), "utf8");

    const lockPath = join(root, "curation", "collections", routeKey, "connection-closure.lock.json");
    const persisted = JSON.parse(await readFile(lockPath, "utf8")) as ConnectionClosureLock;
    const { lockHash: _previousLockHash, ...persistedContent } = persisted;
    const forgedContent = {
      ...persistedContent,
      bookMapSha256: {
        alpha: await sha256File(alphaPath),
        beta: await sha256File(betaPath),
      },
      connectionsSha256: await sha256File(connectionsPath),
    };
    const forged = {
      ...forgedContent,
      lockHash: computeConnectionClosureLockHash(forgedContent),
    };
    await writeFile(lockPath, canonicalJsonFile(forged), "utf8");

    await expect(validatePublicationCandidateConnections(root, routeKey))
      .rejects.toThrow(/candidate|closure|hash|accepted/i);
  });

  it("replaying an old lock fails closed as soon as any Book Map byte changes underneath it", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-connection-validation-"));
    const lock = await writeLockFor([bookMap("alpha"), bookMap("beta")], [acceptedConnection()]);

    // The lock itself is left exactly as sealed — only the on-disk Book Map moves underneath it,
    // the way a later, unrelated edit (or this session's own drift-only rebuild) could.
    const alphaPath = join(root, "curation", "books", "alpha", "book-map.yaml");
    const parsedAlpha = bookMapSchema.parse(parseYaml(await readFile(alphaPath, "utf8")));
    await writeFile(alphaPath, stringifyYaml(bookMapSchema.parse({
      ...parsedAlpha,
      focus_summary: `${parsedAlpha.focus_summary} — unaudited edit`,
    })), "utf8");

    await expect(replayConnectionClosureLock({ root, routeKey, lock }))
      .rejects.toThrow(/Book Map SHA mismatch/);
  });
});

describe("stage candidate connection validation", () => {
  it("inherits an unchanged authority lock without requiring a current receipt", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-connection-validation-"));
    const maps = [bookMap("alpha"), bookMap("beta")];
    await writeLockFor(maps, [acceptedConnection()]);
    const parsedCollection = await readCandidateCollection(root, routeKey);
    const parsedMaps = await readCandidateBookMaps(root, parsedCollection.bookKeys);
    const connectionsPath = join(root, "curation", "collections", routeKey, "connections.yaml");
    const parsedConnections = connectionsSchema.parse(parseYaml(await readFile(connectionsPath, "utf8")));

    const facts = await validateStageCandidateConnections({
      stageInputs: {
        workspaceRoot: root,
        routeKey,
        collection: parsedCollection,
        bookMaps: parsedMaps,
        connections: parsedConnections,
        connectionsSha256: await sha256File(connectionsPath),
      },
      runRoot: join(root, ".work", "collections", runId),
    });

    expect(facts?.proofKind).toBe("authority_lock");
    expect(facts?.closureLock).not.toBeNull();
  });

  it("keeps a publisher out from the frozen authority read through full inherited replay", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-connection-validation-"));
    const maps = [bookMap("alpha"), bookMap("beta")];
    await writeLockFor(maps, [acceptedConnection()]);
    const parsedCollection = await readCandidateCollection(root, routeKey);
    const parsedMaps = await readCandidateBookMaps(root, parsedCollection.bookKeys);
    const connectionsPath = join(root, "curation", "collections", routeKey, "connections.yaml");
    const parsedConnections = connectionsSchema.parse(parseYaml(await readFile(connectionsPath, "utf8")));
    let releaseReplay!: () => void;
    const replayGate = new Promise<void>((resolvePromise) => { releaseReplay = resolvePromise; });
    let signalSnapshot!: () => void;
    const snapshotReady = new Promise<void>((resolvePromise) => { signalSnapshot = resolvePromise; });

    const replay = withPublicationReadLock(root, async () => {
      signalSnapshot();
      await replayGate;
      return captureStageAuthorityConnectionFactsUnderPublicationLock({
        workspaceRoot: root,
        routeKey,
        collection: parsedCollection,
        bookMaps: parsedMaps,
        connections: parsedConnections,
        connectionsSha256: await sha256File(connectionsPath),
      });
    });
    await snapshotReady;
    await expect(withPublicationWriteLock(root, async () => undefined)).rejects.toBeInstanceOf(BookLockContentionError);
    releaseReplay();
    await expect(replay).resolves.toMatchObject({ proofKind: "authority_lock" });
    await expect(withPublicationWriteLock(root, async () => undefined)).resolves.toBeUndefined();
  });

  it("freezes inherited replay facts in the loader's single shared-lock snapshot", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-connection-validation-"));
    const maps = [bookMap("alpha"), bookMap("beta")];
    await writeLockFor(maps, [acceptedConnection()]);
    for (const map of maps) {
      await writeAgentCurationBookPackageFixture({
        compiledBookRoot: join(root, "compiled", "books", map.book),
        curationBookRoot: join(root, "curation", "books", map.book),
        bookKey: map.book,
        sourceLabels: Object.keys(map.sources),
      });
    }
    const runRoot = join(root, ".work", "collections", runId);
    const runCollectionPath = join(runRoot, "curation", "collections", routeKey, "collection.yaml");
    await mkdir(join(runRoot, "curation", "collections", routeKey), { recursive: true });
    await writeFile(runCollectionPath, stringifyYaml(collection(maps.map((map) => map.book))), "utf8");

    const stageInputs = await loadStageCandidateInputs({
      workspaceRoot: root,
      runCurationRoot: join(runRoot, "curation"),
      routeKey,
    });
    expect(stageInputs.inheritedAuthorityFacts?.proofKind).toBe("authority_lock");
    await rm(join(root, "curation", "collections", routeKey, "connection-closure.lock.json"));
    await expect(validateStageCandidateConnections({ stageInputs, runRoot }))
      .resolves.toMatchObject({ proofKind: "authority_lock" });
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
    });

    expect(facts?.proofKind).toBe("run_receipt");
    expect(facts?.closureLock).not.toBeNull();
    expect(facts?.acceptedConnectionKeys).toEqual(["alpha-beta"]);
  });

  it("directly inherits publication closure and fails stage/publication changes without a current receipt", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-connection-validation-"));
    const maps = [bookMap("alpha"), bookMap("beta")];
    await writeLockFor(maps, [acceptedConnection()]);
    const runRoot = join(root, ".work", "collections", runId);

    await expect(preparePublicationCandidateConnectionClosure({
      candidateRoot: root,
      routeKey,
      runRoot,
      authorityRoot: root,
    })).resolves.toMatchObject({ kind: "inherited" });

    const candidateRoot = join(runRoot, "transaction-candidate");
    await mkdir(candidateRoot, { recursive: true });
    await cp(join(root, "curation"), join(candidateRoot, "curation"), { recursive: true });
    const alphaPath = join(candidateRoot, "curation", "books", "alpha", "book-map.yaml");
    const changedAlpha = bookMapSchema.parse({
      ...bookMapSchema.parse(parseYaml(await readFile(alphaPath, "utf8"))),
      short_title: "changed alpha",
    });
    await writeFile(alphaPath, stringifyYaml(changedAlpha), "utf8");
    const parsedCollection = await readCandidateCollection(candidateRoot, routeKey);
    const parsedMaps = await readCandidateBookMaps(candidateRoot, parsedCollection.bookKeys);
    const connectionsPath = join(candidateRoot, "curation", "collections", routeKey, "connections.yaml");
    const parsedConnections = connectionsSchema.parse(parseYaml(await readFile(connectionsPath, "utf8")));

    await expect(validateStageCandidateConnections({
      stageInputs: {
        workspaceRoot: root,
        routeKey,
        collection: parsedCollection,
        bookMaps: parsedMaps,
        connections: parsedConnections,
        connectionsSha256: await sha256File(connectionsPath),
      },
      runRoot,
    })).rejects.toThrow(/receipt required/i);
    await expect(preparePublicationCandidateConnectionClosure({
      candidateRoot,
      routeKey,
      runRoot,
      authorityRoot: root,
    })).rejects.toThrow(/receipt required/i);
  });

  it("refuses to inherit when another authority Collection changes the relevant prior closure", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-connection-validation-"));
    const maps = [bookMap("alpha"), bookMap("beta")];
    await writeLockFor(maps, [acceptedConnection()]);

    const otherRouteKey = "other-route--b00002";
    const otherDir = join(root, "curation", "collections", otherRouteKey);
    await mkdir(otherDir, { recursive: true });
    await writeFile(join(otherDir, "collection.yaml"), stringifyYaml(collection(["alpha", "beta"])), "utf8");
    await writeFile(
      join(otherDir, "connections.yaml"),
      stringifyYaml(connectionsSchema.parse({ connections: [acceptedConnection()] })),
      "utf8",
    );

    await expect(preparePublicationCandidateConnectionClosure({
      candidateRoot: root,
      routeKey,
      runRoot: join(root, ".work", "collections", runId),
      authorityRoot: root,
    })).rejects.toThrow(/receipt required/i);
    await expect(assertFinalCandidateConnectionClosurePriorsFresh({
      candidateRoot: root,
      routes: [{ routeKey, collection: collection(["alpha", "beta"]) }],
    })).rejects.toThrow(/final publication candidate.*prior freshness mismatch/i);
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
    })).rejects.toThrow(/symlink|符号链接/i);
    await rm(outside, { recursive: true, force: true });
  });
});
