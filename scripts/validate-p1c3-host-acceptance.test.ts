import { describe, expect, it } from "vitest";
import { validateP1C3HostAcceptance, type HostAcceptanceReceipt } from "./validate-p1c3-host-acceptance.js";

const hash = `sha256:${"a".repeat(64)}`;

function receipt(overrides: Partial<HostAcceptanceReceipt> = {}): HostAcceptanceReceipt {
  return {
    schemaVersion: 1,
    guaranteeLevel: "workflow_order_only",
    observation: "two_user_turns_observed",
    turns: [
      { turnId: "turn-1", role: "user", events: [{ kind: "presentation", turnId: "turn-1" }, { kind: "agent_turn_ended", turnId: "turn-1" }] },
      { turnId: "turn-2", role: "user", events: [{ kind: "approval", turnId: "turn-2" }] },
    ],
    presentation: {
      path: ".work/collections/run_x/confirmations/generation-presentation-0000.json",
      hash,
      candidateBooks: [{ bookKey: "book-a", title: "Book A" }],
      skillDestinationChoices: [{ root: ".agents/skills", skillOutputPath: ".agents/skills/fixture", recommended: true }],
      selectedSkillOutputPath: ".agents/skills/fixture",
      displayedFieldHashes: { candidateBooks: hash, skillDestinationChoices: hash },
    },
    decision: {
      path: ".work/collections/run_x/decisions/generation-decision.json",
      hash,
      expectedHash: hash,
      presentationHash: hash,
      requestHash: hash,
      turnId: "turn-2",
      selectedSkillOutputPath: ".agents/skills/fixture",
    },
    forbiddenBeforeApproval: [],
    ...overrides,
  };
}

describe("P1-C3 host acceptance validator", () => {
  it("accepts workflow-order evidence and distinguishes observed two-turn evidence", () => {
    expect(validateP1C3HostAcceptance(receipt()).observation).toBe("two_user_turns_observed");
    expect(validateP1C3HostAcceptance({ ...receipt(), observation: "NOT_RUN", turns: [] }).observation).toBe("NOT_RUN");
  });

  it("rejects presentation and approval in the same user turn", () => {
    expect(() => validateP1C3HostAcceptance(receipt({
      turns: [
        { turnId: "turn-1", role: "user", events: [{ kind: "presentation", turnId: "turn-1" }, { kind: "agent_turn_ended", turnId: "turn-1" }] },
        { turnId: "turn-2", role: "user", events: [{ kind: "approval", turnId: "turn-2" }] },
      ],
      decision: { ...receipt().decision, turnId: "turn-1" },
    }))).toThrow(/different, ordered user turns/);
  });

  it("rejects any approval event in the first user turn", () => {
    const value = receipt();
    value.turns[0]!.events.push({ kind: "approval", turnId: "turn-1" });
    expect(() => validateP1C3HostAcceptance(value)).toThrow(/forbidden in the first user turn/);
  });

  it("rejects an end-turn before presentation", () => {
    const value = receipt();
    value.turns[0]!.events = [
      { kind: "agent_turn_ended", turnId: "turn-1" },
      { kind: "presentation", turnId: "turn-1" },
    ];
    expect(() => validateP1C3HostAcceptance(value)).toThrow(/presentation must be the first/);
  });

  it("rejects a second-turn event before approval", () => {
    const value = receipt();
    value.turns[1]!.events = [
      { kind: "decision_write", turnId: "turn-2", path: ".work/decision.json" },
      { kind: "approval", turnId: "turn-2" },
    ];
    expect(() => validateP1C3HostAcceptance(value)).toThrow(/approval must be the first/);
  });

  it("rejects a missing end-turn marker", () => {
    const value = receipt();
    value.turns[0]!.events = [{ kind: "presentation", turnId: "turn-1" }];
    expect(() => validateP1C3HostAcceptance(value)).toThrow(/missing end-turn/);
  });

  it("rejects semantic writes before approval", () => {
    const value = receipt();
    value.turns[0]!.events.push({ kind: "semantic_write", turnId: "turn-1", path: ".work/curation.json" });
    expect(() => validateP1C3HostAcceptance(value)).toThrow(/pre-approval/);
  });

  it("rejects stale decision hash and a decision bound to another presentation", () => {
    expect(() => validateP1C3HostAcceptance(receipt({ decision: { ...receipt().decision, hash: `sha256:${"b".repeat(64)}` } }))).toThrow(/stale/);
    expect(() => validateP1C3HostAcceptance(receipt({ decision: { ...receipt().decision, presentationHash: `sha256:${"b".repeat(64)}` } }))).toThrow(/presentation hash/);
  });

  it("rejects missing paths and destination options through the strict schema", () => {
    const missingPath = structuredClone(receipt());
    delete missingPath.presentation.path;
    expect(() => validateP1C3HostAcceptance(missingPath)).toThrow();
    const missingOption = structuredClone(receipt());
    missingOption.presentation.skillDestinationChoices = [];
    expect(() => validateP1C3HostAcceptance(missingOption)).toThrow();
  });
});
