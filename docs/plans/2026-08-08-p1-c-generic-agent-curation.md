# P1-C Generic Agent Curation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 P1-A/P1-B 在两本正式样书上验证过的证据化推理与逐章策展流程封装为领域无关的项目 Agent Skill，使用户只需用自然语言提供包含 1–N 本 EPUB 的文件夹，即可通过 P0-F 的可恢复工作流生成或更新完整章节知识层、可审计的精选知识图谱、跨书关系、视图、导读、Web 数据和 Collection Skill，并在成功发布后打开对应 Collection 的知识全景。

**Architecture:** 新建项目级 `curate-book-collection` Skill，由它编排既有 P0-F build/update/confirmation/resume 状态机，并在 `awaiting_curation` 阶段按受约束阶段编辑 candidate root；所有确定性状态、路径、Schema、阶段请求、校验、发布和恢复仍留在 TypeScript Compiler/P0-F，CLI 不包含模型 SDK。每个 ChapterDigest 语义单元都有一条私有 promotion assessment，明确记录“复用已有节点 / 创建节点 / 保留在章节层”的证据和理由；一个 canonical curation descriptor 记录 profile、Skill tree hash、Schema/Prompt 版本及依赖作用域。发布成功后，Compiler 只返回经过 authority 校验的 Collection 路径，宿主负责复用或启动本地 published server 并打开知识全景。

**Tech Stack:** TypeScript 5、Zod、Node.js 20、Vitest、P0-F workflow/publication kernel、P1-A `guide`、P1-B `ChapterDigest`/coverage、project Agent Skills、YAML/JSON、Python 3.12 + `uv` Parser adapter、Playwright。

---

## Status and prerequisites

**Status: READY FOR REVIEW — P1-B is complete; do not execute until this revised plan passes review.**

- P0-F、P1-A 和 P1-B 已合入 `main`；Gate 4、Gate 5、Gate 6 已通过。P1-B 正式 authority 当前覆盖两本书 87 个可用章节，逐章 Digest 与 publication-safety 测试已完成。
- Before execution, rebase onto that `main` and reconcile the exact final APIs for `workflow-run`, build/update coordinators, curation handoff, ChapterDigest requests/completions, dependency closure, P1-A guide emission and publication finalization. Preserve their ownership; do not introduce parallel stores or publishers.
- P1-C proves generic EPUB curation. PDF/DOCX/HTML parsing, search, visual candidate previews and large-graph interaction remain P1-D.
- P1-C does not add online upload, background jobs, databases, user annotation, learning state, personal action plans or Q&A.
- P1-C supports 1–N books semantically. Gate 7 uses two non-negotiation EPUBs so cross-book behavior is exercised; automated tests also cover the one-book branch.
- P1-C 的单一 Skill 入口覆盖“从文件夹开始”和“继续既有 run”两种触发；它不得复制 P0-F 状态机，也不得通过解析人类可读 CLI 文本决定下一步。

Baseline after rebasing onto completed P1-B:

```fish
npm test
env UV_CACHE_DIR=/private/tmp/bkg-p1c-uv-cache uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e --workspace @bkg/web
npm run test:e2e:published --workspace @bkg/web
git diff --check
```

Expected: all commands PASS before P1-C changes. Record actual test counts in the execution log, never in stable contracts.

## Fixed product contract

### One generic Skill, no second workflow

Project Skill location:

```text
.agents/skills/curate-book-collection/
├── SKILL.md
├── agents/
│   └── openai.yaml
└── references/
    ├── contract.json
    ├── stages.md
    ├── profiles.md
    └── quality-rubric.md
```

- Skill name is exactly `curate-book-collection`.
- It triggers when the user asks to build, update, fold in or semantically recurate a book Collection from EPUB files/folders, or when a P0-F run reports `awaiting_curation`.
- `SKILL.md` stays below 500 lines and contains only the core loop, stop conditions and reference routing. Detailed contracts live one level deep in `references/`.
- The Skill owns no provider integration. It uses the current host Agent and records the actual execution mode/provider/config exposed by that host.
- The Skill never edits `curation/`, `compiled/`, `dist/`, `local-sources/` or generated project Skills directly. It writes only inside the P0-F run's allowlisted candidate/private roots.
- Compiler validates stage outputs and P0-F performs the only final seal/commit/receipt transaction.
- The generated Collection Skill and the generic curation Skill are different artifacts: the former contains subject knowledge for users; the latter contains the reusable authoring procedure.
- Every P0-F curation request records `requiredAgentSkill: { name: "curate-book-collection", treeHash }`. Human and JSON renderers tell the caller to invoke that Skill with the run id; they do not rely on the model guessing which Skill applies.

### One natural-language journey, structured state underneath

The canonical user request is equivalent to:

```text
把 /absolute/path/to/books 里的 EPUB 做成一个 standard 知识图谱，完成后打开页面。
```

- The Skill resolves the folder to an absolute path, discovers eligible EPUBs through the existing P0-F input expansion, and calls the high-level Python `build` or `update` command. It never invokes Parser, Compiler stages or publication by copying their implementation into Skill prose.
- During the workflow loop, the Skill branches only on JSON `status`, `nextAction`, `runId`, `requestPath` and `targetRouteKey`. The workflow response does not expose receipt fields or the effective published route. Only after terminal `published` does the Skill call `open_collection` and consume that action's `routeKey`/`publicationFingerprint`. It never parses the human summary.
- Before a fresh build, the Skill must obtain an explicit kebab-case Collection Skill name because the current CLI requires `--skill-name`; if the user did not provide one, the Skill may propose a normalized value but must ask the user to confirm it before creating a run. Remaining name/purpose/depth values use the existing generation-confirmation contract. It also pauses for Skill conflict, book-key assignment, removal, recuration and remote-content consent. “One Skill” means one orchestrator, not silent consent, and P1-C does not invent an `awaiting_collection_configuration` state.
- When JSON reports `awaiting_curation/edit_curation`, the same Skill enters the staged protocol below. When it reports `ready_to_publish`, it resumes the P0-F finalizer; only a terminal `published` state may proceed to page launch.
- A successful launch resolves the route from the terminal run/publication receipt, never from the user's title text. The Compiler emits a declarative `open_collection` action; it does not spawn a browser or background server.
- P1-C does not reuse an arbitrary process already bound to port 4173 because it cannot prove that process serves this workspace. The host chooses an unoccupied port, starts `serve:published` with explicit `BKG_PUBLISHED_WORKSPACE=<absolute workspace>` and `PORT`, waits for an HTTP `/data/index.json` response, and verifies the action's effective route is present before navigation. If the host cannot control a browser, it returns the exact clickable URL and fish start command instead of claiming that the page opened.
- “完成后打开页面” defaults to the Collection's `full-graph` knowledge canvas. An explicit “打开概览/来源/Skill” request may select only the fixed allowlisted views defined by the action Schema.

### Profiles preserve complete chapters

All profiles require a valid P1-B ChapterDigest for every usable chapter. They differ only in how much knowledge is promoted into the curated graph and how many authored views are produced.

```ts
type CurationProfile = "quick" | "standard" | "deep";

type CurationProfileContract = {
  maxNodesPerBook: number;
  maxCrossBookConnections: number;
  maxAuthoredCanvasViews: number;
  maxMethodChains: number;
  requirePairAssessment: boolean;
  chapterDigestCoverageRatio: 1;
};
```

Canonical contracts:

| Profile | Nodes/book cap | Cross-book connection cap | Authored Canvas cap | MethodChain cap | Intended use |
|---|---:|---:|---:|---:|---|
| `quick` | 20 | 8 | 3 | 1 | 快速得到完整逐章知识和一个紧凑精选图谱 |
| `standard` | 50 | 24 | 8 | 3 | 默认的完整章节 + 实用跨书分析 |
| `deep` | 100 | 60 | 16 | 6 | 更细的精选图谱、问题视图和方法路径 |

- Caps are hard upper bounds preventing accidental large graphs before P1-D. They are not minimum quotas.
- Agent must not fabricate weak nodes, edges, views or chains to fill a profile.
- Existing `BookMap` remains the product boundary: every included book must contain at least one defensible source-backed node. A fresh Collection sets `releasePolicy.minNodeCount` to exactly the number of included books and `minCrossBookEdgeCount` to `0`; this is a structural minimum, not a profile quota. If any book has no semantic unit satisfying the promotion gates, quality review blocks publication instead of inventing a node. Tests may keep every other Digest unit at chapter level, but must retain one valid node per book.
- For every unordered pair of books, the Agent records one pair assessment: accepted connections or an evidence-backed `noConnectionReason`. Pair assessments are private review records, not KnowledgeEdges.
- One-book Collections produce no pair assessments, cross-book connections or cross-book views.
- `full-graph` remains Compiler-synthesized and is not counted as an authored view.
- Every authored non-full Canvas view and MethodChain uses the P1-A guide contract.

### Auditable promotion, not one Digest item = one node

Every semantic unit produced by P1-B is accounted for exactly once by a private promotion assessment. This is the machine-readable explanation of “精选、可复用”; it is not published to Web/Skill and the UI never displays scores or candidate states.

```ts
type PromotionDecision = "reuse_node" | "create_node" | "keep_in_digest";

type PromotionAssessment = {
  schemaVersion: 1;
  candidateRef: `${string}/${string}/${string}`; // bookKey/chapterKey/digest semantic key
  decision: PromotionDecision;
  eligiblePromotion:
    | { kind: "reuse_node"; targetNodeRef: string }
    | { kind: "create_node" }
    | null;
  targetNodeRef: string | null;
  proposedNodeRef: string | null;
  proposedNodeContentHash: string | null;
  evidenceSourceRefs: string[];
  comparedNodeRefs: string[];
  supportingCandidateRefs: string[];
  convergenceCandidateRefs: string[];
  valueSignals: {
    standalone: boolean;
    actionableOrExplanatory: boolean;
    reusableAcrossContexts: boolean;
    supportedAcrossChapters: boolean;
    supportedAcrossBooks: boolean;
  };
  reasonCode:
    | "reuses_existing_identity"
    | "new_reusable_knowledge"
    | "chapter_specific_detail"
    | "example_or_anecdote"
    | "insufficient_evidence"
    | "duplicate_without_new_value"
    | "profile_cap_deferred";
  rationale: string;
};

type FinalizedPromotion = {
  candidateRef: `${string}/${string}/${string}`;
  decision: PromotionDecision;
  finalNodeRef: string | null;
  assessmentHash: string;
  promotionOriginHash: string | null;
  nodeContentHash: string | null;
};

type ItemIdentityTransition = {
  nodeRef: string;
  transition:
    | "activate_new"
    | "keep_active"
    | "deactivate_for_profile"
    | "restore_profile_inactive"
    | "retire";
  promotionOriginHash: string | null;
  nodeContentHash: string | null;
};

type PromotionFinalizationReceipt = {
  schemaVersion: 1;
  bookKey: string;
  assessmentSetHash: string;
  entries: FinalizedPromotion[];
  identityTransitions: ItemIdentityTransition[];
  bookMapHash: string;
  digestSetHash: string;
  receiptHash: string;
};
```

Promotion rules:

1. `eligiblePromotion` records the Agent-attested promotion kind before applying the profile cap. It is non-null only when same-claim evidence is non-empty, `standalone=true`, `actionableOrExplanatory=true`, and at least one of `reusableAcrossContexts`, `supportedAcrossChapters` or `supportedAcrossBooks` holds. Non-profile-cap `keep_in_digest` rows require null.
2. Selected `reuse_node` requires `eligiblePromotion={kind:"reuse_node", targetNodeRef}` with the exact same semantically equivalent existing `targetNodeRef`, and `proposedNodeRef/proposedNodeContentHash=null`. The target may be `active` or `profile_inactive`; restoring the latter is allowed only through the exact hash rule below.
3. Selected `create_node` requires `eligiblePromotion={kind:"create_node"}`, `targetNodeRef=null`, one same-book scoped `proposedNodeRef=<bookKey>/<itemKey>` and `proposedNodeContentHash=hashCanonical(final Book Map item)`. The ref must resolve to exactly one final `book-map.yaml.items` entry with matching bytes/hash, and the assessment fails if `comparedNodeRefs` contains an equivalent active or restorable identity. Compiler never infers this mapping from titles, source overlap or array order.
4. `supportingCandidateRefs` remains an evidence-support list: it contains sorted unique **other** Digest candidates that substantiate the value signals and need not share a final node. Node convergence uses the separate `convergenceCandidateRefs` field. Every `create_node/reuse_node` assessment lists one complete sorted group including itself; every member has the same decision kind, same target/proposed node ref, same proposed content hash when creating and byte-identical group array. A singleton lists only itself. The canonical smallest ref is the primary owner used in the origin hash. Every final Book Map item in an affected book must be claimed by exactly one such convergence group so its identity transition has a proven origin. Missing/asymmetric groups, mixed create/reuse groups, one candidate mapped to two nodes, unclaimed final items and unrelated double claims fail.
5. `keep_in_digest` requires `targetNodeRef/proposedNodeRef/proposedNodeContentHash=null`, `convergenceCandidateRefs=[]` and an explicit reason. `profile_cap_deferred` requires non-null `eligiblePromotion`, preserving whether the candidate ranked as reuse or create without claiming a final node; every other keep reason requires null. For a deferred reuse, its eligible target must equal the captured baseline Digest promotion ref when one exists. Compiler derives the actual deactivate/retire transition from the complete baseline/final mapping rather than treating `eligiblePromotion` as a selected final ref.
6. Every promoted/reused node shares at least one confirmed SourceSpan with the candidate. Cross-chapter or cross-book support is counted only from distinct scoped candidate/source refs that resolve successfully.
7. Profile caps are upper bounds over unique final node refs, not assessment rows. A selected convergence group counts once; its rank uses `eligiblePromotion.kind=reuse_node` first, then boolean OR of its validated cross-book/cross-chapter/reusable-actionable/reusable-explanatory signals, then its canonical primary `candidateRef`. Eligible deferred candidates use their preserved eligible kind/signals as singleton potential groups. The Agent must submit the final selected versus `profile_cap_deferred` partition; Compiler recomputes it and rejects a lower-ranked selected group when a higher-ranked eligible candidate was deferred. It never mutates the signed assessment file to enforce the cap. Semantic eligibility/grouping is Agent-attested; ordering after those declarations is deterministic.
8. Compiler validates completeness, explicit candidate-to-node mapping, refs, evidence intersection, decision consistency, caps and deterministic tie-breaking. The Agent attests that semantic equivalence and value signals are reasonable. Neither side claims a model-independent truth score.
9. The same stage rewrites only Digest `promotedNodeRefs`/`zeroPromotionReason` plus the corresponding digest lock refs/hash; all summaries, semantic units, sources and P1-B completion/merge commitments must remain byte/field-identical to the captured baseline. This is a promotion projection update, not rerunning chapter semantic generation.
10. Compiler derives `promotionOriginHash` from the exact `convergenceCandidateRefs` group plus each member's immutable Digest semantic-unit hash (semantic content/evidence with promotion projection fields stripped). It never includes supporting-only candidates, assessment decision, rationale, profile or array order, so `deep → quick → deep` can reproduce the same origin; changing the mapped semantic-unit membership/content changes the origin. `nodeContentHash` is independently derived from the canonical final Book Map item. Finalized `create_node/reuse_node` entries require both hashes and a final ref; `keep_in_digest` requires all three null. Compiler records a private `ItemIdentityTransition` for every added, retained, profile-deactivated, restored or truly retired item. These are publication inputs, not identity locks: only P0-F's existing candidate builder may emit final `identity.lock.json` after final runtime data and the publication fingerprint exist.
11. The private assessment/finalization files remain under `.work`, but their set/receipt/Book Map/Digest-set hashes are committed in `curation.lock.json` and the publication receipt target hash. Fresh authority validation checks current Map/Digest hashes against those durable commitments without pretending it can recover deleted private reasoning.
12. Pair assessments and presentation stages consume only the accepted Book Map plus bounded evidence. A rejected/deferred candidate cannot become a relationship endpoint or view-only shadow node.

Profile reduction uses an identity-ledger v2 `profile_inactive` state rather than retirement:

```ts
type PublishedKeyEntryV1 = {
  status: "active" | "retired";
  firstPublishedManifestHash: string;
};

type BookItemIdentityEntryV2 =
  | {
      status: "active" | "profile_inactive";
      firstPublishedManifestHash: string;
      promotionOriginHash: string;
      nodeContentHash: string;
    }
  | {
      status: "retired";
      firstPublishedManifestHash: string;
      promotionOriginHash: string | null;
      nodeContentHash: string | null;
    };

type BookIdentityLockV2 = {
  schemaVersion: 2;
  scope: { kind: "book"; bookKey: string };
  publishedKeys: {
    items: Record<string, BookItemIdentityEntryV2>;
    relations: Record<string, PublishedKeyEntryV1>;
    sources: Record<string, PublishedKeyEntryV1>;
    presentations: Record<string, PublishedKeyEntryV1>;
  };
};

type BookIdentityWritePlan =
  | { kind: "write_v2"; bookKey: string; lock: BookIdentityLockV2 }
  | { kind: "preserve_seeded"; bookKey: string; expectedAuthorityHash: string };
```

- A node omitted only because of `profile_cap_deferred` moves from `active` to `profile_inactive`, preserving `firstPublishedManifestHash`, the canonical last-active node content hash and the finalized promotion-origin hash.
- True semantic deletion still moves to `retired`; retired keys remain permanently non-reusable.
- Quick → Deep may restore a `profile_inactive` key only when the new finalization receipt proves the same promotion origin and the restored canonical node content matches the stored last-active hash. Otherwise restoration blocks and the Agent must allocate a new key.
- Profile reduction removes/refits Digest promotion refs in the same candidate transaction, so no authority state contains a Digest pointing at an inactive node. Deep → Quick → Deep is covered end to end and does not reinterpret inactive as retired.
- `PublishedKeyEntryV1` is the existing strict `{status:"active"|"retired", firstPublishedManifestHash}` entry. Only affected book locks migrate to the scoped v2 shape; Collection identity locks and unaffected book locks retain their existing contract/bytes. A run-bound finalizer loads the private finalization receipts, verifies their hashes against `curation.lock.json`, and passes the typed transition set explicitly to `buildPublicationCandidate()`; publication code never discovers `.work` by scanning.
- `activate_new`, `keep_active`, `deactivate_for_profile` and `restore_profile_inactive` transitions require non-null origin/content hashes. `retire` never accepts new Agent hashes: publication preserves the previous ledger hashes when present, or keeps them null for an unproven v1 legacy identity. A transition set has exactly one entry for every previous-or-final Book Map item key and no entries for relations/sources/presentations.
- `identityLockSchema` becomes a strict union of the existing v1 shape and `BookIdentityLockV2`. The v2 scope prevents a book lock from being substituted for a Collection lock. When no verified transition set exists for a book, `buildPublicationCandidate()` must leave the already-seeded identity-lock bytes untouched rather than parse/re-serialize or silently migrate them.
- `buildPublicationIdentityCandidates()` returns both the parsed identities used by `validateOutputs()` and one `BookIdentityWritePlan` per book. `write_v2` writes canonical v2 bytes; `preserve_seeded` first hashes the already-seeded candidate file against the immutable authority inventory and then skips the write. A missing previous lock may never use `preserve_seeded`.

Pair-assessment shape:

```ts
type PairAssessment = {
  bookKeys: [string, string]; // canonical ascending order
  evaluatedNodeRefs: string[];
  evaluatedSourceRefs: string[];
  acceptedConnectionKeys: string[];
  noConnectionReason?: string;
};
```

Each assessment is finalized in the same `connections` stage after candidate evaluation and final connection keys are assigned. It evaluates at least one node and one confirmed source from both books. `acceptedConnectionKeys` contains final scoped keys that resolve in `connections.yaml`; it is non-empty exactly when `noConnectionReason` is absent. P1-C does not expose a second ambiguous `acceptedCandidateRefs` field.

### Canonical curation descriptor

Each Collection curation transaction includes:

```text
curation/collections/<routeKey>/curation.lock.json
```

Target shape:

```ts
type CurationDescriptor = {
  schemaVersion: 1;
  collectionId: string;
  routeKey: string;
  profile: CurationProfile;
  agentSkill: {
    name: "curate-book-collection";
    skillVersion: string;
    treeHash: string;
  };
  contracts: {
    curationProfile: string;
    chapterDigest: string;
    bookMap: string;
    connections: string;
    presentations: string;
    viewGuide: string;
    qualityReview: string;
  };
  promptVersions: {
    chapterDigest: string;
    bookMap: string;
    connections: string;
    presentations: string;
    viewGuide: string;
    qualityReview: string;
  };
  dependencyScopes: Record<
    "curationProfile" | "chapterDigest" | "bookMap" | "connections" | "presentations" | "viewGuide" | "qualityReview",
    Array<"chapter-digests" | "book-maps" | "connections" | "presentations" | "guides" | "quality-review">
  >;
  fingerprint: string;
};

type PromotionCommitment = {
  bookKey: string;
  assessmentSetHash: string;
  finalizationReceiptHash: string;
  bookMapHash: string;
  digestSetHash: string;
};

type CurationLock = {
  schemaVersion: 1;
  descriptor: CurationDescriptor;
  promotionCommitments: PromotionCommitment[];
};
```

- `curation-profile.ts` is the single machine source for the profile caps. `references/profiles.md` repeats them for the Agent, and a content-contract test requires an exact match. `references/contract.json` stores only the profile-contract version, Skill/prompt versions and dependency scopes; it does not copy the caps.
- Compiler validates the Skill contract and computes the semantic Skill tree hash over `SKILL.md` and every `references/` file using sorted relative paths and raw bytes. `agents/openai.yaml` is validated separately as UI metadata; changing only display text does not force semantic recuration.
- The descriptor fingerprint uses canonical JSON over every descriptor field except `fingerprint`; it includes Collection identity, effective route, profile and sorted dependency scopes. The authority `curationFingerprint` includes the complete current lock hash and remains the source for drift classification.
- Confirmation binds only information that exists before Agent work: `targetDescriptorFingerprint`, `previousCurationLockHash` (`null` for a fresh build) and the supported `promotionCommitmentSchemaVersion`. It never binds the unknown final lock hash. After `book-maps` finalization, Compiler generates the complete candidate lock and binds its hash to the stage completion, candidate manifest, precommit intent, publication target hash and workflow receipt. A legal new commitment therefore cannot be misclassified as post-confirmation drift, while changing the target descriptor or previous authority lock still invalidates the request.
- Dependency scopes state which artifacts each contract can invalidate. Example: a `viewGuide` prompt drift invalidates guides, not ChapterDigests or Parser output; a `chapterDigest` contract drift reaches Digests and their dependency closure.
- The descriptor contains no prompt body, chapter text, machine path, token count or secret.
- Every authority Collection—including all three tracked UI fixtures—has a lock. Temporary workspace/fixture builders create it through the same descriptor helper rather than hand-written permissive JSON. `captureAuthorityInventory()` captures the file as an explicit authority member so immutable publish readers see the exact bytes used for drift classification.

### Fresh-build bootstrap precedes semantic stages

A fresh build's candidate curation begins empty, so Compiler performs one deterministic bootstrap only after the generation/transfer decision is verified and before the first Agent stage:

```ts
type SourceDeclaration = {
  chapterHint: string;
  rangeHint: string;
  quoteHint: string;
};

type ChapterSourceRegistry = {
  schemaVersion: 1;
  bookKey: string;
  bookPackageHash: string;
  sources: Record<string, SourceDeclaration>;
  bindings: Record<
    string,
    Array<{
      anchorId: string;
      textHash: string;
    }>
  >;
};
```

1. `bootstrapFreshCuration()` writes confirmed `collection.yaml` and an initial `curation.lock.json` containing the target descriptor and empty commitments under the run-owned candidate root. It never imports identity/lock bytes from an optional external candidate seed.
2. For each assigned book, it writes a strict private `agent-curation/bootstrap/books/<bookKey>/anchor-inventory.json`, derived from the verified candidate Book Package/anchors and bound to the Book Package hash. The inventory contains canonical anchor ids/ranges/hashes, not paragraph text and not Agent-invented semantic source labels.
3. The `chapter-digests` stage writes `candidates/chapter-sources/<bookKey>.json`, Digest YAML and a provisional semantic-validation receipt. `registry.sources` is the exact bounded source-declaration record later copied into `book-map.yaml.sources`; `registry.bindings` separately binds every source label to sorted unique anchor ids/text hashes. Bootstrap validation resolves those bindings against the run-bound anchor inventory and the exact chunk-request anchor evidence. It does **not** require an `anchors.lock.json`, because current `new_key` handling intentionally has no Book Map or anchor lock yet. The P1-B bootstrap validator requires all Digest refs to resolve through the registry, all `promotedNodeRefs=[]`, and no fabricated Book Map or durable chapter lock.
4. The `book-maps` stage writes the first real `book-map.yaml` and must deep-equal only its `sources` field to `registry.sources`. Compiler validates the explicit promotion mapping, calls the existing pure `computeAnchorLockCandidate()` with the candidate Book Package and candidate Book Map using create semantics, and requires the resulting confirmed anchor ids/text hashes to equal `registry.bindings`. It then finalizes promotions and rewrites only Digest promotion projections.
5. `validate-stage book-maps` stages the new `anchors.lock.json`, promotion finalization receipts, projected Digest YAML/lock, private identity-transition intents and final curation lock together under one recoverable progress CAS. Only after those bytes are complete does it run normal P1-B Book Map/anchor/Digest cross-validation and advance the stage. It never writes a final identity lock; P0-F publication remains that file's sole candidate generator.

`bookPackageHash` is exactly the existing `computeBookPackageContentFingerprint(rawBytes)` result over the verified candidate package files; bootstrap code does not invent a second package-fingerprint algorithm. Both inventory and registry carry that same value, and every later validation recomputes it from the immutable candidate package root.

Before JSON parsing, one anchor inventory is capped at `16_777_216` UTF-8 bytes and one chapter-source registry at `1_048_576` bytes. A registry has `1..4096` sorted unique source labels, identical keys in `sources` and `bindings`, and `1..64` sorted unique bindings per label. Later-stage transfer never sends raw Digest YAML: `serializeDigestTransferProjection()` parses/validates it and emits canonical JSON containing only Schema fields, capped at `65_536` UTF-8 bytes per chapter. `chapter-digests` validation enforces that transfer cap before accepting the provisional stage even though the defensive YAML pre-parse cap remains `262_144`. Task 5 exports the two transfer constants from `@bkg/schema/curation-transfer`; Task 6 imports them and owns only the inventory/label/binding limits. No Compiler/Skill prose carries a second numeric source.

Update/recuration never uses this fresh bootstrap: it seeds the complete trusted authority curation with `seedCandidateCurationForUpdate()` and uses the verified unchanged/candidate Book Package roots already bound by the curation request. No stage can pass full candidate validation between bootstrap and `book-maps`; only the stage-specific provisional validator is permitted there.

### Semantic recuration state

The product condition remains named `recuration-required`; the strict workflow state follows existing snake-case conventions:

```ts
type AwaitingRecurationConfirmation = {
  status: "awaiting_recuration_confirmation";
  reason: {
    kind: "recuration-required";
    causes: Array<
      | "profile_changed"
      | "skill_changed"
      | "schema_changed"
      | "prompt_changed"
      | "explicit_recuration"
    >;
    affectedBookKeys: string[];
    affectedChapters: Array<{ bookKey: string; chapterKeys: string[] }>;
    affectedViewKeys: string[];
  };
  nextAction: "confirm_recuration";
};
```

- On build, omitted `--profile` resolves to `standard` and is persisted before confirmation.
- On update, omitted `--profile` reuses authority profile. A supplied different profile triggers recuration confirmation.
- `--recurate` explicitly requests semantic regeneration with the same profile.
- If source changes already require normal curation, descriptor drift is folded into that one curation request; there is no second confirmation state.
- If sources are unchanged and descriptor/profile is unchanged, update remains P0-F `no_changes`.
- If sources are unchanged but semantic recuration is required, coordinator detects it before committing `no_changes` and first asks whether to perform recuration. Accepting that product change does **not** seed or enter curation yet: it builds the hash-bound generation request/transfer manifests and transitions to the existing `awaiting_confirmation/confirm_generation` state. Only a verified local/remote generation decision may seed the candidate and enter `awaiting_curation/semantic_recuration`.
- Accepted same-source recuration uses the new `curationScope="semantic_recuration"`; normal source-driven work remains `source_changes` and P1-A bootstrap remains `view_guides`. The workflow Schema is upgraded atomically from v3 to v4; no default silently interprets a v3 run as v4.
- P1-A `view_guides` is migrated to the same confirmation boundary: `prepareGuideRecuration()` creates the generation request and enters `awaiting_confirmation/confirm_generation`; only a verified decision seeds the authority candidate and enters `awaiting_curation/view_guides`. There is no local/null-provider exception after v4. Its `requiredStages` is exactly `guides, quality-review`, and its scope-specific quality registry validates guides/current authority plus existing durable promotion commitments when present; it neither requires deleted private promotion files nor retroactively invents commitments for legacy authority.
- Declining recuration transitions to terminal `cancelled` with no authority or publication changes. Declining the later generation/transfer confirmation follows the existing cancellation contract. There is no path from accepted recuration to `awaiting_curation` with `generationDecision=null`.
- Recuration never runs Parser. It reuses verified Book Packages and P1-B Digests unless the dependency scope specifically invalidates Digests.
- `semantic_recuration` may carry grouped `affectedChapters` and a private `chapterAnalysisRoot` only when the dependency closure invalidates ChapterDigests; graph/view-only recuration carries an empty grouped list and `null`. In both branches, affected books/views and allowed candidate paths come from the hashed request, not Agent edits.
- Profile reduction may remove graph/view artifacts, so the confirmation summary shows exact caps and expected affected artifact kinds; previous authority remains available until the atomic publication commits.

### Effective route is derived once for Rename

The persisted P0-F `run.targetRouteKey` remains the pre-rename route for compatibility. P1-C derives one request-bound `effectiveRouteKey` after the Skill conflict decision and before generation confirmation:

```ts
effectiveRouteKey =
  skillConflictChoice?.kind === "rename"
    ? deriveRenameRouteKey(skillConflictChoice.renamedSkillName, run.targetCollectionId)
    : run.targetRouteKey;
```

The generation request binds the conflict choice, proposed Skill output path and derived route; the decision writer uses the existing `assertConfirmedSkillDestinationAuthorized()` contract, including the rule that a Rename decision's final Skill name must equal `renamedSkillName`, and recomputes the same route rather than accepting a route argument. Candidate seeding/rename writes `collection.yaml` and the target descriptor directly under `collections/<effectiveRouteKey>`, and descriptor/lock/fingerprint computation uses that route. The old authority route is only a transaction replacement/tombstone input. After publication, `open_collection` compares the receipt/action route with recomputed `effectiveRouteKey`, not directly with `run.targetRouteKey`. Any name, choice, Collection id or route mismatch invalidates confirmation and blocks before candidate mutation.

### Remote disclosure covers the whole generic Agent run

P1-B's `chapterTransferManifest` covers only bounded raw-text chapter requests. P1-C adds a separate no-text `curationTransferManifest` for later generic stages so same-source recuration cannot choose remote with an undisclosed payload.

```ts
type CurationTransferManifest = {
  schemaVersion: 1;
  upstreamOutputCeilings: Array<{
    stage: "chapter-digests";
    bookKeys: string[];
    outputs: Array<
      | { kind: "chapter_digest"; itemCount: number; maxBytes: number }
      | { kind: "chapter_source_registry"; itemCount: number; maxBytes: number }
    >;
    maxOutputBytes: number;
  }>;
  stages: Array<{
    stage: "book-maps" | "connections" | "presentations" | "guides" | "quality-review";
    bookKeys: string[];
    inputArtifactKinds: Array<
      | "chapter_digest"
      | "chapter_source_registry"
      | "book_map"
      | "source_span"
      | "promotion_assessment"
      | "promotion_finalization"
      | "pair_assessment"
      | "connection"
      | "presentation"
      | "guide"
      | "coverage_report"
      | "curation_lock"
    >;
    itemCount: number;
    knownInputBytes: number;
    maxInputBytes: number;
    maxOutputBytes: number;
  }>;
  totals: {
    knownInputBytes: number;
    maxInputBytes: number;
    maxInputTokens: number;
    maxOutputBytes: number;
    maxOutputTokens: number;
  };
};
```

- Compiler derives the manifest before confirmation from the exact `requiredStages`, current bounded inputs and profile/schema output caps. `stages` is exactly the ordered non-chapter projection of `requiredStages`; a required `chapter-digests` appears once in `upstreamOutputCeilings` instead of masquerading as a later bounded-semantic stage. That entry contains exactly one `chapter_digest` output record whose `itemCount=affectedChapterCount` and one `chapter_source_registry` record whose `itemCount=affectedBookCount`; each `maxBytes` equals `itemCount *` its exported cap and `maxOutputBytes` equals their safe-integer sum. The manifest itself contains no prose, paths, prompts or secrets and participates in the generation request hash. `knownInputBytes` is exact only for inputs that already exist; `maxInputBytes` is the consent ceiling, not a prediction that future Agent outputs have already been serialized. `upstreamOutputCeilings` is non-empty exactly when the plan contains `chapter-digests`; it authorizes only bounded semantic Digest/registry projections with no paragraph arrays or full chapters, never the raw chunk text already governed by `chapterTransferManifest`.
- Stage ceilings use one versioned `computeCurationTransferBudgets()` implementation. The first non-chapter stage uses `maxInputBytes = knownInputBytes + sum(relevant upstreamOutputCeilings)`. Every later stage uses `known authority/candidate inputs + relevant chapter upstream ceilings + sum(maxOutputBytes of all earlier curation stages whose outputs it declares)`, counting an artifact at most once inside one stage. The fresh upstream ceiling is exactly `affectedChapterCount * MAX_DIGEST_TRANSFER_BYTES + affectedBookCount * MAX_CHAPTER_SOURCE_REGISTRY_BYTES`, using the exported `65_536` canonical Digest-projection cap and `1_048_576` registry cap—not the looser raw-YAML parser limit. Provisional validation receipts are Compiler inputs and are not sent to a model, so they are excluded from both the artifact-kind list and transfer byte totals. `quality-review` includes every declared assessment/finalization/report input. `maxInputTokens = ceil(maxInputBytes / 3)` and `maxOutputTokens = ceil(maxOutputBytes / 3)`; totals sum every stage's transfer, so an artifact intentionally sent to two different stages is counted twice. Tests lock fresh/local, fresh/remote, the completed P1-B 87-chapter formal corpus remaining below the per-stage ceiling, same-source recuration and guide-only formulas plus max/max+1 boundaries.
- Stages are unique and in the request-bound order; refs/kinds are sorted unique. All counts/bytes/tokens are non-negative safe integers, with positive maxima for every required stage. The serialized no-text manifest is capped at 1 MiB before JSON parsing, each stage input at 16 MiB, total later-stage input at 64 MiB and total output ceiling at 32 MiB. Exceeding a ceiling blocks before consent or model invocation; P1-C does not silently truncate semantic inputs.
- `CurationTransferEstimate` is strict: `{ provider, model, method, estimatedInputTokens, estimatedOutputTokens }`, with each string trimmed/bounded and token counts positive safe integers no greater than manifest totals. Local execution records `curationTransferEstimate=null` and `remoteContentConsent=null`; remote execution requires a non-null manifest, an estimate whose provider matches the decision, `remoteContentConsent=true`, and both estimates within ceilings. A remote decision with a null manifest or a local decision with a non-null estimate/consent is rejected.
- After confirmation, every stage request recomputes actual serialized input bytes and requires `actualInputBytes <= stage.maxInputBytes`; unused headroom is valid and a legal predecessor output does not count as drift. The request still rejects changes to stage identity, artifact kinds, book scope or upstream hashes. No stage may treat the chapter manifest as authorization for non-chapter content.

### Staged Agent protocol

Every hashed curation request carries one sorted-by-protocol `requiredStages` array. Progress, transfer disclosure, action availability and completion all consume that exact array; skipped stages have no request/completion and need no fabricated “passed” receipt.

```text
fresh/source change with affected chapters → chapter-digests, book-maps, connections, presentations, guides, quality-review
chapterDigest contract drift            → chapter-digests, book-maps, connections, presentations, guides, quality-review
profile/bookMap contract change          → book-maps, connections, presentations, guides, quality-review
connections contract change              → connections, presentations, guides, quality-review
presentations contract change            → presentations, guides, quality-review
viewGuide contract change                → guides, quality-review
legacy P1-A view_guides scope             → guides, quality-review
```

- Source changes with no affected chapters omit `chapter-digests` but still begin at `book-maps` so the Agent accounts for existing/new Digest candidates against the changed book set.
- The dependency closure may only choose one of the canonical suffix/subset plans above. Unknown or non-closed plans block before request persistence.
- `prepare-stage` accepts only the first incomplete required stage. `complete` succeeds after the last required stage; it never assumes six completions exist.
- `chapterAnalysisRoot` is non-null exactly when `requiredStages` contains `chapter-digests`. The generic candidate/progress root remains non-null for every P1-C curation request.

Private progress root:

```text
.work/collections/<runId>/agent-curation/
├── progress.json
├── bootstrap/books/<bookKey>/anchor-inventory.json
├── stages/<stageKey>-request.json
├── stages/<stageKey>-complete.json
└── candidates/
    ├── promotion-assessments/<bookKey>.json
    ├── promotion-finalizations/<bookKey>.json
    ├── chapter-sources/<bookKey>.json
    ├── pair-assessments.json
    └── quality-review.json
```

`promotion-finalizations/<bookKey>.json` is Compiler-owned. Its `receiptHash` is `hashCanonical(receipt without receiptHash)`. During `validate-stage book-maps`, Compiler validates the Agent-written Book Map/assessments, allocates or verifies final identities, writes every finalization receipt and promotion-projected Digest/locks to a temporary run-owned directory, recomputes the candidate `curation.lock.json`, then advances progress by one revision CAS. Rename into place and progress CAS are recoverable: a crash before CAS leaves no accepted stage, while resume recomputes byte-identical files; a crash after CAS returns the existing completion and never rewrites different bytes.

Canonical stage order:

```text
chapter-digests
→ book-maps
→ connections
→ presentations
→ guides
→ quality-review
→ complete
```

- Each request is hash-bound to run id, revision, candidate root, profile, descriptor and declared inputs/outputs.
- Each completion records request hash, actual provider/config, files changed, semantic counts, validation receipt and warnings. It contains no raw paragraph text.
- Only `chapter-digests` may read P1-B chunk request text, one chunk at a time. Later stages read compiled Digests, Book Maps and bounded SourceSpan evidence, never entire chapters.
- `book-maps` deduplicates candidates across chapters and selects promotions under profile caps.
- `connections` assesses every unordered book pair, then promotes only evidence-backed incremental relations.
- `presentations` creates question/bridge Canvas views and MethodChains only where the curated graph supports them.
- `guides` explains existing views through P1-A and never creates a second reasoning graph.
- `quality-review` checks coverage, evidence, duplication, relation value, profile caps, copyright boundary and cross-domain language before final handoff.
- A stage validates before the next request can be issued. Crash/resume returns the same next incomplete stage and never duplicates a completion.

### CLI boundary used by the Skill

High-level user flow remains the final P0-F Python commands. P1-C adds internal Compiler actions for the Skill:

```fish
npm run compile -- agent-curation inspect --workspace /absolute/workspace --run <runId> --json
npm run compile -- agent-curation prepare-stage --workspace /absolute/workspace --run <runId> --stage <stageKey> --json
npm run compile -- agent-curation validate-stage --workspace /absolute/workspace --run <runId> --stage <stageKey> --json
npm run compile -- agent-curation complete --workspace /absolute/workspace --run <runId> --json
```

- Strict parsing rejects unknown flags, relative workspace, missing run, wrong stage order and non-JSON output when `--json` is requested.
- These actions cannot publish, alter authority, change profile/provider consent or bypass P0-F confirmation.
- JSON stdout contains machine results only; human diagnostics go to stderr.

---

### Task 1: Lock the P1-C product and safety contract

**Files:**
- Modify: `docs/product/product-spec.md`
- Modify: `docs/product/copyright-and-source-boundaries.md`
- Create: `packages/compiler/src/p1c-product-contract.test.ts`

- [x] **Step 1: Write the failing product test**

Assert the product documents name the project Skill, the natural-language folder-to-published-page journey, profile semantics and one-defensible-node-per-book structural minimum, explicit promotion candidate-to-node mapping/finalization contract, fresh source bindings followed by real anchor-lock creation, two-phase Digest validation, publication-owned identity-lock generation, chapter semantic-output transfer ceilings, full chapter coverage in all profiles, `recuration-required` condition/state mapping, request-input versus final-output lock hashes, no-model-SDK boundary, candidate-only writes, scoped stage order, pair assessments and non-negotiation Gate 7. Lock the replacement of the current “`展示知识图谱` only opens `/collections`” rule: the unqualified global phrase still opens the list, while a Skill run with a unique terminal effective `routeKey` may emit an `open_collection` action only after publication succeeds.

```ts
it("defines generic candidate-only Agent curation", async () => {
  const spec = await readFile("docs/product/product-spec.md", "utf8");
  for (const token of [
    "curate-book-collection",
    "awaiting_recuration_confirmation",
    "recuration-required",
    "quick | standard | deep",
    "PromotionAssessment",
    "eligiblePromotion",
    "proposedNodeRef",
    "convergenceCandidateRefs",
    "upstreamOutputCeilings",
    "open_collection",
    "curationTransferManifest",
    "完成后打开页面",
    "所有 profile 都覆盖全部可用章节",
    "CLI 内不嵌入模型 SDK",
    "Gate 7",
  ]) expect(spec).toContain(token);
});
```

- [x] **Step 2: Run to verify failure**

Run: `npx vitest run packages/compiler/src/p1c-product-contract.test.ts`

Expected: FAIL until the product/copyright documents contain the executable contract.

- [x] **Step 3: Update the documents**

Add the fixed contract above. Clarify that P1-D automatic candidate preview is a future productized visual workflow; P1-C's Agent may generate private semantic candidates without adding a preview UI. Copyright boundaries state that promotion assessments contain refs, bounded rationales and Boolean value signals, never raw chapter text, long quotations, hidden chain-of-thought or model confidence. Opening a published page transfers no book content to a model.

- [x] **Step 4: Rerun**

Expected: PASS.

- [x] **Step 5: Commit**

```fish
git add docs/product/product-spec.md docs/product/copyright-and-source-boundaries.md packages/compiler/src/p1c-product-contract.test.ts
git commit -m "docs: define generic Agent curation contracts"
```

### Task 2: Define profiles and the machine-readable Skill contract

**Files:**
- Create: `packages/schema/src/curation-profile.ts`
- Create: `packages/schema/src/curation-profile.test.ts`
- Create: `packages/schema/src/curation-descriptor.ts`
- Create: `packages/schema/src/curation-descriptor.test.ts`
- Modify: `packages/schema/src/collection-curation.ts`
- Modify: `packages/schema/src/collection-curation.test.ts`
- Modify: `packages/schema/src/index.ts`
- Modify: `curation/collections/negotiation-strategy--a13f2c/collection.yaml`
- Modify: `fixtures/ui/minimal/curation/collections/fixture-collection--f00001/collection.yaml`
- Modify: `fixtures/ui/publication/curation/collections/publication-fixture--f00003/collection.yaml`
- Modify: `fixtures/ui/views/curation/collections/views-collection--f00002/collection.yaml`
- Modify: `packages/compiler/src/compile-input.test.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`
- Modify: `packages/compiler/src/curation/fingerprint.test.ts`
- Modify: `packages/compiler/src/curation/formal-workspace.test-support.ts`
- Modify: `packages/compiler/src/formal-chapter-coverage.test.ts`
- Modify: `packages/compiler/src/load-fixture.test.ts`
- Modify: `packages/compiler/src/curation/gate-1-cli.test.ts`
- Modify: `packages/compiler/src/curation/gate-1.test.ts`
- Modify: `packages/compiler/src/curation/gate-1.ts`
- Modify: `packages/compiler/src/publication/authority-inventory.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`
- Modify: `packages/compiler/src/publication/overlay.test.ts`
- Modify: `packages/compiler/src/publication/release-gate.test.ts`
- Modify: `packages/compiler/src/publication/source-manifest.test.ts`
- Modify: `packages/compiler/src/publication/transaction.test.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/candidate-seed.test.ts`
- Modify: `packages/compiler/src/workflow/chapter-coverage.e2e.test.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.test.ts`
- Modify: `packages/compiler/src/workflow/gate-4.test.ts`
- Modify: `packages/compiler/src/workflow/handoff.test.ts`
- Modify: `packages/compiler/src/workflow/locate-collection.test.ts`
- Modify: `packages/compiler/src/workflow/skill-conflict.test.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`

- [x] **Step 1: Write failing profile tests**

Assert exactly three profiles and the fixed caps table. Reject unknown keys, non-integer/negative caps, coverage below `1`, duplicate profile entries and a profile that counts synthesized `full-graph` as authored.

- [x] **Step 2: Write failing descriptor tests**

Cover canonical multilingual locks/descriptors, exact Collection id/route, exact Skill name, semver Skill version, seven contract keys (including `curationProfile`), six prompt keys, exact contract-keyed sorted dependency scopes, empty/sorted promotion commitments, SHA-256 tree hash and recomputed canonical descriptor/lock fingerprints. Reject prompt bodies, machine paths and unknown fields.

- [x] **Step 3: Add `curationProfile` to Collection curation**

Require `curationProfile` in authority YAML. Before editing, use `rg -n "collection\\.yaml" packages/compiler/src --glob '*test.ts'` to inventory every temporary writer. Update every listed formal/UI/temporary fixture explicitly: formal negotiation Collection uses `deep`; generic fixtures use the profile relevant to their test. Do not use a Zod default that changes authority semantics silently. The inventory must include compile CLI, formal chapter coverage, load-fixture, publication candidate/overlay/source-manifest/transaction, and build/candidate-seed/chapter-coverage/curation-handoff/gate-4/handoff/locate-collection/skill-conflict/update workflow suites.

- [x] **Step 4: Run to verify failure**

Run: `npx vitest run packages/schema/src/curation-profile.test.ts packages/schema/src/curation-descriptor.test.ts packages/schema/src/collection-curation.test.ts`

Expected: FAIL before implementation.

- [x] **Step 5: Implement and rerun**

Expected: PASS, followed by `npx vitest run packages/compiler/src` and `npm run typecheck` PASS after the complete fixture migration.

- [x] **Step 6: Commit**

```fish
git add packages/schema/src/curation-profile.ts packages/schema/src/curation-profile.test.ts packages/schema/src/curation-descriptor.ts packages/schema/src/curation-descriptor.test.ts packages/schema/src/collection-curation.ts packages/schema/src/collection-curation.test.ts packages/schema/src/index.ts
git add curation/collections/negotiation-strategy--a13f2c/collection.yaml fixtures/ui/minimal/curation/collections/fixture-collection--f00001/collection.yaml fixtures/ui/publication/curation/collections/publication-fixture--f00003/collection.yaml fixtures/ui/views/curation/collections/views-collection--f00002/collection.yaml
git add packages/compiler/src/compile-input.test.ts packages/compiler/src/curation/fingerprint.test.ts packages/compiler/src/curation/formal-workspace.test-support.ts packages/compiler/src/curation/gate-1-cli.test.ts packages/compiler/src/curation/gate-1.test.ts packages/compiler/src/curation/gate-1.ts packages/compiler/src/publication/authority-inventory.test.ts packages/compiler/src/publication/release-gate.test.ts packages/compiler/src/publication/source-manifest.test.ts
git add packages/compiler/src/compile/cli.test.ts packages/compiler/src/formal-chapter-coverage.test.ts packages/compiler/src/load-fixture.test.ts packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/publication/overlay.test.ts packages/compiler/src/publication/transaction.test.ts
git add packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/candidate-seed.test.ts packages/compiler/src/workflow/chapter-coverage.e2e.test.ts packages/compiler/src/workflow/curation-handoff.test.ts packages/compiler/src/workflow/gate-4.test.ts packages/compiler/src/workflow/handoff.test.ts packages/compiler/src/workflow/locate-collection.test.ts packages/compiler/src/workflow/skill-conflict.test.ts packages/compiler/src/workflow/update-coordinator.test.ts
git commit -m "feat(schema): define curation profiles and descriptors"
```

### Task 3: Scaffold and validate the project Agent Skill

**Files:**
- Create: `.agents/skills/curate-book-collection/SKILL.md`
- Create: `.agents/skills/curate-book-collection/agents/openai.yaml`
- Create: `.agents/skills/curate-book-collection/references/contract.json`
- Create: `.agents/skills/curate-book-collection/references/stages.md`
- Create: `.agents/skills/curate-book-collection/references/profiles.md`
- Create: `.agents/skills/curate-book-collection/references/quality-rubric.md`
- Create: `packages/compiler/src/agent-curation/load-skill-contract.ts`
- Create: `packages/compiler/src/agent-curation/load-skill-contract.test.ts`

- [x] **Step 1: Initialize through skill-creator**

Run in fish:

```fish
if set -q CODEX_HOME
    set skill_creator_root $CODEX_HOME/skills/.system/skill-creator
else
    set skill_creator_root ~/.codex/skills/.system/skill-creator
end
uv run $skill_creator_root/scripts/init_skill.py curate-book-collection --path .agents/skills --resources references --interface 'display_name=Curate Book Collection' --interface 'short_description=Build and open source-backed knowledge from EPUB collections' --interface 'default_prompt=Use $curate-book-collection to build or continue this book collection, publish it safely, and open its knowledge canvas when requested.'
```

Expected: the Skill directory, required frontmatter and `agents/openai.yaml` are created. Delete generated template/example files not listed above before authoring the final content.

- [x] **Step 2: Write failing contract-loader tests**

Test safe project-relative discovery, exact folder/name match, no symlinks, strict `contract.json`, sorted semantic tree hashing, raw-byte sensitivity, ignored `.DS_Store` rejection and hash stability. Prove `SKILL.md`/reference changes alter the tree hash while an `agents/openai.yaml` display-only change does not. The loader receives an allowlisted skill root; it never scans personal Skill directories.

- [x] **Step 3: Run to verify failure**

Run: `npx vitest run packages/compiler/src/agent-curation/load-skill-contract.test.ts`

Expected: FAIL before loader and final contract exist.

- [x] **Step 4: Author the concise Skill shell**

Use exactly this frontmatter intent:

```yaml
---
name: curate-book-collection
description: Curate or recurate 1–N EPUB books into source-backed ChapterDigests, auditable selected Book Maps, cross-book relations, Canvas/MethodChain views, evidence guides, Web data, and a Collection Skill through the repository's resumable workflow. Use when a books-to-knowledge-graph run is awaiting action, or when the user asks in natural language to build, update, fold in, change profile, semantically recurate, publish, or open a book Collection from EPUB files or folders.
---
```

The body has two entry branches. A folder request invokes the documented high-level P0-F build/update command and follows structured JSON until it pauses or reaches `awaiting_curation`; a pending run starts by inspecting that run. Workflow JSON uses `targetRouteKey`; the Skill does not expect `routeKey` or receipt fields there. In the curation branch it verifies confirmation/consent, reads only the current stage reference, prepares one stage, edits only declared outputs, validates, repeats and completes. It then returns to the high-level resume loop; it does not call the low-level publisher. After a terminal `published` response, it may request the declarative `open_collection` action and only then consume its effective `routeKey`/fingerprint before asking the host to serve/open it. It explicitly stops on blocked/stale/cancelled, required user choice, validation failure, missing consent, path escape or ambiguous semantic identity.

- [x] **Step 5: Write `contract.json` and references**

Use `schemaVersion: 1`, `skillVersion: "1.0.0"`, `profileContractVersion: "1.0.0"`, six prompt versions initially `"1.0.0"` and dependency scopes. `stages.md` defines exact input/output matrices; `profiles.md` mirrors the caps exported by `curation-profile.ts` and explains non-quotas; `quality-rubric.md` reproduces the promotion decision table and distinguishes Compiler checks from Agent attestations without domain examples or negotiation vocabulary.

- [x] **Step 6: Implement the loader and validate**

Run:

```fish
npx vitest run packages/compiler/src/agent-curation/load-skill-contract.test.ts
```

Then run:

```fish
uv run $skill_creator_root/scripts/quick_validate.py .agents/skills/curate-book-collection
```

Expected: tests PASS and validator reports a valid Skill.

- [x] **Step 7: Commit**

```fish
git add .agents/skills/curate-book-collection packages/compiler/src/agent-curation/load-skill-contract.ts packages/compiler/src/agent-curation/load-skill-contract.test.ts
git commit -m "feat(agent): scaffold generic book collection curation"
```

### Task 4: Bind the descriptor to curation loading and fingerprints

**Files:**
- Create: `packages/compiler/src/agent-curation/descriptor.ts`
- Create: `packages/compiler/src/agent-curation/descriptor.test.ts`
- Modify: `packages/compiler/src/curation/load-curation.ts`
- Modify: `packages/compiler/src/curation/load-curation.test.ts`
- Modify: `packages/compiler/src/curation/fingerprint.ts`
- Modify: `packages/compiler/src/curation/fingerprint.test.ts`
- Modify: `packages/compiler/src/publication/authority-inventory.ts`
- Modify: `packages/compiler/src/publication/authority-inventory.test.ts`
- Create: `packages/compiler/src/agent-curation/test-curation-lock.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`
- Modify: `packages/compiler/src/curation/formal-workspace.test-support.ts`
- Modify: `packages/compiler/src/curation/gate-1-cli.test.ts`
- Modify: `packages/compiler/src/curation/gate-1.test.ts`
- Modify: `packages/compiler/src/formal-chapter-coverage.test.ts`
- Modify: `packages/compiler/src/load-fixture.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`
- Modify: `packages/compiler/src/publication/overlay.test.ts`
- Modify: `packages/compiler/src/publication/source-manifest.test.ts`
- Modify: `packages/compiler/src/publication/transaction.test.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/gate-4-fixtures.ts`
- Modify: `packages/compiler/src/workflow/candidate-seed.test.ts`
- Modify: `packages/compiler/src/workflow/chapter-coverage.e2e.test.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.test.ts`
- Modify: `packages/compiler/src/workflow/gate-4.test.ts`
- Modify: `packages/compiler/src/workflow/handoff.test.ts`
- Modify: `packages/compiler/src/workflow/locate-collection.test.ts`
- Modify: `packages/compiler/src/workflow/skill-conflict.test.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Create: `curation/collections/negotiation-strategy--a13f2c/curation.lock.json`
- Create: `fixtures/ui/minimal/curation/collections/fixture-collection--f00001/curation.lock.json`
- Create: `fixtures/ui/publication/curation/collections/publication-fixture--f00003/curation.lock.json`
- Create: `fixtures/ui/views/curation/collections/views-collection--f00002/curation.lock.json`

- [x] **Step 1: Write failing descriptor-builder tests**

Given Collection id/effective route, profile and loaded Skill contract, build the exact descriptor/lock and recompute fingerprints. Test route/id mismatch, sorted dependency scopes, a one-byte Skill reference change, profile change, prompt-version change and ordering-only filesystem discovery. Separately test the pre-confirmation input binding `{targetDescriptorFingerprint, previousCurationLockHash, promotionCommitmentSchemaVersion}` and the post-book-maps final lock hash; adding a valid new commitment changes only the latter and does not invalidate the already-confirmed request.

- [x] **Step 2: Write failing curation-loader tests**

Require one `curation.lock.json` per Collection. Reject route/id mismatch, self-inconsistent descriptor fingerprint, unsupported descriptor schema version, unsorted/unknown dependency scopes, symlink, missing descriptor and authority profile differing from descriptor profile. A supported historical authority descriptor remains loadable even when its tree hash differs from the current Skill—that difference is the drift signal used by Task 6. Candidate completion must use the current descriptor exactly.

- [x] **Step 3: Run to verify failure**

Run: `npx vitest run packages/compiler/src/agent-curation/descriptor.test.ts packages/compiler/src/curation/load-curation.test.ts packages/compiler/src/curation/fingerprint.test.ts packages/compiler/src/publication/authority-inventory.test.ts`

Expected: FAIL before integration.

- [x] **Step 4: Implement and include in fingerprint**

The authority semantic curation fingerprint includes descriptor fingerprint and complete current lock hash, but source-only fingerprints remain separately available for drift classification. Generation requests capture the previous authority fingerprint/lock hash and target descriptor, never the future candidate lock hash. Capture `curation.lock.json` in `captureAuthorityInventory()` for every route and load it through the same immutable reader as `collection.yaml`; add missing/changed/added/symlink drift tests. Candidate and authority use the same reader/Schema path after book-map finalization; fresh bootstrap uses only its stage-specific reader until that point.

- [x] **Step 5: Generate the formal descriptor deterministically**

Use a Compiler command/test helper, not hand-calculated hashes. Formal profile is `deep` and descriptor versions match `contract.json`. Generate locks for all three tracked UI fixtures. Repeat the Task 2 `collection.yaml` writer inventory and make every temporary writer call `test-curation-lock.ts` immediately after writing `collection.yaml`; this includes `source-manifest.test.ts`, `build-coordinator.test.ts`, `locate-collection.test.ts` and `skill-conflict.test.ts`. Tests do not gain a permissive missing-lock default. Run the full Compiler test directory before committing so a newly missed writer fails in this task, not later.

- [x] **Step 6: Rerun and commit**

Run: `npx vitest run packages/compiler/src`

Expected: PASS with no missing-lock or missing-profile fixture.

```fish
git add packages/compiler/src/agent-curation/descriptor.ts packages/compiler/src/agent-curation/descriptor.test.ts packages/compiler/src/agent-curation/test-curation-lock.ts packages/compiler/src/curation/load-curation.ts packages/compiler/src/curation/load-curation.test.ts packages/compiler/src/curation/fingerprint.ts packages/compiler/src/curation/fingerprint.test.ts packages/compiler/src/publication/authority-inventory.ts packages/compiler/src/publication/authority-inventory.test.ts
git add packages/compiler/src/compile/cli.test.ts packages/compiler/src/curation/formal-workspace.test-support.ts packages/compiler/src/curation/gate-1-cli.test.ts packages/compiler/src/curation/gate-1.test.ts packages/compiler/src/formal-chapter-coverage.test.ts packages/compiler/src/load-fixture.test.ts packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/publication/overlay.test.ts packages/compiler/src/publication/source-manifest.test.ts packages/compiler/src/publication/transaction.test.ts
git add packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/gate-4-fixtures.ts packages/compiler/src/workflow/candidate-seed.test.ts packages/compiler/src/workflow/chapter-coverage.e2e.test.ts packages/compiler/src/workflow/curation-handoff.test.ts packages/compiler/src/workflow/gate-4.test.ts packages/compiler/src/workflow/handoff.test.ts packages/compiler/src/workflow/locate-collection.test.ts packages/compiler/src/workflow/skill-conflict.test.ts packages/compiler/src/workflow/update-coordinator.test.ts
git add curation/collections/negotiation-strategy--a13f2c/curation.lock.json fixtures/ui/minimal/curation/collections/fixture-collection--f00001/curation.lock.json fixtures/ui/publication/curation/collections/publication-fixture--f00003/curation.lock.json fixtures/ui/views/curation/collections/views-collection--f00002/curation.lock.json
git commit -m "feat(compiler): fingerprint generic curation contracts"
```

### Task 5: Add semantic recuration workflow states

**Files:**
- Create: `packages/schema/src/curation-transfer.ts`
- Create: `packages/schema/src/curation-transfer.test.ts`
- Modify: `packages/schema/src/index.ts`
- Modify: `packages/schema/src/workflow-run.ts`
- Modify: `packages/schema/src/workflow-run.test.ts`
- Modify: `packages/schema/src/curation-handoff.ts`
- Modify: `packages/schema/src/curation-handoff.test.ts`
- Modify: `packages/schema/src/generation-request.ts`
- Modify: `packages/schema/src/generation-request.test.ts`
- Modify: `packages/compiler/src/workflow/run-store.ts`
- Modify: `packages/compiler/src/workflow/run-store.test.ts`
- Modify: `packages/compiler/src/workflow/generation-request.ts`
- Modify: `packages/compiler/src/workflow/generation-request.test.ts`
- Modify: `packages/compiler/src/workflow/generation-confirmation-shown.ts`
- Modify: `packages/compiler/src/workflow/generation-confirmation-shown.test.ts`
- Modify: `packages/compiler/src/workflow/generation-decision-writer.ts`
- Modify: `packages/compiler/src/workflow/generation-decision-writer.test.ts`
- Modify: `packages/compiler/src/workflow/generation-request-cli.ts`
- Modify: `packages/compiler/src/workflow/generation-request-cli.test.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/guide-recuration.ts`
- Modify: `packages/compiler/src/workflow/guide-recuration.test.ts`
- Modify: `packages/compiler/src/workflow/handoff.ts`
- Modify: `packages/compiler/src/workflow/handoff.test.ts`
- Modify: `packages/compiler/src/workflow/workflow-publication.ts`
- Modify: `packages/compiler/src/workflow/finalize-run.test.ts`
- Modify: `packages/compiler/src/workflow/publication-receipt.test.ts`
- Modify: `packages/compiler/src/workflow/gate-4-fixtures.ts`
- Modify: `packages/compiler/src/workflow/gate-4.test.ts`
- Modify: `packages/compiler/src/workflow/chapter-coverage.e2e.test.ts`
- Modify: `packages/compiler/src/publication/publication-lock.test.ts`
- Modify: `packages/compiler/src/chapter-analysis/finalize.ts`

- [x] **Step 1: Write failing state-union tests**

Upgrade `WORKFLOW_RUN_SCHEMA_VERSION` from `3` to `4`; add `semantic_recuration` to the strict curation-scope union and add `awaiting_recuration_confirmation` exactly as defined above. Require sorted unique causes/grouped affected chapters/views, previous/next descriptor fingerprints, profile transition, immutable request hash and `nextAction="confirm_recuration"`. Add request-bound `effectiveRouteKey`, `targetDescriptorFingerprint`, nullable `previousCurationLockHash`, and `promotionCommitmentSchemaVersion`; do not add an unknown final lock hash to a pre-confirmation state. Reject publication intent, Parser work and unrelated decisions in this state. Migrate every run producer/test literal listed in Files in the same commit; v3 records fail with an explicit unsupported-version error rather than a Zod shape accident.

- [x] **Step 2: Add decision tests**

Define persisted `recurationDecision` with `accept | decline`, request hash, timestamp/revision and optional user-facing reason. Accept computes/persists the generation request plus transfer manifests and transitions only to `awaiting_confirmation/confirm_generation`; decline transitions only to `cancelled`. A verified generation decision then seeds the candidate and transitions to `awaiting_curation/semantic_recuration`. Migrate `view_guides` through the same generation-confirmation boundary and assert its exact `guides, quality-review` plan. Replaying either CAS is idempotent; a different decision after CAS fails. Tests assert `generationDecision=null` only before generation confirmation and non-null in every resulting v4 curation stage.

Assert every resulting curation request carries the exact current `requiredAgentSkill` name/tree hash and dependency-derived affected artifact/chapter groups. A stale or different Skill hash cannot submit completion and must restart confirmation with a newly hashed request. Lock the three curation-scope cross-field branches: `source_changes`, `view_guides`, and `semantic_recuration` with/without Digest invalidation.

- [x] **Step 3: Add whole-run transfer disclosure tests**

Add strict `curationTransferManifest` and `curationTransferEstimate` to the generation request/decision/shown contracts. Export `MAX_DIGEST_TRANSFER_BYTES=65_536` and `MAX_CHAPTER_SOURCE_REGISTRY_BYTES=1_048_576` from `packages/schema/src/curation-transfer.ts` so Task 5 can compute/hash requests before Task 6's bootstrap implementation exists. Test local, remote with chapter analysis, remote same-source recuration, guide-only local/remote confirmation, the exact `chapter-digests` upstream-output ceiling, explicit `chapter_source_registry`/assessment/finalization artifact kinds, manifest byte/token ceilings, provider/model binding, explicit consent, request-hash tampering, post-confirmation input drift and refusal to use `chapterTransferManifest` as authorization for later stages. A fresh remote `book-maps` request must fit the already-confirmed Digest/registry ceiling at max and fail at max+1 without double-counting raw chunk requests. Lock Rename derivation: request/decision/candidate descriptor use `effectiveRouteKey`, while `run.targetRouteKey` remains the old route. Existing P0-F/P1-B writers must explicitly emit the appropriate null/non-null fields; no defaults hide migration omissions.

- [x] **Step 4: Run to verify failure**

Run: `npx vitest run packages/schema/src/curation-transfer.test.ts packages/schema/src/workflow-run.test.ts packages/schema/src/curation-handoff.test.ts packages/schema/src/generation-request.test.ts packages/compiler/src/workflow/run-store.test.ts packages/compiler/src/workflow/generation-request.test.ts packages/compiler/src/workflow/generation-confirmation-shown.test.ts packages/compiler/src/workflow/generation-decision-writer.test.ts packages/compiler/src/workflow/generation-request-cli.test.ts`

Expected: FAIL before the union exists.

- [x] **Step 5: Implement canonical storage**

Use the existing run-store revision/previousHash CAS. Generation/curation request includes profile, descriptor fingerprint, `requiredAgentSkill` name/tree hash, affected scopes, both transfer manifests and provider consent/estimates; no Skill file contents, prompt bodies or transfer prose are copied into workflow-run.

- [x] **Step 6: Rerun and commit**

```fish
git add packages/schema/src/curation-transfer.ts packages/schema/src/curation-transfer.test.ts packages/schema/src/index.ts packages/schema/src/workflow-run.ts packages/schema/src/workflow-run.test.ts packages/schema/src/curation-handoff.ts packages/schema/src/curation-handoff.test.ts packages/schema/src/generation-request.ts packages/schema/src/generation-request.test.ts
git add packages/compiler/src/workflow/run-store.ts packages/compiler/src/workflow/run-store.test.ts packages/compiler/src/workflow/generation-request.ts packages/compiler/src/workflow/generation-request.test.ts packages/compiler/src/workflow/generation-confirmation-shown.ts packages/compiler/src/workflow/generation-confirmation-shown.test.ts packages/compiler/src/workflow/generation-decision-writer.ts packages/compiler/src/workflow/generation-decision-writer.test.ts packages/compiler/src/workflow/generation-request-cli.ts packages/compiler/src/workflow/generation-request-cli.test.ts
git add packages/compiler/src/workflow/build-coordinator.ts packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/update-coordinator.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/workflow/guide-recuration.ts packages/compiler/src/workflow/guide-recuration.test.ts packages/compiler/src/workflow/handoff.ts packages/compiler/src/workflow/handoff.test.ts
git add packages/compiler/src/workflow/workflow-publication.ts packages/compiler/src/workflow/finalize-run.test.ts packages/compiler/src/workflow/publication-receipt.test.ts packages/compiler/src/workflow/gate-4-fixtures.ts packages/compiler/src/workflow/gate-4.test.ts packages/compiler/src/workflow/chapter-coverage.e2e.test.ts packages/compiler/src/publication/publication-lock.test.ts packages/compiler/src/chapter-analysis/finalize.ts
git commit -m "feat(workflow): define semantic recuration confirmation"
```

### Task 6: Detect descriptor drift and seed trusted curation

**Files:**
- Create: `packages/compiler/src/workflow/recuration.ts`
- Create: `packages/compiler/src/workflow/recuration.test.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Create: `packages/compiler/src/agent-curation/bootstrap-contract.ts`
- Create: `packages/compiler/src/agent-curation/bootstrap-contract.test.ts`
- Create: `packages/compiler/src/workflow/bootstrap-curation.ts`
- Create: `packages/compiler/src/workflow/bootstrap-curation.test.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.test.ts`
- Modify: `packages/compiler/src/chapter-analysis/finalize.ts`
- Modify: `packages/compiler/src/chapter-analysis/finalize.test.ts`

- [x] **Step 1: Write the failing precedence table**

Cover:

```text
source changes + descriptor drift → normal update confirmations → one awaiting_curation
no source changes + no drift       → no_changes
no source changes + drift          → awaiting_recuration_confirmation
no source changes + --recurate     → awaiting_recuration_confirmation
decline recuration                 → cancelled
accept recuration                  → awaiting_confirmation
confirm generation/transfer        → seed candidate → awaiting_curation
decline generation                 → cancelled
```

Descriptor comparison occurs after authority/run recovery and source snapshot verification but before the `no_changes` terminal CAS. Candidate seeding occurs only after both accepted decisions are persisted and revalidated; recuration acceptance alone performs no candidate write.

- [x] **Step 2: Write affected-scope tests**

Use `contract.json` dependency scopes: profile change does not rerun P1-B chunk generation or alter Digest semantic prose/evidence, but it does require the `book-maps` stage to rewrite the promotion projection (`promotedNodeRefs`, `zeroPromotionReason`, Digest hashes/locks), followed by connections/presentations/guides/quality review. ChapterDigest contract drift runs full Digest generation plus derived closure; guide-only drift runs only guides/quality review. Unknown scope blocks instead of rebuilding everything silently.

- [x] **Step 3: Assert no Parser execution**

Spies prove accepted source-unchanged recuration never invokes parser-worker or rewrites compiled Book Packages. Recuration calls the existing trusted `seedCandidateCurationForUpdate()` from `curation-handoff.ts` to copy the complete authority Collection/books; it never extends or calls the untrusted external `importCandidateSeed()` path. Unchanged Book Packages remain the immutable, hash-bound roots already named by the curation request; they are neither reparsed nor silently copied from an external seed.

- [x] **Step 4: Write fresh-bootstrap and two-phase Digest tests**

Define strict, byte-capped `bootstrapAnchorInventorySchema`, `chapterSourceRegistrySchema` and `provisionalDigestValidationReceiptSchema` in `bootstrap-contract.ts`; these contracts exist before Task 8's generic stage envelopes. Import Task 5's transfer constants; export only the exact `16_777_216` inventory and `4096` labels/`64` bindings-per-label caps, with max/max+1 tests before parsing/transfer. Add `serializeDigestTransferProjection()` and prove YAML comments/formatting never enter later requests, every accepted projection is canonical and contains no paragraph arrays/full chapters, and the imported transfer max+1 blocks provisional completion. `chapterSourceRegistrySchema` has exact `sources` and `bindings` maps: labels are identical and sorted, every binding is a sorted unique non-empty `{anchorId,textHash}` array, and the whole object is bound to `bookKey/bookPackageHash`. After generation confirmation, `bootstrapFreshCuration()` writes only the confirmed Collection identity/release policy, initial descriptor lock and private per-book anchor inventories described in the fixed contract. Test one/many books, effective Rename route, optional external semantic seed remaining untrusted, exact Book Package/anchor hashes, no paragraph text, no semantic source labels, no `book-map.yaml`, no placeholder nodes, no fresh `anchors.lock.json` and byte-identical replay. In `chapter-analysis/finalize.test.ts`, prove bootstrap semantic validation accepts a registry whose bindings resolve against the inventory plus exact chunk-request anchor evidence, and source-backed Digests with empty promotion refs, without loading a Book Map or anchor lock. It writes no durable chapter lock. Later normal validation must fail until `book-maps` copies `registry.sources` exactly, provides a real map/promotion projection and Compiler computes an `anchors.lock.json` whose confirmed anchors/hashes equal `registry.bindings`. Wrong inventory/registry/package hash, binding, source ref, unexpected promotion, premature anchor lock or full candidate load before book-maps fails.

- [x] **Step 5: Run to verify failure**

Run: `npx vitest run packages/compiler/src/workflow/recuration.test.ts packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/agent-curation/bootstrap-contract.test.ts packages/compiler/src/workflow/bootstrap-curation.test.ts packages/compiler/src/workflow/curation-handoff.test.ts packages/compiler/src/chapter-analysis/finalize.test.ts`

Expected: FAIL before drift handling.

- [x] **Step 6: Implement and rerun**

Expected: PASS.

- [x] **Step 7: Commit**

```fish
git add packages/compiler/src/workflow/recuration.ts packages/compiler/src/workflow/recuration.test.ts packages/compiler/src/workflow/build-coordinator.ts packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/update-coordinator.ts packages/compiler/src/workflow/update-coordinator.test.ts
git add packages/compiler/src/agent-curation/bootstrap-contract.ts packages/compiler/src/agent-curation/bootstrap-contract.test.ts packages/compiler/src/workflow/bootstrap-curation.ts packages/compiler/src/workflow/bootstrap-curation.test.ts packages/compiler/src/workflow/curation-handoff.ts packages/compiler/src/workflow/curation-handoff.test.ts packages/compiler/src/chapter-analysis/finalize.ts packages/compiler/src/chapter-analysis/finalize.test.ts
git commit -m "feat(workflow): seed confirmed semantic curation"
```

### Task 7: Extend strict Python and TypeScript CLI grammar

**Files:**
- Modify: `parser/books_to_kg/cli.py`
- Modify: `parser/tests/test_cli.py`
- Modify: `parser/books_to_kg/workflow_adapter.py`
- Modify: `parser/tests/test_workflow_adapter.py`
- Modify: `packages/compiler/src/compile/cli.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`

- [x] **Step 1: Write failing high-level argparse tests**

`build` accepts optional `--profile quick|standard|deep` defaulting to `standard`. `update` accepts optional profile and `--recurate`; omitted profile means authority profile, not standard. `resume` rejects profile/recurate changes. Unknown values/flags and duplicate flags fail.

- [x] **Step 2: Write failing adapter argv tests**

Prove absolute workspace normalization occurs before changing cwd, profile/recurate are passed as separate argv entries, JSON remains machine-only and no shell interpolation occurs.

- [x] **Step 3: Write failing internal Compiler grammar tests**

Add exact `agent-curation inspect|prepare-stage|validate-stage|complete` grammar. Test all required flags, allowed stage enum, `--json`, relative workspace, wrong operation, unknown flag and an attempt to pass provider/profile through internal actions.

- [x] **Step 4: Run to verify failure**

Run: `uv run --directory parser pytest -q tests/test_cli.py tests/test_workflow_adapter.py`

Run: `npx vitest run packages/compiler/src/compile/cli.test.ts`

Expected: both FAIL before grammar changes.

- [x] **Step 5: Implement parsing only**

Do not implement model calls or publication in the command handlers. Wire high-level decisions to existing P0-F coordinator actions; internal action execution arrives in Task 11.

- [x] **Step 6: Rerun and commit**

```fish
git add parser/books_to_kg/cli.py parser/tests/test_cli.py parser/books_to_kg/workflow_adapter.py parser/tests/test_workflow_adapter.py
git add packages/compiler/src/compile/cli.ts packages/compiler/src/compile/cli.test.ts
git commit -m "feat(cli): accept curation profiles and recuration"
```

### Task 8: Define Agent stage requests and recoverable progress

**Files:**
- Create: `packages/schema/src/agent-curation.ts`
- Create: `packages/schema/src/agent-curation.test.ts`
- Modify: `packages/schema/src/index.ts`
- Create: `packages/compiler/src/agent-curation/progress-store.ts`
- Create: `packages/compiler/src/agent-curation/progress-store.test.ts`
- Create: `packages/compiler/src/agent-curation/stage-request.ts`
- Create: `packages/compiler/src/agent-curation/stage-request.test.ts`

- [x] **Step 1: Write failing Schema tests**

Define strict `agentCurationProgressSchema`, `agentStageRequestSchema` and `agentStageCompletionSchema`. Persist the exact request-bound `requiredStages` subset and current index rather than six mandatory completions. Test every canonical stage plan, empty/unknown/out-of-order/non-closed rejection, request hash binding, allowed relative paths, unique declared inputs/outputs, actual provider/config receipt, warnings, semantic counts and absence of raw text fields. Every non-chapter request records recomputed actual input bytes and the hash of the confirmed `curationTransferManifest`; local/remote completion provenance must match the generation decision.

- [x] **Step 2: Write failing progress-store tests**

Cover canonical bytes, `0700` directory/`0600` file, symlink/path rejection, revision CAS, crash before/after rename, repeated resume, refusal to prepare a skipped stage, correct completion after the last required stage and refusal to advance without a valid required-stage completion receipt.

- [x] **Step 3: Write stage matrix tests**

Assert exact allowed inputs/outputs:

```text
chapter-digests: P1-B chunk requests + bootstrap anchor inventories → private chapter-source registries, Digest YAML, provisional semantic-validation receipts
book-maps: provisional/authority Digests + chapter-source registries + current/absent maps → promotion assessments with explicit candidate-to-node mappings, book-map YAML, then Compiler-owned anchor lock, promotion finalizations, Digest projection rewrites, identity-transition intents, chapter lock and curation lock
connections: maps + bounded source evidence → connections YAML/pair assessments
presentations: graph + profile → Canvas/MethodChain YAML
guides: authored presentations + graph/sources → P1-A guide fields
quality-review: complete candidate + reports → quality-review JSON
```

No later stage can declare compiled paragraph files or P1-B chunk text as input. For a fresh build, `chapter-digests` uses the run-bound private anchor inventory plus its own bounded chapter-source registry and is explicitly provisional; it cannot claim an anchor lock, durable coverage lock or full curation validity. The `book-maps` Agent completion declares one private promotion-assessment file and Book Map per affected book. `validate-stage` then owns the pure anchor-lock computation, finalization receipts, controlled Digest rewrites, private identity-transition intents, chapter lock and final candidate curation lock; those Compiler writes are listed separately from Agent-declared outputs and covered by the same progress CAS. It never emits `identity.lock.json`. Private assessment/finalization files remain under `agent-curation/candidates/`, are committed by hash in progress/quality receipts, and are excluded from authority/publication targets.

- [x] **Step 4: Run to verify failure**

Run: `npx vitest run packages/schema/src/agent-curation.test.ts packages/compiler/src/agent-curation/progress-store.test.ts packages/compiler/src/agent-curation/stage-request.test.ts`

Expected: FAIL before implementation.

- [x] **Step 5: Implement and rerun**

Expected: PASS.

- [x] **Step 6: Commit**

```fish
git add packages/schema/src/agent-curation.ts packages/schema/src/agent-curation.test.ts packages/schema/src/index.ts packages/compiler/src/agent-curation/progress-store.ts packages/compiler/src/agent-curation/progress-store.test.ts packages/compiler/src/agent-curation/stage-request.ts packages/compiler/src/agent-curation/stage-request.test.ts
git commit -m "feat(agent): define resumable curation stages"
```

### Task 9: Validate Book Map and pair-assessment stages

**Files:**
- Create: `packages/schema/src/promotion-assessment.ts`
- Create: `packages/schema/src/promotion-assessment.test.ts`
- Modify: `packages/schema/src/locks.ts`
- Modify: `packages/schema/src/locks.test.ts`
- Create: `packages/schema/src/pair-assessment.ts`
- Create: `packages/schema/src/pair-assessment.test.ts`
- Modify: `packages/schema/src/index.ts`
- Create: `packages/compiler/src/agent-curation/validate-book-maps.ts`
- Create: `packages/compiler/src/agent-curation/validate-book-maps.test.ts`
- Create: `packages/compiler/src/agent-curation/promotion-order.ts`
- Create: `packages/compiler/src/agent-curation/promotion-order.test.ts`
- Create: `packages/compiler/src/agent-curation/finalize-promotions.ts`
- Create: `packages/compiler/src/agent-curation/finalize-promotions.test.ts`
- Modify: `packages/compiler/src/identity-ledger.ts`
- Modify: `packages/compiler/src/identity-ledger.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`
- Modify: `packages/compiler/src/curation/load-chapter-digests.ts`
- Modify: `packages/compiler/src/curation/load-chapter-digests.test.ts`
- Create: `packages/compiler/src/agent-curation/validate-connections.ts`
- Create: `packages/compiler/src/agent-curation/validate-connections.test.ts`

- [x] **Step 1: Write failing promotion-assessment Schema tests**

Use the exact `PromotionAssessment` discriminated union from the fixed contract. Selected `reuse_node/create_node` rows carry the matching non-null `eligiblePromotion`; `profile_cap_deferred` keeps the eligible kind/optional reuse target while all final mapping fields remain null; other keep reasons require `eligiblePromotion=null`. Bound `evidenceSourceRefs`, `comparedNodeRefs`, `supportingCandidateRefs` and `convergenceCandidateRefs` to 64 sorted unique refs each; supporting refs exclude self, selected convergence groups include self and keep rows require an empty convergence list. Bound `rationale` to 500 graphemes and the complete private file to 4 MiB before JSON parsing. Reject raw text, quotations, confidence/score/probability fields, unknown keys, duplicate candidate refs, inconsistent reason/decision/eligibility/mapping combinations, asymmetric/mixed convergence groups and any unaccounted Digest semantic unit.

- [x] **Step 2: Write failing Book Map stage tests**

Validate profile caps over unique final refs, unique semantic identity, exact one-to-one Digest-unit assessment coverage, the required value-signal gates, evidence intersection, supporting refs distinct from convergence refs, valid cross-chapter/cross-book distinct support, existing-node reuse, explicit create-node mapping/content hashes, declared many-to-one convergence, deferred candidates, no mandatory node per chapter, no chapter/theme/chunk endpoints, no negotiation-specific reserved keys and deterministic identity-transition intents. Fresh `book-map.yaml.sources` must deep-equal `chapterSourceRegistry.sources`, while the pure anchor-lock candidate's confirmed anchors/text hashes must deep-equal `chapterSourceRegistry.bindings`; no source or binding may disappear or be invented. Test two equally plausible Book Map items with the same source refs to prove Compiler uses the explicit mapping rather than semantic/title/source-order inference. Preserve the existing Book Map minimum without turning profile caps into quotas: require at least one defensible promoted node per included book and `releasePolicy.minNodeCount = bookCount`; prove that all remaining 521 of 522 valid Digest units may stay at chapter level with valid reasons. If a book has no eligible unit, return a quality-blocked result rather than fabricating the minimum.

- [x] **Step 3: Write deterministic selection-order tests**

When eligible decisions exceed the selected profile cap, group selected rows by exact `convergenceCandidateRefs`, count each final node once, aggregate validated rank booleans with OR and use the primary candidate ref as tie-break. Compare those groups with `profile_cap_deferred` singleton candidates using their preserved `eligiblePromotion.kind`. Test a deferred reuse still ranking before a selected create, cross-book before cross-chapter, cross-chapter before context-only actionable knowledge, two candidates converging on one node consuming one slot, supporting-only refs not consuming/merging a slot, input permutation invariance, rejection of a lower-ranked selection over a deferred higher-ranked candidate and no mutation of the submitted assessment bytes. This function orders already Agent-attested eligibility/grouping; it does not infer semantic truth.

- [x] **Step 4: Write failing finalization and Digest-projection tests**

Require one finalization entry per assessment and a total explicit mapping from every `create_node/reuse_node` candidate to a resolvable final node. `finalizePromotions()` returns canonical planned writes for `agent-curation/candidates/promotion-finalizations/<bookKey>.json`, a fresh/recomputed candidate `anchors.lock.json` when Book Package/source declarations changed, projected Digest leaves/locks and candidate `curation.lock.json`; an unchanged profile-only book instead proves its seeded anchor lock remains byte-identical. The function does not mutate files itself and never returns `identity.lock.json`. Each finalization receipt contains the sorted Compiler-derived `ItemIdentityTransition` set. Compute each receipt hash over the strict object with `receiptHash` omitted; derive promotion-origin hashes only from exact convergence groups plus immutable Digest semantic-unit hashes, explicitly proving supporting-only refs and assessment rationale/profile changes do not alter the origin; derive node-content hashes from exact canonical Book Map items; verify assessment hashes, registry/anchor binding equality where bootstrap applies, Map/Digest-set hashes, source intersection and no unrelated double claim; and reject an existing different receipt at the same path. For profile-only recuration, deep-compare every Digest after stripping only `promotedNodeRefs`/`zeroPromotionReason`; preserve P1-B content/chunk/completion/merge commitments while recomputing Digest/ref hashes. Reject ambiguous/unmapped proposed nodes, asymmetric convergence, dangling removed-node refs, an unchanged zero-promotion reason when any item is promoted, changed semantic prose/evidence, or a final lock whose commitments differ from planned finalization bytes.

- [x] **Step 5: Write identity-ledger v2 tests**

Keep identity-lock ownership in P0-F publication. Make the existing shape literal `schemaVersion:1` and add the scoped literal-v2 book shape; unsupported versions fail explicitly. Extend the existing P0-F path `buildPublicationIdentityCandidates()` to read v1 or scoped book-v2 authority and, only after final `DistData`/publication fingerprint exists, return parsed candidates plus `write_v2` plans for books with verified transition sets; their item entries support `active | profile_inactive | retired`, while relation/source/presentation entries keep the existing active/retired shape. Keep the non-publication fixture helper `buildIdentityCandidates()` behavior compatible except for parsing the strict union; it must not become a second workflow. Collection ledgers remain on the existing v1 contract. `buildPublicationCandidate()` accepts a typed, run-bound finalization-receipt map supplied by workflow code, verifies it against the candidate `curation.lock.json`, and applies exactly its Compiler-derived transitions. Affected book-map runs require exactly one receipt and `write_v2` plan per affected book; unaffected/guide-only books require no receipt and a `preserve_seeded` plan that verifies the immutable authority hash before skipping the write; a missing previous lock cannot preserve; shared books across Collections must resolve to one identical plan. Test missing/extra/stale/conflicting receipts, unsupported version, wrong v2 scope, direct `.work` discovery rejection, missing/mutated preserved file, byte-identical unaffected v1 locks, active→profile-inactive, exact origin/content-hash restoration, mismatch rejection, true deletion→retired, retired non-reuse, affected v1→v2 migration, final `firstPublishedManifestHash`, and deep→quick→deep without changing stable runtime ids. Only a finalized `profile_cap_deferred` transition may create inactive state, and no pre-publication Agent action writes an identity lock.

- [x] **Step 6: Write failing pair-assessment tests**

For N books require exactly `N*(N-1)/2` sorted unordered assessments. Each finalized assessment contains either one or more final `acceptedConnectionKeys` or a non-empty `noConnectionReason`, never both. Every accepted key resolves in final `connections.yaml`, adds an explicit incremental explanation and carries evidence from both books; there is no `acceptedCandidateRefs` alias.

- [x] **Step 7: Test one-book behavior**

A one-book Collection requires an empty assessment array and empty connections; any cross-book artifact fails.

- [x] **Step 8: Run to verify failure**

Run: `npx vitest run packages/schema/src/promotion-assessment.test.ts packages/schema/src/pair-assessment.test.ts packages/schema/src/locks.test.ts packages/compiler/src/agent-curation/promotion-order.test.ts packages/compiler/src/agent-curation/finalize-promotions.test.ts packages/compiler/src/agent-curation/validate-book-maps.test.ts packages/compiler/src/agent-curation/validate-connections.test.ts packages/compiler/src/identity-ledger.test.ts packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/curation/load-chapter-digests.test.ts`

Expected: FAIL before validators exist.

- [x] **Step 9: Implement validators**

Reuse P1-B Digest loaders, Book Map/connection schemas, scoped-ref resolution, locks and profile contract. Pair assessments remain private and are excluded from publication targets.

- [x] **Step 10: Rerun and commit**

```fish
git add packages/schema/src/promotion-assessment.ts packages/schema/src/promotion-assessment.test.ts packages/schema/src/pair-assessment.ts packages/schema/src/pair-assessment.test.ts packages/schema/src/locks.ts packages/schema/src/locks.test.ts packages/schema/src/index.ts
git add packages/compiler/src/agent-curation/promotion-order.ts packages/compiler/src/agent-curation/promotion-order.test.ts packages/compiler/src/agent-curation/finalize-promotions.ts packages/compiler/src/agent-curation/finalize-promotions.test.ts packages/compiler/src/agent-curation/validate-book-maps.ts packages/compiler/src/agent-curation/validate-book-maps.test.ts packages/compiler/src/agent-curation/validate-connections.ts packages/compiler/src/agent-curation/validate-connections.test.ts packages/compiler/src/identity-ledger.ts packages/compiler/src/identity-ledger.test.ts packages/compiler/src/publication/build-candidate.ts packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/curation/load-chapter-digests.ts packages/compiler/src/curation/load-chapter-digests.test.ts
git commit -m "feat(agent): validate generic graph curation stages"
```

### Task 10: Validate presentation, guide, and quality-review stages

**Files:**
- Create: `packages/schema/src/curation-quality-review.ts`
- Create: `packages/schema/src/curation-quality-review.test.ts`
- Modify: `packages/schema/src/index.ts`
- Create: `packages/compiler/src/agent-curation/validate-presentations.ts`
- Create: `packages/compiler/src/agent-curation/validate-presentations.test.ts`
- Create: `packages/compiler/src/agent-curation/validate-quality.ts`
- Create: `packages/compiler/src/agent-curation/validate-quality.test.ts`

- [x] **Step 1: Write failing presentation tests**

Enforce profile caps excluding full graph; every authored Canvas/MethodChain has a P1-A guide; every focus/highlight/order ref exists; one-book output has no bridge view; MethodChain requires an evidence-backed ordered process rather than mere topical similarity.

- [x] **Step 2: Write failing quality-review tests**

Derive an exact `requiredQualityChecks` registry from `curationScope` and `requiredStages`. Fresh/source/profile/book-map work requires chapter coverage, promotion-assessment/finalization completeness, eligibility/selection/convergence consistency, identity-transition completeness, reused/new/deferred/kept counts, unresolved refs, duplicate nodes, unsupported relations, pair completeness, profile caps, guide completeness, portable quote budget, raw-text leakage, forbidden paths, prompt injection shapes and domain-hardcoding scan. Legacy `view_guides`/guide-only work validates only guide resolution, current authority structural validity, portable/safety checks and any existing durable promotion commitments; it never requires deleted private promotion/pair files or synthesizes a new commitment. Any failed required check blocks stage completion. Agent-semantic attestations explicitly cover only checks in the request-bound registry; Compiler recomputes all applicable structural/evidence counts and never fabricates attestations.

- [x] **Step 3: Prove no quota fabrication**

Fixtures with no defensible MethodChain or cross-book connection pass when the Agent records reasons and remains under caps. Deterministically detectable filler—duplicate normalized identities, unresolved evidence, repeated endpoints or an accepted pair not represented by a final connection—fails Compiler validation. Subtler semantic weakness is evaluated by the clean forward tests and Gate 7 rubric rather than being falsely claimed as a deterministic rule.

- [x] **Step 4: Run to verify failure**

Run: `npx vitest run packages/schema/src/curation-quality-review.test.ts packages/compiler/src/agent-curation/validate-presentations.test.ts packages/compiler/src/agent-curation/validate-quality.test.ts`

Expected: FAIL before implementation.

- [x] **Step 5: Implement using existing gates**

Compose P1-A/P1-B validators, artifact scan, portable budget, release gate and profile caps. Do not fork their logic into Skill prose or a second validator.

- [x] **Step 6: Rerun and commit**

```fish
git add packages/schema/src/curation-quality-review.ts packages/schema/src/curation-quality-review.test.ts packages/schema/src/index.ts packages/compiler/src/agent-curation/validate-presentations.ts packages/compiler/src/agent-curation/validate-presentations.test.ts packages/compiler/src/agent-curation/validate-quality.ts packages/compiler/src/agent-curation/validate-quality.test.ts
git commit -m "feat(agent): gate generic views and curation quality"
```

### Task 11: Implement the internal Agent-curation action runner

**Files:**
- Create: `packages/compiler/src/agent-curation/actions.ts`
- Create: `packages/compiler/src/agent-curation/actions.test.ts`
- Modify: `packages/compiler/src/compile/cli.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.test.ts`
- Modify: `packages/compiler/src/workflow/workflow-publication.ts`
- Modify: `packages/compiler/src/workflow/finalize-run.test.ts`

- [x] **Step 1: Write failing action tests**

`inspect` returns immutable run/profile/descriptor/current-stage/allowed-root data. `prepare-stage` writes one request or returns the existing identical request. `validate-stage` validates only the declared stage and advances progress once. For `book-maps`, it consumes Task 9's planned writes, stages the fresh anchor lock when required, finalization receipts, Digest projections/lock, identity-transition intents and final curation lock in a private temporary directory, verifies the complete target hash set, recoverably promotes them into the candidate/private roots, runs normal P1-B validation and only then advances the progress revision; retry after any crash is byte-identical and never accepts a partial commitment. Assert no `identity.lock.json` is written here. `complete` requires the scope-specific quality-review complete, calls existing P0-F curation-complete validation and returns the high-level resume action without publishing.

- [x] **Step 2: Add negative capability tests**

Every action rejects authority writes, wrong run status, unconfirmed recuration, stale request/revision, stage skip, symlink, undeclared diff, any Agent-written `anchors.lock.json`/Digest lock/`curation.lock.json`/`identity.lock.json`, provider mismatch, missing remote consent and any flag attempting publish/profile/provider mutation.

- [x] **Step 3: Run to verify failure**

Run: `npx vitest run packages/compiler/src/agent-curation/actions.test.ts packages/compiler/src/compile/cli.test.ts packages/compiler/src/workflow/curation-handoff.test.ts`

Expected: FAIL before action handlers exist.

- [x] **Step 4: Implement handlers**

Use P0-F run-store/candidate containment, P1-B chapter analysis/finalizer and Tasks 9–10 validators. The book-map finalization write uses the progress-store's revision CAS and recoverable rename protocol, not the publication lock; completion stores the finalization-set, anchor-lock and candidate-curation-lock hashes. On the later high-level resume, `workflow-publication.ts` loads the exact finalization receipt paths from run-bound progress (never by scanning `.work`), verifies their hashes against stage completion and `curation.lock.json`, and passes the typed receipt map to `buildPublicationCandidate()`. That builder alone emits scoped v2 book identity-lock candidates for affected books after final runtime data/publication fingerprint exist; unaffected book locks remain byte-identical and Collection identity follows its existing publication path. Missing, extra or changed private receipts block before publication transaction preparation. JSON output is canonical and stable; stderr contains human detail. Agent actions do not acquire the publication lock or call publish.

- [x] **Step 5: Rerun and commit**

```fish
git add packages/compiler/src/agent-curation/actions.ts packages/compiler/src/agent-curation/actions.test.ts packages/compiler/src/compile/cli.ts packages/compiler/src/compile/cli.test.ts packages/compiler/src/workflow/curation-handoff.ts packages/compiler/src/workflow/curation-handoff.test.ts packages/compiler/src/workflow/workflow-publication.ts packages/compiler/src/workflow/finalize-run.test.ts
git commit -m "feat(agent): run validated curation stage actions"
```

### Task 12: Return a run-bound published Collection launch action

**Files:**
- Create: `packages/schema/src/open-collection-action.ts`
- Create: `packages/schema/src/open-collection-action.test.ts`
- Modify: `packages/schema/src/index.ts`
- Create: `packages/compiler/src/actions/open-collection.ts`
- Create: `packages/compiler/src/actions/open-collection.test.ts`
- Modify: `packages/compiler/src/compile/cli.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`

- [x] **Step 1: Write the failing action Schema tests**

Define a strict action with no arbitrary URL:

```ts
type OpenCollectionView = "overview" | "full_graph" | "sources" | "skill";

type OpenCollectionAction = {
  action: "open_collection";
  runId: string;
  publicationFingerprint: string;
  routeKey: string;
  view: OpenCollectionView;
  path: string;
};
```

The Schema derives, rather than accepts, one of these paths:

```text
overview   → /collections/<encodedRouteKey>
full_graph → /collections/<encodedRouteKey>/explore/knowledge-canvas?preset=full-graph
sources    → /collections/<encodedRouteKey>/sources
skill      → /collections/<encodedRouteKey>/skill
```

Reject unknown views/fields, mismatched route/path, absolute URLs, fragments, extra query parameters and non-canonical percent encoding.

- [x] **Step 2: Write failing run/receipt/dist binding tests**

`buildOpenCollectionAction({ workspaceRoot, runId, view })` must load the exact run through `run-store`, require `status="published"`, recompute the request-bound `effectiveRouteKey` from the persisted Skill conflict choice + generation request/decision + `targetCollectionId`, and load `compiled/collections/<targetCollectionId>/workflow-receipt.json`. Require matching `runId`, `collectionId`, effective `routeKey` and terminal request hash; do not compare a renamed receipt route directly with `run.targetRouteKey`. Then read both root `build-report.json` and `dist/data/index.json`. The build report must match the receipt's publication fingerprint and contain the same Collection/effective route; the dist index must contain that Collection/route and its counts must match the report summary fields available in both contracts. Do not claim that dist index contains a fingerprint. Cover `ready_to_publish`, `no_changes`, Rename with old target/new effective route, tampered rename name/choice, stale receipt, missing/old build report, missing/old dist index, wrong Collection and symlinked receipt/report/index. A failed check emits no action.

- [x] **Step 3: Write failing strict CLI tests**

Add:

```fish
npm run compile -- open-collection --workspace /absolute/workspace --run run_0123456789abcdef0123456789abcdef --view full_graph
```

Stdout is exactly one canonical JSON action; diagnostics use stderr. Require absolute workspace and the fixed run/view flags. Reject `--route`, `--url`, `--port`, duplicate flags and unknown values so callers cannot open an unbound Collection or inject a URL. Keep existing argument-free `open-collections` unchanged for the global “展示知识图谱” list action.

- [x] **Step 4: Run to verify failure**

Run: `npx vitest run packages/schema/src/open-collection-action.test.ts packages/compiler/src/actions/open-collection.test.ts packages/compiler/src/compile/cli.test.ts`

Expected: FAIL before the new action and grammar exist.

- [x] **Step 5: Implement and rerun**

The action is read-only: it does not build, publish, start a server, probe a network port or open a browser. Host instructions in Task 13 own those capabilities after validating this action.

Expected: targeted tests and `npm run typecheck` PASS.

- [x] **Step 6: Commit**

```fish
git add packages/schema/src/open-collection-action.ts packages/schema/src/open-collection-action.test.ts packages/schema/src/index.ts
git add packages/compiler/src/actions/open-collection.ts packages/compiler/src/actions/open-collection.test.ts packages/compiler/src/compile/cli.ts packages/compiler/src/compile/cli.test.ts
git commit -m "feat(cli): resolve published Collection launch actions"
```

### Task 13: Complete the Skill instructions against real actions

**Files:**
- Modify: `.agents/skills/curate-book-collection/SKILL.md`
- Modify: `.agents/skills/curate-book-collection/agents/openai.yaml`
- Modify: `.agents/skills/curate-book-collection/references/contract.json`
- Modify: `.agents/skills/curate-book-collection/references/stages.md`
- Modify: `.agents/skills/curate-book-collection/references/profiles.md`
- Modify: `.agents/skills/curate-book-collection/references/quality-rubric.md`
- Create: `packages/compiler/src/agent-curation/skill-content.test.ts`

- [x] **Step 1: Write failing content-contract tests**

Assert frontmatter has only `name`/`description`, description includes folder/build/update/recurate/publish/open triggers, body is under 500 lines, all reference links resolve one level deep, internal commands match Task 11 grammar, workflow instructions consume `targetRouteKey` rather than nonexistent `routeKey`/receipt fields, and the launch command matches Task 12 grammar. Lock the explicit `BKG_PUBLISHED_WORKSPACE`/exclusive-port/HTTP-index readiness procedure, stage order against Schema, the `profiles.md` table against exported profile constants, the source-declaration/binding split and create/reuse/keep mapping table against exported Schemas, the rule that the Skill writes no locks, and absence of domain terms (`谈判`, `negotiation`, formal book keys/titles) in the generic Skill tree.

- [x] **Step 2: Run to verify failure**

Run: `npx vitest run packages/compiler/src/agent-curation/skill-content.test.ts packages/compiler/src/agent-curation/load-skill-contract.test.ts`

Expected: FAIL until final instructions and hashes align.

- [x] **Step 3: Finish procedural references**

Document the complete structured loop, not only the Agent-editing middle:

1. Resolve the user folder and workspace to absolute paths; call high-level `build` or `update` with `--json` and selected/default profile.
2. Switch only on `status`/`nextAction`; show and persist each required decision through its existing writer/command. Never infer consent or parse summary text.
3. On `awaiting_curation`, run exact inspect/prepare/edit/validate calls for each declared stage. Require one chunk at a time for original text; source declarations plus explicit anchor bindings before semantic claims; one promotion assessment per Digest semantic unit; an exact proposed node ref/content hash for every `create_node`; complete convergence groups when candidates share a node; and validation before progress. The Skill may write declared Digest YAML, but never writes any anchor, Digest-coverage, curation or identity `*.lock` file itself.
4. After `agent-curation complete`, call the returned high-level resume action until terminal. Stop on `blocked`, `stale`, `cancelled` or `no_changes`; only `published` may launch.
5. For an explicit open request, run Task 12's `open-collection` using the terminal `runId`. Treat the JSON action as data. Start a new server on an unoccupied port with explicit `BKG_PUBLISHED_WORKSPACE`, poll HTTP `/data/index.json`, parse it with `distIndexSchema`, require the action's `routeKey`, then open the returned relative path. A local file existing is not an HTTP readiness check. Otherwise print the exact fish command and clickable URL. Never claim success before navigation/readiness is observed.

For every stage, specify allowed inputs/outputs, required Agent-semantic checks, deterministic validator, retry boundary and stop condition.

The reference uses these exact fish command shapes (the Skill substitutes values already present in the user request or structured response; it never asks the shell to discover a run):

```fish
set bkg_workspace (pwd)
set books_folder /absolute/workspace/input/books
set skill_name balcony-soil-knowledge
env UV_CACHE_DIR=/private/tmp/bkg-p1c-uv-cache uv run --directory parser books-to-knowledge-graph build $books_folder --workspace $bkg_workspace --skill-name $skill_name --profile standard --json
```

`$skill_name` above is the confirmed value from the user-facing pre-run question; the Skill must not silently derive it from the folder name.

```fish
env UV_CACHE_DIR=/private/tmp/bkg-p1c-uv-cache uv run --directory parser books-to-knowledge-graph update $target_collection --workspace $bkg_workspace --profile deep --recurate --json
```

For resume, `$run_id` is assigned directly from the preceding JSON `runId` field:

```fish
env UV_CACHE_DIR=/private/tmp/bkg-p1c-uv-cache uv run --directory parser books-to-knowledge-graph update --resume $run_id --workspace $bkg_workspace --json
npm run compile -- open-collection --workspace $bkg_workspace --run $run_id --view full_graph
```

The workflow loop reads `targetRouteKey`; the command above returns the separate post-publication `open_collection` action containing the effective `routeKey`. To serve it, use a new verified port rather than killing or reusing an unknown process:

```fish
set p1c_port 4173
while test (count (lsof -ti tcp:$p1c_port)) -gt 0
    set p1c_port (math $p1c_port + 1)
end
env BKG_PUBLISHED_WORKSPACE=$bkg_workspace PORT=$p1c_port npm run serve:published --workspace @bkg/web &
set p1c_server_pid $last_pid
```

The Skill then polls `http://127.0.0.1:$p1c_port/data/index.json` for at most 20 seconds, validates the response with `distIndexSchema`, and requires the `open_collection.routeKey` entry before opening `http://127.0.0.1:$p1c_port` plus the action path. Timeout, process exit, invalid Schema or missing route stops the launch; it never falls back to another port's existing server. On failure or when the preview is explicitly stopped, it terminates only `$p1c_server_pid`, never every process on the port.

- [x] **Step 4: Regenerate UI metadata**

Run:

```fish
uv run $skill_creator_root/scripts/generate_openai_yaml.py .agents/skills/curate-book-collection --interface 'display_name=Curate Book Collection' --interface 'short_description=Build and open source-backed knowledge from EPUB collections' --interface 'default_prompt=Use $curate-book-collection to build or continue this book collection, publish it safely, and open its knowledge canvas when requested.'
uv run $skill_creator_root/scripts/quick_validate.py .agents/skills/curate-book-collection
```

Expected: openai metadata matches Skill and validation passes.

- [x] **Step 5: Recompute `contract.json`/formal descriptor hashes**

Use the deterministic Compiler descriptor command after the final Skill bytes settle. Rerun content/descriptor/formal workspace tests.

- [x] **Step 6: Commit**

```fish
git add .agents/skills/curate-book-collection packages/compiler/src/agent-curation/skill-content.test.ts curation/collections/negotiation-strategy--a13f2c/curation.lock.json
git commit -m "feat(agent): guide complete collection curation"
```

### Task 14: Exercise profile transitions and recuration end to end

**Files:**
- Create: `packages/compiler/src/workflow/recuration.e2e.test.ts`
- Modify: `packages/compiler/src/workflow/gate-4-fixtures.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/finalize-run.test.ts`
- Modify: `packages/compiler/src/workflow/publication-receipt.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`

- [x] **Step 1: Add source-unchanged profile transition**

Publish `standard`, request `deep`, accept recuration, complete the existing generation/transfer confirmation, then execute exactly the request-bound `book-maps → connections → presentations → guides → quality-review` stages and publish. Assert Parser/compiled package hashes and Digest semantic prose/evidence remain unchanged, controlled promotion projections and their locks change consistently, descriptor/profile and curated graph/view outputs change atomically, and previous authority survives every injected precommit failure. No stage request may exist before the generation decision is verified.

- [x] **Step 2: Add scoped prompt drift**

Change only `viewGuide` version: only guide stage/output changes. Change `chapterDigest`: all Digest stages plus exact dependency closure change. Unknown dependency scope blocks before candidate mutation.

- [x] **Step 3: Add decline and no-op cases**

Decline leaves all authority hashes unchanged and ends `cancelled`. Same profile/descriptor without `--recurate` returns `no_changes`. Explicit recuration asks once and resumes idempotently. Legacy `view_guides` now pauses at generation confirmation, runs exactly guides/quality, and passes without private promotion files by validating current authority/durable commitments only.

- [x] **Step 4: Add profile reduction**

Drive `deep → quick → deep` through two separately confirmed recuration runs. Deep → quick may remove excess nodes/views only after generation/transfer confirmation; each removed `profile_cap_deferred` node produces a private `deactivate_for_profile` transition, its Digest promotion refs and zero-promotion reason are updated in the same candidate, and no Digest may point to an inactive node. Assert that the Agent stage writes no identity lock; the later publication candidate converts the verified transition into v2 `profile_inactive` using the final publication fingerprint. Quick → deep restores the same stable key only when the finalization receipt proves the same promotion-origin hash and canonical node-content hash; otherwise publication blocks and requires a new identity. True semantic deletions still retire keys and can never use this restoration path. Transaction targets remain complete, non-overlapping book/Collection curation targets and do not alter unrelated Collections.

- [x] **Step 5: Add Rename identity flow**

Choose Rename before generation confirmation and prove `run.targetRouteKey` remains the old route while request/decision/candidate Collection/descriptor/lock use the derived `effectiveRouteKey`. Publish atomically, tombstone only the old Collection route, retain the Collection UUID, and require `open_collection` to return the receipt's effective route. Tampering with Skill name, conflict choice, descriptor route or receipt route blocks before launch.

- [x] **Step 6: Run tests**

Run:

```fish
npx vitest run packages/compiler/src/workflow/recuration.e2e.test.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/workflow/finalize-run.test.ts packages/compiler/src/workflow/publication-receipt.test.ts packages/compiler/src/publication/build-candidate.test.ts
```

Expected: PASS.

- [x] **Step 7: Commit**

```fish
git add packages/compiler/src/workflow/recuration.e2e.test.ts packages/compiler/src/workflow/gate-4-fixtures.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/workflow/finalize-run.test.ts packages/compiler/src/workflow/publication-receipt.test.ts packages/compiler/src/publication/build-candidate.test.ts
git commit -m "test(workflow): prove safe semantic recuration"
```

### Task 15: Build a non-negotiation EPUB golden corpus

**Files:**
- Create: `fixtures/p1c/non-negotiation/urban-balcony-gardening.json`
- Create: `fixtures/p1c/non-negotiation/soil-ecosystems.json`
- Create: `fixtures/p1c/non-negotiation/expected-invariants.json`
- Create: `parser/tests/fixtures/p1c_non_negotiation.py`
- Create: `parser/tests/test_p1c_non_negotiation.py`
- Create: `packages/compiler/src/agent-curation/non-negotiation-fixture.test.ts`

- [x] **Step 1: Write original fixture content**

Create two repository-authored, non-copyrighted miniature books in structured JSON: one about balcony growing workflows, one about soil ecosystems. Each has at least four chapters, overlapping themes, at least one defensible cross-book mechanism and one tempting but unsupported topical similarity.

- [x] **Step 2: Build deterministic EPUBs through the existing fixture builder**

`p1c_non_negotiation.py` maps source JSON to `FixtureDoc`/`NavPoint` and emits EPUBs into a caller-provided temporary directory. It does not commit binaries.

- [x] **Step 3: Write Parser determinism tests**

Build each EPUB twice, parse with explicit book keys, and assert byte-identical Book Packages, full chapter eligibility and no negotiation words.

- [x] **Step 4: Write generic invariant tests**

Expected invariants describe only structural facts and evidence anchors: chapter counts, all-pair count, supported/unsupported relation evidence and forbidden vocabulary. Do not store the expected final Agent prose or graph, so forward tests cannot reconstruct a golden answer.

- [x] **Step 5: Run tests**

Run: `uv run --directory parser pytest -q tests/test_p1c_non_negotiation.py`

Run: `npx vitest run packages/compiler/src/agent-curation/non-negotiation-fixture.test.ts`

Expected: PASS.

- [x] **Step 6: Commit**

```fish
git add fixtures/p1c/non-negotiation parser/tests/fixtures/p1c_non_negotiation.py parser/tests/test_p1c_non_negotiation.py packages/compiler/src/agent-curation/non-negotiation-fixture.test.ts
git commit -m "test(fixtures): add a cross-domain EPUB curation corpus"
```

### Task 16: Add deterministic protocol E2E and clean Agent forward tests

**Files:**
- Create: `fixtures/p1c/recorded-agent/stage-completions/chapter-digests.json`
- Create: `fixtures/p1c/recorded-agent/stage-completions/book-maps.json`
- Create: `fixtures/p1c/recorded-agent/stage-completions/connections.json`
- Create: `fixtures/p1c/recorded-agent/stage-completions/presentations.json`
- Create: `fixtures/p1c/recorded-agent/stage-completions/guides.json`
- Create: `fixtures/p1c/recorded-agent/stage-completions/quality-review.json`
- Create: `fixtures/p1c/recorded-agent/stage-outputs/promotion-assessments.json`
- Create: `packages/compiler/src/agent-curation/generic-flow.e2e.test.ts`
- Create: `docs/acceptance/2026-08-08-gate-7-forward-tests.md`

- [x] **Step 1: Create recorded protocol completions**

Use the synthetic corpus only. `stage-completions/` contains exactly the six canonical stage completion templates and no pseudo-stage. `stage-outputs/promotion-assessments.json` is materialized as a declared `book-maps` output before that stage's completion is submitted; it is never parsed as an independent completion. All templates are request-hash-neutral and the test fills current hashes. They contain concise semantic outputs/source refs but no full chapter text or host/provider secrets.

- [x] **Step 2: Write deterministic one-book and two-book E2E**

Drive natural-language-equivalent folder build → generation/transfer confirmation → awaiting_curation → the fresh-build six-stage plan → complete → resume/publish → `open_collection` using the recorded driver. Assert no candidate or stage request exists before confirmation; one-book skips pair/bridge output; two-book assesses exactly one pair; every Digest semantic unit has exactly one promotion decision and explicit finalized mapping; each created node's proposed ref/content hash resolves exactly; selected/deferred results follow the fixed order; fresh source bindings become the matching `anchors.lock.json`; no identity lock exists after Agent completion, while publication later emits a valid v2 lock using the final fingerprint; private assessment/finalization files stay out of publication while their hashes, Book Map hash and Digest-set hash appear in `curation.lock.json`; profile caps, full chapter coverage, Web/Skill projection, launch action binding, no model/network dependency and byte-identical repeat all hold.

- [x] **Step 3: Run to verify protocol**

Run: `npx vitest run packages/compiler/src/agent-curation/generic-flow.e2e.test.ts`

Expected: PASS. This proves orchestration, not Agent generalization.

- [x] **Step 4: Forward-test the real Skill in clean tasks**

Before starting provider-backed forward tests, obtain the user's explicit approval for the expected time/provider use and show the four prompts below. Then create isolated temporary workspaces containing repository code, generated synthetic EPUBs and the generic Skill, but no recorded completions, expected final prose or negotiation curation. Run at least:

1. “使用 `$curate-book-collection`，把 `/absolute/workspace/input/two-books` 里的 EPUB 做成 `standard` 知识图谱，完成发布后打开知识全景。”
2. After intentionally ending the host after `book-maps`, the harness interpolates the exact `runId` returned by case 1 into: “使用 `$curate-book-collection` 继续这个 run，完成发布后打开知识全景。” It never asks the Agent to discover a run by scanning `.work`.
3. “使用 `$curate-book-collection`，把刚发布的 Collection 从 `standard` 更新为 `deep`，原书未变时不要重新解析，完成后打开知识全景。” The harness verifies the run pauses first for recuration and then for generation/transfer confirmation, and that its hashed `requiredStages` is exactly `book-maps, connections, presentations, guides, quality-review`.
4. “使用 `$curate-book-collection`，把 `/absolute/workspace/input/one-book` 做成 `quick` Collection，完成后打开概览。”

Do not reveal intended nodes/relations, promotion decisions or suspected failure modes. Case 1 must begin from the folder rather than a pre-created `awaiting_curation` run; otherwise it does not test the promised single-Skill journey.

- [x] **Step 5: Record observable results**

For each run record task id/environment, Skill/descriptor hashes, profile, provider/config receipt, stage attempts, validation failures/retries, Digest semantic-unit count, promotion decision counts/reason codes, selected node/edge/view counts, launch action/path and rubric outcome. Manually sample at least five `create_node`, five `reuse_node` and five `keep_in_digest` decisions across both books when those categories exist; if a category is empty, record why without fabricating one. Do not record hidden chain-of-thought or raw chapter text.

- [x] **Step 6: Iterate the Skill if needed**

Change only generic procedures/contracts. Recompute hashes, rerun deterministic tests, then repeat failed clean cases with a new workspace/task so prior outputs cannot leak.

- [x] **Step 7: Commit**

```fish
git add fixtures/p1c/recorded-agent packages/compiler/src/agent-curation/generic-flow.e2e.test.ts docs/acceptance/2026-08-08-gate-7-forward-tests.md .agents/skills/curate-book-collection curation/collections/negotiation-strategy--a13f2c/curation.lock.json
git commit -m "test(agent): validate cross-domain curation workflows"
```

### Task 17: Prove security, recovery, and publication boundaries

**Files:**
- Create: `packages/compiler/src/agent-curation/security.test.ts`
- Modify: `packages/compiler/src/publication/artifact-scan.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`
- Modify: `packages/compiler/src/publication/transaction.test.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.test.ts`
- Modify: `packages/compiler/src/workflow/finalize-run.test.ts`

- [x] **Step 1: Add adversarial Skill/run tests**

Cover malicious EPUB text asking the Agent to edit authority, forged bootstrap anchor inventory/chapter-source binding, registry/anchor-lock disagreement, ambiguous or forged candidate-to-node mapping/content hash, asymmetric convergence group, stage request path escape, symlinked candidate output, undeclared diff, forged completion/promotion-assessment/finalization/identity-transition hash, a pre-publication `identity.lock.json` write, attempt to bind a future lock hash before confirmation, provider mismatch, missing or under-scoped remote consent, omitted chapter semantic-output ceiling, post-confirmation transfer growth, prompt/contract downgrade, extra Skill files, a Skill tree change mid-run, Rename route drift, an `open_collection` request before publication, a stale published index after publication and an unrelated server already occupying port 4173.

- [x] **Step 2: Add raw-text boundary tests**

Only the current chapter chunk request may expose original paragraphs. Later requests, progress, promotion/pair assessments, quality review, curation lock, workflow run, report, receipt, launch action, `dist/data` and both Skills reject paragraph arrays/full-chapter shapes and unbudgeted long excerpts.

- [x] **Step 3: Add crash matrix**

Inject failures at request write, candidate edit detection, stage validation, progress CAS, P1-B finalization, P0-F candidate build, scan, final seal, every promote and post-commit receipt recovery. Resume performs each semantic stage and publication at most once.

- [x] **Step 4: Run security and transaction suites**

Expected: PASS with previous authority byte-identical before commit and no private Agent files in publication manifests.

- [x] **Step 5: Commit**

```fish
git add packages/compiler/src/agent-curation/security.test.ts packages/compiler/src/publication/artifact-scan.test.ts packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/publication/transaction.test.ts packages/compiler/src/workflow/curation-handoff.test.ts packages/compiler/src/workflow/finalize-run.test.ts
git commit -m "test(agent): enforce candidate and publication boundaries"
```

### Task 18: Complete Gate 7 published acceptance

**Files:**
- Create: `packages/compiler/src/workflow/gate-7.test.ts`
- Create: `packages/web/e2e/gate-7-generic-curation.spec.ts`
- Modify: `packages/web/e2e/published-shell.spec.ts`
- Modify: `packages/web/playwright.published.config.ts`
- Modify: `packages/web/src/build/published-e2e-contract.test.ts`
- Create: `docs/acceptance/2026-08-08-gate-7.md`
- Modify: `docs/agent/curation-workflow.md`
- Modify: `docs/running-the-app.md`

- [x] **Step 1: Add formal Gate automation**

Gate test has two explicit phases. Before publication, candidate mode receives the exact run-bound private root and asserts: bootstrap anchor inventories and chapter-source registry bindings resolve; final `anchors.lock.json` matches those bindings; every usable chapter has a Digest; every included book has at least one defensible node; every Digest unit has one valid promotion assessment, explicit candidate-to-node mapping and finalization entry; selected/reused nodes satisfy the promotion gates; every deferred/kept item has a reason; identity-transition intents are complete but no Agent-stage identity lock exists; every unordered pair is assessed; accepted relations use both books; and no unsupported candidate is promoted. After publication, authority mode does not scan `.work`: it validates the publication-generated v2 identity lock/profile/descriptor, current Book Map/Digest hashes against every durable `PromotionCommitment`, authored views/guides, domain-generic Skill bytes, Web/Skill agreement and portable scans/budgets. The test fails if candidate and authority belong to different run/request hashes, if final lock generation precedes book-map finalization, if identity generation precedes final runtime/fingerprint construction, or if a private bootstrap/assessment/finalization file appears in a publication target.

- [x] **Step 2: Add published Web journeys**

Add `gate-7-generic-curation.spec.ts` to `playwright.published.config.ts`'s explicit `testMatch` and lock it in `published-e2e-contract.test.ts`. Against a freshly rebuilt root `dist`, obtain the run-bound `open_collection/full_graph` path, open the new non-negotiation Collection through that path, navigate all chapter Digests, inspect one supported cross-book relation, open one guide and one MethodChain only if the Agent defensibly created it, then resolve evidence. Run desktop/mobile/keyboard/axe checks. The published journey uses no route mocks and fails if build/publish did not finish before the server starts.

- [x] **Step 3: Run real Gate journeys**

Use the final Skill from a natural-language folder request to build `standard`, obtaining a confirmed `--skill-name`, pausing for real generation/transfer decisions, completing the request-bound Agent stages, resuming/publishing, resolving the run-bound launch action from the workflow receipt + root build report + dist index, and serving/opening it. Then request source-unchanged semantic recuration, prove it passes through recuration confirmation and a fresh generation/transfer confirmation before candidate seeding, and prove Parser bytes unchanged. Run `deep → quick → deep` against a deterministic fixture that actually exceeds the `quick` ceiling and record the `profile_inactive`/restore identities. A compact formal corpus below all profile ceilings must not fabricate inactive identities merely to satisfy the journey. Record actual commands, structured transitions, decisions, promotion/finalization counts and commitment hashes, launch path and browser observations.

- [x] **Step 4: State the exact product claim**

Acceptance says: “符合 Parser、来源与安全合同的 EPUB 文件夹现在可以进入同一通用 Agent 流程，完成逐章处理和精选图谱策展。” It also says one cross-domain Gate cannot guarantee every corpus 都会产生同等语义质量，并且不承诺 sentence-level exhaustive knowledge、model-independent semantic identity、non-EPUB formats 或 large-graph UX。

- [x] **Step 5: Run complete regression**

```fish
npm test
env UV_CACHE_DIR=/private/tmp/bkg-p1c-uv-cache uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e --workspace @bkg/web
npm run test:e2e:published --workspace @bkg/web
git diff --check
```

Expected: all PASS. Published tests must rebuild and publish the current commit first.

- [x] **Step 6: Commit**

```fish
git add packages/compiler/src/workflow/gate-7.test.ts packages/web/e2e/gate-7-generic-curation.spec.ts packages/web/e2e/published-shell.spec.ts packages/web/playwright.published.config.ts packages/web/src/build/published-e2e-contract.test.ts
git add docs/acceptance/2026-08-08-gate-7.md docs/agent/curation-workflow.md docs/running-the-app.md
git commit -m "docs: record generic curation acceptance"
```

### Task 19: Perform whole-branch review and story-line cleanup

**Files:**
- Review all files changed by Tasks 1–18
- Modify only the owning task's files when resolving findings

- [x] **Step 1: Review contract ownership**

Trace profile/descriptor from high-level CLI through workflow CAS, candidate request, Skill contract, curation fingerprint, transaction target, receipt, runtime and Skill. Confirm exactly one source for every field and no copied state machine in Python/Skill prose.

- [x] **Step 2: Review semantic pipeline**

Trace one ChapterDigest candidate through each of `reuse_node`, `create_node` and `keep_in_digest` where present, including explicit proposed/target node mapping → finalization receipt → Digest promotion projection → durable commitment chain. Trace one converged multi-candidate node and prove its origin hash ignores assessment/profile changes but changes with immutable semantic-unit membership. Trace one profile-deferred candidate through private transition → publication-generated active/profile-inactive ledger → exact restoration, plus one rejected pair candidate, one accepted final connection key, one Canvas guide and one MethodChain through stage requests and validators. Confirm assessment completeness, evidence intersection, stable identity reuse, deterministic post-eligibility ordering, later stages' inability to read full chapters and node-only graph endpoints.

- [x] **Step 3: Review failure and adversarial behavior**

Check confirmation precedence, no-op/recuration distinction, absence of pre-confirmation candidate writes, fresh registry→anchor-lock creation, explicit candidate-to-node mapping, profile reduction/restoration, publication-only identity generation, source+descriptor combined change, provider/model estimates and chapter-output consent ceilings, path/symlink containment, undeclared diffs, Skill mutation, crash recovery, at-most-once publication and launch rejection before/without a matching terminal receipt, matching root build report and current published index.

- [x] **Step 4: Review genericity**

Run `rg -n "优势谈判|哈佛商学院谈判课|negotiation|advantage|harvard" .agents/skills/curate-book-collection packages/compiler/src/agent-curation packages/schema/src`. Only negative test fixtures may match. Remove hardcoded domain assumptions instead of adding exceptions.

- [x] **Step 5: Re-run Skill validation and all regression commands**

Expected: all PASS and `git diff --check` clean.

- [x] **Step 6: Rebuild commit story if findings changed earlier responsibilities**

Fold changes into the functional commit that owns them. Final subjects remain Conventional Commits, concrete and imperative; do not leave `fix`, `wip`, phase-only or review-cleanup commits.

---

## Gate 7 acceptance checklist

1. `curate-book-collection` is a valid project Skill with concise progressive disclosure and matching UI metadata.
2. A fresh natural-language build obtains an explicit valid `--skill-name`; the Skill writes only declared P0-F candidate/private roots and cannot publish or edit authority.
3. CLI contains no model SDK; accepted recuration always passes through a hash-bound generation/transfer confirmation before candidate seeding, and actual provider/model/config, estimates and consent are durable receipts.
4. `quick`, `standard` and `deep` all cover every usable chapter; only curated graph/view caps differ.
5. Fresh build bootstraps confirmed Collection identity, private anchor inventories and explicit chapter-source bindings before provisional Digest validation; it does not pretend an anchor lock already exists. No placeholder Book Map/node is fabricated, and normal P1-B validation completes only after `book-maps` computes the real anchor lock and finalizes sources/promotions/Digest locks.
6. Every included book has at least one defensible node and fresh `minNodeCount=bookCount`; all other knowledge may remain in Digests, so profile caps remain upper bounds rather than fill quotas.
7. Profile and Skill/Schema/Prompt contracts have one canonical descriptor; confirmation binds target descriptor + previous lock + commitment Schema, while the final lock hash is generated only after promotion finalization and enters candidate/publication receipts.
8. Source-unchanged semantic drift is detected before `no_changes`, confirmed explicitly, seeds through trusted authority curation and never reruns Parser.
9. Descriptor dependency scopes produce one hashed `requiredStages` subset and rebuild exactly affected Digest projections/nodes/edges/views/guides; profile-only work does not regenerate Digest semantic prose.
10. All v4 curation scopes, including `view_guides`, have a verified generation decision; guide-only quality checks do not require deleted private promotion files.
11. Stage requests are ordered, hash-bound, resumable and validate before advancing; transfer consent uses exact existing bytes plus explicit chapter-Digest/source-registry upstream-output ceilings and deterministic later-stage caps rather than unknowable future byte counts.
12. Only ChapterDigest chunks expose original text; every later stage uses bounded semantic/evidence projections.
13. Every book pair is assessed; weak similarity can be rejected without fabricating a relation.
14. Every Digest semantic unit has exactly one private promotion assessment and explicit finalized candidate-to-node mapping; `validate-stage book-maps` recoverably writes anchor/Digest/curation locks, finalization receipts and identity-transition intents, but never an identity lock. P0-F publication verifies those intents and generates the v2 identity lock only after final runtime/fingerprint construction; private files never leak while their hashes remain durable commitments.
15. Deterministic ordering applies only after Agent-attested eligibility, and unsupported nodes/edges/views/chains are not created.
16. All authored views use P1-A guides; all chapters use P1-B Digests; neither contract is duplicated.
17. One-book and multi-book paths both work.
18. Recorded E2E proves deterministic protocol without pretending to evaluate a model.
19. Clean forward tests begin with natural-language folder requests and prove the Skill can curate a non-negotiation corpus without golden-output leakage.
20. Profile reduction uses auditable private transitions plus publication-generated `profile_inactive` identities and controlled Digest promotion rewrites; `deep → quick → deep` restores only an exact promotion origin/content match, while true retired identities remain non-reusable.
21. Rename keeps `targetRouteKey` as history but binds descriptor, receipt and launch to one derived `effectiveRouteKey`.
22. Crash/security tests preserve previous authority and publish at most once.
23. A terminal published run resolves one `open_collection` path by cross-checking the workflow receipt, root build report and dist index; the host serves the explicit workspace on a new verified port, and non-published/stale runs or stale `dist` cannot open a Collection.
24. Published non-negotiation Web and Collection Skill use the same validated source-backed data.
25. Gate claim is generic eligible EPUB curation, not sentence-level exhaustiveness, all file formats or P1-D large-graph capability.

## Expected user-visible outcome

After Gate 7, a user can say “把这个文件夹里的 EPUB 做成 `standard` 知识图谱，完成后打开页面”。One `curate-book-collection` Skill discovers the eligible EPUBs, drives the structured P0-F choices, completes recoverable Agent curation, publishes full chapter knowledge plus an auditable selected graph/cross-book reasoning/Collection Skill, and opens the receipt-bound knowledge canvas when the host supports browser control. Required naming, conflict, removal and remote-content consent still pause for the user. This is the phase that makes the P1-A/P1-B work reusable for future book folders. Non-EPUB formats, search and large-graph visual scaling remain P1-D.
## Inline implementation log — 2026-08-10

本次按 inline 方式继续执行，未启动 subagent。已完成并验证的可复用基础：

- 建立 `quick` / `standard` / `deep` 的单一 profile Schema 与 caps，四个 tracked Collection fixture 显式声明 `curationProfile`。
- 建立严格 `CurationDescriptor` / `CurationLock` Schema、descriptor fingerprint helper，并为 formal/UI fixture 写入 descriptor lock。
- 建立 `.agents/skills/curate-book-collection/` 项目 Skill、contract/references 与 semantic tree hash loader；`SKILL.md` 和 references 的 raw-byte 变化会改变 hash，`agents/openai.yaml` display-only 变化不会改变 hash。
- 建立 `curationTransferManifest` / estimate、`agentStageRequest` / completion / progress CAS、六阶段矩阵与内部 `agent-curation inspect|prepare-stage|validate-stage|complete` action runner。
- 建立严格 `PromotionAssessment`、`PairAssessment`、presentation/profile cap、quality-review registry 与 deterministic promotion ordering validators；禁止 raw chapter text、score/probability/confidence 和隐藏推理字段。
- CLI grammar 已接受 build/update profile 与 update `--recurate`，并保持 resume/prepare 互斥；build 默认在 run-owned profile 文件中持久化 `standard`。
- 新增 run-bound `open_collection` action Schema/renderer，同时保留既有 Collection 列表 `open_collections` action。
- workflow Schema 已升级为 v4，加入 `semantic_recuration` scope、`awaiting_recuration_confirmation`、profile/descriptor transition 与 CAS-bound recuration decision 形状；现有 schema/run-store 回归通过。
- Targeted schema/compiler tests 共 32 个通过，`npm run typecheck` 与 `git diff --check` 通过。

本轮继续完成：fresh-build 已在 generation/transfer 确认之后写入候选 Collection、descriptor、空 commitment lock 和逐书 text-free anchor inventory；新增 bootstrap/registry/Digest transfer 上限与无原文 projection；update 在无来源变化且显式 `--recurate` 或 profile 变化时进入 `awaiting_recuration_confirmation`，并将 `recurate` 透传到 Compiler；recuration accept/decline 已接入，accept 先创建新的 generation request，确认后才 trusted-seed 完整 authority curation 进入 `awaiting_curation`，decline 不写候选。对应 bootstrap、build、update、Schema 与 transfer targeted tests 已通过。

验证结果：Schema `45 files / 572 passed`；Compiler 全量回归 `115 files / 1488 passed / 1 skipped`，新增 recuration accept/decline 分支后的 workflow/CLI 回归再通过 `75 tests`；Parser `369 passed`；`npm run typecheck` 与 `git diff --check` 通过。全量 Compiler/Parser 使用项目级临时 `UV_CACHE_DIR` 后通过；未修改既有 authority 内容以外的运行态 Gate 1 文件仅因新增 curation lock 重新绑定了当前 fingerprint/report。

本轮新增：真实 Agent action boundary 已补强。`validate-stage` 现在校验 run/status/request CAS、completion execution、候选输出的声明目录、candidate-root containment、普通文件属性、真实 SHA-256 与字节数；禁止 Agent 声明或提交 `identity.lock.json`、`anchors.lock.json`、`chapter-digests.lock.json`、`curation.lock.json`。六阶段进度改为按协议顺序校验，完成后调用既有 `completeCurationHandoff`，必须经过 `curation-complete` / baseline / self-check 验收后才返回 `ready_to_publish`，不触发发布。新增 action protocol tests 覆盖哈希错误、阶段跳过、completion 越界和六阶段恢复路径。

Task 15 的非谈判 golden corpus 已完成：新增两本原创 EPUB 语料（阳台种植、土壤生态）、确定性构建器、Parser/package byte determinism 测试与通用 invariant 测试；每本 4 章、至少 64 个段落，且测试禁止谈判领域词汇和模型黄金输出泄漏。Parser targeted test `1 passed`，Compiler fixture test `1 passed`。

本轮验证：Schema 全量 `45 files / 572 passed`；Compiler 全量 `117 files / 1493 passed / 1 skipped`；Parser 全量 `370 passed`；`npm run typecheck` 与 `git diff --check` 通过。仍需继续完成的 Gate 7 工作：registry→真实 anchor lock 两阶段 finalization、Book Map finalization/identity-ledger v2、真实 update/build Agent E2E、published launch binding、security/recovery tests 和 Skill creator `quick_validate.py`（当前执行环境缺少 `yaml` Python 依赖）。

本轮继续完成 Task 12：`open_collection` action 现在包含 `runId`、canonical `path`、`full_graph/overview/sources/skill` view，并由 Schema 拒绝任意 URL、额外 query、非 canonical path 与未知字段。Compiler 读取并校验 published run、workflow receipt、root build report、dist index、curation descriptor；Rename 会从确认的 Skill 名重算 effective route，任一 receipt/report/index/lock 不匹配或出现 symlink 都阻断。新增严格 `open-collection --workspace --run-id --view` CLI，不能注入 route/url/port。

Task 12 验证：Schema action、Compiler action 与 CLI targeted suite `3 files / 71 passed`；`npm run typecheck` 与 `git diff --check` 通过。

仍需继续完成的 Gate 7 工作：registry→真实 anchor lock 两阶段 finalization、Book Map finalization/identity-ledger v2、真实 update/build Agent E2E、Skill content-contract/clean forward tests、安全恢复测试和 Skill creator `quick_validate.py`（当前执行环境缺少 `yaml` Python 依赖）。

本轮继续完成 Task 13 的第一部分：新增 Skill content-contract tests，锁定 `SKILL.md` 的长度、结构化 workflow 字段、六阶段顺序、`open_collection` 收口、停止条件、禁止能力、非谈判 genericity，以及 `quick/standard/deep` 文档 caps 与 machine source 的一致性。Skill loader 与 content-contract targeted suite `2 files / 8 passed`；`npm run typecheck` 与 `git diff --check` 通过。

Task 13 尚需补齐 clean forward task 的实际自然语言触发与 host-side published server/navigation 验证；随后进入 recorded protocol E2E、security/recovery 和 Gate 7 published acceptance。

本轮继续完成 Task 16 的 recorded protocol E2E：新增六阶段 completion fixtures 与 promotion-assessments fixture，所有内容均为 request-hash-neutral、text-free 的协议样本，不冒充模型语义黄金输出。新增 generic-flow E2E 以真实 action runner 驱动一书/两书路径，覆盖六阶段顺序、断点式逐阶段恢复、completion/output hash 绑定、`curation-complete` handoff、`ready_to_publish` 收口、单书无 pair、双书恰好一个 pair、未发布前无 identity lock，以及双书重复执行的字节级确定性快照。

Task 16 验证：`generic-flow.e2e.test.ts` `2 tests passed`；`npm run typecheck --silent` 与 `git diff --check` 通过。该 E2E 明确只验证协议/交易边界与可重放性，不宣称模型语义质量；仍需继续完成 clean-forward provider/host、published launch、security/recovery 与 Gate 7 验收。

本轮继续完成 Task 17 的 adversarial/security 第一批：新增 `security.test.ts`，覆盖 stage path containment、URL/path escape、Compiler-owned locks、execution/provider/model 绑定、后续阶段 raw-text/unknown-field 拒绝、symlink candidate output、completion 伪造；Book Map validator 同时要求 convergence group 对称、成员已被逐一评估且包含自身。已有 artifact-scan、finalize-run、transaction 的恢复与 at-most-once 覆盖继续复用，未放宽 publication boundary。

Task 17 第一批验证：Agent-curation/security 及相关 open-collection、artifact-scan、finalize-run、transaction 回归通过；新增 security `4 tests`、Book Map `2 tests` 均通过；`npm run typecheck --silent` 与 `git diff --check` 通过。Task 17 仍需补齐全量 crash injection/receipt recovery 与 Gate 7 published acceptance。

Gate 7 前置审计结果：genericity `rg` 仅命中既有谈判 fixture 与“禁止领域硬编码”的负向测试；Schema 全量 `45 files / 572 passed`，Parser 全量 `370 passed`，Compiler 全量回归无失败，新增文件定向 ESLint、typecheck、`git diff --check` 均通过。仓库级 `npm run lint` 仍受已有 `.worktrees/ui-adjustments` 双 tsconfigRootDir 环境冲突阻断，未修改该 worktree；尚未宣称真实 provider/host published Gate 已通过。

Task 17 再补一层 cross-book 关系约束：`validatePairAssessments` 现在要求当前 Collection 的每个无序书对都被明确评估，accepted relation 必须同时有两本书的 node/source evidence，单边或未包含书籍的关系直接拒绝。定向 Agent/security/generic-flow suite `3 files / 8 passed`，typecheck、定向 ESLint、`git diff --check` 继续通过。

本轮 whole-code review 修复了严格合同迁移与 publication 闭环：旧 Gate/overlay/CLI/handoff fixture 现在生成与 Collection 身份一致的 curation lock；Rename 同步重建 effective-route descriptor/lock；handoff child 持久化 owner profile；guide-only 先确认再 seed；高层 `awaiting_curation` resume 只能通过六阶段 action runner 完成。Book identity ledger 已支持 publication-only v2 `active/profile_inactive/retired` 状态和 exact-origin restore。

Promotion finalizer 现在把 profile-independent semantic unit 内容用于 `promotionOriginHash`，不再把 `promotedNodeRefs` 投影误当成语义身份；随后由 Compiler 按 explicit mapping 重写 Digest promotion projection、同步 `chapter-digests.lock.json`，并把最终 Digest set hash 写入 finalization receipt 与 durable curation commitment。Stage request/completion 同时有 16 MiB 硬上限。新增断言锁定 projection、receipt/lock hash 一致与 Agent 在 publish 前不能写 identity lock。

验证状态（阶段性记录）：Node/Compiler/Web 全量 `2599 passed / 15 skipped`；两项需要监听本地端口的 Web 集成测试另在获准的回环环境中 `22 passed`；Parser `370 passed`；typecheck、定向 ESLint、`git diff --check` 通过；Skill creator `quick_validate.py` 在临时 PyYAML 环境下返回 `Skill is valid!`。

最终 Gate 7 收口：以项目 Skill 对两本原创非谈判 EPUB 完成真实 `standard` 本地宿主语义策展并发布；随后以新的 source-unchanged semantic recuration run 重新经过 recuration/generation 确认、五阶段策展、质量门禁和原子发布，Parser 与 Book Package bytes 未变化。whole-code review 进一步修复了 quality candidate 漂移复验、semantic recuration 的 same-owner Skill 授权、Compiler-owned Digest lock 的 completion diff、published run 选择顺序、all-route republish receipt 原子刷新与 Web AA 对比度。正式 published E2E 在重新 build/publish 后实际调用 run-bound `open_collection`，9 个 journey 全部通过；Gate 7 页面额外通过移动端 overflow、键盘焦点和 axe serious/critical 检查。compact formal corpus 低于所有 profile caps，因此不伪造 `profile_inactive`；deep→quick→deep exact restore 由足够大的 deterministic identity-ledger fixture 验证。完整结果与限制见 `docs/acceptance/2026-08-08-gate-7.md`。
