# Gate 8c Collection Skill behavior evaluation

Status: `isolation_unavailable`

The formal run was re-prepared on 2026-08-12 after the exhaustive dependency budget was aligned with the current 66-chapter catalog. Its run id is `run_7c503ff05592269d90bea98689bb2a5b` and its suite hash is `sha256:552fea5d128bbcb67d0662e32352e598107c7375bbebb090674ad9ee462c2def`.

Preparation produced the ten checked-in formal cases and 14 producer attempt roots. The producer requests expose only the request, case-independent producer contract, bound Skill root and fixed submission path. The two single-book cases bind the private `advantage` projection and are not published.

Gate execution did not proceed to producer or reviewer tasks: this host does not provide a fresh task/conversation runner with the exact filesystem allowlists and host-owned isolation receipts required by the product contract. Per Gate 8c policy, no instruction-only substitute was dispatched and no producer/reviewer response was fabricated. `validate` therefore must remain non-passing with `isolation_unavailable` until a capable host attests every attempt.

No answer prose, source excerpts, private reviewer notes or `.work/skill-evaluations/**` artifacts are recorded in Git. `declaredFilesRead` is intentionally not reported here because no producer ran; when the gate is executed it must be reported as declared dependency footprint, never as an observed access trace.
