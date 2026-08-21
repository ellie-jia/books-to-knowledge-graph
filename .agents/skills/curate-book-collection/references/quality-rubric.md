# Quality rubric

For each Digest semantic unit, record exactly one private `PromotionAssessment`. The decision is
`reuse_node`, `create_node`, or `keep_in_digest`; selected decisions must carry explicit evidence,
mapping and value signals. `profile_cap_deferred` is a valid upper-bound outcome and is not a
failure. `convergenceCandidateRefs` must identify the exact many-to-one group; supporting references
do not consume a promotion slot.

Book Map quality is measured by semantic coverage, never by filling a node quota. Every top-level
Digest concept, method, and mechanism is a core candidate. A core candidate must either be selected
as a node or occur in exactly one selected assessment's `supportingCandidateRefs`. The latter means
that the selected node fully represents that semantic unit; Compiler projects the selected node
back into the covered Digest unit. Conditions and limitations may remain Digest-only. Never use a
blanket `chapter_specific_detail` rationale to hide an uncovered core candidate, and never list a
supporting reference unless the selected node actually communicates that knowledge.

Compiler checks schema, source resolution, one-to-one accounting, core semantic coverage, deterministic ordering, caps,
duplicate identities, dangling references, connection disposition closure, guide resolution, safety scans and
portable quote budgets. The Agent does not fill in counts or pass/fail flags: it submits only the Compiler-issued
`factsHash` and sparse explanatory `notes`. The Agent attests only semantic judgments: standalone value,
actionable/explanatory value, reusability, and cross-chapter/cross-book support. Do not emit raw
text, confidence scores, probabilities, hidden reasoning, domain-specific reserved keys, or model
provider internals in portable output.
## Theme summary grounding

Every Book Map theme has a portable two-to-three-sentence summary of 40–320 graphemes.
The summary explains the shared scope and the unifying logic or practical value; a third
sentence may record a boundary or misuse warning. It is grounded only in the theme's
member-node evidence: each theme `sourceRefs` entry must belong to the union of those
members' source refs. Do not quote source text, claim exhaustive book coverage, or build a
summary by joining a title or node summaries. A single theme swallowing the whole Book Map while its node
summaries are substantially repetitive is a non-waivable hard failure and must be fixed before publication.

For every affected theme, the Book Maps stage records one private semantic assessment with
scope, unifying logic, boundary review, grounding, and book-specific notes. Quality Review
may add a `theme-summary-grounding` note, but Compiler owns the exact validated count; an aggregate note never
replaces those per-theme records.
