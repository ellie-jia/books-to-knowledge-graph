import { describe, expect, it } from "vitest";
import type { Connection, ConnectionCandidate } from "@bkg/schema";
import type { PriorConnection } from "./prior-connections.js";
import { hashCanonical } from "../fingerprint.js";
import { buildConnectionDispositionReceipt, validateConnectionDispositionClosure } from "./connection-disposition.js";

const candidate: ConnectionCandidate = {
  candidateKey: "candidate-alpha-beta",
  themeRefs: [
    { bookKey: "alpha", themeKey: "theme" },
    { bookKey: "beta", themeKey: "theme" },
  ],
  origin: "exhaustive",
  sharedTokens: [],
  supplementReason: null,
};

const connection: Connection = {
  key: "alpha-beta",
  title: "共同实践",
  from: "alpha/node",
  to: "beta/node",
  type: "supports",
  explanation: "两端都把观察转化为可复用的行动反馈。",
  evidenceSourceRefs: ["alpha/source", "beta/source"],
};

const prior: PriorConnection = {
  ref: { routeKey: "prior--a00001", connectionKey: "old", connectionHash: hashCanonical({ ...connection, key: "old" }) },
  connection: { ...connection, key: "old" },
};

describe("connection disposition closure", () => {
  it("requires exactly one disposition for every candidate and related prior", () => {
    const dispositions = [
      { candidateKey: candidate.candidateKey, priorRef: null, disposition: "accepted" as const, proposedConnection: connection, reason: "已形成跨书关系。" },
      { candidateKey: null, priorRef: { routeKey: prior.ref.routeKey, connectionKey: prior.ref.connectionKey }, disposition: "rejected" as const, proposedConnection: null, reason: "历史关系不再成立。" },
    ];

    expect(() => validateConnectionDispositionClosure({ candidates: [candidate], priorConnections: [prior], dispositions, acceptedConnections: [connection] })).not.toThrow();
    expect(() => validateConnectionDispositionClosure({ candidates: [candidate], priorConnections: [prior], dispositions: dispositions.slice(0, 1), acceptedConnections: [connection] })).toThrow(/missing/i);
    expect(() => validateConnectionDispositionClosure({ candidates: [candidate], priorConnections: [prior], dispositions: [...dispositions, dispositions[0]!], acceptedConnections: [connection] })).toThrow(/duplicate/i);
  });

  it("rejects unknown candidates or priors and exact-equality drift", () => {
    const accepted = { candidateKey: candidate.candidateKey, priorRef: null, disposition: "accepted" as const, proposedConnection: connection, reason: "成立。" };
    expect(() => validateConnectionDispositionClosure({ candidates: [candidate], priorConnections: [], dispositions: [{ ...accepted, candidateKey: "unknown" }], acceptedConnections: [] })).toThrow(/unknown/i);
    expect(() => validateConnectionDispositionClosure({ candidates: [candidate], priorConnections: [], dispositions: [accepted], acceptedConnections: [{ ...connection, title: "改写" }] })).toThrow(/exact/i);
  });

  it("computes a deterministic receipt hash in the Compiler", () => {
    const disposition = { candidateKey: candidate.candidateKey, priorRef: null, disposition: "rejected" as const, proposedConnection: null, reason: "证据不足。" };
    const first = buildConnectionDispositionReceipt({ candidates: [candidate], priorConnections: [], dispositions: [disposition], acceptedConnections: [] });
    const second = buildConnectionDispositionReceipt({ candidates: [candidate], priorConnections: [], dispositions: [disposition], acceptedConnections: [] });
    expect(first).toEqual(second);
    expect(first.receiptHash).toMatch(/^sha256:/);
  });

  it("accepts a historical relation only when the proposed payload is byte-for-byte identical", () => {
    const historical = { ...connection, key: "old" };
    const receipt = buildConnectionDispositionReceipt({
      candidates: [],
      priorConnections: [prior],
      dispositions: [{
        candidateKey: null,
        priorRef: { routeKey: prior.ref.routeKey, connectionKey: prior.ref.connectionKey },
        disposition: "accepted",
        proposedConnection: historical,
        reason: "历史关系仍有完整来源支持。",
      }],
      acceptedConnections: [historical],
    });
    expect(receipt.acceptedRelations[0]?.connectionHash).toBe(hashCanonical(historical));
  });
});
