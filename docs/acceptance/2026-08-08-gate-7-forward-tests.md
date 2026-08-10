# Gate 7 clean-forward observations

Date: 2026-08-10

This record separates semantic forward work from deterministic protocol tests. It contains no raw
chapter text and no hidden model reasoning.

## Environments exercised

- Deterministic one-book replay: generated `urban-balcony-gardening` EPUB, local execution, no
  provider and no network dependency.
- Deterministic two-book replay: generated `urban-balcony-gardening` and `soil-ecosystems` EPUBs,
  local execution, no provider and no network dependency.
- Clean semantic run: repository Skill `curate-book-collection`, two generated non-negotiation
  EPUBs, `standard` profile, local host Agent, no external LLM API.

The deterministic replays start from request-bound workflow data and prove orchestration,
containment, resumability and byte-level repeatability. They do not reuse the formal semantic
answers and therefore do not claim to evaluate model generalization.

## Observed failures and generic corrections

1. A fresh build initially lacked a complete candidate bootstrap for Agent-owned semantic files.
   The bootstrap now seeds only confirmed identity and source bindings; it does not fabricate a
   placeholder node.
2. Later Agent stages initially had no whole-run transfer authorization. The generation request now
   binds a bounded `curationTransferManifest`; every stage request carries that manifest hash and
   validates its actual input bytes against the confirmed stage ceiling.
3. Promotion projection could be interrupted after one candidate file changed. The Compiler now
   writes a complete private finalization plan before applying Digest projections, receipts and the
   curation lock, so the same validation can resume idempotently.
4. A quality review could become stale after it passed. The review now binds the quality-stage input
   hash and publication authorization recomputes the same snapshot before allowing Gate 7.
5. The legacy formal publish gate only understood the negotiation fixture. Published E2E now passes
   a terminal Agent run explicitly; the Compiler verifies its Gate 7 evidence while leaving Gate 1
   mandatory for unrelated routes.

## Observable results

| Journey | Result |
|---|---|
| One-book protocol | Passed; no pair assessment or fabricated cross-book output |
| Two-book protocol | Passed; exactly one unordered book pair assessed |
| Repeated two-book protocol | Passed; private workflow snapshot was byte-identical |
| Resume after stage boundary | Passed through request/progress hashes; completed stage was not rerun |
| Candidate drift after quality review | Rejected before publication authorization |
| Formal semantic run | Published `regenerative-growing--477e79` with 8 ChapterDigests, 8 selected nodes, 1 supported cross-book relation and 2 presentations |
| Source-unchanged semantic recuration | Passed a new recuration and generation confirmation, reran five semantic stages, preserved Parser/Book Package bytes and published revision 5 |
| Web-shell republish | Atomically refreshed the same run's receipt; post-publish `open_collection` matched the current root report fingerprint |
| Published browser journey | Passed against rebuilt root `dist`, with no route mocks |
| Accessibility | Passed mobile overflow, keyboard focus and axe serious/critical checks after correcting seven AA contrast failures |

The formal run produced only `create_node` promotion decisions. `reuse_node` and
`keep_in_digest` were absent because this was a fresh, compact corpus and every selected semantic
unit mapped to a distinct defensible node; no categories were fabricated to satisfy a quota.

The formal corpus remains below the `quick` node ceiling, so it cannot honestly demonstrate a
`profile_inactive` identity. The deep/quick/deep restoration rule is instead exercised by the
deterministic identity-ledger regression fixture, which deliberately contains enough candidates to
cross that boundary.

## Limits of this evidence

This Gate proves that a contract-compliant EPUB folder can use the generic workflow. It does not
prove that every corpus will yield the same semantic quality or number of relations, and it does not
cover non-EPUB formats, sentence-level exhaustive extraction, or large-graph visual scaling.
