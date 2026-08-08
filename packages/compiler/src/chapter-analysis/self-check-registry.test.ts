import { describe, expect, it } from "vitest";
import { assertSelfChecksForScope, requiredSelfChecks, SELF_CHECK_REGISTRY } from "./self-check-registry.js";

describe("SELF_CHECK_REGISTRY", () => {
  it("pins the exact registry shape (id, kind, scopes)", () => {
    expect(SELF_CHECK_REGISTRY).toEqual({
      connections_resolve: { kind: "deterministic", scopes: ["source_changes"] },
      sources_resolve: { kind: "deterministic", scopes: ["source_changes"] },
      guides_validate: { kind: "deterministic", scopes: ["view_guides", "source_changes"] },
      guides_evidence_closed: { kind: "deterministic", scopes: ["view_guides", "source_changes"] },
      guides_only_changed: { kind: "deterministic", scopes: ["view_guides"] },
      no_isolated_left_unreviewed: { kind: "agent_semantic", scopes: ["source_changes"] },
      chapter_digest_schema_valid: { kind: "deterministic", scopes: ["source_changes"] },
      chapter_candidate_disposition_complete: { kind: "deterministic", scopes: ["source_changes"] },
      chapter_sources_resolve: { kind: "deterministic", scopes: ["source_changes"] },
      chapter_promotions_resolve: { kind: "deterministic", scopes: ["source_changes"] },
      chapter_source_faithfulness: { kind: "agent_semantic", scopes: ["source_changes"] },
      chapter_promotion_selection_reasonable: { kind: "agent_semantic", scopes: ["source_changes"] },
      chapter_relation_changes_reviewed: { kind: "agent_semantic", scopes: ["source_changes"] },
      chapter_discarded_candidates_reviewed: { kind: "agent_semantic", scopes: ["source_changes"] },
    });
  });

  it("lists the four chapter deterministic IDs in registry order", () => {
    const chapterDeterministic = Object.entries(SELF_CHECK_REGISTRY)
      .filter(([id, entry]) => id.startsWith("chapter_") && entry.kind === "deterministic")
      .map(([id]) => id);
    expect(chapterDeterministic).toEqual([
      "chapter_digest_schema_valid",
      "chapter_candidate_disposition_complete",
      "chapter_sources_resolve",
      "chapter_promotions_resolve",
    ]);
  });

  it("lists the five agent_semantic IDs applicable to source_changes in registry order", () => {
    const agentSemantic = Object.entries(SELF_CHECK_REGISTRY)
      .filter(([, entry]) => entry.kind === "agent_semantic" && (entry.scopes as readonly string[]).includes("source_changes"))
      .map(([id]) => id);
    expect(agentSemantic).toEqual([
      "no_isolated_left_unreviewed",
      "chapter_source_faithfulness",
      "chapter_promotion_selection_reasonable",
      "chapter_relation_changes_reviewed",
      "chapter_discarded_candidates_reviewed",
    ]);
  });
});

describe("requiredSelfChecks", () => {
  it("returns exactly the three guide checks for view_guides, in registry order", () => {
    expect(requiredSelfChecks("view_guides")).toEqual(["guides_validate", "guides_evidence_closed", "guides_only_changed"]);
  });

  it("includes every check whose scopes list source_changes, in registry order", () => {
    const result = requiredSelfChecks("source_changes");
    expect(result).toEqual([
      "connections_resolve",
      "sources_resolve",
      "guides_validate",
      "guides_evidence_closed",
      "no_isolated_left_unreviewed",
      "chapter_digest_schema_valid",
      "chapter_candidate_disposition_complete",
      "chapter_sources_resolve",
      "chapter_promotions_resolve",
      "chapter_source_faithfulness",
      "chapter_promotion_selection_reasonable",
      "chapter_relation_changes_reviewed",
      "chapter_discarded_candidates_reviewed",
    ]);
  });
});

describe("assertSelfChecksForScope", () => {
  it("accepts a valid set for view_guides", () => {
    expect(() => assertSelfChecksForScope("view_guides", ["guides_validate", "guides_evidence_closed", "guides_only_changed"])).not.toThrow();
  });

  it("accepts a valid set for source_changes", () => {
    expect(() => assertSelfChecksForScope("source_changes", ["connections_resolve", "sources_resolve"])).not.toThrow();
  });

  it("rejects an unknown check ID", () => {
    expect(() => assertSelfChecksForScope("source_changes", ["not_a_real_check"])).toThrow(/Invalid self-check/);
  });

  it("rejects a check whose scope does not include the given scope", () => {
    // guides_only_changed only applies to view_guides, not source_changes
    expect(() => assertSelfChecksForScope("source_changes", ["guides_only_changed"])).toThrow(/Invalid self-check/);
  });

  it("rejects a check valid for view_guides when asserted against source_changes", () => {
    expect(() => assertSelfChecksForScope("view_guides", ["chapter_digest_schema_valid"])).toThrow(/Invalid self-check/);
  });

  it("rejects duplicate IDs", () => {
    expect(() => assertSelfChecksForScope("source_changes", ["connections_resolve", "connections_resolve"])).toThrow(/unique/);
  });

  it("accepts an empty list", () => {
    expect(() => assertSelfChecksForScope("source_changes", [])).not.toThrow();
  });
});
