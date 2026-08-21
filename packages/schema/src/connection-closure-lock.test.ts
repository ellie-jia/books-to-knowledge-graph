import { describe, expect, it } from "vitest";
import { connectionClosureLockSchema, CONNECTION_CLOSURE_LOCK_FILENAME, MAX_CONNECTION_CLOSURE_LOCK_BYTES } from "./connection-closure-lock.js";

const sha = (character: string): string => `sha256:${character.repeat(64)}`;

const acceptedConnection = {
  key: "alpha-beta",
  title: "共同实践",
  from: "alpha/node",
  to: "beta/node",
  type: "supports",
  explanation: "两端都把观察转化为可复用的行动反馈。",
  evidenceSourceRefs: ["alpha/source", "beta/source"],
} as const;

function priorConnection(index: number) {
  const key = `prior-${index}`;
  return {
    ref: {
      routeKey: "prior-route--a00001",
      connectionKey: key,
      connectionHash: sha(((index % 10)).toString(16)),
    },
    connection: { ...acceptedConnection, key },
  };
}

function validLock() {
  const priorConnections = Array.from({ length: 11 }, (_, index) => priorConnection(index));
  return {
    schemaVersion: 1,
    routeKey: "fixture-route--a00001",
    collectionBookKeys: ["alpha", "beta"],
    bookMapSha256: { alpha: sha("a"), beta: sha("b") },
    connectionsSha256: sha("c"),
    mode: "retrieval",
    deterministicCandidateSetHash: sha("d"),
    finalCandidateSetHash: sha("e"),
    agentSupplementThemePairs: [{
      themeRefs: [
        { bookKey: "alpha", themeKey: "practice" },
        { bookKey: "beta", themeKey: "practice" },
      ],
      reason: "Agent supplied an additional bridge for review.",
    }],
    priorConnections,
    candidateCount: 1,
    dispositions: [
      {
        candidateKey: "candidate-alpha-beta",
        priorRef: null,
        supplementThemeRefs: null,
        disposition: "accepted",
        proposedConnection: acceptedConnection,
      },
      ...priorConnections.map((prior) => ({
        candidateKey: null,
        priorRef: { routeKey: prior.ref.routeKey, connectionKey: prior.ref.connectionKey },
        supplementThemeRefs: null,
        disposition: "rejected" as const,
        proposedConnection: null,
      })),
    ],
    acceptedConnections: [acceptedConnection],
    sourceRunId: "run_00000000000000000000000000000000",
    lockHash: sha("f"),
  } as const;
}

describe("connectionClosureLockSchema", () => {
  it("accepts the complete strict durable authority shape", () => {
    const parsed = connectionClosureLockSchema.parse(validLock());
    expect(CONNECTION_CLOSURE_LOCK_FILENAME).toBe("connection-closure.lock.json");
    expect(MAX_CONNECTION_CLOSURE_LOCK_BYTES).toBeGreaterThan(0);
    expect(parsed.priorConnections).toHaveLength(11);
    expect(parsed.dispositions).toHaveLength(parsed.candidateCount + parsed.priorConnections.length);
  });

  it("does not allow the run-private prior authority snapshot hash in the durable lock", () => {
    expect(connectionClosureLockSchema.safeParse({
      ...validLock(),
      priorAuthoritySnapshotHash: sha("9"),
    }).success).toBe(false);
  });

  it("does not persist free-text Agent reasons on durable dispositions", () => {
    const lock = validLock();
    expect(connectionClosureLockSchema.safeParse({
      ...lock,
      dispositions: [{ ...lock.dispositions[0]!, reason: "Agent free text" }, ...lock.dispositions.slice(1)],
    }).success).toBe(false);
  });

  it("is strict for top-level fields, nested connection fields, and sorted unique book keys", () => {
    expect(connectionClosureLockSchema.safeParse({ ...validLock(), extra: true }).success).toBe(false);
    expect(connectionClosureLockSchema.safeParse({
      ...validLock(),
      collectionBookKeys: ["beta", "alpha"],
    }).success).toBe(false);
    expect(connectionClosureLockSchema.safeParse({
      ...validLock(),
      acceptedConnections: [{ ...acceptedConnection, unexpected: true }],
    }).success).toBe(false);
  });
});
