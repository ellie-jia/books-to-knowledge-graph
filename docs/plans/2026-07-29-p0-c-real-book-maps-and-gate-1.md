# P0-C Real Book Maps and Gate 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `subagent-driven-development` to implement this
> plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Generate source-locked Book Maps and cross-book connections for 《优势谈判》 and
《哈佛商学院谈判课》, then pass Gate 1 before any runtime graph or UI work begins.

**Architecture:** TypeScript remains the authority for YAML schemas, scoped-reference validation,
source-lock promotion, and Gate 1 structural checks. Python owns Book Package access and source-label
resolution because the anchor migration implementation already lives there. Agent-authored YAML
remains the semantic source of truth; programs resolve source hints, validate immutable Book Package
snapshots, promote lock files under per-book exclusion, and report deterministic Gate 1 facts.

**Tech Stack:** Python 3.12, `uv`, Ruff, Node.js 20+, TypeScript, Zod, `yaml`, Vitest, pytest.

---

## Scope

P0-C produces:

```text
curation/books/advantage/
├── book-map.yaml
└── anchors.lock.json

curation/books/harvard/
├── book-map.yaml
└── anchors.lock.json

curation/collections/negotiation-strategy--a13f2c/
├── collection.yaml
└── connections.yaml

docs/product/gate-1-negotiation-demo.md
```

Local-only working data is allowed under:

```text
.work/collections/019d02d4-8a10-7a68-bc37-12825b7b3caa/
├── connection-candidates.yaml
├── gate-1-assessment.yaml
├── gate-1-report.json
└── gate-1-attempts/
```

P0-C does **not** produce:

- `nodes.json`, `edges.json`, `sources.json`, runtime Collection JSON, or `dist/data`;
- Canvas runtime presets, ELK positions, aggregate edges, or MethodChain runtime data;
- `identity.lock.json` or `identity.lock.next.json`;
- Collection Skill files or `.agents/skills/negotiation-strategy/`;
- UI pages;
- embeddings, a vector database, BM25 infrastructure, confidence scores, or candidate UI;
- a complete `build` / `update` command. Those commands must continue to fail loudly until their
  downstream D1-D3/F stages exist.

## Fixed Demo Decisions

The first Demo uses the decisions already confirmed in the product discussion:

| Field | Value |
|---|---|
| Collection name | `谈判策略` |
| Collection ID | `019d02d4-8a10-7a68-bc37-12825b7b3caa` |
| route key | `negotiation-strategy--a13f2c` |
| Skill name / slug | `negotiation-strategy` |
| Future Skill output | `.agents/skills/negotiation-strategy/` |
| Content locale | `zh-CN` |
| Purpose | synthesis |
| Depth | study |
| Books | `advantage`, `harvard` |
| Source inputs | the two explicit EPUB paths, not the whole `data/books/` directory |
| Release floor | 12 nodes, 3 cross-book edges |

The Collection ID is persistent state, not a build artifact. Do not regenerate it on repeated runs.

## Key Design Decisions

### 1. YAML has one schema authority

TypeScript/Zod validates `book-map.yaml`, `collection.yaml`, `connections.yaml`, and Gate 1
assessment files. TypeScript emits a canonical source-resolution manifest after Zod
validation. Python consumes that JSON and never parses `book-map.yaml`, so it cannot accidentally
accept a YAML shape that TypeScript rejects.

### 2. Initial source resolution is strict and explainable

For a new source label:

1. `chapterHint` must equal exactly one current chapter title after NFKC, whitespace folding, and
   case folding;
2. `rangeHint` must match `pNNN-pNNN`, using **chapter-local** one-based paragraph positions;
3. the selected range must be non-empty, ordered, continuous, and remain within one logical chapter;
4. normalized `quoteHint` must be a non-empty continuous substring of the selected span;
5. the resulting anchor IDs are passed to the existing `create_lock` / `migrate_lock` implementation.

There is no fuzzy chapter selection and no ordinal fallback. When hints are wrong, the Agent edits the
Book Map declaration.

### 3. Agent and program responsibilities remain separate

The Agent decides:

- representative themes, knowledge items, summaries, provenance, and `titleSource`;
- book-internal semantic/structural relationships;
- cross-book candidate selection and relationship type;
- whether the sources support the claimed semantic relationship;
- what incremental value the second endpoint contributes.

Programs decide:

- whether YAML satisfies schemas;
- whether source labels resolve to current anchors;
- whether scoped references exist and cross book boundaries;
- whether evidence contains at least one source from each endpoint book;
- type distribution and numeric Gate 1 floors;
- whether every Gate 1 assertion has the required structure.

### 4. Gate 1 is boolean, not scored

Gate 1 contains no confidence, probability, ranking, or pass label in product data. The Agent records
explicit semantic assertions in `.work`; the evaluator checks their completeness and combines them
with deterministic facts. A failing attempt is diagnostic development state and never appears in UI
or Collection Skill data.

### 5. Assessments are bound to one exact curation snapshot

Every Gate 1 assessment carries a source-free `curationFingerprint`. The fingerprint is computed
with `hashCanonical` from the validated Collection declaration, both complete Book Maps,
`connections.yaml`, current anchor locks, the current Resolver fingerprint, and each Book Package's
source SHA, parser fingerprint, schema version, and content fingerprint over `chapters.json`,
`anchors.json`, and `paragraphs.jsonl`. It excludes machine paths, timestamps, source text, and the
assessment itself.

The evaluator rejects an assessment when its `collectionId`, `routeKey`, or
`curationFingerprint` differs from the currently loaded curation. Editing a connection while keeping
its key therefore cannot replay an earlier semantic assessment.

### 6. Representative curation, not exhaustive extraction

Each Book Map should normally contain:

- 3-5 themes;
- 10-15 items;
- enough book-internal relations to expose the book's logic;
- approximately one source label per item by default;
- additional source labels only when a second passage changes the meaning or boundary of the item.

The two maps together target 20-30 items. No requirement exists to represent every chapter.

### 7. Source-lock promotion is one excluded snapshot transaction

Every writer that can replace a Book Package or `anchors.lock.json` uses the same local per-book
exclusion file at `.work/locks/books/<bookKey>.lock`. Python writers acquire a non-blocking POSIX
`flock` directly; TypeScript writers keep the same kernel lock through the Parser's hidden
`hold-book-lock` broker. A contended lock fails with a retryable error; no writer silently waits or
steals a lock. The file is persistent and its JSON contents are diagnostic only. Kernel ownership is
authoritative, so process termination releases the lock automatically without stale-lock deletion,
PID guessing, or a second recovery gate.

`lock-book` holds that exclusion from the first input read through final lock rename. Inside it, the
orchestrator validates paragraph-derived anchor identity, records exact bytes and a content
fingerprint for the three core Book Package files, runs the Python worker, then repeats the identity
validation and byte fingerprint immediately before promotion. A mismatch discards the candidate.
The lock coordinates cooperating writers; the final fingerprint check also catches direct or legacy
writers that do not yet honor the protocol.

### 8. Three Gate evaluations form a bounded state machine

`attempt` identifies the current semantic evaluation round, not the number of a future edit:

1. evaluate snapshot `S1` with `attempt: 1`;
2. if it passes, stop without creating `attempt-01/`;
3. if it fails for semantic reasons, commit the immutable `S1` assessment/report as `attempt-01/`,
   including the exact strategy proposed for round 2, then edit curation;
4. repeat with snapshot `S2` and `attempt: 2`, then at most `S3` and `attempt: 3`;
5. if round 3 fails, commit `attempt-03/` with the stop/escalation strategy and stop. Never construct,
   validate, or request `attempt: 4`.

Program defects do not consume a round. Fix the program, recompute the current snapshot and
assessment while retaining the same round number, and evaluate again. A strategy change is captured
before its target curation edit and is part of immutable `commit.json`.

---

## File Structure

```text
packages/schema/src/
├── book-map.ts                         modify: stable groups and book-level provenance
├── book-map.test.ts                    modify
├── collection-curation.ts              modify: build-only Collection fields and evidence scopes
├── gate-1.ts                           create: Gate 1 assessment schema
├── gate-1.test.ts                      create
└── index.ts                            modify: export Gate 1 contracts

packages/compiler/src/curation/
├── book-package-content.ts             create: validate paragraph identity and content fingerprint
├── book-package-content.test.ts        create
├── source-manifest.ts                  create: canonical resolver input
├── source-manifest.test.ts             create
├── load-curation.ts                    create: load a real Collection by route key
├── load-curation.test.ts               create
├── fingerprint.ts                      create: source-free curation snapshot fingerprint
├── fingerprint.test.ts                 create
├── gate-1.ts                           create: deterministic Gate 1 evaluator
├── gate-1.test.ts                      create
├── attempt-store.ts                    create: immutable semantic-attempt transactions
├── attempt-store.test.ts               create
├── book-write-lock.ts                  create: shared per-book exclusion protocol
├── book-write-lock.test.ts             create
├── lock-book.ts                        create: source-lock promotion orchestrator
├── lock-book.test.ts                   create
├── gate-1-cli.test.ts                  create
└── cli.ts                              create: validate, lock, source, Gate, and attempt commands

packages/compiler/package.json          modify: expose curation CLI
package.json                            modify: add root curate script

parser/
├── pyproject.toml                      modify: lock Ruff as a dev dependency
├── uv.lock                             modify
├── books_to_kg/
│   ├── cli.py                          modify: add internal curate subcommands
│   ├── book_write_lock.py               create: Python side of shared per-book exclusion
│   └── curation/
│       ├── __init__.py                 create
│       ├── book_package.py             create: read current package
│       ├── source_hints.py             create: strict hint-to-anchor resolution
│       └── commands.py                 create: lock and local source inspection
└── tests/
    ├── test_curation_book_package.py   create
    ├── test_book_write_lock.py         create
    ├── test_source_hints.py            create
    └── test_curation_commands.py       create

docs/agent/
└── curation-workflow.md                create: repeatable Agent workflow and self-check

curation/books/advantage/
├── book-map.yaml                       create: Agent-authored real map
└── anchors.lock.json                   create: machine-authored real lock

curation/books/harvard/
├── book-map.yaml                       create: Agent-authored real map
└── anchors.lock.json                   create: machine-authored real lock

curation/collections/negotiation-strategy--a13f2c/
├── collection.yaml                     create
└── connections.yaml                    create

docs/product/
└── gate-1-negotiation-demo.md          create: source-free final feasibility record
```

---

## Task Index

| Task | Deliverable | Gate |
|---|---|---|
| 1 | Complete Book Map, Collection, and Gate 1 schemas | structural foundation |
| 2 | Load, fingerprint, and validate formal curation without fixture assumptions | structural foundation |
| 3 | Read Book Packages for source resolution | source lock |
| 4 | Resolve source hints to current anchors | source lock |
| 5 | Add excluded `lock-book` promotion and `curate source` commands | source lock |
| 6 | Implement deterministic Gate 1 evaluator and CLI | Gate 1 mechanics |
| 7 | Document the repeatable Agent curation workflow | Agent contract |
| 8 | Rebuild the two semantic-key Book Packages and initialize Collection | real inputs |
| 9 | Curate 《优势谈判》 Book Map | real semantics |
| 10 | Curate 《哈佛商学院谈判课》 Book Map | real semantics |
| 11 | Generate and validate real anchor locks | traceability |
| 12 | Discover candidates and curate cross-book connections | cross-book value |
| 13 | Run Gate 1, iterate at most three times, and record result | Gate 1 |
| 14 | Full P0-C acceptance and history cleanup | stage close |

---

## Task 1: Complete Book Map, Collection, and Gate 1 Schemas

**Files:**
- Modify: `packages/schema/src/book-map.ts`
- Modify: `packages/schema/src/book-map.test.ts`
- Modify: `packages/schema/src/collection-curation.ts`
- Create: `packages/schema/src/sentences.ts`
- Create: `packages/schema/src/sentences.test.ts`
- Create: `packages/schema/src/gate-1.ts`
- Create: `packages/schema/src/gate-1.test.ts`
- Modify: `packages/schema/src/index.ts`
- Modify: `fixtures/ui/minimal/curation/collections/fixture-collection--f00001/collection.yaml`
- Modify: `fixtures/ui/minimal/curation/books/fixture-alpha/book-map.yaml`
- Modify: `fixtures/ui/minimal/curation/books/fixture-beta/book-map.yaml`
- Test: `packages/schema/src/collection-curation.test.ts`

- [ ] **Step 1: Write failing Book Map and Collection contract tests**

Add tests proving:

```ts
expect(
  collectionCurationSchema.safeParse({
    ...validCollection,
    sourceInputs: [],
  }).success,
).toBe(false);

expect(
  connectionSchema.safeParse({
    ...validConnection,
    evidenceSourceRefs: [
      "fixture-alpha/source-one",
      "fixture-alpha/source-two",
    ],
  }).success,
).toBe(false);
```

The second test guards a real gap: “at least two sources” is not equivalent to “one source from each
endpoint book.”

Start every negative test from a complete object already proven to pass:

```ts
expect(collectionCurationSchema.safeParse(validCollection).success).toBe(true);
expect(
  collectionCurationSchema.safeParse({
    ...validCollection,
    sourceInputs: [],
  }).success,
).toBe(false);
```

Each test changes exactly one field. Add independent cases for an empty `sourceInputs`, empty
`skillOutputPath`, unsupported `depth`, malformed book key, and mismatched `slug`/`skill_name`.

Also prove:

- every theme/group has non-empty `itemRefs`;
- each `itemRef` resolves to an item in the same Book Map;
- every item appears in exactly one theme/group;
- a Book Map item rejects `provenance: ai_synthesis`;
- `collection.bookKeys` uses `semanticKeySchema` and rejects traversal, separators, reserved
  `collection`, and arbitrary non-empty strings.

- [ ] **Step 2: Run the tests and verify failure**

```fish
npm test -- packages/schema/src/sentences.test.ts packages/schema/src/book-map.test.ts packages/schema/src/collection-curation.test.ts
```

Expected: FAIL because the build-only fields and endpoint evidence-scope rule do not exist.

- [ ] **Step 3: Complete the Book Map grouping and provenance contract**

Add `itemRefs: z.array(semanticKeySchema).min(1)` to `bookMapThemeSchema`. In
`bookMapSchema.superRefine`, require unique group keys, require every referenced item to exist, and
require every active item to occur in exactly one group.

Define a Book Map-specific node provenance schema:

```ts
export const bookMapNodeProvenanceSchema = z.enum([
  "author_explicit",
  "author_implied",
]);
```

Use it for `bookMapItemSchema`. `ai_synthesis` remains legal only for Collection-level synthesized
nodes created in later stages.

- [ ] **Step 4: Extend the Collection curation contract**

Add these required build-only fields to `collectionCurationSchema`:

```ts
sourceInputs: z.array(z.string().min(1)).min(1),
skillOutputPath: z.string().min(1),
purpose: z.string().min(1),
depth: z.enum(["reference", "study"]),
```

Reuse `collectionIdSchema` from `runtime.ts` so curation and runtime both require UUIDv7. Do not add
these fields to runtime `collectionSchema`; the product specification explicitly keeps local build
paths out of `dist/data`.

These are generic Collection settings, not Demo invariants. The host-aware initialization workflow
validates that `skillOutputPath` is a normalized, writable path under a discovered Skill root and
that its final directory matches `skill_name`. Task 8 separately asserts the Demo defaults
`.agents/skills/negotiation-strategy/`, `synthesis`, and `study`.

Change `bookKeys` to `z.array(semanticKeySchema)` and reject the reserved scope `collection`. Validate
the CLI route key with `routeKeySchema` before any path is joined; path containment remains a second
defense in the loader.

Extend `connectionSchema.superRefine`:

```ts
const evidenceScopes = new Set(
  connection.evidenceSourceRefs.map((ref) => parseScopedRef(ref).scope),
);
if (!evidenceScopes.has(fromBook) || !evidenceScopes.has(toBook)) {
  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    message: "跨书关系必须至少包含一条来自每个端点书籍的来源",
    path: ["evidenceSourceRefs"],
  });
}
```

- [ ] **Step 5: Define the Gate 1 assessment schema**

Create `gate-1.ts` with these contracts:

```ts
export const incrementalContributionKindSchema = z.enum([
  "mechanism",
  "condition",
  "evidence",
  "action",
  "scale",
  "counterexample",
]);

export const incrementalContributionSchema = z.discriminatedUnion("verified", [
  z
    .object({
      verified: z.literal(true),
      kinds: z.array(incrementalContributionKindSchema).min(1),
      explanation: z.string().min(1),
    })
    .strict(),
  z
    .object({
      verified: z.literal(false),
      reason: z.string().min(1),
    })
    .strict(),
]);

export const gate1ConnectionAssessmentSchema = z
  .object({
    connectionKey: semanticKeySchema,
    relationTypeSupportedBySources: z.boolean(),
    endpointMeaningVerified: z
      .object({
        from: z.boolean(),
        to: z.boolean(),
      })
      .strict(),
    incrementalContribution: incrementalContributionSchema,
    explanationStatesIncrement: z.boolean(),
  })
  .strict();

export const gate1AssessmentSchema = z
  .object({
    schemaVersion: z.literal(1),
    gateProfile: z.literal("negotiation-demo-v1"),
    collectionId: collectionIdSchema,
    routeKey: routeKeySchema,
    curationFingerprint: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    attempt: z.number().int().min(1).max(3),
    connections: z.array(gate1ConnectionAssessmentSchema).default([]),
    executablePath: z
      .object({
        title: z.string().min(1),
        goal: z.string().min(1),
        steps: z
          .array(
            z
              .object({
                nodeRef: scopedNodeRefSchema,
                action: z.string().min(1),
              })
              .strict(),
          )
          .min(2),
        transitions: z
          .array(
            z
              .object({
                from: scopedNodeRefSchema,
                to: scopedNodeRefSchema,
                edgeRef: scopedEdgeRefSchema,
                dependency: z
                  .object({
                    verified: z.boolean(),
                    rationale: z.string().min(1),
                  })
                  .strict(),
              })
              .strict(),
          )
          .min(1),
      })
      .strict()
      .nullable(),
  })
  .strict();

export type Gate1Assessment = z.infer<typeof gate1AssessmentSchema>;
export type Gate1ConnectionAssessment = z.infer<typeof gate1ConnectionAssessmentSchema>;
```

Also export `Connections = z.infer<typeof connectionsSchema>` from `collection-curation.ts`; do not
refer to inferred type names that have not been explicitly exported.

Do not include `score`, `confidence`, `approved`, `candidate`, or quoted source text.

- [ ] **Step 6: Add schema tests**

Tests must reject:

- attempt 0 or 4;
- a missing or unknown Gate profile;
- `verified: true` with an empty contribution kind list;
- `verified: false` without a reason or with success-only fields;
- missing semantic assertions;
- a missing or malformed `curationFingerprint`;
- an executable path with an unknown shape;
- any unscoped node reference;
- a transition without `from`, `to`, or `edgeRef`;
- a transition without an explicit dependency verification and rationale;
- extra confidence/score fields.

Extend existing summary and connection tests in this task:

- Book Map `summary` must contain 1-2 non-empty sentences and at most 280 graphemes;
- cross-book `explanation` must contain 1-3 non-empty sentences and at most 500 graphemes;
- sentence counting recognizes Chinese `。！？` and ASCII `.?!`, ignores trailing whitespace, and
  rejects punctuation-only fragments.

Implement one deterministic helper shared by both schemas:

```ts
const SENTENCE_BOUNDARY = /[。！？.!?]+/u;
const HAS_CONTENT = /[\p{L}\p{N}]/u;

export function countSentences(value: string): number {
  return value
    .trim()
    .split(SENTENCE_BOUNDARY)
    .map((part) => part.trim())
    .filter((part) => HAS_CONTENT.test(part)).length;
}
```

Apply `countSentences(summary) >= 1 && <= 2` in `bookMapItemSchema` and
`countSentences(explanation) >= 1 && <= 3` in `connectionSchema`, alongside their existing grapheme
limits.

Also prove that zero, one, or two assessments and `executablePath: null` are schema-valid development
states. They fail Gate 1 semantically in Task 6 rather than being misclassified as malformed files.

- [ ] **Step 7: Update the synthetic fixture**

Add:

```yaml
sourceInputs:
  - fixtures/ui/minimal/books
skillOutputPath: .agents/skills/fixture-collection/
purpose: synthesis
depth: study
```

Use the fixture’s existing valid UUIDv7.

Update both fixture Book Maps so the new grouping invariant is concrete:

```yaml
# fixture-alpha
themes:
  - key: deadlock
    title: 僵局处理
    sourceRefs: [deadlock-peripheral-issues]
    itemRefs: [suspend-core-dispute, confirm-shared-issue]

# fixture-beta
themes:
  - key: reframing
    title: 问题重构
    sourceRefs: [position-vs-interest]
    itemRefs: [reframe-position-as-interest, verify-new-framing]
```

The fixture test must prove every item is assigned exactly once.

- [ ] **Step 8: Export and verify**

```fish
npm test -- packages/schema/src/sentences.test.ts packages/schema/src/book-map.test.ts packages/schema/src/collection-curation.test.ts packages/schema/src/gate-1.test.ts
npm run typecheck
```

Expected: all tests pass.

- [ ] **Step 9: Commit**

```fish
git add packages/schema/src fixtures/ui/minimal/curation
git commit -m "feat(schema): define formal curation and gate one contracts"
```

---

## Task 2: Load, Fingerprint, and Validate Formal Curation

**Files:**
- Create: `packages/compiler/src/curation/load-curation.ts`
- Create: `packages/compiler/src/curation/load-curation.test.ts`
- Create: `packages/compiler/src/curation/fingerprint.ts`
- Create: `packages/compiler/src/curation/fingerprint.test.ts`
- Create: `packages/compiler/src/curation/book-package-content.ts`
- Create: `packages/compiler/src/curation/book-package-content.test.ts`
- Create: `packages/compiler/src/curation/cli.ts`
- Modify: `packages/compiler/package.json`
- Modify: `package.json`
- Modify: `packages/compiler/src/load-fixture.ts`
- Modify: `packages/compiler/src/validate-book-package.ts`
- Modify: `packages/compiler/src/validate-book-package.test.ts`
- Modify: `parser/books_to_kg/cli.py`
- Modify: `parser/tests/test_cli.py`

- [ ] **Step 1: Extract shared consistency functions**

Extract fixture-independent loading logic from `load-fixture.ts` into
`curation/load-curation.ts`:

- Book Package file loading and Zod parsing;
- reuse the existing exported `validateBookPackageConsistency` from
  `packages/compiler/src/validate-book-package.ts` without moving it;
- source-lock inspection;
- exact Collection/book-set matching;
- scoped endpoint and evidence resolution.

Expose a snapshot type that deliberately does not contain its own hash:

```ts
export type CurationSnapshot = {
  readonly routeKey: string;
  readonly collection: CollectionCuration;
  readonly books: readonly LoadedBook[];
  readonly connections: Connections;
  readonly isolatedSourceRefs: readonly string[];
  readonly anchorResolverFingerprint: string;
  readonly bookPackageContentFingerprints: Readonly<Record<string, string>>;
};

export type LoadedCuration = CurationSnapshot & {
  readonly curationFingerprint: string;
};

export async function loadCuration(
  workspaceRoot: string,
  routeKey: string,
  options: { readonly anchorResolverFingerprint: string },
): Promise<LoadedCuration>;
```

`loadCuration` first builds a `CurationSnapshot`, calls
`computeCurationFingerprint(snapshot)`, then returns `{...snapshot, curationFingerprint}`. The
fingerprint function never accepts `LoadedCuration`, preventing a self-referential construction.
The loader does not spawn Python itself; tests inject a fixture fingerprint, while the CLI obtains the
current value from the deterministic command added later in this task and passes it explicitly.

Unlike `loadFixture`, this loader:

- does not read `fixture.json`;
- reads `collection.yaml` first;
- loads exactly `collection.bookKeys`;
- rejects a missing Book Package named by the Collection;
- ignores unrelated compiled Book Packages belonging to other Collections;
- rejects non-`ready` or non-`paragraph` books;
- requires every active Book Map source label to have one lock entry;
- rejects lock entries for labels absent from the Book Map;
- reports isolated locks separately rather than pretending they are valid evidence.

For every non-isolated source entry, formal validation additionally requires:

- both `confirmed` and `migration` source SHA/parser fingerprint fields equal the current manifest;
- `migration.anchorResolverFingerprint` equals the current Resolver fingerprint;
- every confirmed `anchorId`, `textHash`, `previousHash`, and `nextHash` exactly matches the current
  anchor record;
- confirmed anchors are unique, ordered, contiguous, and belong to one current logical chapter;
- normalized `quoteHint` is a continuous substring of the complete resolved span;
- an item with `titleSource: author_term` has its normalized title as a continuous substring of at
  least one of its own resolved source spans.

Before any lock validation, strengthen `validateBookPackageConsistency` so current paragraph text
must reproduce current anchor metadata. Iterate anchors in canonical book order, join each anchor to
its paragraph text, and deterministically recompute:

```text
textHash = sha256(UTF-8 paragraph.text)
occurrenceIndexAmongSameHash = count of earlier equal (spineHref, textHash)
anchorId = "pa_" + first 12 hex of sha256(spineHref + NUL + textHash + NUL + occurrenceIndex)
previousHash / nextHash = adjacent text hash only within the same spineHref
```

Reject any mismatch with `anchors.json`. This is the TypeScript mirror of
`parser/books_to_kg/anchors.py`; keep shared golden vectors for ASCII, Chinese, duplicate text in one
spine, and identical text across different spines.

An isolated entry may retain an older `confirmed` snapshot by design, but it remains in
`isolatedSourceRefs` and cannot support Gate 1. Its current `migration.sourceSha256` and
`migration.parserFingerprint` and `migration.anchorResolverFingerprint` must match the current
Book Package/Resolver configuration so stale migration attempts are not silently accepted.

It does not enforce `releasePolicy` numeric floors. Empty connections remain structurally valid while
Book Maps and locks are being built; Gate 1 enforces the cross-book floor later.

- [ ] **Step 2: Write failing tests using a temporary formal workspace**

Copy the minimal fixture into a temporary root but call:

```ts
loadCuration(root, routeKey, {
  anchorResolverFingerprint: "resolver_fixture0",
});
```

Use the same valid options baseline for every table-driven case and change only the input named by
that case.
Tests must cover:

```text
valid two-book Collection                          -> loads
missing compiled book named by collection.yaml     -> rejects
unrelated third compiled book                      -> ignored
extra lock label not in Book Map                   -> rejects
source lock in changed status                      -> loads with isolatedSourceRefs
non-isolated lock with stale source/parser data    -> rejects
lock produced by a stale Resolver fingerprint      -> rejects
confirmed anchor with stale text/context hashes    -> rejects
paragraph text changed while anchors/manifest stay unchanged -> rejects
quoteHint no longer matching resolved span         -> rejects
author_term absent from every own source span      -> rejects
connection evidence only from one endpoint book    -> rejected by schema
non-ready manifest                                 -> rejects
document-granularity manifest                      -> rejects
invalid/traversal route-key argument               -> rejects before filesystem access
```

- [ ] **Step 3: Verify tests fail**

```fish
npm test -- packages/compiler/src/curation/load-curation.test.ts
```

Expected: FAIL because `loadCuration` does not exist.

- [ ] **Step 4: Implement the loader and keep fixture compatibility**

Refactor `loadFixture` to call the shared lower-level helpers, then retain only fixture-specific
`fixture.json` handling and `dataOrigin`.

- [ ] **Step 5: Compute the source-free curation fingerprint**

Create `computeCurationFingerprint(snapshot: CurationSnapshot)` by reusing `hashCanonical`.
For each book, hash the exact bytes of `chapters.json`, `anchors.json`, and `paragraphs.jsonl`, then
compute:

```ts
bookPackageContentFingerprint = hashCanonical({
  chaptersSha256,
  anchorsSha256,
  paragraphsSha256,
});
```

Store the per-book values in `CurationSnapshot.bookPackageContentFingerprints`. Canonical curation
input includes:

```text
collection.yaml semantic data including releasePolicy
complete Book Maps
connections.yaml
complete current anchor locks
current anchorResolverFingerprint
each manifest's bookKey, sourceSha256, parserFingerprint, and bookPackageSchemaVersion
each book's bookPackageContentFingerprint
```

Sort books and all record-derived entries explicitly. Exclude source text, machine paths,
timestamps, `.work`, and assessment/report data. Tests must prove the fingerprint changes when a
connection endpoint, type, explanation, evidence ref, Book Map item, lock, source SHA, parser
fingerprint, Resolver fingerprint, Book Package schema version, or release floor changes, and remains
stable across key-order-only YAML changes.

Tests must also prove that changing only `paragraphs.jsonl` either fails identity recomputation or,
for a separately valid regenerated package, changes `bookPackageContentFingerprint` and therefore
changes `curationFingerprint`.

- [ ] **Step 6: Expose the current Resolver fingerprint deterministically**

Add:

```fish
uv run --directory parser books-to-knowledge-graph resolver-fingerprint
```

It prints one canonical JSON object:

```json
{"anchorResolverFingerprint":"resolver_b812d0e4a1c2"}
```

The command calls `resolver_fingerprint(DEFAULT_RESOLVER_CONFIG)` and contains no timestamp or local
path. TypeScript invokes it as an argument array, parses the exact object, and injects the value into
the snapshot and source manifest. Tests must prove repeated output is byte-identical and malformed
subprocess output is rejected.

- [ ] **Step 7: Add the formal validation CLI and normalized source manifest**

Expose the root command now, before Python curation commands:

```json
"curate": "tsx packages/compiler/src/curation/cli.ts"
```

Implement:

```fish
npm run curate -- validate-book \
  --workspace . \
  --book-key advantage \
  --allow-missing-lock \
  --emit-source-manifest .work/collections/019d02d4-8a10-7a68-bc37-12825b7b3caa/advantage.sources.json

npm run curate -- validate \
  --workspace . \
  --route-key negotiation-strategy--a13f2c
```

The emitted canonical JSON contains the validated `bookKey`, normalized source declarations needed
by Python, a canonical semantic Book Map fingerprint, and `bookMapFileSha256` over the exact YAML
bytes. It contains only the already-budgeted `quoteHint` excerpts, never resolved full source text.
This emitted file is diagnostic only. Task 5 regenerates the same canonical bytes in memory from the
current Zod-parsed YAML and sends them directly to Python; it never trusts a previously emitted file.
`bookMapFileSha256` makes the diagnostic artifact auditable, while the Task 5 before/after byte check
prevents stale or concurrently changed declarations from producing a promoted lock.
Validate `bookKey` and `routeKey` with shared schemas before joining paths and reject any resolved
path outside its expected root.

All local-only output flags use one shared path helper. It resolves the requested target, proves the
target remains under the workspace `.work/` root, and only then creates missing parent directories
recursively. A clean workspace with no pre-existing `.work` directory must support
`--emit-source-manifest`, `gate-1 --out`, and semantic-attempt storage. Add negative traversal tests
and positive tests that begin with `.work` absent.

Use this exact shape, with `sources` sorted by label:

```json
{
  "schemaVersion": 1,
  "bookKey": "advantage",
  "bookMapFingerprint": "sha256:<64 lowercase hex>",
  "bookMapFileSha256": "sha256:<64 lowercase hex>",
  "anchorResolverFingerprint": "resolver_<12 lowercase hex>",
  "sources": [
    {
      "label": "deadlock-peripheral-issues",
      "chapterHint": "第10节 遇到僵局时怎么办",
      "rangeHint": "p042-p044",
      "quoteHint": "不超过既定预算的连续短引"
    }
  ]
}
```

- [ ] **Step 8: Verify**

```fish
npm test -- packages/compiler/src/curation/load-curation.test.ts packages/compiler/src/load-fixture.test.ts
npm test -- packages/compiler/src/validate-book-package.test.ts packages/compiler/src/curation/book-package-content.test.ts packages/compiler/src/curation/fingerprint.test.ts
uv run --directory parser pytest tests/test_cli.py -v
npm run typecheck
npm run lint
```

- [ ] **Step 9: Commit**

```fish
git add package.json packages/compiler/package.json packages/compiler/src/curation packages/compiler/src/load-fixture.ts packages/compiler/src/validate-book-package.ts packages/compiler/src/validate-book-package.test.ts parser/books_to_kg/cli.py parser/tests/test_cli.py
git commit -m "feat(compiler): validate formal collection curation"
```

---

## Task 3: Read Book Packages for Source Resolution

Tasks 3-5 are an explicit Gate 0 remediation: P0-B produced anchors and lock migration primitives,
but the source-label-to-current-span adapter required by real curation was deferred. P0-C must not
start real Book Maps until this remediation and the Gate 0 rerun at the end of Task 5 pass.

**Files:**
- Modify: `parser/pyproject.toml`
- Modify: `parser/uv.lock`
- Create: `parser/books_to_kg/curation/__init__.py`
- Create: `parser/books_to_kg/curation/book_package.py`
- Create: `parser/tests/test_curation_book_package.py`

- [ ] **Step 1: Lock Ruff before its first use**

```fish
uv add --directory parser --dev "ruff>=0.12,<0.13"
```

Commit the resulting `parser/pyproject.toml` and `parser/uv.lock` changes with this task. A clean
checkout must be able to execute every verification command in plan order.

- [ ] **Step 2: Write failing tests**

Create a minimal package from the existing parser test helpers. Test:

```python
package = read_book_package(package_dir)
assert package.manifest["bookKey"] == "sample"
assert package.chapters[0].chapter_key == "ch01"
assert package.chapter_anchors("ch01")[0].text == "第一段正文。"
```

Also reject:

- mismatched `bookKey` across files;
- duplicate anchor IDs;
- chapter anchor IDs that do not exist;
- paragraph and anchor order disagreement;
- a manifest that is not `paragraph + ready`.

- [ ] **Step 3: Run and verify failure**

```fish
uv run --directory parser pytest tests/test_curation_book_package.py -v
```

- [ ] **Step 4: Implement focused read models**

Use dataclasses:

```python
@dataclass(frozen=True)
class CurationChapter:
    chapter_key: str
    title: str
    order: int
    anchors: tuple[Anchor, ...]

@dataclass(frozen=True)
class CurationBookPackage:
    manifest: dict
    chapters: tuple[CurationChapter, ...]
    anchors: tuple[Anchor, ...]

    def chapter_anchors(self, chapter_key: str) -> tuple[Anchor, ...]:
        ...
```

Read `manifest.json`, `chapters.json`, `anchors.json`, and `paragraphs.jsonl`. Reconstruct `Anchor`
objects by joining anchor metadata to paragraph text. Do not read `full-text.md`; it is a convenience
projection, not a source of identity.

`chapter_anchors()` returns the anchors of exactly one matching chapter in chapter order. An unknown
`chapterKey` raises `BookPackageReadError`; it never returns an empty tuple or falls back to another
chapter.

- [ ] **Step 5: Verify**

```fish
uv run --directory parser pytest tests/test_curation_book_package.py -v
uv run --directory parser ruff check .
```

- [ ] **Step 6: Commit**

```fish
git add parser/pyproject.toml parser/uv.lock parser/books_to_kg/curation parser/tests/test_curation_book_package.py
git commit -m "feat(parser): load book packages for source curation"
```

---

## Task 4: Resolve Source Hints to Current Anchors

**Files:**
- Create: `parser/books_to_kg/curation/source_hints.py`
- Create: `parser/tests/test_source_hints.py`

- [ ] **Step 1: Write failing source-hint tests**

Tests must cover:

```text
exact chapter title + p001-p002 + quote substring -> two anchor IDs
NFKC-equivalent chapter title                    -> resolves
unknown chapter title                            -> explicit error
two normalized-identical chapter titles          -> ambiguous error
range p000-p001                                   -> rejects
range end before start                            -> rejects
range outside chapter                            -> rejects
quoteHint absent from selected span               -> rejects
punctuation-only quoteHint                        -> rejects
range cannot leak into next chapter               -> rejects
JSON root is not an object                        -> rejects explicitly
manifest Resolver fingerprint is stale            -> rejects before resolution
```

- [ ] **Step 2: Define the resolver**

```python
RANGE_HINT = re.compile(r"^p([0-9]{3,})-p([0-9]{3,})$")
SHA256 = re.compile(r"^sha256:[0-9a-f]{64}$")
RESOLVER_FINGERPRINT = re.compile(r"^resolver_[0-9a-f]{12}$")

class SourceHintError(RuntimeError):
    pass

def require_string(row: object, key: str) -> str:
    if not isinstance(row, dict) or not isinstance(row.get(key), str) or not row[key]:
        raise SourceHintError(f"source manifest 的 {key} 必须是非空字符串")
    return row[key]

def require_sha256(row: object, key: str) -> str:
    value = require_string(row, key)
    if SHA256.fullmatch(value) is None:
        raise SourceHintError(f"source manifest 的 {key} 必须是完整 SHA-256")
    return value

def require_pattern(row: object, key: str, pattern: re.Pattern[str]) -> str:
    value = require_string(row, key)
    if pattern.fullmatch(value) is None:
        raise SourceHintError(f"source manifest 的 {key} 格式无效")
    return value

@dataclass(frozen=True)
class BookMapSource:
    label: str
    chapter_hint: str
    range_hint: str
    quote_hint: str

@dataclass(frozen=True)
class ValidatedSourceManifest:
    book_key: str
    book_map_fingerprint: str
    book_map_file_sha256: str
    anchor_resolver_fingerprint: str
    sources: tuple[BookMapSource, ...]

def parse_validated_source_manifest(
    raw_bytes: bytes,
    expected_book_key: str,
) -> ValidatedSourceManifest:
    raw = json.loads(raw_bytes.decode("utf-8"))
    if not isinstance(raw, dict):
        raise SourceHintError("source manifest 根节点必须是 JSON object")
    if raw.get("schemaVersion") != 1:
        raise SourceHintError("source manifest schemaVersion 不受支持")
    if raw.get("bookKey") != expected_book_key:
        raise SourceHintError("source manifest bookKey 与命令参数不一致")
    source_rows = raw.get("sources")
    if not isinstance(source_rows, list):
        raise SourceHintError("source manifest 缺少 sources 数组")
    sources = tuple(
        BookMapSource(
            label=require_string(row, "label"),
            chapter_hint=require_string(row, "chapterHint"),
            range_hint=require_string(row, "rangeHint"),
            quote_hint=require_string(row, "quoteHint"),
        )
        for row in source_rows
    )
    return ValidatedSourceManifest(
        book_key=expected_book_key,
        book_map_fingerprint=require_sha256(raw, "bookMapFingerprint"),
        book_map_file_sha256=require_sha256(raw, "bookMapFileSha256"),
        anchor_resolver_fingerprint=require_pattern(
            raw,
            "anchorResolverFingerprint",
            RESOLVER_FINGERPRINT,
        ),
        sources=sources,
    )

def resolve_source_hints(
    package: CurationBookPackage,
    sources: tuple[BookMapSource, ...],
) -> list[SourceLabelDeclaration]:
    chapters_by_title: dict[str, list[CurationChapter]] = {}
    for chapter in package.chapters:
        chapters_by_title.setdefault(normalize_chapter_title(chapter.title), []).append(chapter)

    declarations: list[SourceLabelDeclaration] = []
    for source in sources:
        matches = chapters_by_title.get(normalize_chapter_title(source.chapter_hint), [])
        if len(matches) != 1:
            raise SourceHintError(f"{source.label}: chapterHint 必须唯一命中一个章节")
        match = RANGE_HINT.fullmatch(source.range_hint)
        if match is None:
            raise SourceHintError(f"{source.label}: rangeHint 格式无效")
        start, end = (int(value) for value in match.groups())
        chapter = matches[0]
        if start < 1 or end < start or end > len(chapter.anchors):
            raise SourceHintError(f"{source.label}: rangeHint 超出章节范围")
        selected = chapter.anchors[start - 1 : end]
        normalized_quote = normalize_for_matching(source.quote_hint)
        normalized_span = normalize_for_matching("\n\n".join(a.text for a in selected))
        if not normalized_quote or normalized_quote not in normalized_span:
            raise SourceHintError(f"{source.label}: quoteHint 未连续出现在所选范围")
        declarations.append(
            SourceLabelDeclaration(
                label=source.label,
                anchor_ids=tuple(anchor.anchor_id for anchor in selected),
                quote_hint=source.quote_hint,
            )
        )
    return declarations
```

Use two separate normalization functions:

- chapter-title matching:
  `re.sub(r"\s+", " ", unicodedata.normalize("NFKC", value).casefold()).strip()`, which preserves
  punctuation;
- quote matching: the existing `normalize_for_matching`, whose punctuation removal is appropriate
  for quote cross-checks.

Paragraph numbers are local indexes into the selected chapter’s ordered `chapter.anchorIds` list,
never the whole-book `paragraph_order`. Return `SourceLabelDeclaration` values accepted by the
existing lock implementation.

Before resolution, compare `manifest.anchor_resolver_fingerprint` with
`resolver_fingerprint(DEFAULT_RESOLVER_CONFIG)` and reject a stale value.

Tests must include a chapter whose global paragraph orders do not start at one and prove `p001`
selects the first anchor in that chapter. Also prove punctuation-distinct chapter titles do not
collapse to one match.

- [ ] **Step 3: Verify**

```fish
uv run --directory parser pytest tests/test_source_hints.py -v
uv run --directory parser ruff check .
```

- [ ] **Step 4: Commit**

```fish
git add parser/books_to_kg/curation/source_hints.py parser/tests/test_source_hints.py
git commit -m "feat(resolver): resolve readable source hints to anchors"
```

---

## Task 5: Add Local Curation Commands

**Files:**
- Create: `parser/books_to_kg/curation/commands.py`
- Modify: `parser/books_to_kg/cli.py`
- Create: `parser/books_to_kg/book_write_lock.py`
- Create: `parser/tests/test_book_write_lock.py`
- Create: `parser/tests/test_curation_commands.py`
- Modify: `packages/compiler/src/curation/cli.ts`
- Create: `packages/compiler/src/curation/book-write-lock.ts`
- Create: `packages/compiler/src/curation/book-write-lock.test.ts`
- Create: `packages/compiler/src/curation/lock-book.ts`
- Create: `packages/compiler/src/curation/lock-book.test.ts`

- [ ] **Step 1: Add CLI parsing tests**

The public Agent-facing commands are TypeScript orchestration commands:

```fish
npm run curate -- lock-book \
  --workspace . \
  --book-key advantage

npm run curate -- source \
  --workspace . \
  --book-key advantage \
  --source deadlock-peripheral-issues
```

`lock-book` accepts repeatable explicit confirmations:

```text
--confirm <source-label>
```

Tests must prove `--confirm` is rejected unless the previous lock entry is isolated, relying on the
existing `agent_confirmed_labels` guard.

- [ ] **Step 2: Implement the Python lock worker**

Add a deliberately internal command that accepts the canonical source manifest on stdin and emits the
candidate lock on stdout:

```fish
uv run --directory parser books-to-knowledge-graph curate lock-internal \
  --book-key advantage \
  --compiled-root ../compiled \
  --previous-lock ../curation/books/advantage/anchors.lock.json \
  --source-manifest-stdin
```

It:

1. reads `compiled/books/<bookKey>/`;
2. parses stdin as `ValidatedSourceManifest`;
3. verifies `bookKey` and current `anchorResolverFingerprint`;
4. resolves source hints and calls `create_lock` or `migrate_lock`;
5. writes canonical candidate lock JSON to stdout and never writes tracked files itself;
6. writes only a stable diagnostic summary to stderr;
7. exits `0` for fully resolved output, `1` for a valid candidate lock containing isolated entries,
   and `2` for malformed input.

Python never parses `book-map.yaml`.
`--previous-lock` is optional at runtime: absence selects `create_lock`; an existing file selects
`migrate_lock`.

- [ ] **Step 3: Implement the TypeScript `lock-book` orchestrator**

`lock-book` is the only public lock-writing path. First add a shared per-book exclusion protocol at
`.work/locks/books/<bookKey>.lock`. Python acquires a non-blocking POSIX `flock`; TypeScript starts
the Parser's hidden `hold-book-lock` broker and keeps its stdin open for the guarded operation. The
broker holds the same kernel lock and exits when the parent pipe closes, so an ordinary release or
an abrupt parent-process exit both release ownership without deleting the persistent lock file.
Contention fails immediately with a retryable error. The Parser CLI wraps each production Book
Package cleanup/promotion and report write with the Python implementation of the same protocol;
direct low-level writer calls in unit tests do not represent concurrent production writers.
TypeScript `lock-book` holds its broker through promotion.

While holding the exclusion for the complete operation:

1. parse the current Book Map with Zod;
2. query the current Resolver fingerprint;
3. read the previous lock bytes, recording either their SHA-256 or an explicit `absent` sentinel;
4. read exact bytes for `chapters.json`, `anchors.json`, and `paragraphs.jsonl`, recompute every
   paragraph-derived `textHash`, context hash, occurrence index, and `anchorId`, then record the
   validated `bookPackageContentFingerprint`;
5. create canonical source-manifest bytes directly from the parsed Book Map;
6. invoke `lock-internal` with those exact bytes on stdin;
7. parse stdout with `anchorsLockSchema`;
8. re-read the Book Map and Resolver fingerprint and regenerate the manifest;
9. re-read and fully revalidate the three Book Package core files;
10. require both manifest bytes and Book Package content fingerprint to match their Step 4/5 values;
11. re-read the previous lock path and require its bytes/absence to match Step 3;
12. immediately before rename, repeat the previous-lock byte comparison while exclusion is still
    held, then atomically rename the candidate to
    `curation/books/<bookKey>/anchors.lock.json`;
13. release the per-book exclusion in `finally`.

Worker exit `0` or `1` both carry a valid candidate lock and are atomically written; the orchestrator
then preserves exit `1` so the Agent must resolve isolation. Exit `2` or invalid stdout never modifies
the existing lock.

The diagnostic `validate-book --emit-source-manifest` output from Task 2 is never accepted as a lock
input. This closes both stale-file and tampered-range paths: the declarations passed to Python are
always regenerated from the currently validated YAML, and a concurrent input change aborts before
the candidate lock is promoted.

The per-book exclusion is the actual write serialization; the repeated byte/fingerprint checks are
snapshot guards, not a substitute for exclusion. If a cooperating process tries to create, migrate,
confirm, or rebuild the same book concurrently, exactly one writer acquires the lock. If a direct or
legacy writer changes the lock or any core Book Package file, promotion fails with a retryable
concurrency error and preserves the newer bytes.

- [ ] **Step 4: Implement `curate source`**

The command resolves the current lock and prints:

```text
Book: 优势谈判
Source: deadlock-peripheral-issues
Chapter: 第10节 遇到僵局时怎么办
Current range: p042-p044

（这里由命令打印该 source label 当前解析出的本地原文，不写入任何文件）
```

This output remains local terminal output. It is not written into curation, dist, logs, Gate 1
reports, or Skill files. Compute `Current range` from the selected chapter's `anchorIds`, never from
whole-book `paragraphOrder`.

- [ ] **Step 5: Test orchestration, atomicity, and failure behavior**

Tests must prove:

- a bad hint leaves an existing lock byte-identical;
- stale Resolver fingerprint input is rejected before lock creation;
- a tampered source range that differs from the canonical manifest derived from current YAML is
  rejected by the TypeScript orchestrator;
- changing the YAML between worker invocation and promotion leaves the existing lock byte-identical;
- changing or creating the previous lock between worker invocation and promotion triggers the
  compare-and-swap failure and preserves the newer lock;
- two concurrent `lock-book` calls for the same book cannot both enter the worker/promotion region;
- a Parser package promotion for the same book is rejected while `lock-book` holds the exclusion,
  and vice versa;
- forcibly terminating a Python holder or a TypeScript parent releases the kernel lock without
  manual cleanup, a stale timeout, or deleting the persistent lock file;
- changing only `paragraphs.jsonl`, `anchors.json`, or `chapters.json` during worker execution
  discards the candidate after paragraph-identity revalidation;
- fault injection after the final snapshot check but before rename cannot overwrite a competing lock:
  the competing writer cannot acquire the per-book exclusion until promotion and release complete;
- an invalid/traversal `bookKey` is rejected before path construction;
- two valid labels generate two entries in sorted canonical JSON;
- an isolated migration preserves previous `confirmed`;
- `--confirm` promotes only the named isolated label;
- `curate source` refuses isolated labels;
- a two-chapter fixture proves `curate source` reports chapter-local positions even when the second
  chapter starts at a much larger whole-book paragraph order;
- no output is written outside `curation/books/<bookKey>/`.

- [ ] **Step 6: Verify**

```fish
uv run --directory parser pytest tests/test_curation_commands.py -v
uv run --directory parser pytest tests/test_gate0.py tests/test_curation_book_package.py tests/test_source_hints.py -v
uv run --directory parser ruff check .
npm test -- packages/compiler/src/curation/lock-book.test.ts
npm run typecheck
```

This is the Gate 0 remediation rerun. Failure blocks Task 8 and all real source transmission.

- [ ] **Step 7: Commit**

```fish
git add parser/books_to_kg/cli.py parser/books_to_kg/book_write_lock.py parser/books_to_kg/curation/commands.py parser/tests/test_book_write_lock.py parser/tests/test_curation_commands.py packages/compiler/src/curation
git commit -m "feat(cli): add source lock and inspection commands"
```

---

## Task 6: Implement the Gate 1 Evaluator and CLI

**Files:**
- Create: `packages/compiler/src/curation/gate-1.ts`
- Create: `packages/compiler/src/curation/gate-1.test.ts`
- Create: `packages/compiler/src/curation/attempt-store.ts`
- Create: `packages/compiler/src/curation/attempt-store.test.ts`
- Modify: `packages/compiler/src/curation/cli.ts`
- Modify: `packages/compiler/package.json`
- Modify: `package.json`

- [ ] **Step 1: Write failing evaluator tests**

Define:

```ts
export type Gate1Result = {
  readonly passed: boolean;
  readonly gateProfile: "negotiation-demo-v1";
  readonly gateEvaluatorFingerprint: string;
  readonly assessedConnectionCount: number;
  readonly passingConnectionKeys: readonly string[];
  readonly typeDistribution: Readonly<Record<string, number>>;
  readonly hasHighValueRelationType: boolean;
  readonly hasExecutablePath: boolean;
  readonly failures: readonly Gate1Failure[];
};

export type Gate1Failure = {
  readonly code:
    | "demo_release_floor"
    | "release_node_floor"
    | "release_connection_floor"
    | "missing_high_value_relation"
    | "weak_relation_majority"
    | "missing_executable_path"
    | "assessment_set_mismatch"
    | "semantic_assessment_failed";
  readonly message: string;
  readonly refs?: readonly string[];
};

export function evaluateGate1(
  loaded: LoadedCuration,
  assessment: Gate1Assessment,
): Gate1Result;
```

Tests must cover:

- assessment Collection ID, route key, or curation fingerprint mismatch is invalid input;
- `negotiation-demo-v1` rejects `releasePolicy.minNodeCount < 12` or
  `minCrossBookEdgeCount < 3`, even after the changed policy is included in a newly computed
  `curationFingerprint`;
- fewer passing connections than `releasePolicy.minCrossBookEdgeCount` fails;
- usable item count below `releasePolicy.minNodeCount` fails;
- an assessment referring to an unknown connection fails;
- repeated assessment keys fail;
- an omitted formal connection fails even when the remaining connections meet every numeric floor;
- every formal connection has exactly one assessment;
- a formal relation with `incrementalContribution.verified=false` makes the complete Gate fail;
- three valid `shared_domain` connections fail the high-value-type requirement;
- at least one `complementary_combination`, `condition_limits`, `diverges`, or
  `knowledge_to_action` satisfies the type requirement;
- a passing set containing a high-value relation still fails when weak passing relations are strictly
  greater than 50%;
- exactly half weak passing relations do not trigger the majority rule;
- an unassessed high-value connection cannot satisfy either the floor or high-value requirement;
- executable path step refs and transition edge refs must exist;
- every transition joins adjacent steps in the declared direction;
- the path has no disconnected intermediate step;
- every Collection-scoped transition refers to a passing cross-book connection;
- every transition has `dependency.verified=true` and a non-empty path-specific rationale;
- isolated evidence sources make the affected connection ineligible;
- type distribution is sorted and deterministic.

- [ ] **Step 2: Implement deterministic evaluation**

Gate 1 passes only when:

```text
assessment.gateProfile == negotiation-demo-v1
AND collection.releasePolicy.minNodeCount >= 12
AND collection.releasePolicy.minCrossBookEdgeCount >= 3
AND usable item count >= collection.releasePolicy.minNodeCount
AND assessment connection keys equal formal connections.yaml keys exactly
AND every formal connection passes its semantic assessment
AND passing connection count >= collection.releasePolicy.minCrossBookEdgeCount
AND at least one high-value relation type exists
AND weak passing relation count is not a strict majority
AND one valid cross-book executable path exists
AND every formal connection and evidence source resolves
```

Define the profile constants in code rather than reading them from YAML:

```ts
export const NEGOTIATION_DEMO_GATE_FLOOR = {
  minNodeCount: 12,
  minCrossBookEdgeCount: 3,
} as const;
```

This floor applies only to the P0-C feasibility profile. Future generic Collections may define other
release policies without weakening the first Demo's product proof.

Only assessments with both endpoint meanings verified, relationship support verified,
`incrementalContribution.verified=true`, and `explanationStatesIncrement=true` enter
`passingConnectionKeys`. Type distribution and the weak-relation majority rule use that passing set
only. `shared_domain` and `convergent_conclusion` are weak for this one Gate calculation; fail when
their combined count is strictly greater than half of all passing connections.

For `passed: true`, the set of assessment keys must equal the set of formal
`connections.yaml` keys, every key must occur exactly once, and
`passingConnectionKeys.length === loaded.connections.connections.length`. Connections that fail
source/type/increment checks must be removed from formal curation and retained only in
`.work/connection-candidates.yaml`; the evaluator never silently excludes them from a passing release.

An item is usable for the node floor only when all of its `sourceRefs` resolve to current,
non-isolated locks. This keeps the release floor from counting knowledge nodes whose provenance is
currently unavailable.

Validate the executable path like a method chain:

- `goal` states the concrete Collection-level outcome of the path;
- `steps` define one ordered node sequence;
- every adjacent pair has exactly one declared transition with matching direction;
- a book-scoped `edgeRef` resolves to a current book-internal relation;
- a `collection/<connectionKey>` edge resolves to a current cross-book connection in
  `passingConnectionKeys`;
- at least one transition is a passing Collection edge;
- every transition explicitly records `dependency.verified=true` and explains why completing `from`
  is a dependency, preparation, decision, or justified handoff for `to` under this path's `goal`.

The evaluator does not infer dependency from relation type. `complementary_combination` is not
automatically directional, and `branches_to` does not create a MethodChain branch contract. Programs
validate references, declared direction, adjacency, continuity, passing Collection edges, and the
presence of the Agent assertion/rationale; the Agent owns the semantic dependency judgment.

The evaluator does not infer whether prose is semantically true. It verifies that the Agent explicitly
performed each required check and that all referenced data exists.

- [ ] **Step 3: Add CLI commands**

Extend the `curate` CLI introduced in Task 2 with `gate-1`.

Commands:

```fish
npm run curate -- validate-book \
  --workspace . \
  --book-key advantage

npm run curate -- validate \
  --workspace . \
  --route-key negotiation-strategy--a13f2c

npm run curate -- gate-1 \
  --workspace . \
  --route-key negotiation-strategy--a13f2c \
  --assessment .work/collections/019d02d4-8a10-7a68-bc37-12825b7b3caa/gate-1-assessment.yaml \
  --out .work/collections/019d02d4-8a10-7a68-bc37-12825b7b3caa/gate-1-report.json
```

`validate` exits non-zero on structural errors or isolated sources.

`validate-book` validates one Book Package, Book Map, and lock. With `--allow-missing-lock`, it
validates only the Book Package and Book Map before the first lock is generated. Without that explicit
flag, a missing lock remains an error.

`gate-1` writes canonical JSON without timestamps and exits:

- `0` when Gate 1 passes;
- `1` when the assessment is valid but Gate 1 fails;
- `2` for malformed inputs or unresolved references.

Before writing, the CLI validates that local working outputs remain under `.work/`, then recursively
creates their parent directories. Tests start from a workspace where `.work` does not exist and prove
both `gate-1 --out` and `validate-book --emit-source-manifest` succeed without manual setup.

`Gate1Result` exists only for a successfully parsed, snapshot-matched evaluation and may contain
structured semantic failures. Schema errors, stale snapshot identity, unsafe paths, and unresolved
references are input errors handled before evaluation and therefore exit `2`, never a stringly typed
Gate failure.

- [ ] **Step 4: Separate Gate evaluation from semantic-attempt commitment**

`gate-1` only evaluates and writes a working report. It never consumes an attempt. Add an explicit
second command:

```fish
npm run curate -- commit-semantic-attempt \
  --workspace . \
  --route-key negotiation-strategy--a13f2c \
  --assessment .work/collections/019d02d4-8a10-7a68-bc37-12825b7b3caa/gate-1-assessment.yaml \
  --report .work/collections/019d02d4-8a10-7a68-bc37-12825b7b3caa/gate-1-report.json \
  --reason "当前关系切片仍未达到增量价值门槛" \
  --strategy-change "下一轮重写僵局关系，只保留能说明先后依赖的端点"
```

The Agent invokes it only after explicitly classifying the failure as a Prompt/curation semantic
attempt. Parser, Schema, loader, evaluator, CLI, and other program defects are fixed and reevaluated
without calling this command.

Define:

```ts
export const GATE1_EVALUATOR_ALGORITHM_VERSION = "1.0.0";

export function computeGateEvaluatorFingerprint(): string {
  return hashCanonical({
    algorithmVersion: GATE1_EVALUATOR_ALGORITHM_VERSION,
    assessmentSchemaVersion: 1,
    gateProfile: "negotiation-demo-v1",
    demoFloor: NEGOTIATION_DEMO_GATE_FLOOR,
    highValueTypes: [...HIGH_VALUE_TYPES].sort(),
    weakTypes: [...WEAK_TYPES].sort(),
  });
}
```

Every report records `gateEvaluatorFingerprint`. A behavior-changing evaluator fix must update the
algorithm version; a golden test makes an unreviewed fingerprint change visible.

The authoritative attempt store is a set of immutable directories:

```text
.work/collections/<collectionId>/gate-1-attempts/
├── attempt-01/
│   ├── assessment.yaml
│   ├── report.json
│   └── commit.json
├── attempt-02/
└── attempt-03/
```

`commit.json` contains attempt number, failure reason, `strategyChange`, curation fingerprint,
evaluator fingerprint, assessment hash, and report hash. `strategyChange` describes the edit that
will be made only after this failed snapshot is committed. For `attempt-03`, it records the stop and
book-replacement escalation rather than a nonexistent fourth-round edit.

The CLI reads the assessment and report exactly once into immutable buffers. It parses the assessment
from that captured buffer, loads the current curation snapshot, recomputes the canonical report, and
requires exact byte equality with the captured report buffer. It then passes those same two buffers
to the attempt store. The store is not a second evaluator and cannot accept independently supplied
parsed objects. Replacing either input path after the initial read cannot change committed bytes;
supplying a valid report generated from a different assessment is rejected.

Write all three files into a sibling temporary directory, fsync/close them, then rename the complete
directory to `attempt-NN`. The directory rename is the atomic transaction; there is no separate
ledger file to drift from the report.

Rules:

- evaluation, malformed input, and program failures never consume an attempt automatically;
- round 1 uses `assessment.attempt: 1`; only a semantic failure creates `attempt-01`;
- after committing round N, apply the committed `strategyChange`, recompute the curation fingerprint,
  and evaluate round N+1 only when N is less than 3;
- `assessment.attempt` must equal the current round and the next available attempt directory number;
- a passing round creates no attempt directory and ends the state machine;
- a failing round 3 may create `attempt-03`, then must stop without constructing `attempt: 4`;
- retrying an identical commitment is idempotent;
- an existing attempt directory is immutable;
- no `attempt-04` may be created.

- [ ] **Step 5: Add CLI end-to-end tests**

Create a purpose-built temporary Gate fixture with enough items, at least four cross-book
connections, one real executable path, and both weak and high-value relation types. Do not reuse the
minimal UI fixture's single connection.

Exercise the actual CLI entry point and assert:

- passing input exits `0` and writes canonical report JSON;
- semantically valid but failing assessment exits `1` with structured failure codes;
- malformed, stale-fingerprint, path-traversal, and unresolved-ref inputs exit `2`;
- repeated runs write byte-identical reports;
- an unassessed high-value connection cannot rescue a weak passing set;
- repeated evaluation does not create an attempt directory;
- explicit commits create immutable `attempt-01`, `attempt-02`, and `attempt-03`;
- every commit stores the exact non-empty `strategyChange` supplied before curation is edited;
- a fourth explicit semantic commitment is rejected;
- a report with a stale evaluator fingerprint cannot be committed;
- a canonical report produced from another valid assessment is rejected;
- replacing assessment/report files after the CLI captures their bytes does not change the bytes
  committed to the immutable attempt directory;
- an exit-2 input and a program-failure reevaluation do not modify the attempt store;
- fault injection before directory rename leaves no partial visible attempt.

- [ ] **Step 6: Verify**

```fish
npm test -- packages/compiler/src/curation
npm run typecheck
npm run lint
```

- [ ] **Step 7: Commit**

```fish
git add package.json packages/compiler/package.json packages/compiler/src/curation
git commit -m "feat(compiler): evaluate cross-book gate one"
```

---

## Task 7: Document the Agent Curation Workflow

**Files:**
- Create: `docs/agent/curation-workflow.md`

- [ ] **Step 1: Write the workflow contract**

The document must prescribe this exact sequence:

```text
1. Confirm book list, Collection/Skill name, future Skill path, purpose, and depth.
2. Analyze each explicit EPUB with a semantic bookKey.
3. Show actual analyze results, parser fingerprints, provider/mode, estimated transfer/cost/time, and
   wait for explicit generation confirmation.
4. Read chapter index before reading source text.
5. Select 3-5 representative themes per book.
6. Inspect only relevant chapter spans; do not ingest all full text into one prompt.
7. Write Book Map semantic data and real continuous quoteHint values.
8. Run Zod validation and emit the canonical source manifests.
9. Generate source locks from those manifests.
10. Resolve every source back to current local text.
11. Compare compact Book Maps and write local candidate connections.
12. Re-read both endpoint sources before promoting a connection.
13. Keep rejected candidates in .work; write only defensible relations to connections.yaml.
14. Assess every formal connection exactly once, compute curationFingerprint, and write the bound
    Gate 1 assessment.
15. Explicitly commit only Prompt/curation failures to the attempt store; stop after attempt-03.
```

- [ ] **Step 2: Add Book Map self-check**

Include:

- every item must state one actionable/understandable idea, not merely repeat a chapter heading;
- `author_explicit` requires direct source support;
- `author_implied` must be derivable from the selected span without importing another book;
- `titleSource=author_term` requires an exact normalized source substring;
- summaries are Agent paraphrases and never presented as quotes;
- book-internal relations may use structural or semantic types, but endpoints remain in the same book;
- no pure ordinal keys;
- `quoteHint` is a real continuous excerpt, at most 100 graphemes;
- default to one source per item to preserve portable excerpt budget.

- [ ] **Step 3: Add cross-book relationship self-check**

For each candidate:

```text
1. Does each endpoint mean what its Book Map says?
2. Do the two source spans support the specific relation type?
3. What mechanism, condition, evidence, action, scale, or counterexample does B add to A?
4. Does explanation state the increment and the consequence of using only one side?
5. If used in an executable path, what path-specific dependency does this transition establish?
```

Reject a candidate when the only defensible statement is “both discuss negotiation.”
Record `incrementalContribution.verified: false` with a reason when the check fails; never omit the
candidate from local diagnostics merely because the result is unfavorable. Do not promote it to
formal `connections.yaml`.

- [ ] **Step 4: Add copyright and privacy boundaries**

The workflow must state:

- full source text stays in `compiled/` and terminal output;
- only `quoteHint <= 100` enters tracked curation;
- Gate reports contain source keys and semantic findings, not copied passages;
- remote model use requires the generation confirmation described in the product specification.

- [ ] **Step 5: Commit**

```fish
git add docs/agent/curation-workflow.md
git commit -m "docs(agent): define source-grounded curation workflow"
```

---

## Task 8: Rebuild the Two Book Packages and Initialize the Collection

**Files:**
- Create: `curation/collections/negotiation-strategy--a13f2c/collection.yaml`

- [ ] **Step 1: Analyze the two explicit EPUBs locally**

```fish
uv run --directory parser books-to-knowledge-graph analyze \
  "$PWD/data/books/优势谈判.epub" \
  --out "$PWD/compiled" \
  --book-key advantage

uv run --directory parser books-to-knowledge-graph analyze \
  "$PWD/data/books/哈佛商学院谈判课.epub" \
  --out "$PWD/compiled" \
  --book-key harvard
```

Expected:

```text
advantage: ready ... byte-identical=True
harvard: ready ... byte-identical=True
```

This step is local and may run before generation confirmation. It must not send source text to a
remote model.

- [ ] **Step 2: Run the generation confirmation checkpoint**

Before any remote model receives source text, present:

```text
Books:
1. 《优势谈判》
2. 《哈佛商学院谈判课》

Collection: 谈判策略
Skill name: negotiation-strategy
Future Skill path: .agents/skills/negotiation-strategy/
Purpose: synthesis
Depth: study
Content transmission: show the actual configured provider and mode
Analyze results: actual chapter/paragraph/grapheme counts and parser fingerprints for both books
Estimated transfer/tokens, cost, and elapsed time: show the best available concrete estimate
Output in this phase: Book Maps, source locks, connections, and Gate 1 report
Not generated yet: UI runtime data or Collection Skill
```

The current plan records the already agreed names, but execution must still display the actual local
analysis and model provider, then wait for explicit user confirmation before reading or transmitting
source spans. Do not treat prior agreement on the Collection name as this transmission confirmation.

- [ ] **Step 3: Create `collection.yaml`**

```yaml
id: 019d02d4-8a10-7a68-bc37-12825b7b3caa
name: 谈判策略
skill_name: negotiation-strategy
slug: negotiation-strategy
contentLocale: zh-CN
bookKeys:
  - advantage
  - harvard
sourceInputs:
  - data/books/优势谈判.epub
  - data/books/哈佛商学院谈判课.epub
skillOutputPath: .agents/skills/negotiation-strategy/
purpose: synthesis
depth: study
defaultCanvasPresetKey: full-graph
releasePolicy:
  minNodeCount: 12
  minCrossBookEdgeCount: 3
```

Before committing, assert these Demo choices explicitly in Task 8. They are not global Schema
invariants: another Collection may use a different supported Skill root, purpose string, or
`depth: reference`.

- [ ] **Step 4: Create an empty structural connection file**

```yaml
connections: []
```

This is temporary but schema-valid. It is replaced in Task 12 and must not be mistaken for Gate 1
success.

- [ ] **Step 5: Commit only the Collection declaration**

```fish
git add curation/collections/negotiation-strategy--a13f2c
git commit -m "feat(curation): initialize negotiation collection"
```

`compiled/` must remain ignored.

---

## Task 9: Curate the 《优势谈判》 Book Map

**Files:**
- Create: `curation/books/advantage/book-map.yaml`

- [ ] **Step 1: Inspect the chapter index**

Read:

```text
compiled/books/advantage/chapters.json
```

Select 3-5 themes that are both important to the book and useful for comparison. At least one theme
must support a likely cross-book executable path, such as deadlock handling, information discovery,
decision authority, emotional pressure, or bargaining power.

- [ ] **Step 2: Inspect candidate chapter paragraphs locally**

Use `chapters.json` anchor lists plus `paragraphs.jsonl`, or a temporary local inspection script.
Record chapter-local paragraph positions. Do not copy full chapters into tracked files.

- [ ] **Step 3: Write a 10-15 item Book Map**

Required shape:

```yaml
book: advantage
focus_summary: 侧重谈判策略、节奏、让步与权力运用。
sources: {}
themes: []
items: []
relations: []
retiredKeys:
  items: []
  relations: []
  sources: []
```

Every item must have:

- semantic kebab-case key;
- one of the existing node types;
- concise title and a 1-2 sentence summary;
- at least one source ref;
- provenance and `titleSource`;
- optional `details`, `steps`, `when_to_use`, and `limitations` only when supported.

Every theme must list `itemRefs`, and every item must appear in exactly one theme. Themes are the
stable logical groups used by the later single-book map; they are not merely a second list of source
citations.

Every source must use an exact chapter title, valid chapter-local range, and real continuous
`quoteHint <= 100`.

- [ ] **Step 4: Validate the map before creating a lock**

```fish
npm run curate -- validate-book \
  --workspace . \
  --book-key advantage \
  --allow-missing-lock \
  --emit-source-manifest .work/collections/019d02d4-8a10-7a68-bc37-12825b7b3caa/advantage.sources.json
```

Expected: the `advantage` Book Package and Book Map pass without requiring its first lock.

- [ ] **Step 5: Commit**

```fish
git add curation/books/advantage/book-map.yaml
git commit -m "feat(curation): map advantage negotiation knowledge"
```

---

## Task 10: Curate the 《哈佛商学院谈判课》 Book Map

**Files:**
- Create: `curation/books/harvard/book-map.yaml`

- [ ] **Step 1: Inspect the chapter index and relevant spans**

Read:

```text
compiled/books/harvard/chapters.json
compiled/books/harvard/paragraphs.jsonl
```

Choose 3-5 representative themes independently of the first book. Do not force identical themes.
Preserve this book’s own organizing logic and terminology.

- [ ] **Step 2: Write a 10-15 item Book Map**

Use the same schema and evidence rules as Task 9. Include book-internal relations where the source
supports a logical sequence, condition, explanation, support, or limitation.

- [ ] **Step 3: Check combined size**

The two maps together target 20-30 items:

```fish
npm run curate -- validate-book \
  --workspace . \
  --book-key harvard \
  --allow-missing-lock \
  --emit-source-manifest .work/collections/019d02d4-8a10-7a68-bc37-12825b7b3caa/harvard.sources.json
```

The validator should print per-book counts. Treat 10-15 items per book and 20-30 combined as curation
targets/warnings, not hard schema or Gate quotas. Do not add weak filler nodes merely to make the two
books symmetrical. The hard total-node floor comes only from `collection.releasePolicy`.

- [ ] **Step 4: Commit**

```fish
git add curation/books/harvard/book-map.yaml
git commit -m "feat(curation): map harvard negotiation knowledge"
```

---

## Task 11: Generate and Validate Real Anchor Locks

**Files:**
- Create: `curation/books/advantage/anchors.lock.json`
- Create: `curation/books/harvard/anchors.lock.json`

- [ ] **Step 1: Generate both locks through the TypeScript orchestrator**

```fish
npm run curate -- lock-book \
  --workspace . \
  --book-key advantage

npm run curate -- lock-book \
  --workspace . \
  --book-key harvard
```

Expected: every source status is `unchanged`.

- [ ] **Step 2: Fix declarations, never generated IDs**

If a source fails:

- unknown/ambiguous chapter: copy the exact current chapter title into `chapterHint`;
- invalid range: correct the chapter-local `rangeHint`;
- quote mismatch: choose a real continuous substring from the selected span;
- do not edit `anchors.lock.json` manually;
- do not replace a semantic source label merely to avoid fixing its declaration.

After any Book Map edit, rerun `npm run curate -- lock-book ...`. It regenerates the canonical
manifest internally; a stored diagnostic manifest is never reused as lock input.

- [ ] **Step 3: Resolve every source label**

For every source label in both Book Maps, run `curate source` and verify:

- correct book;
- correct chapter;
- expected paragraph range;
- printed text supports the item(s) using the label.

This is Agent verification, not a user-facing manual review gate.

- [ ] **Step 4: Run formal validation**

```fish
npm run curate -- validate \
  --workspace . \
  --route-key negotiation-strategy--a13f2c
```

Expected: Book Maps and locks pass; connections may still be empty.

- [ ] **Step 5: Commit**

```fish
git add \
  curation/books/advantage/book-map.yaml \
  curation/books/advantage/anchors.lock.json \
  curation/books/harvard/book-map.yaml \
  curation/books/harvard/anchors.lock.json
git commit -m "feat(curation): lock negotiation sources to original text"
```

Stage Book Maps with their locks because fixing an invalid declaration in Step 2 changes both parts
of one traceability transaction. If the Book Maps remained byte-identical, Git simply stages no
additional change.

---

## Task 12: Discover and Curate Cross-Book Connections

**Files:**
- Create local-only: `.work/collections/019d02d4-8a10-7a68-bc37-12825b7b3caa/connection-candidates.yaml`
- Modify: `curation/collections/negotiation-strategy--a13f2c/connections.yaml`

- [ ] **Step 1: Compare compact Book Maps**

Use only themes, item titles, summaries, types, and book-internal relations to create an initial local
candidate list. Each entry has `left`, `right`, and `candidateReason`; both endpoints must be actual
scoped item refs from the two current Book Maps.

Do not assign relation types yet. Candidate similarity is not a relationship.

- [ ] **Step 2: Re-read both endpoint sources**

For every promising candidate:

```fish
npm run curate -- source \
  --workspace . \
  --book-key advantage \
  --source deadlock-peripheral-issues
```

The shown source label is valid only if Task 9 created it. Otherwise use an actual label from the
Book Map. Run the equivalent command for the Harvard endpoint; never use paragraph ordinals directly
in `connections.yaml`.

- [ ] **Step 3: Promote only defensible connections**

Write at least `releasePolicy.minCrossBookEdgeCount` connections; for this Demo that is three. Each
must:

- connect different books;
- use one of the 14 semantic relation types;
- contain at least one evidence source from each endpoint book;
- state what B adds to A;
- describe the consequence or boundary of using only one side when relevant;
- use a 1-3 sentence explanation;
- avoid confidence or scoring fields.

At least one connection must use:

```text
complementary_combination
condition_limits
diverges
knowledge_to_action
```

Any candidate that cannot satisfy the endpoint, relation-type, increment, and explanation checks
stays in `.work/connection-candidates.yaml` and is not written to formal `connections.yaml`.

- [ ] **Step 4: Ensure an executable cross-book path exists**

The path must combine actions or reasoning from both books, for example:

```text
diagnose a condition from one book
→ apply a method from the other
→ return to a follow-up action or boundary
```

Do not force the specific deadlock example if the sources support a better path.
State one concrete path goal and, for every proposed transition, record why the preceding node is a
dependency, preparation, decision, or justified handoff for the following node. Do not infer this
solely from the connection's relation type.

- [ ] **Step 5: Validate**

```fish
npm run curate -- validate \
  --workspace . \
  --route-key negotiation-strategy--a13f2c
```

Expected: no unresolved node/source refs, no isolated sources, and at least
`releasePolicy.minCrossBookEdgeCount` cross-book connections.

- [ ] **Step 6: Commit only formal connections**

```fish
git add curation/collections/negotiation-strategy--a13f2c/connections.yaml
git commit -m "feat(curation): connect negotiation knowledge across books"
```

`.work/` remains ignored.

---

## Task 13: Run Gate 1 and Record the Feasibility Result

**Files:**
- Create local-only: `.work/collections/019d02d4-8a10-7a68-bc37-12825b7b3caa/gate-1-assessment.yaml`
- Create local-only: `.work/collections/019d02d4-8a10-7a68-bc37-12825b7b3caa/gate-1-report.json`
- Create: `docs/product/gate-1-negotiation-demo.md`

- [ ] **Step 1: Write attempt 1 assessment**

Run `npm run curate -- validate` first and copy its exact `curationFingerprint`. Write
`schemaVersion: 1`, `gateProfile: negotiation-demo-v1`, the fixed Collection ID and route key, that
fingerprint, and `attempt: 1`. Add an entry for every formal connection in `connections.yaml`, with
no omissions or duplicates. For each entry, record:

- whether both endpoint meanings were verified against current resolved source spans;
- whether those sources support the specific relationship type;
- either `incrementalContribution.verified: true` with one or more actual kinds and a source-free
  explanation, or `verified: false` with the concrete reason no increment was established;
- whether the formal connection explanation states that increment.

Add `executablePath` with an actual title, ordered scoped node steps, and explicit
`goal` plus `{from, to, edgeRef, dependency}` transitions. Every dependency records
`verified: true` and a path-specific rationale. Collection transitions use
`collection/<connectionKey>`; book-internal transitions use `<bookKey>/<relationKey>`. Each step’s
`action` is a paraphrase, not a source quote. A failed semantic check or failed incremental-value
check is recorded explicitly; do not omit it or change it merely to satisfy Gate 1.

- [ ] **Step 2: Run Gate 1**

```fish
npm run curate -- gate-1 \
  --workspace . \
  --route-key negotiation-strategy--a13f2c \
  --assessment .work/collections/019d02d4-8a10-7a68-bc37-12825b7b3caa/gate-1-assessment.yaml \
  --out .work/collections/019d02d4-8a10-7a68-bc37-12825b7b3caa/gate-1-report.json
```

- [ ] **Step 3: Follow the bounded failure loop**

Use this state machine; do not edit curation between a failed evaluation and commitment of that
failure:

1. evaluate the current snapshot with round number N (`N` starts at 1);
2. classify failure as either `program defect` or `Prompt/curation semantic failure`;
3. for a program defect, fix the program, recompute the current fingerprint and assessment while
   retaining round N, then rerun `gate-1`; do not create an attempt directory;
4. for a semantic failure, decide and write the exact next strategy before changing Book Maps or
   `connections.yaml`;
5. run `commit-semantic-attempt --reason ... --strategy-change ...` against the still-current
   assessment/report for snapshot `SN`;
6. only after `attempt-NN/` is durably visible, apply that recorded strategy, leaving rejected
   relationships in `connection-candidates.yaml` rather than formal `connections.yaml`;
7. when N is 1 or 2, recompute `curationFingerprint`, set `assessment.attempt` to N+1, reassess every
   formal connection, and evaluate the new snapshot;
8. when N is 3 and the Gate still fails, commit `attempt-03` with a strategy that records
   `stop and request approval to replace one book`, then stop. Do not edit toward or construct
   `attempt: 4`.

If any round passes, stop immediately and do not create an attempt directory for that passing round.
Thus the final evaluation number is always 1, 2, or 3; the count of committed attempt directories is
the number of semantic failures, not necessarily the final evaluation number.

After three semantic failures, propose replacing one book and ask the user before changing inputs.
Do not relabel weak relationships merely to satisfy the type distribution.

- [ ] **Step 4: Write the final source-free feasibility record**

`docs/product/gate-1-negotiation-demo.md` must contain:

- Collection and books;
- date and final `curationFingerprint`;
- final `gateEvaluatorFingerprint`;
- node/source/book-internal relation/cross-book relation counts;
- connection type distribution;
- keys of all passing connections, whose count must meet the configured release floor;
- the incremental contribution category for each;
- executable path node/connection keys;
- number of semantic attempts;
- final pass/fail result;
- remaining semantic risks.

Do not copy source quotations into this report.
Do not record a Git commit hash before history cleanup. The curation fingerprint is the stable identity
of the assessed content. If a final commit hash is desired for release notes, add it only after
history is final and do not make it part of the assessed report's deterministic content.

- [ ] **Step 5: Commit only after Gate 1 passes**

```fish
git add docs/product/gate-1-negotiation-demo.md
git commit -m "docs(product): record negotiation gate one result"
```

If Gate 1 fails after the bounded loop, do not create a false passing report and do not start P0-D1.

---

## Task 14: Full P0-C Acceptance and History Cleanup

- [ ] **Step 1: Run Python tests**

```fish
uv run --directory parser pytest -q
uv run --directory parser ruff check .
```

- [ ] **Step 2: Run Node and Web checks**

```fish
npm test
npm run typecheck
npm run lint
npm run build
```

- [ ] **Step 3: Re-run real curation validation**

```fish
npm run curate -- validate \
  --workspace . \
  --route-key negotiation-strategy--a13f2c
```

Expected summary:

```text
books: 2
book maps: valid
book package content fingerprints: valid
source locks: all resolved
demo release floor: 12 nodes / 3 cross-book relations
usable items: >= releasePolicy.minNodeCount
declared cross-book connections: >= releasePolicy.minCrossBookEdgeCount
curation target: 20-30 items (warning only)
isolated sources: 0
```

- [ ] **Step 4: Re-run Gate 1**

```fish
npm run curate -- gate-1 \
  --workspace . \
  --route-key negotiation-strategy--a13f2c \
  --assessment .work/collections/019d02d4-8a10-7a68-bc37-12825b7b3caa/gate-1-assessment.yaml \
  --out .work/collections/019d02d4-8a10-7a68-bc37-12825b7b3caa/gate-1-report.json
```

Expected: exit code 0 and `passed: true`.
The Gate report, not the structural `validate` command, proves that passing cross-book connections
meet `releasePolicy.minCrossBookEdgeCount`.

- [ ] **Step 5: Verify repository boundaries**

```fish
git status --short
git ls-files data compiled .work dist local-sources
```

Expected:

- no raw books, compiled full text, `.work`, `dist`, or `local-sources` are tracked;
- only Book Maps, locks, Collection YAML, connections, code, tests, and the source-free Gate report
  are tracked;
- no `identity.lock.json` exists yet;
- no runtime graph JSON or Skill output exists yet.

- [ ] **Step 6: Review commit story**

The final history should read as:

```text
schema and formal curation loader
→ source hint resolver and local curation commands
→ Gate 1 evaluator and Agent workflow
→ real two-book maps and locks
→ cross-book connections
→ Gate 1 feasibility result
```

Fold review corrections into the commit that introduced the behavior. Do not leave standalone
`fix p0-c` commits.

---

## Gate 1 Acceptance Matrix

| Requirement | Evidence |
|---|---|
| Both books remain `paragraph + ready` | `analyze`, formal loader |
| Demo release policy cannot fall below 12 nodes / 3 cross-book relations | `negotiation-demo-v1` Gate profile |
| Total usable items meet `releasePolicy.minNodeCount` | Gate evaluator |
| 20-30 representative items without filler | Book Map count warning and Agent review |
| Every source label resolves | lock generation and `curate source` |
| Passing cross-book relationships meet `releasePolicy.minCrossBookEdgeCount` | evaluator |
| Every formal relationship is assessed exactly once and passes | Gate evaluator |
| Every formal relationship has evidence from both endpoint books | schema and loader |
| Specific relationship type is source-supported | Agent assessment |
| B adds mechanism/condition/evidence/action/scale/counterexample | Agent assessment |
| Explanation states the increment | Agent assessment |
| At least one executable cross-book path has a goal and verified transition dependencies | assessment plus reference validation |
| High-value relation type exists | deterministic type distribution |
| Weak passing types are not a strict majority | deterministic passing-set distribution |
| Assessment matches current curation snapshot | `curationFingerprint` |
| Current paragraph text reproduces every anchor identity | Book Package content validation |
| Lock promotion sees one excluded Book Package/lock snapshot | shared per-book exclusion plus before/after content fingerprints |
| Locks and source manifests match the current Resolver | formal loader and `lock-book` orchestrator |
| No confidence/candidate UI state | schemas |
| No full source text enters tracked output | Git boundary check |
| Prompt iteration cannot continue indefinitely without charging program defects | three-round state machine and explicit semantic-attempt commits in atomic attempt-01..03 directories |
| Attempt assessment/report/strategy are one immutable snapshot | canonical reevaluation from captured bytes plus atomic directory rename |

## Completion Condition

P0-C is complete only when the final Gate 1 command exits 0 and the source-free feasibility report is
committed. Passing schema validation without semantic Gate 1 evidence is not completion.

After P0-C passes, the next allowed implementation stage is P0-D1: compile Book Maps and connections
into E1 runtime knowledge data and local source shards. KnowledgeCanvas and UI work remain blocked
until their own downstream gates.
