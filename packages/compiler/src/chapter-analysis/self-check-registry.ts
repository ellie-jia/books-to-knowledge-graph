export const SELF_CHECK_REGISTRY = {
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
} as const;

export type SelfCheckId = keyof typeof SELF_CHECK_REGISTRY;
export type SelfCheckKind = (typeof SELF_CHECK_REGISTRY)[SelfCheckId]["kind"];

function appliesToScope(id: SelfCheckId, scope: "view_guides" | "source_changes"): boolean {
  return (SELF_CHECK_REGISTRY[id].scopes as readonly string[]).includes(scope);
}

export function assertSelfChecksForScope(scope: "view_guides" | "source_changes", ids: readonly string[]): void {
  const allowed = ids.map((id) => {
    const entry = SELF_CHECK_REGISTRY[id as SelfCheckId];
    if (!entry || !appliesToScope(id as SelfCheckId, scope)) throw new Error(`Invalid self-check ${id} for scope ${scope}`);
    return id;
  });
  if (new Set(allowed).size !== allowed.length) throw new Error("Self-check IDs must be unique");
}

export function requiredSelfChecks(
  scope: "view_guides" | "source_changes",
  options: { readonly includeChapterAnalysis?: boolean } = {},
): SelfCheckId[] {
  return (Object.keys(SELF_CHECK_REGISTRY) as SelfCheckId[]).filter((id) => {
    if (!appliesToScope(id, scope)) return false;
    if (scope === "source_changes" && options.includeChapterAnalysis === false) {
      return !id.startsWith("chapter_") && id !== "no_isolated_left_unreviewed";
    }
    return true;
  });
}
