# P1-C Generic Agent Curation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 P1-A/P1-B 在两本正式样书上验证过的证据化推理与逐章策展流程封装为领域无关的项目 Agent Skill，使用户提供包含 1–N 本 EPUB 的文件夹后，可通过 P0-F 的可恢复工作流生成或更新完整章节知识层、精选知识图谱、跨书关系、视图、导读、Web 数据和 Collection Skill。

**Architecture:** 新建项目级 `curate-book-collection` Skill，但把所有确定性状态、路径、Schema、阶段请求、校验和发布留在 TypeScript Compiler/P0-F。Skill 只消费 `awaiting_curation` 或已确认的语义重策展请求，按受约束阶段编辑 candidate root，并提交带实际 provider/config 的完成凭证；CLI 不包含模型 SDK。一个 canonical curation descriptor 记录 profile、Skill tree hash、Schema/Prompt 版本及依赖作用域，使 source 未变化时也能安全进入语义重策展，而不重跑 Parser。

**Tech Stack:** TypeScript 5、Zod、Node.js 20、Vitest、P0-F workflow/publication kernel、P1-A `guide`、P1-B `ChapterDigest`/coverage、project Agent Skills、YAML/JSON、Python 3.12 + `uv` Parser adapter、Playwright。

---

## Status and prerequisites

**Status: DRAFT — do not execute yet.**

- P0-F must be merged and Gate 4 must pass.
- P1-A must be merged and Gate 5 must pass.
- P1-B must be merged and Gate 6 must pass.
- Before execution, rebase onto that `main` and reconcile the exact final APIs for `workflow-run`, build/update coordinators, curation handoff, ChapterDigest requests/completions, dependency closure, P1-A guide emission and publication finalization. Preserve their ownership; do not introduce parallel stores or publishers.
- P1-C proves generic EPUB curation. PDF/DOCX/HTML parsing, search, visual candidate previews and large-graph interaction remain P1-D.
- P1-C does not add online upload, background jobs, databases, user annotation, learning state, personal action plans or Q&A.
- P1-C supports 1–N books semantically. Gate 7 uses two non-negotiation EPUBs so cross-book behavior is exercised; automated tests also cover the one-book branch.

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
- For every unordered pair of books, the Agent records one pair assessment: accepted connections or an evidence-backed `noConnectionReason`. Pair assessments are private review records, not KnowledgeEdges.
- One-book Collections produce no pair assessments, cross-book connections or cross-book views.
- `full-graph` remains Compiler-synthesized and is not counted as an authored view.
- Every authored non-full Canvas view and MethodChain uses the P1-A guide contract.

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

Each assessment evaluates at least one node and one confirmed source from both books. `acceptedConnectionKeys` is non-empty exactly when `noConnectionReason` is absent.

### Canonical curation descriptor

Each Collection curation transaction includes:

```text
curation/collections/<routeKey>/curation.lock.json
```

Target shape:

```ts
type CurationDescriptor = {
  schemaVersion: 1;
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
  fingerprint: string;
};
```

- `curation-profile.ts` is the single machine source for the profile caps. `references/profiles.md` repeats them for the Agent, and a content-contract test requires an exact match. `references/contract.json` stores only the profile-contract version, Skill/prompt versions and dependency scopes; it does not copy the caps.
- Compiler validates the Skill contract and computes the semantic Skill tree hash over `SKILL.md` and every `references/` file using sorted relative paths and raw bytes. `agents/openai.yaml` is validated separately as UI metadata; changing only display text does not force semantic recuration.
- The descriptor fingerprint uses canonical JSON and includes the profile. It enters `curationFingerprint`, generation request hash, workflow CAS, candidate manifest and publication receipt.
- Dependency scopes state which artifacts each contract can invalidate. Example: a `viewGuide` prompt drift invalidates guides, not ChapterDigests or Parser output; a `chapterDigest` contract drift reaches Digests and their dependency closure.
- The descriptor contains no prompt body, chapter text, machine path, token count or secret.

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
    affectedChapterKeys: string[];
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
- If sources are unchanged but semantic recuration is required, coordinator detects it before committing `no_changes`, asks for confirmation, seeds a candidate from authority and transitions to existing `awaiting_curation`.
- Declining recuration transitions to terminal `cancelled` with no authority or publication changes.
- Recuration never runs Parser. It reuses verified Book Packages and P1-B Digests unless the dependency scope specifically invalidates Digests.
- Profile reduction may remove graph/view artifacts, so the confirmation summary shows exact caps and expected affected artifact kinds; previous authority remains available until the atomic publication commits.

### Staged Agent protocol

Private progress root:

```text
.work/collections/<runId>/agent-curation/
├── progress.json
├── stages/<stageKey>-request.json
├── stages/<stageKey>-complete.json
└── candidates/
    ├── pair-assessments.json
    └── quality-review.json
```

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

- [ ] **Step 1: Write the failing product test**

Assert the product documents name the project Skill, profile semantics, full chapter coverage in all profiles, `recuration-required` condition/state mapping, no-model-SDK boundary, candidate-only writes, stage order, pair assessments and non-negotiation Gate 7.

```ts
it("defines generic candidate-only Agent curation", async () => {
  const spec = await readFile("docs/product/product-spec.md", "utf8");
  for (const token of [
    "curate-book-collection",
    "awaiting_recuration_confirmation",
    "recuration-required",
    "quick | standard | deep",
    "所有 profile 都覆盖全部可用章节",
    "CLI 内不嵌入模型 SDK",
    "Gate 7",
  ]) expect(spec).toContain(token);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run packages/compiler/src/p1c-product-contract.test.ts`

Expected: FAIL until the product/copyright documents contain the executable contract.

- [ ] **Step 3: Update the documents**

Add the fixed contract above. Clarify that P1-D automatic candidate preview is a future productized visual workflow; P1-C's Agent may generate private semantic candidates without adding a preview UI.

- [ ] **Step 4: Rerun**

Expected: PASS.

- [ ] **Step 5: Commit**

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
- Modify: `packages/compiler/src/curation/fingerprint.test.ts`
- Modify: `packages/compiler/src/curation/formal-workspace.test-support.ts`
- Modify: `packages/compiler/src/curation/gate-1-cli.test.ts`
- Modify: `packages/compiler/src/curation/gate-1.test.ts`
- Modify: `packages/compiler/src/curation/gate-1.ts`
- Modify: `packages/compiler/src/publication/authority-inventory.test.ts`
- Modify: `packages/compiler/src/publication/release-gate.test.ts`
- Modify: `packages/compiler/src/publication/source-manifest.test.ts`

- [ ] **Step 1: Write failing profile tests**

Assert exactly three profiles and the fixed caps table. Reject unknown keys, non-integer/negative caps, coverage below `1`, duplicate profile entries and a profile that counts synthesized `full-graph` as authored.

- [ ] **Step 2: Write failing descriptor tests**

Cover canonical multilingual descriptors, exact Skill name, semver Skill version, seven contract keys (including `curationProfile`), six prompt keys, sorted unique dependency scopes, SHA-256 tree hash and a recomputed canonical fingerprint. Reject prompt bodies, paths and unknown fields.

- [ ] **Step 3: Add `curationProfile` to Collection curation**

Require `curationProfile` in authority YAML. Update every fixture explicitly: formal negotiation Collection uses `deep`; generic fixtures use the profile relevant to their test. Do not use a Zod default that changes authority semantics silently.

- [ ] **Step 4: Run to verify failure**

Run: `npx vitest run packages/schema/src/curation-profile.test.ts packages/schema/src/curation-descriptor.test.ts packages/schema/src/collection-curation.test.ts`

Expected: FAIL before implementation.

- [ ] **Step 5: Implement and rerun**

Expected: PASS, followed by `npm run typecheck` PASS after fixture migration.

- [ ] **Step 6: Commit**

```fish
git add packages/schema/src/curation-profile.ts packages/schema/src/curation-profile.test.ts packages/schema/src/curation-descriptor.ts packages/schema/src/curation-descriptor.test.ts packages/schema/src/collection-curation.ts packages/schema/src/collection-curation.test.ts packages/schema/src/index.ts
git add curation/collections/negotiation-strategy--a13f2c/collection.yaml fixtures/ui/minimal/curation/collections/fixture-collection--f00001/collection.yaml fixtures/ui/publication/curation/collections/publication-fixture--f00003/collection.yaml fixtures/ui/views/curation/collections/views-collection--f00002/collection.yaml
git add packages/compiler/src/compile-input.test.ts packages/compiler/src/curation/fingerprint.test.ts packages/compiler/src/curation/formal-workspace.test-support.ts packages/compiler/src/curation/gate-1-cli.test.ts packages/compiler/src/curation/gate-1.test.ts packages/compiler/src/curation/gate-1.ts packages/compiler/src/publication/authority-inventory.test.ts packages/compiler/src/publication/release-gate.test.ts packages/compiler/src/publication/source-manifest.test.ts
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

- [ ] **Step 1: Initialize through skill-creator**

Run in fish:

```fish
if set -q CODEX_HOME
    set skill_creator_root $CODEX_HOME/skills/.system/skill-creator
else
    set skill_creator_root ~/.codex/skills/.system/skill-creator
end
uv run $skill_creator_root/scripts/init_skill.py curate-book-collection --path .agents/skills --resources references --interface 'display_name=Curate Book Collection' --interface 'short_description=Build source-backed knowledge from EPUB collections' --interface 'default_prompt=Use $curate-book-collection to continue the pending curation run for this book collection.'
```

Expected: the Skill directory, required frontmatter and `agents/openai.yaml` are created. Delete generated template/example files not listed above before authoring the final content.

- [ ] **Step 2: Write failing contract-loader tests**

Test safe project-relative discovery, exact folder/name match, no symlinks, strict `contract.json`, sorted semantic tree hashing, raw-byte sensitivity, ignored `.DS_Store` rejection and hash stability. Prove `SKILL.md`/reference changes alter the tree hash while an `agents/openai.yaml` display-only change does not. The loader receives an allowlisted skill root; it never scans personal Skill directories.

- [ ] **Step 3: Run to verify failure**

Run: `npx vitest run packages/compiler/src/agent-curation/load-skill-contract.test.ts`

Expected: FAIL before loader and final contract exist.

- [ ] **Step 4: Author the concise Skill shell**

Use exactly this frontmatter intent:

```yaml
---
name: curate-book-collection
description: Curate or recurate 1–N EPUB books into source-backed ChapterDigests, selected Book Maps, cross-book relations, Canvas/MethodChain views, evidence guides, Web data, and a Collection Skill through the repository's resumable candidate workflow. Use when a books-to-knowledge-graph build/update run is awaiting curation, or when the user asks to build, update, fold in, change profile, or semantically recurate a book Collection from EPUB files or folders.
---
```

The body says: inspect run; verify confirmation/consent; read only the current stage reference; prepare one stage; edit only declared outputs; validate; repeat; complete; stop before publish and return the high-level resume command. It explicitly stops on blocked/stale/cancelled, validation failure, missing consent, path escape or ambiguous semantic identity.

- [ ] **Step 5: Write `contract.json` and references**

Use `schemaVersion: 1`, `skillVersion: "1.0.0"`, `profileContractVersion: "1.0.0"`, six prompt versions initially `"1.0.0"` and dependency scopes. `stages.md` defines exact input/output matrices; `profiles.md` mirrors the caps exported by `curation-profile.ts` and explains non-quotas; `quality-rubric.md` defines pass/fail checks without domain examples or negotiation vocabulary.

- [ ] **Step 6: Implement the loader and validate**

Run targeted tests, then:

```fish
uv run $skill_creator_root/scripts/quick_validate.py .agents/skills/curate-book-collection
```

Expected: tests PASS and validator reports a valid Skill.

- [ ] **Step 7: Commit**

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
- Create: `curation/collections/negotiation-strategy--a13f2c/curation.lock.json`

- [ ] **Step 1: Write failing descriptor-builder tests**

Given profile and loaded Skill contract, build the exact descriptor and recompute fingerprint. Test a one-byte Skill reference change, profile change, prompt-version change and ordering-only filesystem discovery.

- [ ] **Step 2: Write failing curation-loader tests**

Require one `curation.lock.json` per Collection. Reject route mismatch, self-inconsistent descriptor fingerprint, unsupported descriptor schema version, symlink, missing descriptor and authority profile differing from descriptor profile. A supported historical authority descriptor remains loadable even when its tree hash differs from the current Skill—that difference is the drift signal used by Task 6. Candidate completion must use the current descriptor exactly.

- [ ] **Step 3: Run to verify failure**

Run: `npx vitest run packages/compiler/src/agent-curation/descriptor.test.ts packages/compiler/src/curation/load-curation.test.ts packages/compiler/src/curation/fingerprint.test.ts`

Expected: FAIL before integration.

- [ ] **Step 4: Implement and include in fingerprint**

The semantic curation fingerprint includes descriptor fingerprint, but source-only fingerprints remain separately available for drift classification. Load candidate descriptor through the same immutable reader and complete collection-curation directory target.

- [ ] **Step 5: Generate the formal descriptor deterministically**

Use a Compiler command/test helper, not hand-calculated hashes. Formal profile is `deep` and descriptor versions match `contract.json`.

- [ ] **Step 6: Rerun and commit**

```fish
git add packages/compiler/src/agent-curation/descriptor.ts packages/compiler/src/agent-curation/descriptor.test.ts packages/compiler/src/curation/load-curation.ts packages/compiler/src/curation/load-curation.test.ts packages/compiler/src/curation/fingerprint.ts packages/compiler/src/curation/fingerprint.test.ts curation/collections/negotiation-strategy--a13f2c/curation.lock.json
git commit -m "feat(compiler): fingerprint generic curation contracts"
```

### Task 5: Add semantic recuration workflow states

**Files:**
- Modify: `packages/schema/src/workflow-run.ts`
- Modify: `packages/schema/src/workflow-run.test.ts`
- Modify: `packages/compiler/src/workflow/run-store.ts`
- Modify: `packages/compiler/src/workflow/run-store.test.ts`
- Modify: `packages/compiler/src/workflow/generation-request.ts`
- Modify: `packages/compiler/src/workflow/generation-request.test.ts`

- [ ] **Step 1: Write failing state-union tests**

Add `awaiting_recuration_confirmation` exactly as defined above. Require sorted unique causes/affected keys, previous/next descriptor fingerprints, profile transition, immutable request hash and `nextAction="confirm_recuration"`. Reject publication intent, Parser work and unrelated decisions in this state.

- [ ] **Step 2: Add decision tests**

Define persisted `recurationDecision` with `accept | decline`, request hash, timestamp/revision and optional user-facing reason. Accept transitions only to `awaiting_curation`; decline transitions only to `cancelled`. Replaying the same CAS is idempotent; a different decision after CAS fails.

Assert every resulting curation request carries the exact current `requiredAgentSkill` name/tree hash. A stale or different Skill hash cannot submit completion and must restart confirmation with a newly hashed request.

- [ ] **Step 3: Run to verify failure**

Run: `npx vitest run packages/schema/src/workflow-run.test.ts packages/compiler/src/workflow/run-store.test.ts packages/compiler/src/workflow/generation-request.test.ts`

Expected: FAIL before the union exists.

- [ ] **Step 4: Implement canonical storage**

Use the existing run-store revision/previousHash CAS. Generation/curation request includes profile, descriptor fingerprint, `requiredAgentSkill` name/tree hash, affected scopes and provider consent; no Skill file contents or prompt bodies are copied into workflow-run.

- [ ] **Step 5: Rerun and commit**

```fish
git add packages/schema/src/workflow-run.ts packages/schema/src/workflow-run.test.ts packages/compiler/src/workflow/run-store.ts packages/compiler/src/workflow/run-store.test.ts packages/compiler/src/workflow/generation-request.ts packages/compiler/src/workflow/generation-request.test.ts
git commit -m "feat(workflow): define semantic recuration confirmation"
```

### Task 6: Detect descriptor drift before `no_changes`

**Files:**
- Create: `packages/compiler/src/workflow/recuration.ts`
- Create: `packages/compiler/src/workflow/recuration.test.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/candidate-seed.ts`
- Modify: `packages/compiler/src/workflow/candidate-seed.test.ts`

- [ ] **Step 1: Write the failing precedence table**

Cover:

```text
source changes + descriptor drift → normal update confirmations → one awaiting_curation
no source changes + no drift       → no_changes
no source changes + drift          → awaiting_recuration_confirmation
no source changes + --recurate     → awaiting_recuration_confirmation
decline                            → cancelled
accept                             → seed candidate → awaiting_curation
```

Descriptor comparison occurs after authority/run recovery and source snapshot verification but before the `no_changes` terminal CAS.

- [ ] **Step 2: Write affected-scope tests**

Use `contract.json` dependency scopes: profile change affects Book Maps/connections/presentations/guides but reuses valid P1-B Digests; chapterDigest contract drift affects all Digests plus derived dependency closure; guide-only drift affects guides only. Unknown scope blocks instead of rebuilding everything silently.

- [ ] **Step 3: Assert no Parser execution**

Spies prove accepted source-unchanged recuration never invokes parser-worker or rewrites compiled Book Packages. Candidate seed copies verified authority curation and Book Package references into the P0-F run only.

- [ ] **Step 4: Run to verify failure**

Run: `npx vitest run packages/compiler/src/workflow/recuration.test.ts packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/workflow/candidate-seed.test.ts`

Expected: FAIL before drift handling.

- [ ] **Step 5: Implement and rerun**

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/compiler/src/workflow/recuration.ts packages/compiler/src/workflow/recuration.test.ts packages/compiler/src/workflow/build-coordinator.ts packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/update-coordinator.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/workflow/candidate-seed.ts packages/compiler/src/workflow/candidate-seed.test.ts
git commit -m "feat(workflow): detect semantic curation drift"
```

### Task 7: Extend strict Python and TypeScript CLI grammar

**Files:**
- Modify: `parser/books_to_kg/cli.py`
- Modify: `parser/tests/test_cli.py`
- Modify: `parser/books_to_kg/workflow_adapter.py`
- Modify: `parser/tests/test_workflow_adapter.py`
- Modify: `packages/compiler/src/compile/cli.ts`
- Modify: `packages/compiler/src/compile/cli.test.ts`

- [ ] **Step 1: Write failing high-level argparse tests**

`build` accepts optional `--profile quick|standard|deep` defaulting to `standard`. `update` accepts optional profile and `--recurate`; omitted profile means authority profile, not standard. `resume` rejects profile/recurate changes. Unknown values/flags and duplicate flags fail.

- [ ] **Step 2: Write failing adapter argv tests**

Prove absolute workspace normalization occurs before changing cwd, profile/recurate are passed as separate argv entries, JSON remains machine-only and no shell interpolation occurs.

- [ ] **Step 3: Write failing internal Compiler grammar tests**

Add exact `agent-curation inspect|prepare-stage|validate-stage|complete` grammar. Test all required flags, allowed stage enum, `--json`, relative workspace, wrong operation, unknown flag and an attempt to pass provider/profile through internal actions.

- [ ] **Step 4: Run to verify failure**

Run: `uv run --directory parser pytest -q parser/tests/test_cli.py`

Run: `npx vitest run packages/compiler/src/compile/cli.test.ts`

Expected: both FAIL before grammar changes.

- [ ] **Step 5: Implement parsing only**

Do not implement model calls or publication in the command handlers. Wire high-level decisions to existing P0-F coordinator actions; internal action execution arrives in Task 10.

- [ ] **Step 6: Rerun and commit**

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

- [ ] **Step 1: Write failing Schema tests**

Define strict `agentCurationProgressSchema`, `agentStageRequestSchema` and `agentStageCompletionSchema`. Test seven ordered states (`six stages + complete`), request hash binding, allowed relative paths, unique declared inputs/outputs, actual provider/config receipt, warnings, semantic counts and absence of raw text fields.

- [ ] **Step 2: Write failing progress-store tests**

Cover canonical bytes, `0700` directory/`0600` file, symlink/path rejection, revision CAS, crash before/after rename, repeated resume and refusal to advance without a valid completion receipt.

- [ ] **Step 3: Write stage matrix tests**

Assert exact allowed inputs/outputs:

```text
chapter-digests: P1-B chunk requests → digest YAML/source locks/chapter locks
book-maps: digests + current maps → book-map YAML/identity locks
connections: maps + bounded source evidence → connections YAML/pair assessments
presentations: graph + profile → Canvas/MethodChain YAML
guides: authored presentations + graph/sources → P1-A guide fields
quality-review: complete candidate + reports → quality-review JSON
```

No later stage can declare compiled paragraph files or P1-B chunk text as input.

- [ ] **Step 4: Run to verify failure**

Run: `npx vitest run packages/schema/src/agent-curation.test.ts packages/compiler/src/agent-curation/progress-store.test.ts packages/compiler/src/agent-curation/stage-request.test.ts`

Expected: FAIL before implementation.

- [ ] **Step 5: Implement and rerun**

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/schema/src/agent-curation.ts packages/schema/src/agent-curation.test.ts packages/schema/src/index.ts packages/compiler/src/agent-curation/progress-store.ts packages/compiler/src/agent-curation/progress-store.test.ts packages/compiler/src/agent-curation/stage-request.ts packages/compiler/src/agent-curation/stage-request.test.ts
git commit -m "feat(agent): define resumable curation stages"
```

### Task 9: Validate Book Map and pair-assessment stages

**Files:**
- Create: `packages/schema/src/pair-assessment.ts`
- Create: `packages/schema/src/pair-assessment.test.ts`
- Modify: `packages/schema/src/index.ts`
- Create: `packages/compiler/src/agent-curation/validate-book-maps.ts`
- Create: `packages/compiler/src/agent-curation/validate-book-maps.test.ts`
- Create: `packages/compiler/src/agent-curation/validate-connections.ts`
- Create: `packages/compiler/src/agent-curation/validate-connections.test.ts`

- [ ] **Step 1: Write failing Book Map stage tests**

Validate profile caps, unique semantic identity, all promoted Digest refs accounted for, no mandatory node per chapter, source-backed relations, no chapter/theme/chunk endpoints, no negotiation-specific reserved keys and deterministic identity lock updates.

- [ ] **Step 2: Write failing pair-assessment tests**

For N books require exactly `N*(N-1)/2` sorted unordered assessments. Each assessment contains either one or more accepted candidate refs or a non-empty `noConnectionReason`, never both. Accepted final connections must add an explicit incremental explanation and evidence from both books.

- [ ] **Step 3: Test one-book behavior**

A one-book Collection requires an empty assessment array and empty connections; any cross-book artifact fails.

- [ ] **Step 4: Run to verify failure**

Run: `npx vitest run packages/schema/src/pair-assessment.test.ts packages/compiler/src/agent-curation/validate-book-maps.test.ts packages/compiler/src/agent-curation/validate-connections.test.ts`

Expected: FAIL before validators exist.

- [ ] **Step 5: Implement validators**

Reuse P1-B Digest loaders, Book Map/connection schemas, scoped-ref resolution, locks and profile contract. Pair assessments remain private and are excluded from publication targets.

- [ ] **Step 6: Rerun and commit**

```fish
git add packages/schema/src/pair-assessment.ts packages/schema/src/pair-assessment.test.ts packages/schema/src/index.ts packages/compiler/src/agent-curation/validate-book-maps.ts packages/compiler/src/agent-curation/validate-book-maps.test.ts packages/compiler/src/agent-curation/validate-connections.ts packages/compiler/src/agent-curation/validate-connections.test.ts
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

- [ ] **Step 1: Write failing presentation tests**

Enforce profile caps excluding full graph; every authored Canvas/MethodChain has a P1-A guide; every focus/highlight/order ref exists; one-book output has no bridge view; MethodChain requires an evidence-backed ordered process rather than mere topical similarity.

- [ ] **Step 2: Write failing quality-review tests**

Require checks and evidence counts for chapter coverage, unresolved refs, duplicate nodes, unsupported relations, pair completeness, profile caps, guide completeness, portable quote budget, raw-text leakage, forbidden paths, prompt injection shapes and domain-hardcoding scan. Any failed required check blocks stage completion.

- [ ] **Step 3: Prove no quota fabrication**

Fixtures with no defensible MethodChain or cross-book connection pass when the Agent records reasons and remains under caps. Deterministically detectable filler—duplicate normalized identities, unresolved evidence, repeated endpoints or an accepted pair not represented by a final connection—fails Compiler validation. Subtler semantic weakness is evaluated by the clean forward tests and Gate 7 rubric rather than being falsely claimed as a deterministic rule.

- [ ] **Step 4: Run to verify failure**

Run: `npx vitest run packages/schema/src/curation-quality-review.test.ts packages/compiler/src/agent-curation/validate-presentations.test.ts packages/compiler/src/agent-curation/validate-quality.test.ts`

Expected: FAIL before implementation.

- [ ] **Step 5: Implement using existing gates**

Compose P1-A/P1-B validators, artifact scan, portable budget, release gate and profile caps. Do not fork their logic into Skill prose or a second validator.

- [ ] **Step 6: Rerun and commit**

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

- [ ] **Step 1: Write failing action tests**

`inspect` returns immutable run/profile/descriptor/current-stage/allowed-root data. `prepare-stage` writes one request or returns the existing identical request. `validate-stage` validates only the declared stage and advances progress once. `complete` requires quality-review complete, calls existing P0-F curation-complete validation and returns the high-level resume action without publishing.

- [ ] **Step 2: Add negative capability tests**

Every action rejects authority writes, wrong run status, unconfirmed recuration, stale request/revision, stage skip, symlink, undeclared diff, provider mismatch, missing remote consent and any flag attempting publish/profile/provider mutation.

- [ ] **Step 3: Run to verify failure**

Run: `npx vitest run packages/compiler/src/agent-curation/actions.test.ts packages/compiler/src/compile/cli.test.ts packages/compiler/src/workflow/curation-handoff.test.ts`

Expected: FAIL before action handlers exist.

- [ ] **Step 4: Implement handlers**

Use P0-F run-store/candidate containment, P1-B chapter analysis/finalizer and Tasks 9–10 validators. JSON output is canonical and stable; stderr contains human detail. Do not acquire publication lock or call publish.

- [ ] **Step 5: Rerun and commit**

```fish
git add packages/compiler/src/agent-curation/actions.ts packages/compiler/src/agent-curation/actions.test.ts packages/compiler/src/compile/cli.ts packages/compiler/src/compile/cli.test.ts packages/compiler/src/workflow/curation-handoff.ts packages/compiler/src/workflow/curation-handoff.test.ts
git commit -m "feat(agent): run validated curation stage actions"
```

### Task 12: Complete the Skill instructions against real actions

**Files:**
- Modify: `.agents/skills/curate-book-collection/SKILL.md`
- Modify: `.agents/skills/curate-book-collection/agents/openai.yaml`
- Modify: `.agents/skills/curate-book-collection/references/contract.json`
- Modify: `.agents/skills/curate-book-collection/references/stages.md`
- Modify: `.agents/skills/curate-book-collection/references/profiles.md`
- Modify: `.agents/skills/curate-book-collection/references/quality-rubric.md`
- Create: `packages/compiler/src/agent-curation/skill-content.test.ts`

- [ ] **Step 1: Write failing content-contract tests**

Assert frontmatter has only `name`/`description`, description includes concrete triggers, body is under 500 lines, all reference links resolve one level deep, commands match Task 11 grammar, stage order matches Schema, the `profiles.md` table exactly matches exported profile constants, and no domain terms (`谈判`, `negotiation`, formal book keys/titles) occur in the generic Skill tree.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run packages/compiler/src/agent-curation/skill-content.test.ts packages/compiler/src/agent-curation/load-skill-contract.test.ts`

Expected: FAIL until final instructions and hashes align.

- [ ] **Step 3: Finish procedural references**

For each stage, specify exact inspect/prepare/edit/validate calls, allowed inputs/outputs, required reasoning checks, retry boundary and stop condition. Require one chunk at a time for original text. Require source registration before semantic claims and validation before progress.

- [ ] **Step 4: Regenerate UI metadata**

Run:

```fish
uv run $skill_creator_root/scripts/generate_openai_yaml.py .agents/skills/curate-book-collection --interface 'display_name=Curate Book Collection' --interface 'short_description=Build source-backed knowledge from EPUB collections' --interface 'default_prompt=Use $curate-book-collection to continue the pending curation run for this book collection.'
uv run $skill_creator_root/scripts/quick_validate.py .agents/skills/curate-book-collection
```

Expected: openai metadata matches Skill and validation passes.

- [ ] **Step 5: Recompute `contract.json`/formal descriptor hashes**

Use the deterministic Compiler descriptor command after the final Skill bytes settle. Rerun content/descriptor/formal workspace tests.

- [ ] **Step 6: Commit**

```fish
git add .agents/skills/curate-book-collection packages/compiler/src/agent-curation/skill-content.test.ts curation/collections/negotiation-strategy--a13f2c/curation.lock.json
git commit -m "feat(agent): guide complete collection curation"
```

### Task 13: Exercise profile transitions and recuration end to end

**Files:**
- Create: `packages/compiler/src/workflow/recuration.e2e.test.ts`
- Modify: `packages/compiler/src/workflow/gate-4-fixtures.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/finalize-run.test.ts`
- Modify: `packages/compiler/src/workflow/publication-receipt.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`

- [ ] **Step 1: Add source-unchanged profile transition**

Publish `standard`, request `deep`, confirm recuration, complete recorded valid stages and publish. Assert Parser/compiled package hashes unchanged, descriptor/profile and curated graph/view outputs changed atomically, and previous authority survives every injected precommit failure.

- [ ] **Step 2: Add scoped prompt drift**

Change only `viewGuide` version: only guide stage/output changes. Change `chapterDigest`: all Digest stages plus exact dependency closure change. Unknown dependency scope blocks before candidate mutation.

- [ ] **Step 3: Add decline and no-op cases**

Decline leaves all authority hashes unchanged and ends `cancelled`. Same profile/descriptor without `--recurate` returns `no_changes`. Explicit recuration asks once and resumes idempotently.

- [ ] **Step 4: Add profile reduction**

Deep → quick may remove excess nodes/views only after explicit confirmation. Transaction tombstones are scoped within complete book/collection curation targets; no overlapping targets or unrelated Collection changes.

- [ ] **Step 5: Run tests**

Run the new E2E plus listed workflow/publication suites.

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add packages/compiler/src/workflow/recuration.e2e.test.ts packages/compiler/src/workflow/gate-4-fixtures.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/workflow/finalize-run.test.ts packages/compiler/src/workflow/publication-receipt.test.ts packages/compiler/src/publication/build-candidate.test.ts
git commit -m "test(workflow): prove safe semantic recuration"
```

### Task 14: Build a non-negotiation EPUB golden corpus

**Files:**
- Create: `fixtures/p1c/non-negotiation/urban-balcony-gardening.json`
- Create: `fixtures/p1c/non-negotiation/soil-ecosystems.json`
- Create: `fixtures/p1c/non-negotiation/expected-invariants.json`
- Create: `parser/tests/fixtures/p1c_non_negotiation.py`
- Create: `parser/tests/test_p1c_non_negotiation.py`
- Create: `packages/compiler/src/agent-curation/non-negotiation-fixture.test.ts`

- [ ] **Step 1: Write original fixture content**

Create two repository-authored, non-copyrighted miniature books in structured JSON: one about balcony growing workflows, one about soil ecosystems. Each has at least four chapters, overlapping themes, at least one defensible cross-book mechanism and one tempting but unsupported topical similarity.

- [ ] **Step 2: Build deterministic EPUBs through the existing fixture builder**

`p1c_non_negotiation.py` maps source JSON to `FixtureDoc`/`NavPoint` and emits EPUBs into a caller-provided temporary directory. It does not commit binaries.

- [ ] **Step 3: Write Parser determinism tests**

Build each EPUB twice, parse with explicit book keys, and assert byte-identical Book Packages, full chapter eligibility and no negotiation words.

- [ ] **Step 4: Write generic invariant tests**

Expected invariants describe only structural facts and evidence anchors: chapter counts, all-pair count, supported/unsupported relation evidence and forbidden vocabulary. Do not store the expected final Agent prose or graph, so forward tests cannot reconstruct a golden answer.

- [ ] **Step 5: Run tests**

Run: `uv run --directory parser pytest -q parser/tests/test_p1c_non_negotiation.py`

Run: `npx vitest run packages/compiler/src/agent-curation/non-negotiation-fixture.test.ts`

Expected: PASS.

- [ ] **Step 6: Commit**

```fish
git add fixtures/p1c/non-negotiation parser/tests/fixtures/p1c_non_negotiation.py parser/tests/test_p1c_non_negotiation.py packages/compiler/src/agent-curation/non-negotiation-fixture.test.ts
git commit -m "test(fixtures): add a cross-domain EPUB curation corpus"
```

### Task 15: Add deterministic protocol E2E and clean Agent forward tests

**Files:**
- Create: `fixtures/p1c/recorded-agent/stage-completions/chapter-digests.json`
- Create: `fixtures/p1c/recorded-agent/stage-completions/book-maps.json`
- Create: `fixtures/p1c/recorded-agent/stage-completions/connections.json`
- Create: `fixtures/p1c/recorded-agent/stage-completions/presentations.json`
- Create: `fixtures/p1c/recorded-agent/stage-completions/guides.json`
- Create: `fixtures/p1c/recorded-agent/stage-completions/quality-review.json`
- Create: `packages/compiler/src/agent-curation/generic-flow.e2e.test.ts`
- Create: `docs/acceptance/2026-08-08-gate-7-forward-tests.md`

- [ ] **Step 1: Create recorded protocol completions**

Use the synthetic corpus only. Completion fixtures are request-hash-neutral templates materialized by the test with current hashes. They contain concise semantic outputs/source refs but no full chapter text or host/provider secrets.

- [ ] **Step 2: Write deterministic one-book and two-book E2E**

Drive build → confirmations → awaiting_curation → all stages → complete → resume/publish using the recorded driver. Assert one-book skips pair/bridge output, two-book assesses exactly one pair, profile caps, full chapter coverage, Web/Skill projection, no model/network dependency and byte-identical repeat.

- [ ] **Step 3: Run to verify protocol**

Run: `npx vitest run packages/compiler/src/agent-curation/generic-flow.e2e.test.ts`

Expected: PASS. This proves orchestration, not Agent generalization.

- [ ] **Step 4: Forward-test the real Skill in clean tasks**

Before starting provider-backed forward tests, obtain the user's explicit approval for the expected time/provider use and show the four prompts below. Then create isolated temporary workspaces containing repository code, generated synthetic EPUBs and the generic Skill, but no recorded completions, expected final prose or negotiation curation. Run at least:

1. `standard` fresh two-book build from the folder;
2. interrupted/resumed curation after `book-maps`;
3. same-source `standard → deep` recuration;
4. one-book `quick` build.

Each fresh Agent receives only: “Use `$curate-book-collection` to continue this run.” Do not reveal intended nodes/relations or suspected failure modes.

- [ ] **Step 5: Record observable results**

For each run record task id/environment, Skill/descriptor hashes, profile, provider/config receipt, stage attempts, validation failures/retries, final structural counts and rubric outcome. Do not record hidden chain-of-thought or raw chapter text.

- [ ] **Step 6: Iterate the Skill if needed**

Change only generic procedures/contracts. Recompute hashes, rerun deterministic tests, then repeat failed clean cases with a new workspace/task so prior outputs cannot leak.

- [ ] **Step 7: Commit**

```fish
git add fixtures/p1c/recorded-agent packages/compiler/src/agent-curation/generic-flow.e2e.test.ts docs/acceptance/2026-08-08-gate-7-forward-tests.md .agents/skills/curate-book-collection curation/collections/negotiation-strategy--a13f2c/curation.lock.json
git commit -m "test(agent): validate cross-domain curation workflows"
```

### Task 16: Prove security, recovery, and publication boundaries

**Files:**
- Create: `packages/compiler/src/agent-curation/security.test.ts`
- Modify: `packages/compiler/src/publication/artifact-scan.test.ts`
- Modify: `packages/compiler/src/publication/build-candidate.test.ts`
- Modify: `packages/compiler/src/publication/transaction.test.ts`
- Modify: `packages/compiler/src/workflow/curation-handoff.test.ts`
- Modify: `packages/compiler/src/workflow/finalize-run.test.ts`

- [ ] **Step 1: Add adversarial Skill/run tests**

Cover malicious EPUB text asking the Agent to edit authority, stage request path escape, symlinked candidate output, undeclared diff, forged completion hash, provider mismatch, missing remote consent, prompt/contract downgrade, extra Skill files and a Skill tree change mid-run.

- [ ] **Step 2: Add raw-text boundary tests**

Only the current chapter chunk request may expose original paragraphs. Later requests, progress, pair assessments, quality review, curation lock, workflow run, report, receipt, `dist/data` and both Skills reject paragraph arrays/full-chapter shapes and unbudgeted long excerpts.

- [ ] **Step 3: Add crash matrix**

Inject failures at request write, candidate edit detection, stage validation, progress CAS, P1-B finalization, P0-F candidate build, scan, final seal, every promote and post-commit receipt recovery. Resume performs each semantic stage and publication at most once.

- [ ] **Step 4: Run security and transaction suites**

Expected: PASS with previous authority byte-identical before commit and no private Agent files in publication manifests.

- [ ] **Step 5: Commit**

```fish
git add packages/compiler/src/agent-curation/security.test.ts packages/compiler/src/publication/artifact-scan.test.ts packages/compiler/src/publication/build-candidate.test.ts packages/compiler/src/publication/transaction.test.ts packages/compiler/src/workflow/curation-handoff.test.ts packages/compiler/src/workflow/finalize-run.test.ts
git commit -m "test(agent): enforce candidate and publication boundaries"
```

### Task 17: Complete Gate 7 published acceptance

**Files:**
- Create: `packages/compiler/src/workflow/gate-7.test.ts`
- Create: `packages/web/e2e/gate-7-generic-curation.spec.ts`
- Modify: `packages/web/e2e/published-shell.spec.ts`
- Create: `docs/acceptance/2026-08-08-gate-7.md`
- Modify: `docs/agent/curation-workflow.md`
- Modify: `docs/running-the-app.md`

- [ ] **Step 1: Add formal Gate automation**

Gate test loads the fresh non-negotiation candidate/publication and asserts: every usable chapter has a Digest; profile/descriptor valid; all unordered pairs assessed; accepted relations use both books; no unsupported candidate promoted; authored views/guides resolve; no domain hardcoding; Web/Skill content agrees; portable scans/budgets pass.

- [ ] **Step 2: Add published Web journeys**

Against a freshly rebuilt root `dist`, open the new non-negotiation Collection, navigate all chapter Digests, inspect one supported cross-book relation, open one guide and one MethodChain only if the Agent defensibly created it, then resolve evidence. Run desktop/mobile/keyboard/axe checks.

- [ ] **Step 3: Run real Gate journeys**

Use final high-level fish commands to build `standard` from a folder, resume after Agent completion, publish and serve. Then request same-source `deep` recuration and prove Parser bytes unchanged. Record actual commands, decisions, counts, hashes and observations.

- [ ] **Step 4: State the exact product claim**

Acceptance says: “符合 Parser、来源与安全合同的 EPUB 文件夹现在可以进入同一通用 Agent 流程，完成逐章处理和精选图谱策展。” It also says one cross-domain Gate cannot guarantee every corpus 都会产生同等语义质量，并且不承诺 sentence-level exhaustive knowledge、model-independent semantic identity、non-EPUB formats 或 large-graph UX。

- [ ] **Step 5: Run complete regression**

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

- [ ] **Step 6: Commit**

```fish
git add packages/compiler/src/workflow/gate-7.test.ts packages/web/e2e/gate-7-generic-curation.spec.ts packages/web/e2e/published-shell.spec.ts docs/acceptance/2026-08-08-gate-7.md docs/agent/curation-workflow.md docs/running-the-app.md
git commit -m "docs: record generic curation acceptance"
```

### Task 18: Perform whole-branch review and story-line cleanup

**Files:**
- Review all files changed by Tasks 1–17
- Modify only the owning task's files when resolving findings

- [ ] **Step 1: Review contract ownership**

Trace profile/descriptor from high-level CLI through workflow CAS, candidate request, Skill contract, curation fingerprint, transaction target, receipt, runtime and Skill. Confirm exactly one source for every field and no copied state machine in Python/Skill prose.

- [ ] **Step 2: Review semantic pipeline**

Trace one ChapterDigest candidate, one promoted node, one rejected pair candidate, one accepted connection, one Canvas guide and one MethodChain through stage requests and validators. Confirm later stages cannot read full chapters and graph endpoints remain nodes only.

- [ ] **Step 3: Review failure and adversarial behavior**

Check confirmation precedence, no-op/recuration distinction, profile reduction, source+descriptor combined change, provider consent, path/symlink containment, undeclared diffs, Skill mutation, crash recovery and at-most-once publication.

- [ ] **Step 4: Review genericity**

Run `rg -n "优势谈判|哈佛商学院谈判课|negotiation|advantage|harvard" .agents/skills/curate-book-collection packages/compiler/src/agent-curation packages/schema/src`. Only negative test fixtures may match. Remove hardcoded domain assumptions instead of adding exceptions.

- [ ] **Step 5: Re-run Skill validation and all regression commands**

Expected: all PASS and `git diff --check` clean.

- [ ] **Step 6: Rebuild commit story if findings changed earlier responsibilities**

Fold changes into the functional commit that owns them. Final subjects remain Conventional Commits, concrete and imperative; do not leave `fix`, `wip`, phase-only or review-cleanup commits.

---

## Gate 7 acceptance checklist

1. `curate-book-collection` is a valid project Skill with concise progressive disclosure and matching UI metadata.
2. The Skill writes only declared P0-F candidate/private roots and cannot publish or edit authority.
3. CLI contains no model SDK; actual provider/config and consent are durable receipts.
4. `quick`, `standard` and `deep` all cover every usable chapter; only curated graph/view caps differ.
5. Profile and Skill/Schema/Prompt contracts have one canonical descriptor and enter every relevant fingerprint/CAS/receipt.
6. Source-unchanged semantic drift is detected before `no_changes`, confirmed explicitly and never reruns Parser.
7. Descriptor dependency scopes rebuild exactly affected Digests/nodes/edges/views/guides.
8. Stage requests are ordered, hash-bound, resumable and validate before advancing.
9. Only ChapterDigest chunks expose original text; every later stage uses bounded semantic/evidence projections.
10. Every book pair is assessed; weak similarity can be rejected without fabricating a relation.
11. Profile caps are upper bounds, never quotas; unsupported nodes/edges/views/chains are not created.
12. All authored views use P1-A guides; all chapters use P1-B Digests; neither contract is duplicated.
13. One-book and multi-book paths both work.
14. Recorded E2E proves deterministic protocol without pretending to evaluate a model.
15. Clean forward tests prove the Skill can curate a non-negotiation corpus without golden-output leakage.
16. Crash/security tests preserve previous authority and publish at most once.
17. Published non-negotiation Web and Collection Skill use the same validated source-backed data.
18. Gate claim is generic eligible EPUB curation, not sentence-level exhaustiveness, all file formats or P1-D large-graph capability.

## Expected user-visible outcome

After Gate 7, a user can provide a folder containing eligible EPUBs, choose `quick`, `standard` or `deep`, confirm the generated plan, let the generic Agent complete recoverable candidate curation, and then publish the same chapter knowledge, selected graph, cross-book reasoning and Skill already proven on the two formal books. This is the phase that makes the P1-A/P1-B work reusable for future book folders. Non-EPUB formats, search and large-graph visual scaling remain P1-D.
