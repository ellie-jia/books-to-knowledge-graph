import {
  connectionCandidateSchema,
  connectionDispositionArtifactSchema,
  connectionDispositionReceiptSchema,
  connectionDispositionSchema,
  MAX_CONNECTION_DISPOSITION_RECEIPT_BYTES,
  connectionSchema,
  priorConnectionsSchema,
  scopedThemeKey,
  type Connection,
  type ConnectionCandidate,
  type ConnectionDisposition,
  type ConnectionDispositionReceipt,
  type AcceptedConnectionRelation,
} from "@bkg/schema";
import { canonicalJson, canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import type { PriorConnection } from "./prior-connections.js";
import type { AgentSupplementThemePair } from "./connection-candidates.js";

const CONNECTION_DISPOSITION_RELATIVE_PATH =
  ".work/collections/{runId}/agent-curation/candidates/connection-disposition-receipt.json";

export type ConnectionDispositionClosureInput = {
  readonly candidates: readonly ConnectionCandidate[];
  readonly mode: "exhaustive" | "retrieval";
  readonly deterministicCandidateSetHash: string;
  readonly agentSupplementThemePairs: readonly AgentSupplementThemePair[];
  readonly priorConnections: readonly PriorConnection[];
  readonly priorAuthoritySnapshotHash: string;
  readonly dispositions: readonly ConnectionDisposition[];
  /** The exact connections.yaml payload after the Agent stage. */
  readonly acceptedConnections: readonly Connection[];
};

export type ConnectionDispositionClosure = {
  readonly dispositions: readonly ConnectionDisposition[];
  readonly acceptedRelations: readonly AcceptedConnectionRelation[];
  readonly acceptedConnections: readonly Connection[];
};

function compareCodePoints(left: string, right: string): number {
  const leftPoints = [...left];
  const rightPoints = [...right];
  const sharedLength = Math.min(leftPoints.length, rightPoints.length);
  for (let index = 0; index < sharedLength; index += 1) {
    const leftPoint = leftPoints[index]!.codePointAt(0)!;
    const rightPoint = rightPoints[index]!.codePointAt(0)!;
    if (leftPoint !== rightPoint) return leftPoint - rightPoint;
  }
  return leftPoints.length - rightPoints.length;
}

function candidateKey(candidate: ConnectionCandidate): string {
  return candidate.candidateKey;
}

function priorKey(prior: PriorConnection): string {
  return `${prior.ref.routeKey}/${prior.ref.connectionKey}`;
}

function dispositionSubjectKey(disposition: ConnectionDisposition): string {
  return disposition.candidateKey !== null
    ? `candidate:${disposition.candidateKey}`
    : disposition.priorRef !== null
      ? `prior:${disposition.priorRef.routeKey}/${disposition.priorRef.connectionKey}`
      : `supplement:${disposition.supplementThemeRefs!.map(scopedThemeKey).join("|")}`;
}

function connectionMap(connections: readonly Connection[], label: string): Map<string, Connection> {
  const result = new Map<string, Connection>();
  for (const value of connections) {
    const parsed = connectionSchema.parse(value);
    if (result.has(parsed.key)) throw new Error(`${label} duplicate connection key: ${parsed.key}`);
    result.set(parsed.key, parsed);
  }
  return result;
}

function assertConnectionExact(actual: Connection, expected: Connection, label: string): void {
  if (canonicalJson(actual) !== canonicalJson(expected)) throw new Error(`${label} exact proposedConnection mismatch`);
}

function sortDispositions(dispositions: readonly ConnectionDisposition[]): ConnectionDisposition[] {
  return [...dispositions].sort((left, right) => compareCodePoints(dispositionSubjectKey(left), dispositionSubjectKey(right)));
}

/**
 * Validate the complete candidate/prior closure. This is intentionally shared by local and
 * remote production paths: no Agent-provided hash or inferred relation is trusted.
 */
export function validateConnectionDispositionClosure(input: ConnectionDispositionClosureInput): ConnectionDispositionClosure {
  const candidates = input.candidates.map((candidate) => connectionCandidateSchema.parse(candidate));
  const priors = priorConnectionsSchema.parse(input.priorConnections);
  const acceptedConnections = [...input.acceptedConnections].map((connection) => connectionSchema.parse(connection));
  const candidateKeys = new Set<string>();
  const supplementCandidateByPair = new Map<string, ConnectionCandidate>();
  for (const candidate of candidates) {
    if (candidateKeys.has(candidateKey(candidate))) throw new Error(`duplicate candidate: ${candidateKey(candidate)}`);
    candidateKeys.add(candidateKey(candidate));
    if (candidate.origin === "agent_supplement") {
      supplementCandidateByPair.set(candidate.themeRefs.map(scopedThemeKey).join("|"), candidate);
    }
  }
  const priorByKey = new Map<string, PriorConnection>();
  for (const prior of priors) {
    const key = priorKey(prior);
    if (priorByKey.has(key)) throw new Error(`duplicate prior: ${key}`);
    if (hashCanonical(prior.connection) !== prior.ref.connectionHash) throw new Error(`prior hash mismatch: ${key}`);
    priorByKey.set(key, prior);
  }

  const parsedDispositions = input.dispositions.map((disposition) => connectionDispositionSchema.parse(disposition));
  const seen = new Set<string>();
  for (const disposition of parsedDispositions) {
    const key = dispositionSubjectKey(disposition);
    if (seen.has(key)) throw new Error(`duplicate disposition: ${key}`);
    seen.add(key);
    if (disposition.candidateKey !== null && !candidateKeys.has(disposition.candidateKey)) {
      throw new Error(`unknown candidate: ${disposition.candidateKey}`);
    }
    if (disposition.priorRef !== null) {
      const key = `${disposition.priorRef.routeKey}/${disposition.priorRef.connectionKey}`;
      const prior = priorByKey.get(key);
      if (!prior) throw new Error(`unknown prior: ${key}`);
    }
    if (disposition.supplementThemeRefs !== null) {
      const key = disposition.supplementThemeRefs.map(scopedThemeKey).join("|");
      if (!supplementCandidateByPair.has(key)) throw new Error(`unknown supplement theme pair: ${key}`);
    }
  }
  for (const candidate of candidates) {
    const expectedKey = candidate.origin === "agent_supplement"
      ? `supplement:${candidate.themeRefs.map(scopedThemeKey).join("|")}`
      : `candidate:${candidate.candidateKey}`;
    if (!seen.has(expectedKey)) throw new Error(`missing disposition for candidate: ${candidate.candidateKey}`);
  }
  for (const key of priorByKey.keys()) if (!seen.has(`prior:${key}`)) throw new Error(`missing disposition for prior: ${key}`);
  for (const key of seen) {
    if (!key.startsWith("candidate:") && !key.startsWith("supplement:") && !key.startsWith("prior:")) throw new Error(`extra disposition: ${key}`);
  }

  const expectedAccepted = new Map<string, Connection>();
  const acceptedRelations: AcceptedConnectionRelation[] = [];
  for (const disposition of parsedDispositions) {
    if (disposition.disposition !== "accepted") continue;
    const proposedConnection = disposition.proposedConnection!;
    if (disposition.priorRef !== null) {
      const expected = priorByKey.get(`${disposition.priorRef.routeKey}/${disposition.priorRef.connectionKey}`)!.connection;
      assertConnectionExact(proposedConnection, expected, `prior ${disposition.priorRef.routeKey}/${disposition.priorRef.connectionKey}`);
    }
    if (expectedAccepted.has(proposedConnection.key)) throw new Error(`duplicate accepted relation: ${proposedConnection.key}`);
    expectedAccepted.set(proposedConnection.key, proposedConnection);
    const resolvedCandidateKey = disposition.candidateKey ?? (disposition.supplementThemeRefs === null
      ? null
      : supplementCandidateByPair.get(disposition.supplementThemeRefs.map(scopedThemeKey).join("|"))!.candidateKey);
    acceptedRelations.push({
      candidateKey: resolvedCandidateKey,
      priorRef: disposition.priorRef,
      connection: proposedConnection,
      connectionHash: hashCanonical(proposedConnection),
    });
  }

  const actualAccepted = connectionMap(acceptedConnections, "acceptedConnections");
  if (actualAccepted.size !== expectedAccepted.size) throw new Error("accepted connections do not exactly match dispositions");
  for (const [key, expected] of expectedAccepted) {
    const actual = actualAccepted.get(key);
    if (!actual) throw new Error(`accepted connections missing relation: ${key}`);
    assertConnectionExact(actual, expected, `connection ${key}`);
  }
  for (const key of actualAccepted.keys()) if (!expectedAccepted.has(key)) throw new Error(`accepted connections contain extra relation: ${key}`);

  const orderedDispositions = sortDispositions(parsedDispositions);
  acceptedRelations.sort((left, right) => compareCodePoints(
    left.candidateKey !== null ? `candidate:${left.candidateKey}` : `prior:${left.priorRef!.routeKey}/${left.priorRef!.connectionKey}`,
    right.candidateKey !== null ? `candidate:${right.candidateKey}` : `prior:${right.priorRef!.routeKey}/${right.priorRef!.connectionKey}`,
  ));
  return { dispositions: orderedDispositions, acceptedRelations, acceptedConnections: [...actualAccepted.values()].sort((left, right) => compareCodePoints(left.key, right.key)) };
}

/** Build the canonical Compiler receipt; the Agent artifact is parsed without hashes first. */
export function buildConnectionDispositionReceipt(input: ConnectionDispositionClosureInput): ConnectionDispositionReceipt {
  const closure = validateConnectionDispositionClosure(input);
  const content = {
    schemaVersion: 2 as const,
    mode: input.mode,
    deterministicCandidateSetHash: input.deterministicCandidateSetHash,
    finalCandidateSetHash: hashCanonical(input.candidates.map((candidate) => candidate.candidateKey)),
    agentSupplementThemePairs: input.agentSupplementThemePairs,
    priorAuthoritySnapshotHash: input.priorAuthoritySnapshotHash,
    dispositions: closure.dispositions,
    acceptedRelations: closure.acceptedRelations,
  };
  const receipt = { ...content, receiptHash: hashCanonical(content) };
  const parsed = connectionDispositionReceiptSchema.parse(receipt);
  if (Buffer.byteLength(canonicalJsonFile(parsed), "utf8") > MAX_CONNECTION_DISPOSITION_RECEIPT_BYTES) {
    throw new Error("connection disposition receipt exceeds MAX_CURATION_STAGE_INPUT_BYTES");
  }
  return parsed;
}

/** Verify the Compiler-owned receipt hash before consuming a persisted receipt. */
export function assertConnectionDispositionReceiptHash(
  receipt: ConnectionDispositionReceipt,
): ConnectionDispositionReceipt {
  const parsed = connectionDispositionReceiptSchema.parse(receipt);
  const { receiptHash, ...content } = parsed;
  if (receiptHash !== hashCanonical(content)) throw new Error("connection disposition receipt hash 不匹配");
  return parsed;
}

/** Bind a receipt to the exact authority snapshot used during connections completion. */
export function assertConnectionDispositionPriorAuthoritySnapshot(
  receipt: ConnectionDispositionReceipt,
  priorAuthoritySnapshotHash: string,
): void {
  if (receipt.priorAuthoritySnapshotHash !== priorAuthoritySnapshotHash) {
    throw new Error("connection disposition receipt 的 priorAuthoritySnapshotHash 与当前 authority 不一致");
  }
}

export function parseConnectionDispositionArtifact(value: unknown): ReturnType<typeof connectionDispositionArtifactSchema.parse> {
  return connectionDispositionArtifactSchema.parse(value);
}

export const connectionDispositionRelativePath = (runId: string): string =>
  CONNECTION_DISPOSITION_RELATIVE_PATH.replace("{runId}", runId);
