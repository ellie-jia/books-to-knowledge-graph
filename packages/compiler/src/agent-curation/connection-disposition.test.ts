import { describe, expect, it } from "vitest";
import type { Connection, ConnectionCandidate } from "@bkg/schema";
import type { PriorConnection } from "./prior-connections.js";
import { hashCanonical } from "../fingerprint.js";
import { assertConnectionDispositionPriorAuthoritySnapshot, assertConnectionDispositionReceiptHash, buildConnectionDispositionReceipt, validateConnectionDispositionClosure } from "./connection-disposition.js";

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
const priorAuthoritySnapshotHash = `sha256:${"b".repeat(64)}`;
const contractFor = (candidates: readonly ConnectionCandidate[]) => ({
  mode: "exhaustive" as const,
  deterministicCandidateSetHash: hashCanonical(candidates.map((entry) => entry.candidateKey)),
  agentSupplementThemePairs: [],
});

describe("connection disposition closure", () => {
  it("requires exactly one disposition for every candidate and related prior", () => {
    const dispositions = [
      { candidateKey: candidate.candidateKey, priorRef: null, supplementThemeRefs: null, disposition: "accepted" as const, proposedConnection: connection, reason: "已形成跨书关系。" },
      { candidateKey: null, priorRef: { routeKey: prior.ref.routeKey, connectionKey: prior.ref.connectionKey }, supplementThemeRefs: null, disposition: "rejected" as const, proposedConnection: null, reason: "历史关系不再成立。" },
    ];

    expect(() => validateConnectionDispositionClosure({ ...contractFor([candidate]), candidates: [candidate], priorConnections: [prior], priorAuthoritySnapshotHash, dispositions, acceptedConnections: [connection] })).not.toThrow();
    expect(() => validateConnectionDispositionClosure({ ...contractFor([candidate]), candidates: [candidate], priorConnections: [prior], priorAuthoritySnapshotHash, dispositions: dispositions.slice(0, 1), acceptedConnections: [connection] })).toThrow(/missing/i);
    expect(() => validateConnectionDispositionClosure({ ...contractFor([candidate]), candidates: [candidate], priorConnections: [prior], priorAuthoritySnapshotHash, dispositions: [...dispositions, dispositions[0]!], acceptedConnections: [connection] })).toThrow(/duplicate/i);
  });

  it("rejects unknown candidates or priors and exact-equality drift", () => {
    const accepted = { candidateKey: candidate.candidateKey, priorRef: null, supplementThemeRefs: null, disposition: "accepted" as const, proposedConnection: connection, reason: "成立。" };
    expect(() => validateConnectionDispositionClosure({ ...contractFor([candidate]), candidates: [candidate], priorConnections: [], priorAuthoritySnapshotHash, dispositions: [{ ...accepted, candidateKey: "unknown" }], acceptedConnections: [] })).toThrow(/unknown/i);
    expect(() => validateConnectionDispositionClosure({ ...contractFor([candidate]), candidates: [candidate], priorConnections: [], priorAuthoritySnapshotHash, dispositions: [accepted], acceptedConnections: [{ ...connection, title: "改写" }] })).toThrow(/exact/i);
  });

  it("computes a deterministic receipt hash in the Compiler", () => {
    const disposition = { candidateKey: candidate.candidateKey, priorRef: null, supplementThemeRefs: null, disposition: "rejected" as const, proposedConnection: null, reason: "证据不足。" };
    const first = buildConnectionDispositionReceipt({ ...contractFor([candidate]), candidates: [candidate], priorConnections: [], priorAuthoritySnapshotHash, dispositions: [disposition], acceptedConnections: [] });
    const second = buildConnectionDispositionReceipt({ ...contractFor([candidate]), candidates: [candidate], priorConnections: [], priorAuthoritySnapshotHash, dispositions: [disposition], acceptedConnections: [] });
    expect(first).toEqual(second);
    expect(first.receiptHash).toMatch(/^sha256:/);
    expect(() => assertConnectionDispositionReceiptHash(first)).not.toThrow();
    expect(() => assertConnectionDispositionReceiptHash({ ...first, receiptHash: `sha256:${"c".repeat(64)}` })).toThrow(/hash/);
    expect(() => assertConnectionDispositionPriorAuthoritySnapshot(first, priorAuthoritySnapshotHash)).not.toThrow();
    expect(() => assertConnectionDispositionPriorAuthoritySnapshot(first, `sha256:${"d".repeat(64)}`)).toThrow(/priorAuthoritySnapshotHash/);
  });

  it("accepts a historical relation only when the proposed payload is byte-for-byte identical", () => {
    const historical = { ...connection, key: "old" };
    const receipt = buildConnectionDispositionReceipt({
      ...contractFor([]),
      candidates: [],
      priorConnections: [prior],
      priorAuthoritySnapshotHash,
      dispositions: [{
        candidateKey: null,
        priorRef: { routeKey: prior.ref.routeKey, connectionKey: prior.ref.connectionKey },
        supplementThemeRefs: null,
        disposition: "accepted",
        proposedConnection: historical,
        reason: "历史关系仍有完整来源支持。",
      }],
      acceptedConnections: [historical],
    });
    expect(receipt.acceptedRelations[0]?.connectionHash).toBe(hashCanonical(historical));
  });

  it("lets an Agent disposition address a supplement by scoped theme refs while Compiler derives its key", () => {
    const supplementCandidate: ConnectionCandidate = {
      ...candidate,
      candidateKey: "candidate-supplement",
      origin: "agent_supplement",
      supplementReason: "不同措辞表达了同一行动反馈回路。",
    };
    const supplement = [{ themeRefs: supplementCandidate.themeRefs, reason: supplementCandidate.supplementReason! }];
    const receipt = buildConnectionDispositionReceipt({
      mode: "retrieval",
      deterministicCandidateSetHash: hashCanonical([]),
      agentSupplementThemePairs: supplement,
      candidates: [supplementCandidate],
      priorConnections: [],
      priorAuthoritySnapshotHash,
      dispositions: [{
        candidateKey: null,
        priorRef: null,
        supplementThemeRefs: supplementCandidate.themeRefs,
        disposition: "rejected",
        proposedConnection: null,
        reason: "目录层面相关，但节点证据不足。",
      }],
      acceptedConnections: [],
    });

    expect(receipt.finalCandidateSetHash).toBe(hashCanonical([supplementCandidate.candidateKey]));
    expect(receipt.agentSupplementThemePairs).toEqual(supplement);
  });
});
