import { describe, expect, it } from "vitest";
import {
  advancePlanBIdentityLedger,
  initializePlanBIdentityLedger,
  planBIdentityLedgerId,
  type PlanBIdentityBinding,
  type PlanBIdentityLedger,
} from "./identity-ledger.js";

const KNOWLEDGE_A = `bk_${"a".repeat(64)}`;
const KNOWLEDGE_B = `bk_${"b".repeat(64)}`;

function binding(knowledgeId: string, itemKey: string): PlanBIdentityBinding {
  return { knowledgeId, itemKey };
}

function candidateRuntimeIdentities(): Record<string, PlanBIdentityBinding> {
  return {
    "shared-ground": binding(KNOWLEDGE_A, "shared-ground"),
    "escalate-when-blocked": binding(KNOWLEDGE_A, "escalate-when-blocked"),
  };
}

function canonicalCandidateBindings(): Record<string, PlanBIdentityBinding> {
  return candidateRuntimeIdentities();
}

function candidateUsing(key: string): Record<string, PlanBIdentityBinding> {
  return { [key]: binding(KNOWLEDGE_B, key) };
}

function planBLedgerWithRetiredKey(key: string): PlanBIdentityLedger {
  const initial = initializePlanBIdentityLedger({ [key]: binding(KNOWLEDGE_A, key) });
  return advancePlanBIdentityLedger(initial, {});
}

function planBLedgerWithActiveBinding(key: string, knowledgeId: string): PlanBIdentityLedger {
  return initializePlanBIdentityLedger({ [key]: binding(knowledgeId, key) });
}

function candidateBinding(key: string, knowledgeId: string): Record<string, PlanBIdentityBinding> {
  return { [key]: binding(knowledgeId, key) };
}

describe("Plan B identity ledger", () => {
  it("starts Plan B identity history from the accepted candidate", () => {
    const next = initializePlanBIdentityLedger(candidateRuntimeIdentities());
    expect(next.previousLedgerId).toBeNull();
    expect(next.retiredKeys).toEqual([]);
    expect(next.activeBindings).toEqual(canonicalCandidateBindings());
  });

  it("rejects retired-key reuse in a later Plan B build", () => {
    const previous = planBLedgerWithRetiredKey("shared-ground");
    expect(previous.retiredKeys).toEqual(["shared-ground"]);
    expect(() => advancePlanBIdentityLedger(previous, candidateUsing("shared-ground"))).toThrow(
      "retired_identity_key_reused",
    );
  });

  it("allows an active key to advance to a new immutable knowledge object", () => {
    const previous = planBLedgerWithActiveBinding("shared-ground", KNOWLEDGE_A);
    const next = advancePlanBIdentityLedger(previous, candidateBinding("shared-ground", KNOWLEDGE_B));
    expect(next.activeBindings["shared-ground"]!.knowledgeId).toBe(KNOWLEDGE_B);
    expect(next.retiredKeys).toEqual([]);
  });

  it("retires a key that silently disappears from a later candidate", () => {
    const previous = initializePlanBIdentityLedger(candidateRuntimeIdentities());
    const next = advancePlanBIdentityLedger(previous, { "shared-ground": binding(KNOWLEDGE_A, "shared-ground") });
    expect(next.retiredKeys).toEqual(["escalate-when-blocked"]);
    expect(Object.keys(next.activeBindings)).toEqual(["shared-ground"]);
  });

  it("accepts a brand new key that never appeared before", () => {
    const previous = initializePlanBIdentityLedger({ "shared-ground": binding(KNOWLEDGE_A, "shared-ground") });
    const next = advancePlanBIdentityLedger(previous, {
      "shared-ground": binding(KNOWLEDGE_A, "shared-ground"),
      "new-key": binding(KNOWLEDGE_B, "new-key"),
    });
    expect(next.retiredKeys).toEqual([]);
    expect(Object.keys(next.activeBindings).sort()).toEqual(["new-key", "shared-ground"]);
  });

  it("chains previousLedgerId across advances and accumulates retired keys without duplicates", () => {
    const gen0 = initializePlanBIdentityLedger({ a: binding(KNOWLEDGE_A, "a"), b: binding(KNOWLEDGE_A, "b") });
    const gen1 = advancePlanBIdentityLedger(gen0, { a: binding(KNOWLEDGE_A, "a") }); // retires b
    expect(gen1.previousLedgerId).toBe(planBIdentityLedgerId(gen0));
    const gen2 = advancePlanBIdentityLedger(gen1, {}); // retires a too
    expect(gen2.previousLedgerId).toBe(planBIdentityLedgerId(gen1));
    expect(gen2.retiredKeys).toEqual(["a", "b"]);
    expect(() => advancePlanBIdentityLedger(gen2, { b: binding(KNOWLEDGE_B, "b") })).toThrow(
      "retired_identity_key_reused",
    );
  });
});
