# Gate 4 fixtures — design rationale

This directory has no code of its own; it exists to document the design decisions behind
`../gate-4-fixtures.ts` and `../gate-4.test.ts` (P0-F plan Task 18) in one place, since the
reasoning spans several other modules' contracts and isn't obvious from any single file.

## Why real subprocesses, never mocked

Every fixture here spawns a real EPUB, a real `analyze` subprocess, and a real `curate
lock-internal` subprocess (via `lockBook`/`prepareBookLock`), rather than hand-writing
`compiled/books/<bookKey>/*.json` or `anchors.lock.json` directly. Earlier tasks in this plan
(15 and 16) hand-rolled fixtures and repeatedly hit real schema/cross-language contract bugs that
only a real subprocess call surfaces — fabricated anchor IDs, fingerprints, or `chapterHint`/
`quoteHint` values that don't correspond to real parsed content all pass a naive schema check but
fail the actual resolver. Gate 4 is specifically an integration suite; mocking the pieces it exists
to integrate would defeat its purpose.

One exception: `RunPublishDeps.assertGate1PassedForPublish` stays a permissive no-op test double
in every fixture here (mirroring `publication/publish.test.ts`'s own `noopGate1`), because Gate 1
semantic evaluation is a separate, already-tested concern (P0-C) that no Task 18 bullet touches.
Constructing a real `gate-1-assessment.yaml`/`gate-1-report.json` pair for every scenario would add
a large amount of unrelated setup for zero additional coverage here.

By contrast, `getAnchorResolverFingerprint` must always resolve to the *real* current fingerprint
(`realAnchorResolverFingerprint` in `gate-4-fixtures.ts`) — `lockBook` feeds it straight into the
real `curate lock-internal` subprocess, which validates it against its own
`resolver_fingerprint(DEFAULT_RESOLVER_CONFIG)` and rejects any mismatch outright.

## Why `chapterHint`/`rangeHint`/`quoteHint` are load-bearing, not decorative

`source_hints.py::resolve_source_hints` has no fuzzy chapter matching and no positional fallback:
`chapterHint` must exactly (after normalization) match one real chapter title, `rangeHint` must
fall within that chapter's real anchor count, and `quoteHint` must be a real substring of the text
spanned. `buildRealEpub`'s nav labels are always `第{i}章 ${bookKey}` and `bookMapYaml`'s
`chapterHint` is built to match that exactly — the two must stay in lockstep, or `lockBook` fails
with `chapterHint 必须唯一命中一个章节` (as happened during this fixture's own development).

`buildRealEpub` additionally keeps chapter 1's very first paragraph — the one anchor
`bookMapYaml`'s fixed `rangeHint: "p001-p001"` declares — pinned to `bookKey`'s exact original text
regardless of the `variant` parameter. A "modified" scenario that changes *that* paragraph's bytes
makes the real anchor-resolver unable to find an `unchanged` match for the confirmed anchor,
isolating the source and (transitively) dropping any cross-book connection through it — a correct
outcome for a book whose curated excerpt no longer exists, but not what a plain "content changed
elsewhere" scenario should exercise. Use `buildRealEpub(path, bookKey, variant)` with a different
`variant` to simulate a realistic content change that still migrates cleanly.

## Two bootstrap paths, deliberately not one

- `bootstrapPublishedCollection` writes real, authoritative books and curation directly (never
  through `build-coordinator.ts`) and calls `runPublish` — the CLI-facing, non-run-aware publish
  entrypoint. This is necessary because `build-coordinator.ts`'s own scope (Task 15) deliberately
  stops at `awaiting_confirmation`/handoff and never reaches an actual publish; there is no
  coordinator path from a fresh `build` all the way to committed authority.
- `finalizeReadyRun` (paired with `resolveUpdateRunToReadyToPublish`/
  `confirmCurationAndAdvanceToReadyToPublish`) drives an `update-coordinator.ts` run that has
  already reached `ready_to_publish` the rest of the way to a *real* commit, through the actual
  production finalizer (`finalizeWorkflowRun`/`publishWorkflowCandidateWithReceipt`, Task 12/13) —
  deliberately **not** `runPublicationOverlayUnderLock` (`publication/overlay.ts`) directly.

That distinction is load-bearing, not stylistic: `runPublicationOverlayUnderLock` only ever
produces `dist/`+`local-sources/`+the Skill mirror — verified empirically during this fixture's own
development, publishing a modified book through it left authority's own
`compiled/books/<bookKey>/manifest.json` at its old bytes even though `dist/` correctly reflected
the new content. It never promotes a workflow run's own candidate `compiled/books/<bookKey>`,
`curation/books/<bookKey>`, or `curation/collections/<routeKey>` into authority's persistent
directories. `finalizeWorkflowRun`'s own target set (`computeWorkflowTransactionTargets`)
explicitly includes `compiled-book`/`book-curation`/`collection-curation` targets alongside `dist`
— it is the only mechanism that makes a workflow run's candidate content become the new authority,
atomically with `dist/`, in the same transaction. That atomicity is exactly what the fault-injection
matrix below needs: a crash between "authority curation updated" and "dist updated" must never be
observable as a real inconsistency. `finalizeReadyRun` does not itself CAS the run-store to
`published` for a caller that supplies its own `run`/`runId` across multiple attempts (a
fault-injection test's own retry) — assert on the `FinalizeWorkflowRunResult.outcome` it returns,
or re-read the run via `readReadyToPublishRun`, rather than assuming `published` happened.

## `awaiting_curation` → `ready_to_publish` has no coordinator function, by design

No file in this codebase advances a run out of `awaiting_curation` — `curation-handoff.ts` (Task 8)
only validates the *contract* an Agent's submission must satisfy
(`assertSubmissionMatchesRequest`/`assertCurationCompleteMatchesCandidateDiff`); confirming a real
Agent's semantic edits is inherently interactive and out of scope for a deterministic coordinator.
`confirmCurationAndAdvanceToReadyToPublish` fills this gap the same way
`finalize-run.test.ts`'s own `createReadyToPublishRun` fixture does at the *next* state — a direct
`casAdvanceRun`, not a production entrypoint. Its CAS `previousHash` must be
`computeRunHash(run)` (the hash of the run passed in), never `run.previousHash` (which already
points one revision further back) — getting this backwards produces a `RunConcurrencyError` that
looks like a real race but is actually just an off-by-one in which hash to advance from.

## A real cross-task bug this suite found

`seedCandidateCurationForUpdate` (Task 8) unconditionally overwrote a book's entire candidate
curation directory — including `anchors.lock.json` — with a fresh copy from authority, even when
`processConditionalAnalyze` (Task 16, `update-coordinator.ts`) had already written a freshly
migrated candidate lock for that exact book earlier in the same run. The result: a candidate Book
Package reflecting new content paired with a stale lock still recording the old `sourceSha256`,
rejected at actual publish time by `inspectFormalLockSources` with `lock 的 migration.sourceSha256
与当前 Book Package 不一致`. Neither Task 8's nor Task 16's own unit tests caught this because
neither drove a modified book all the way to a real publish — exactly the gap Task 18 exists to
close. Fixed in `curation-handoff.ts`: `seedCandidateCurationForUpdate` now skips re-copying
`anchors.lock.json` for any book whose candidate curation directory already has one.

The added-book journey found the complementary boundary bug: the first implementation generated a
new book's lock by temporarily writing its Book Map and lock into authority, then copying them back
to the run. That made a failed run leave unpublished authority orphans. The `create` lock plan now
reads the Book Map from the run-local candidate curation root, while its previous-lock CAS remains
anchored to authority. Gate 4 therefore exercises a genuinely candidate-only new book until the
single publication transaction commits it.

## Fault injection: five real crash points, one surprising non-crash

`finalizeReadyRun`/`driveUpdateRunToPublish` accept an optional `onStep` (forwarded verbatim to
`finalizeWorkflowRun` → `publishWorkflowCandidateWithReceipt` → the transaction engine's own
`TransactionStepHook`, see `publication/transaction.ts`), plus two fixture-only step labels —
`"candidate-content-assembled"` and `"web-assets-scanned"` — emitted from inside
`finalizeReadyRun`'s own `writeNonReceiptCandidateFiles`, strictly before any transaction begins.
Throwing from `onStep` simulates an in-process fault (e.g. a disk I/O error) at that exact point;
it is a different, complementary technique from `publication/transaction.test.ts`'s own
`SIGKILL`-based suite, which simulates the process itself dying and can therefore observe recovery
paths an in-process throw never reaches (see below).

The real, multi-book Gate 4 matrix (`gate-4.test.ts`'s "fault injection" describe block) exercises
one crash point per stage the plan calls out — Web build, artifact scan, candidate seal, target
promote, cleanup — and asserts real byte-for-byte preservation of every untouched book/target
across the fault, using `readReadyToPublishRun` to re-fetch the still-`ready_to_publish` run for a
same-run retry (a genuine resume never re-resolves Skill choice or generation confirmation, so the
test doesn't either — see `resolveUpdateRunToReadyToPublish`/`readReadyToPublishRun`'s own doc
comments):

- **Web build / artifact scan** (`candidate-content-assembled`/`web-assets-scanned`): both fire
  before `beginPublicationTransaction` has promoted anything — a fault here just makes
  `writeNonReceiptCandidateFiles` throw, and `publishWorkflowCandidateWithReceipt`'s own `finally`
  discards the never-activated candidate. Authority is untouched by construction, not by recovery.
- **Candidate seal** (`"sealed"`): fires after the precommit intent is already durably persisted to
  the run-store but strictly before any target's backup/promote — same "untouched by construction"
  guarantee, just one step later.
- **Target promote** (`` `target:${id}:promote_rename` ``): the interesting case once several
  target kinds are genuinely present in one transaction (`dist`, `local-sources`, `compiled-book`,
  `book-curation`, `collection-curation`, `source-manifest`, `skill`, `build-report`) — crashing on
  a target in the *middle* of the list leaves earlier ones already `promoted`, later ones still
  `pending`, none of it committed.
- **Cleanup** (`"cleanup_intent"`): fires strictly after the active pointer and `COMMITTED` marker
  are already durable.

The first three all reject the `finalizeReadyRun` call — but rejecting doesn't mean "still broken":
`commitPublicationTransactionSafely`'s own `catch` block (transaction.ts) already re-runs
`recoverPublication` **inline, before ever rethrowing**, whenever `ACTIVE.json` is present. So by
the time a test's `await expect(...).rejects.toThrow(...)` resolves for a target-promote fault,
every promoted target has *already* been rolled back — asserting old bytes needs no extra
`recoverPublication` call of its own (calling one anyway just proves the point: it returns
`{ action: "none" }`, nothing left to do).

The cleanup case doesn't reject at all, which was the genuine surprise this fixture's own
development turned up: since `committedWasDurable` is already `true` by `"cleanup_intent"`, that
same `catch` block finishes the interrupted cleanup via `recoverPublication` and then **swallows**
the fault instead of rethrowing it (`if (committedWasDurable) return;`). A same-process exception
this late is providably harmless — the new content was already atomically promoted — so
`finalizeReadyRun` simply returns `outcome: "published"` from the one call, no second resume ever
observable. Getting a genuine "resume needed after a post-commit fault" scenario instead requires a
real process death (a `SIGKILL`, not a thrown exception, since a dead process never reaches its own
`catch` block) — exactly what `publication/transaction.test.ts`'s "real-process crash recovery"
suite already covers generically with synthetic content; Task 18 doesn't repeat that here with real
EPUBs since the two techniques test genuinely different failure models, not different content.

## Every candidate route needs a pre-built `source-manifest.json`

`runPublicationOverlayUnderLock` only ever *builds* a fresh `PublicationSourceManifest` for
authority-sourced routes (`buildPublicationSourceManifest`, which needs a full `AuthorityInventory`
scan); a candidate route is expected to already carry
`compiled/collections/<collectionId>/source-manifest.json` and only reads it
(`readCandidateSourceManifest`). Neither `build-coordinator.ts` nor `update-coordinator.ts` writes
this file — it is a publish-time artifact, not a workflow-run one. `writeCandidateSourceManifest`
in `gate-4-fixtures.ts` builds it the same way `publication/publish.ts`'s private, fixture-mode
`buildFixtureSourceManifest` does: derive every field mechanically from each declared bookKey's own
candidate Book Package manifest rather than a full inventory re-scan, using the real resolver
fingerprint since this bridge (unlike fixture-mode publish) has one available.
