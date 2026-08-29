/**
 * Real-file test support for Web E2E preparation. It drives the same Parser, candidate authority,
 * connection-disposition proof, immutable build sealing, and direct activation as production.
 */
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { scopedThemeKey, type ScopedThemeRef } from "@bkg/schema";
import { stringify as stringifyYaml } from "yaml";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { buildCurationDescriptor, buildCurationLock } from "../agent-curation/descriptor.js";
import { ensurePriorAuthoritySnapshot } from "../agent-curation/prior-authority-snapshot.js";
import { loadStageCandidateInputs } from "../agent-curation/candidate-validation.js";
import { loadRelevantPriorConnectionsFromSnapshot } from "../agent-curation/prior-connections.js";
import { deriveThemeDocuments } from "../agent-curation/theme-documents.js";
import { generateConnectionCandidates, mergeConnectionSupplements } from "../agent-curation/connection-candidates.js";
import { buildConnectionDispositionReceipt } from "../agent-curation/connection-disposition.js";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import { prepareBookLock } from "./prepare-anchor-locks.js";
import { computeBookKeyAssignmentHash, prepareBuild, resolveBookKeyAssignment } from "./build-coordinator.js";
import { currentParserFingerprintFor, runParserCapabilities } from "./parser-worker.js";
import { completeDirectBuild } from "./direct-activation.js";
import { buildRealEpub, bookMapYaml, type BookSpec } from "./gate-4-fixtures.js";

const REPO_ROOT = resolve(new URL("../../../..", import.meta.url).pathname);

async function exists(path: string): Promise<boolean> {
  return stat(path).then(() => true, () => false);
}

async function writeYaml(path: string, value: unknown): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, stringifyYaml(value), "utf8");
}

async function parserFingerprint(sourceFormat: string, parserProfile: string): Promise<string | null> {
  return currentParserFingerprintFor(await runParserCapabilities(), sourceFormat, parserProfile);
}

export type FixtureConnection = {
  readonly key: string;
  readonly title: string;
  readonly fromBookKey: string;
  readonly toBookKey: string;
};

async function writeConnectionReceipt(
  workspaceRoot: string,
  runId: string,
  routeKey: string,
): Promise<void> {
  const runRoot = join(workspaceRoot, ".work/collections", runId);
  const curationRoot = join(runRoot, "curation");
  const priorSnapshot = await ensurePriorAuthoritySnapshot(workspaceRoot, runId);
  const inputs = await loadStageCandidateInputs({ workspaceRoot, runCurationRoot: curationRoot, routeKey });
  if (inputs.collection.bookKeys.length <= 1) return;
  const prior = loadRelevantPriorConnectionsFromSnapshot(priorSnapshot, inputs.collection.bookKeys);
  const documents = deriveThemeDocuments(inputs.bookMaps.map((entry) => entry.bookMap));
  const candidateSet = generateConnectionCandidates({ documents });
  const documentPairs = inputs.connections.connections.map((connection) => {
    const leftDocuments = documents.filter((document) => document.itemRefs.includes(connection.from));
    const rightDocuments = documents.filter((document) => document.itemRefs.includes(connection.to));
    const pairs = leftDocuments.flatMap((left) => rightDocuments
      .filter((right) => left.themeRef.bookKey !== right.themeRef.bookKey)
      .map((right) => [left.themeRef, right.themeRef] as const));
    if (pairs.length !== 1) throw new Error(`fixture connection ${connection.key} does not bind one theme pair`);
    return {
      connection,
      themeRefs: [...pairs[0]!].sort((left, right) => scopedThemeKey(left).localeCompare(scopedThemeKey(right))) as unknown as readonly [ScopedThemeRef, ScopedThemeRef],
    };
  });
  const supplements = documentPairs
    .filter(({ themeRefs }) => !candidateSet.candidates.some((candidate) =>
      scopedThemeKey(candidate.themeRefs[0]) === scopedThemeKey(themeRefs[0]) &&
      scopedThemeKey(candidate.themeRefs[1]) === scopedThemeKey(themeRefs[1])))
    .map(({ themeRefs }) => ({ themeRefs, reason: "Fixture preserves an explicitly authored cross-book relation." }));
  const candidates = mergeConnectionSupplements(candidateSet.candidates, supplements, candidateSet.documents);
  const accepted = new Map<string, typeof inputs.connections.connections[number]>();
  for (const pair of documentPairs) {
    const candidate = candidates.find((value) =>
      scopedThemeKey(value.themeRefs[0]) === scopedThemeKey(pair.themeRefs[0]) &&
      scopedThemeKey(value.themeRefs[1]) === scopedThemeKey(pair.themeRefs[1]));
    if (!candidate || accepted.has(candidate.candidateKey)) throw new Error(`fixture relation ${pair.connection.key} is ambiguous`);
    accepted.set(candidate.candidateKey, pair.connection);
  }
  const receipt = buildConnectionDispositionReceipt({
    candidates,
    mode: candidateSet.mode,
    deterministicCandidateSetHash: hashCanonical(candidateSet.candidates.map((candidate) => candidate.candidateKey)),
    agentSupplementThemePairs: supplements,
    priorConnections: prior.priorConnections,
    priorAuthoritySnapshotHash: prior.priorAuthoritySnapshotHash,
    dispositions: [
      ...candidates.map((candidate) => ({
        candidateKey: candidate.candidateKey,
        priorRef: null,
        supplementThemeRefs: null,
        disposition: accepted.has(candidate.candidateKey) ? "accepted" as const : "rejected" as const,
        proposedConnection: accepted.get(candidate.candidateKey) ?? null,
        reason: "Fixture binds the checked-in relation closure.",
      })),
      ...prior.priorConnections.map((connection) => ({
        candidateKey: null,
        priorRef: { routeKey: connection.ref.routeKey, connectionKey: connection.ref.connectionKey },
        supplementThemeRefs: null,
        disposition: "rejected" as const,
        proposedConnection: null,
        reason: "Fixture build does not inherit an unrelated prior relation.",
      })),
    ],
    acceptedConnections: inputs.connections.connections,
  });
  const receiptPath = join(runRoot, "agent-curation/candidates/connection-disposition-receipt.json");
  await mkdir(join(receiptPath, ".."), { recursive: true });
  await writeFile(receiptPath, canonicalJsonFile(receipt), "utf8");
}

export async function buildAndActivateFixtureCollection(options: {
  readonly workspaceRoot: string;
  readonly skillName: string;
  readonly books: readonly BookSpec[];
  readonly connections?: readonly FixtureConnection[];
}): Promise<{ readonly runId: string; readonly routeKey: string; readonly collectionId: string; readonly buildId: string }> {
  const workspaceRoot = resolve(options.workspaceRoot);
  if (!(await exists(join(workspaceRoot, ".agents/skills/curate-book-collection")))) {
    await cp(join(REPO_ROOT, ".agents/skills/curate-book-collection"), join(workspaceRoot, ".agents/skills/curate-book-collection"), { recursive: true });
  }
  for (const book of options.books) await buildRealEpub(join(workspaceRoot, book.relativePath), book.bookKey);
  const prepared = await prepareBuild({
    workspaceRoot,
    inputExpressions: options.books.map((book) => book.relativePath),
    proposedSkillName: options.skillName,
  });
  if (prepared.run.status !== "awaiting_book_keys") throw new Error(`fixture build expected awaiting_book_keys, got ${prepared.run.status}`);
  const entries = prepared.run.pendingBookKeys.map((pending) => {
    const book = options.books.find((candidate) => candidate.relativePath === pending.relativePath);
    if (!book) throw new Error(`unexpected fixture input ${pending.relativePath}`);
    return { relativePath: pending.relativePath, sourceSha256: pending.sourceSha256, bookKey: book.bookKey, mode: "new_key" as const };
  });
  const resolverFingerprint = await getCurrentAnchorResolverFingerprint(workspaceRoot);
  const resolved = await resolveBookKeyAssignment({
    workspaceRoot,
    runId: prepared.run.runId,
    assignment: { entries, assignmentHash: computeBookKeyAssignmentHash(entries) },
    getCurrentParserFingerprint: parserFingerprint,
    getAnchorResolverFingerprint: async () => resolverFingerprint,
  });
  if (resolved.outcome !== "awaiting_generation_review") throw new Error(`fixture build stopped at ${resolved.outcome}`);
  const routeKey = resolved.run.targetRouteKey;
  const runRoot = join(workspaceRoot, ".work/collections", prepared.run.runId);
  for (const book of options.books) {
    await writeYaml(join(runRoot, "curation/books", book.bookKey, "book-map.yaml"), bookMapYaml(book));
    await prepareBookLock(
      { workspaceRoot, candidateCompiledRoot: join(runRoot, "compiled"), candidateCurationRoot: join(runRoot, "curation"), getAnchorResolverFingerprint: async () => resolverFingerprint },
      { bookKey: book.bookKey, plan: "create" },
    );
  }
  const collection = {
    id: resolved.run.targetCollectionId,
    name: `Fixture ${options.skillName}`,
    description: "Real direct-activation E2E fixture.",
    skill_name: options.skillName,
    slug: options.skillName,
    contentLocale: "zh-CN",
    bookKeys: options.books.map((book) => book.bookKey),
    sourceInputs: options.books.map((book) => book.relativePath),
    skillOutputPath: `.agents/skills/${options.skillName}/`,
    purpose: "synthesis" as const,
    depth: "study" as const,
    curationProfile: "standard" as const,
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: { minNodeCount: 1, minCrossBookEdgeCount: options.connections?.length ? 1 : 0, minChapterDigestCoverageRatio: 0 },
  };
  const connections = (options.connections ?? []).map((connection) => ({
    key: connection.key,
    title: connection.title,
    from: `${connection.fromBookKey}/${connection.fromBookKey}-item`,
    to: `${connection.toBookKey}/${connection.toBookKey}-item`,
    type: "complementary_combination" as const,
    explanation: "Two fixture viewpoints complement each other and preserve the tested cross-book closure.",
    evidenceSourceRefs: [`${connection.fromBookKey}/some-source`, `${connection.toBookKey}/some-source`],
  }));
  await writeYaml(join(runRoot, "curation/collections", routeKey, "collection.yaml"), collection);
  await writeYaml(join(runRoot, "curation/collections", routeKey, "connections.yaml"), { connections });
  if (connections.length > 0) {
    await writeYaml(join(runRoot, "curation/collections", routeKey, "views/overview.yaml"), {
      type: "overview",
      recommendedConnectionKeys: connections.map((connection) => connection.key),
    });
  }
  const descriptor = buildCurationDescriptor({ workspaceRoot, collection, routeKey });
  await writeFile(join(runRoot, "curation/collections", routeKey, "curation.lock.json"), canonicalJsonFile(buildCurationLock(descriptor)), "utf8");
  await writeConnectionReceipt(workspaceRoot, prepared.run.runId, routeKey);
  const result = await completeDirectBuild({
    workspaceRoot,
    runId: prepared.run.runId,
    anchorResolverFingerprint: resolverFingerprint,
    skillOutputPath: `.agents/skills/${options.skillName}/`,
    skillName: options.skillName,
  });
  return { runId: prepared.run.runId, routeKey, collectionId: resolved.run.targetCollectionId, buildId: result.buildId };
}

export async function sha256File(path: string): Promise<string> {
  return `sha256:${createHash("sha256").update(await readFile(path)).digest("hex")}`;
}
