# P1-C3 Confirmation Boundary and Connection Closure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 generation confirmation 成为持久化、可审计、包含 Skill 目标路径选项的机器边界；让跨书关系由「每个跨书主题候选恰好一次 disposition」证明覆盖度，而不是「每个书对交一份 assessment」；让发布后打开的页面在后续 publish 时保持一致。

**Architecture:** 复用仓库已有的 `GenerationConfirmationShown` / `shownHash` 绑定，只补三件缺失的事：Compiler 持久化 presentation、presentation 携带 `candidateBooks` 与 `skillDestinationChoices`、新增 `awaiting_generation_review` 状态使「未展示」可被机器识别。Connection discovery 从现有 Book Map 确定性派生**每个主题一份**全局文档（O(B) 而非 O(B²)），书对闭包始终覆盖候选 `collection.yaml.bookKeys`；跨书主题对不超过 `EXHAUSTIVE_THEME_PAIR_LIMIT` 时全量枚举，超过时只替换候选生成函数改用倒排检索加 Agent supplement——两种模式共用同一份 disposition Schema、receipt 和闭包验证器。Launcher 在 publication shared lock 内以纯复制建立目标 Collection 闭包的不可变 session snapshot，释放锁后从随机端口服务并验证。

**Tech Stack:** TypeScript 5、Zod、canonical JSON/hash、P0-F resumable workflow、P1-C Agent stages、Node HTTP server、Vitest、Playwright published E2E、项目级 `curate-book-collection` Skill。

---

## Scope and fixed decisions

### Owned failures

本计划只负责两个用户实际报告的故障，加上它们暴露的一个发布期一致性缺口：

1. Agent 生成 Collection Skill 时从未展示或询问 Skill 的落盘位置，用户事后才发现路径。
2. 三本书只产生三条跨书关系——现有合约的最小满足解。
3. `open_collection` 返回相对 route，且已打开的页面在下一次 publish 后会新旧混读。

### Included

- 持久化的 presentation-before-decision 边界，复用已有 `shownHash` 绑定；
- presentation 展示 `candidateBooks` 与全部合法 `skillDestinationChoices`；
- Book Map 检索质量风险事实与聚焦复核；
- 每个主题一份的全局派生文档；
- 始终以候选 `collection.yaml.bookKeys` 计算书对闭包；
- 双模式候选生成（exhaustive / retrieval）共用一个 disposition 合约；
- 每个候选与相关历史关系恰好一次 disposition；
- accepted relation 与完整 `proposedConnection` 精确相等；
- 实现检索算法**之前**冻结的黄金 fixture；
- 纯复制、持锁、带来源哈希的 snapshot launcher；
- 一次跨两个宿主 turn、但只有一个 approval decision 的真实确认 receipt，与随机端口 published E2E。

### Explicitly excluded（各自有独立后续计划）

以下条目**不在本计划内**，且不得在本计划的任何 commit 中出现：

- **Book identity / `isolated_rebuild` / `duplicate_source_identity_in_collection`** → 独立计划
  `docs/plans/<date>-book-identity-versioning.md`。本计划不触碰 `bookKeyAssignment` 模式、
  parser dispatch 或 active Book Package 复用逻辑。
- **超大 Collection 分片与恢复**（`book-pair-selection-*`、`connection-partition-manifest`、
  `connection-review-shard-*`、`connection-progress.json` revision 状态机、
  `connection-transfer-ledger.json`、新的 1 MiB per-request ceiling）→ 独立计划
  `docs/plans/<date>-connection-scale-recovery.md`。
- 任何 embedding 服务、向量数据库或 model SDK 进入 Compiler；
- 持久化的第二份 `ThemeSemanticProfile` 或重复的主题权威；
- 最低关系数量或书籍数量硬上限；
- 新的 token 价格预测、时长模型或 `planningEstimate`；
- 旧 `.work` runs、旧生成 Skill 与旧 descriptor 的兼容分支。

### Development contract cutover

仓库仍在开发期，没有向后兼容义务。本计划包含以下破坏性合同切换。**不要为了让「切换次数」这个
数字好看而隐瞒其中任何一项**——尤其是 transfer manifest，少报它会让 remote confirmation 持续低报
实际读取的 Book Map 范围：

**Task 3（一个原子 commit）**

1. `WORKFLOW_RUN_SCHEMA_VERSION` 4 → 5：新增 `awaiting_generation_review` /
   `present_generation_confirmation`，并**删除** `awaiting_recuration_confirmation` /
   `confirm_recuration`（见下方「Recuration 合并」）。

**Task 9（一个原子 commit）**

2. `pairAssessmentSchema` v1 → `connectionDispositionReceiptSchema` v2；
3. `curationProfileContractSchema`：`requirePairAssessment` → `requireConnectionDisposition`，
   因此 `profileContractVersion` 必须升到 `2.0.0`。删掉 pair assessment 却留下
   `requirePairAssessment` 会留下一个指向已不存在概念的 profile 字段；
4. `curationTransferManifestSchema` `schemaVersion` 1 → 2：新增必填 `collectionBookKeys`，
   并新增 theme-document / candidate / disposition 三类 artifact kind；
5. `connections` 与 `qualityReview` prompt/contract 版本 → `2.0.0`。

切换后旧 `.work/collections/*` runs 不恢复，旧 descriptor 与 curation lock 由 Phase D 重新生成。
不自动删除旧私有产物；操作者记录受影响 run ID 后自行归档。

### Recuration 合并

今天语义 recuration 先进入 [update-coordinator.ts:778](../../packages/compiler/src/workflow/update-coordinator.ts)
的 `awaiting_recuration_confirmation` / `confirm_recuration`，与 generation confirmation 是两个独立
确认步骤。v5 **删除**这一对状态：recuration 的原因、范围与 transfer 披露全部并入唯一的 generation
presentation，用户只确认一次。这与「一句自然语言即可完成」的产品目标一致，也使 Task 12 的
semantic recuration 走与 build 完全相同的确认路径。v4 的 run 直接拒绝恢复，不做状态迁移。

### Confirmation behavior

仓库已有的机制**保留不动**：`showConfirmation()` 加载 run-bound request 并校验其 hash，
`buildLocalConfirmationShown()` / `buildRemoteConfirmationShown()` 把每个展示字段绑进 `shownHash`，
`writeLocalDecisionFromShownFile()` / `writeRemoteDecisionFromShownFile()` 在写 decision 前重新校验。
`resolveSkillDestination()` 与 `APPROVED_SKILL_ROOTS` 已经存在于
[manifest.ts:8](../../packages/compiler/src/skill/manifest.ts) 并已对 override 施加 approved-root 策略。

本计划只补三处缺失：

- **Compiler 持久化 presentation**。今天 `showConfirmation()` 只返回对象，由调用方自行提供文件给
  decision writer，Agent 可以自造这个文件。改为 Compiler 用 `open(..., "wx")` + fsync 写入
  `.work/collections/<runId>/confirmations/generation-presentation-<RRRR>.json`，decision writer 只
  接受这个 run-bound 路径。
- **presentation 携带 `candidateBooks` 与 `skillDestinationChoices`**。今天 `effectiveConfig` 里只有
  一个 `skillOutputPath`，用户看不到书单事实，也看不到还有哪些合法落点——这正是故障 1 的根因。
- **新增 `awaiting_generation_review` / `present_generation_confirmation`**。今天 build/update 直接
  进入 `awaiting_confirmation`，「尚未展示」不是一个可被机器识别的状态。

诚实的保证等级是 `workflow_order_only`：Compiler 能证明「绑定的 presentation 先于 decision 存在」，
但在没有可信 host turn token 的前提下，**不能**证明 decision 来自下一条用户消息。同一轮内
`present` → 读 hash → `approve` 在 Compiler 看来仍然合法。真正的行为杠杆是 Skill 展示后结束当前
turn，加上 Task 11 的 host acceptance receipt 作为**证据**。任何实现都不得把这个边界描述成
host-turn authentication。

### Connection discovery behavior

现有 [validate-connections.ts](../../packages/compiler/src/agent-curation/validate-connections.ts) 的闭包只到书对级别：
每个书对交一份 assessment、带一条 accepted connection 加两侧证据即 100% 合规。三条关系是这个合约的
最小满足解，不是 Agent 违规。真正缺失的是**主题候选级别的闭包**。

同时，[actions.ts:318](../../packages/compiler/src/agent-curation/actions.ts) 把
`run.affectedBookKeys` 传给 `validatePairAssessments()`。在 source-change update 中
`affectedBookKeys = ["negotiation"]`，于是 `bookKeys.length === 1` 命中单书规则，
**直接判定该 Collection 不得存在任何跨书关系**。这是必须修的现存 bug。

新行为：

1. Book Map 风险检查先跑，过宽主题先修；
2. 每本书的每个主题只物化一份派生文档，关系候选只携带 scoped ref；
3. 书对闭包永远基于候选 `collection.yaml.bookKeys`；
4. 跨书主题对数量 ≤ `EXHAUSTIVE_THEME_PAIR_LIMIT`（200）**且**编码后 request 未超过现有
   `MAX_CURATION_STAGE_INPUT_BYTES`：全量枚举，逐对 disposition；
5. 超过阈值：只替换候选生成函数，改用倒排检索加 Agent supplement；
6. 两种模式共用同一份 disposition Schema、receipt 与闭包验证器——差异被压缩到一个函数；
7. 每个候选与每条相关历史关系恰好一次 disposition；
8. accepted relation 必须与 receipt 里完整的 `proposedConnection` 精确相等，hash 由 Compiler 计算；
9. 继续使用现有 `MAX_CURATION_STAGE_INPUT_BYTES = 16_777_216` 与
   `MAX_CURATION_TOTAL_INPUT_BYTES = 67_108_864`；超出则以结构化错误诚实阻断，
   scale recovery 由独立计划实施。

当前语料的实际规模，用于判断阈值合理性：advantage 10 themes / 65 items，harvard 5 / 21，
negotiation 1 / 12。跨书主题对 = 10×5 + 10×1 + 5×1 = **65**。negotiation 修成 5 个主题后为
10×5 + 10×5 + 5×5 = **125**。两者都在 exhaustive 模式内。三份 `book-map.yaml` 合计 181,604 字节，
派生文档是其字段子集，离 16 MiB stage ceiling 有约两个数量级余量。

### Snapshot behavior

已打开的页面必须是**某一次** publication 的忠实视图。这不是边缘情况：本工具的主循环就是
「打开 Collection → 用户发现问题 → 重新策展 → 重新发布」，而此时标签页仍开着。Vite 内容哈希 chunk
在重新发布后会 404，`data/index.json` 可能换形状，`local-sources` 路径可能移动。替代方案只有两个，
都更差：整个浏览会话持有 publication lock（会挡住下一次策展），或接受撕裂读。

Launcher：

1. 校验 run-bound `open_collection` action；
2. 获取 publication shared lock，**并在整个复制过程中持有**——纯复制消除的是 hardlink/errno 分支，
   不是跨文件一致性问题；
3. 建立私有 `0700` 的 `.work/serve-snapshots/<sessionId>/`；
4. **纯复制**目标 route 的完整闭包（dist 6.3M、local-sources 1.8M，目标闭包是其子集，
   复制成本在 SSD 上是几十毫秒）；不使用 hardlink，因此没有 `EXDEV`/`EPERM`/`ENOTSUP`/`EOPNOTSUPP`
   回退矩阵；
5. manifest 对**复制后**的字节计算 SHA；投影文件同时记录 `sourceSha256`；
6. fsync manifest 后释放锁；
7. 在 `127.0.0.1:0` 只服务快照并验证四个 open view；
8. 输出一行 canonical `ready` JSON 并持续服务；
9. 关闭时删除自己的 session，启动时清理已验证的孤儿。

`files[]` 每一项都带 `sourceSha256`：纯复制项两者相等（顺带成为一次复制完整性断言），
`sha256 !== sourceSha256` 恰好是「此文件经过投影变换」的唯一信号。

孤儿清理的最小安全集（不得削减）：只处理 `.work/serve-snapshots/` 的**直接子目录**、`lstat` 拒绝
symlink、realpath containment、不删除仍在服务的 session。marker 收敛到 `sessionId` / `pid` /
`createdAt` 三个字段。若实现者选择去掉 marker，则必须同时**取消自动删除**，改为显式维护命令——
自动删除需要存活证据，没有证据就不要自动化。

### Golden fixture rules

fixture 必须在**任何检索代码写下之前**冻结并提交，否则阈值会被拟合到 fixture 上，测出来的召回是假的。

- 正向语义关系（措辞相近）；
- 措辞不同的正向关系（负控核心）；
- 容易误匹配的 hard negatives；
- 每条样本记录人类选择理由与两侧证据 ref；
- **修改 fixture 必须显式版本升级并经过 review，不得为了让测试通过随手调整。**
  这条规则写进 fixture 文件自身的 `policy` 字段与 Task 6 的校验器，不是只写在 acceptance 文档里。

---

## Baseline and worktree safety

当前工作区含有无关或失败 run 的改动。Tasks 1–11 必须在从已提交基线创建的独立 worktree 中进行。
不要 reset、stage 或覆盖：

```text
curation/books/advantage/chapter-digests.lock.json
packages/compiler/src/skill/build-skill.ts
parser/books_to_kg/epub/container.py
.agents/skills/negotiation-collection/
.tmp/
curation/books/negotiation/
curation/collections/negotiation-collection--f3dc36/
docs/plans/2026-08-13-p1-c3-trustworthy-orchestration-and-connection-discovery.md
```

最后一项是本计划的前身，保留作为两个后续计划（book identity、scale recovery）的素材来源，
不要删除。

运行基线：

```fish
npm test
env UV_CACHE_DIR=/private/tmp/bkg-p1c3-baseline-uv-cache uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e:published --workspace @bkg/web
git diff --check
```

Expected: PASS。在已提交基线上失败则记录并停止。

---

## Phase A — Confirmation boundary and Skill destination

### Task 1: Lock product decisions and the two-activation-commit boundary

**Files:**

- Modify: `docs/product/product-spec.md`（追加 Decision 120–128，并**就地修改 Decision 96**）
- Modify: `docs/agent/curation-workflow.md`
- Create: `docs/acceptance/2026-08-17-p1-c3.md`
- Create: `packages/compiler/src/p1c3-product-contract.test.ts`

**先做这件事**：`docs/product/product-spec.md:5618` 的 Decision 96 逐字写着
「工作流状态为 `awaiting_recuration_confirmation`」。只追加新 Decision 会让正式规格同时要求保留和
删除同一个状态。必须在 Decision 96 正文就地加上取代标记，指向 122a：

```markdown
96. ~~语义合同漂移产生 `recuration-required`，工作流状态为 `awaiting_recuration_confirmation`~~；
    **（状态部分已由 Decision 122a 取代：漂移原因与范围并入唯一的 generation presentation，
    不再有第二次确认。）** `curationTransferManifest` 先绑定确认范围、`upstreamOutputCeilings`
    和传输披露，再进入可恢复的 Agent stages。
```

- [ ] **Step 1: Write the failing contract test**

Create `packages/compiler/src/p1c3-product-contract.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const workspaceRoot = join(import.meta.dirname, "..", "..", "..");
const spec = readFileSync(join(workspaceRoot, "docs/product/product-spec.md"), "utf8");
const workflow = readFileSync(join(workspaceRoot, "docs/agent/curation-workflow.md"), "utf8");
const combined = spec + workflow;

describe("P1-C3 product contract", () => {
  it("declares every stable machine term", () => {
    for (const term of [
      "present_generation_confirmation",
      "awaiting_generation_review",
      "presentationHash",
      "presentationRevision",
      "skillDestinationChoices",
      "recurationContext",
      "derived-theme-documents.json",
      "connection-candidates.json",
      "connection-disposition-receipt.json",
      "EXHAUSTIVE_THEME_PAIR_LIMIT",
      "exhaustive",
      "retrieval",
      "collectionBookKeys",
      "scoped_theme_ref",
      "proposedConnection",
      "recuration_required",
      "connection_theme_pair_budget_exceeded",
      "serve-snapshots",
      "local-sources",
      "sourceSha256",
      "workflow_order_only",
      "development contract cutover",
    ]) expect(combined, `缺少机器术语：${term}`).toContain(term);
  });

  it("does not smuggle in the deferred scale or identity contracts", () => {
    for (const term of [
      "book-pair-selection-request.json",
      "connection-partition-manifest.json",
      "connection-progress.json",
      "connection-transfer-ledger.json",
      "isolated_rebuild",
    ]) expect(combined, `本计划不得声明已推迟的术语：${term}`).not.toContain(term);
  });

  it("retires the old recuration confirmation instead of requiring it twice", () => {
    // Decision 96 mandated `awaiting_recuration_confirmation`. Appending Decision 122a without
    // editing 96 would leave the formal spec demanding both the state and its removal.
    const decision96 = /^96\..*?(?=^97\.)/ms.exec(spec)?.[0] ?? "";
    expect(decision96, "Decision 96 必须就地标记被取代").toMatch(/122a|已由 Decision 122a 取代/);
    // The only surviving mentions must be retirement notices, never a live requirement.
    for (const match of spec.matchAll(/^.*awaiting_recuration_confirmation.*$/gm)) {
      expect(match[0], `Decision 中仍把旧状态当作有效状态：${match[0]}`).toMatch(/取代|~~|已删除/);
    }
  });

  it("declares all five cutovers, not a smaller number", () => {
    const decision122 = /^122\..*?(?=^122a\.)/ms.exec(spec)?.[0] ?? "";
    expect(decision122).toContain("五项");
    for (const term of [
      "requireConnectionDisposition",
      "collectionBookKeys",
      "profileContractVersion",
    ]) expect(decision122, `Decision 122 漏报切换项：${term}`).toContain(term);
    expect(decision122, "不得再声称只有两次切换").not.toMatch(/两次破坏性/);
  });
});
```

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/p1c3-product-contract.test.ts
```

Expected: FAIL；至少产品术语、旧状态退役或五项 cutover 声明中的一项尚未满足。

- [ ] **Step 3: Add Product Decisions 120–128**

在 `docs/product/product-spec.md` 现有 Decision 119 之后追加：

```markdown
120. P1-C3 复用已有的 `GenerationConfirmationShown` / `shownHash` 绑定，只补三处缺失：Compiler 持久化
     presentation、presentation 携带 `candidateBooks` 与 `skillDestinationChoices`、新增
     `awaiting_generation_review` / `present_generation_confirmation` 使「尚未展示」可被机器识别。
     保证等级明确记为 `workflow_order_only`：Compiler 证明绑定的 presentation 先于 decision，
     但不声称能识别宿主的下一条用户消息。项目 Skill 展示后必须结束当前 turn。
121. Presentation 展示 `candidateBooks`（章节/段落计数、traceability、Parser 指纹）、Collection 与
     Skill identity、选中的 `skillOutputPath` 以及全部合法 `skillDestinationChoices`、profile、
     purpose/depth、执行与传输披露、expected outputs。初始文件夹请求不是批准。
122. 项目仍处开发期，本计划包含五项破坏性合同切换，分两个原子 activation commit 完成，且**必须全部
     如实声明**：(a) workflow-run v4→v5，新增 `awaiting_generation_review` /
     `present_generation_confirmation` 并删除 `awaiting_recuration_confirmation` /
     `confirm_recuration`；(b) `pairAssessmentSchema` v1→`connectionDispositionReceiptSchema` v2；
     (c) `curationProfileContractSchema` 的 `requirePairAssessment`→`requireConnectionDisposition`，
     `profileContractVersion` 升至 `2.0.0`；(d) `curationTransferManifestSchema` v1→v2，新增
     `collectionBookKeys` 与 theme-document / candidate / disposition 三类 artifact kind；
     (e) `connections` 与 `qualityReview` contract 版本升至 `2.0.0`。旧 private runs、生成 Skill 与
     descriptor 不迁移，不引入 legacy/new writable union。少报其中任何一项——尤其是 transfer
     manifest——会让 remote confirmation 持续低报实际读取的 Book Map 范围。
122a. **Decision 96 就此被取代。** 语义合同漂移仍产生 `recuration-required`，但工作流状态**不再是**
     `awaiting_recuration_confirmation`：漂移的原因与范围以 `recurationContext` 并入唯一的
     generation presentation，由 `shownHash` 保护，用户只确认一次。`curationTransferManifest` 仍先
     绑定确认范围、`upstreamOutputCeilings` 与传输披露，再进入可恢复的 Agent stages——Decision 96
     的这一半保持有效，只有状态名与「第二次确认」被删除。不存在独立的 `recurationDecision`：
     唯一的 `generationDecision` 就是对该 `recurationContext` 的批准，保留第二个决定对象会重新引入
     两个决定来源。
123. 跨书发现复用现有 Book Map。Compiler 为每个主题确定性派生**恰好一份**全局文档；关系候选只携带
     scoped ref，不在书对之间重复携带主题文档。不新增持久语义画像。
124. 书对闭包永远基于候选 `collection.yaml.bookKeys`，而不是 `affectedBookKeys`。后者只是 Book Map
     的可写子集。局部更新不得因为只影响一本书而判定该 Collection 不能有跨书关系。
125. 候选生成有两种模式，共用同一份 disposition Schema、receipt 与闭包验证器：跨书主题对数量不超过
     `EXHAUSTIVE_THEME_PAIR_LIMIT` 且编码后未超过现有 stage budget 时全量枚举；超过时改用倒排检索加
     Agent supplement。阈值是算法切换点，不是书籍数量上限。超过现有
     `MAX_CURATION_STAGE_INPUT_BYTES` / `MAX_CURATION_TOTAL_INPUT_BYTES` 时以
     `connection_theme_pair_budget_exceeded` 诚实阻断，不静默截断。
126. Book Map 质量先由 Compiler 产生主题分布、重复簇与泛化摘要风险事实；Agent 只复核异常内容。
     重复阈值在本阶段只触发 review，不直接成为发布硬门禁。
127. Agent 不生成 connection hash。每个候选 disposition 携带一份通过既有严格 `connectionSchema` 的完整
     `proposedConnection`；Compiler 要求最终 YAML 与 accepted proposed/prior payload 精确相等，
     再重算 hash 并验证闭包。零条 accepted relation 在覆盖完整时是合法结果。
128. Published launcher 在 publication shared lock 内**全程持锁**纯复制目标 Collection 闭包，建立
     不可变 session snapshot；manifest 对复制后的字节计算 SHA，投影文件额外记录 `sourceSha256`。
     释放锁后再服务；四种 open view 所需 data、必要 assets 和至少一个绑定当前 run/hash 的 source URL
     全部 HTTP-ready 后才返回绝对 URL。自动孤儿清理必须具备存活证据，否则改为显式维护命令。
```

- [ ] **Step 4: Document the operator state flow**

在 `docs/agent/curation-workflow.md` 中记录结构化分支（只写 fish 命令与结构化字段）：

```text
awaiting_generation_review / present_generation_confirmation
  -> awaiting_confirmation / confirm_generation
      -> awaiting_generation_review / present_generation_confirmation  (revision requested)
          -> awaiting_confirmation / confirm_generation                (revised presentation shown)
      -> awaiting_curation | ready_to_publish         (later-turn approval)
      -> cancelled
```

并写明：v4 的 active run JSON 在切换后不受支持，不得手工改写成新形状。

- [ ] **Step 5: Create the acceptance skeleton**

创建 `docs/acceptance/2026-08-17-p1-c3.md`，为以下条目建立未勾选小节：presentation 持久化与
destination 展示、confirmation 保证等级、Book Map 风险复核、每主题一份派生文档、`collectionBookKeys`
闭包修复、双模式候选生成、逐候选 disposition、`proposedConnection` 精确相等、黄金 fixture 冻结、
snapshot 一致性、fresh-Agent receipt、published E2E、完整回归。

- [ ] **Step 6: Run and commit**

```fish
npx vitest run packages/compiler/src/p1c3-product-contract.test.ts
git add docs/product/product-spec.md docs/agent/curation-workflow.md docs/acceptance/2026-08-17-p1-c3.md packages/compiler/src/p1c3-product-contract.test.ts
git commit -m "docs: define confirmation boundary and connection closure contract"
```

Expected: PASS。

---

### Task 2: Discover safe Skill destinations without activation

**Files:**

- Create: `packages/compiler/src/workflow/skill-destinations.ts`
- Create: `packages/compiler/src/workflow/skill-destinations.test.ts`

- [ ] **Step 1: Write the failing destination test**

创建 `packages/compiler/src/workflow/skill-destinations.test.ts`：

```ts
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { discoverSkillDestinations } from "./skill-destinations.js";

const roots: string[] = [];
async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "bkg-skill-dest-"));
  roots.push(root);
  return root;
}
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe("discoverSkillDestinations", () => {
  it("returns every safe approved root, existing and creatable alike", async () => {
    const root = await workspace();
    await mkdir(join(root, ".agents/skills"), { recursive: true });
    const choices = await discoverSkillDestinations(root, "negotiation-collection");
    // All four APPROVED_SKILL_ROOTS are safe here: .agents/skills exists, the other three are creatable.
    expect(choices).toHaveLength(4);
    expect(choices.map((choice) => choice.skillOutputPath)).toContain(".agents/skills/negotiation-collection");
    expect(choices.some((choice) => choice.rootState === "existing")).toBe(true);
    expect(choices.some((choice) => choice.rootState === "creatable")).toBe(true);
  });

  it("marks exactly one choice recommended and prefers an existing root", async () => {
    const root = await workspace();
    await mkdir(join(root, ".claude/skills"), { recursive: true });
    const choices = await discoverSkillDestinations(root, "negotiation-collection");
    const recommended = choices.filter((choice) => choice.recommended);
    expect(recommended).toHaveLength(1);
    expect(recommended[0]!.skillOutputPath).toBe(".claude/skills/negotiation-collection");
  });

  it("returns choices in canonical sorted order", async () => {
    const root = await workspace();
    const choices = await discoverSkillDestinations(root, "negotiation-collection");
    expect(choices).toEqual([...choices].sort((left, right) => left.skillOutputPath < right.skillOutputPath ? -1 : 1));
  });

  it("drops a symlinked root but keeps the remaining safe ones", async () => {
    const root = await workspace();
    await mkdir(join(root, "elsewhere"), { recursive: true });
    await mkdir(join(root, ".agents"), { recursive: true });
    await symlink(join(root, "elsewhere"), join(root, ".agents/skills"), "dir");
    const choices = await discoverSkillDestinations(root, "negotiation-collection");
    expect(choices.map((choice) => choice.root)).not.toContain(".agents/skills");
    expect(choices).toHaveLength(3);
  });

  it("throws only when every approved root is unsafe", async () => {
    const root = await workspace();
    // Block all four roots by placing a regular file where each root's first segment must be a dir.
    for (const segment of [".agents", ".claude", ".github", ".copilot"]) {
      await writeFile(join(root, segment), "not a directory", "utf8");
    }
    await expect(discoverSkillDestinations(root, "negotiation-collection")).rejects.toThrow(/没有安全的 Skill 落点/);
  });
});
```

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/workflow/skill-destinations.test.ts
```

Expected: FAIL with "Cannot find module './skill-destinations.js'"。

- [ ] **Step 3: Implement destination discovery**

创建 `packages/compiler/src/workflow/skill-destinations.ts`。复用既有
`APPROVED_SKILL_ROOTS`，不要另立一份根目录白名单：

```ts
import { lstat } from "node:fs/promises";
import { join, sep } from "node:path";
import { APPROVED_SKILL_ROOTS } from "../skill/manifest.js";

export type SkillDestinationChoice = {
  readonly root: string;
  readonly skillOutputPath: string;
  readonly rootState: "existing" | "creatable";
  readonly recommended: boolean;
};

export class SkillDestinationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SkillDestinationError";
  }
}

/** Rejects a symlinked ancestor at any depth; returns false only for a genuinely absent path. */
async function inspectRoot(workspaceRoot: string, root: string): Promise<"existing" | "creatable"> {
  const segments = root.split("/");
  let current = workspaceRoot;
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment);
    let stats;
    try {
      stats = await lstat(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return "creatable";
      throw error;
    }
    if (stats.isSymbolicLink()) throw new SkillDestinationError(`Skill 根目录祖先是 symlink，拒绝使用：${root}`);
    if (!stats.isDirectory()) {
      if (index === segments.length - 1) throw new SkillDestinationError(`Skill 根目录不是目录：${root}`);
      throw new SkillDestinationError(`Skill 根目录祖先不是目录：${root}`);
    }
  }
  return "existing";
}

export async function discoverSkillDestinations(
  workspaceRoot: string,
  skillName: string,
): Promise<readonly SkillDestinationChoice[]> {
  if (workspaceRoot.length === 0 || !workspaceRoot.startsWith(sep)) {
    throw new SkillDestinationError("workspaceRoot 必须是绝对路径");
  }
  const collected: SkillDestinationChoice[] = [];
  const failures: string[] = [];
  for (const root of APPROVED_SKILL_ROOTS) {
    let rootState: "existing" | "creatable";
    try {
      rootState = await inspectRoot(workspaceRoot, root);
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
      continue;
    }
    collected.push({ root, skillOutputPath: `${root}/${skillName}`, rootState, recommended: false });
  }
  if (collected.length === 0) {
    throw new SkillDestinationError(`没有安全的 Skill 落点：${failures.join("；")}`);
  }
  // Return every safe option. The user cannot choose a destination that was never displayed, so
  // trimming the list here would reintroduce the very failure this task exists to fix. Exactly one
  // entry is marked recommended: the first existing approved root, else the first creatable one.
  const existing = collected.filter((choice) => choice.rootState === "existing");
  const recommendedPath = (existing[0] ?? collected[0])!.skillOutputPath;
  const withRecommendation = collected.map((choice) => ({
    ...choice,
    recommended: choice.skillOutputPath === recommendedPath,
  }));
  return withRecommendation.sort((left, right) => left.skillOutputPath < right.skillOutputPath ? -1 : 1);
}
```

- [ ] **Step 4: Run tests to verify they pass**

```fish
npx vitest run packages/compiler/src/workflow/skill-destinations.test.ts
npm run typecheck
```

Expected: PASS。

- [ ] **Step 5: Verify the additive commit changes no active behavior**

```fish
npx vitest run packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/workflow/guide-recuration.test.ts
```

Expected: PASS，与基线行为一致。本任务不接线到任何 coordinator。

- [ ] **Step 6: Commit**

```fish
git add packages/compiler/src/workflow/skill-destinations.ts packages/compiler/src/workflow/skill-destinations.test.ts
git commit -m "feat(workflow): discover safe Skill destinations"
```

Expected: PASS。

---

### Task 3: Persist the presentation and activate the review state atomically

这是本计划的第一次破坏性切换。presentation Schema 扩展、Compiler 持久化、workflow v5 状态与所有
writer/fixture 更新必须在**同一个 commit** 内完成，中间状态不可运行。

**Files:**

- Modify: `packages/compiler/src/workflow/generation-confirmation-shown.ts`
- Test: `packages/compiler/src/workflow/generation-confirmation-shown.test.ts`
- Create: `packages/compiler/src/workflow/presentation-store.ts`
- Create: `packages/compiler/src/workflow/presentation-store.test.ts`
- Modify: `packages/compiler/src/workflow/generation-request-cli.ts`
- Test: `packages/compiler/src/workflow/generation-request-cli.test.ts`
- Modify: `packages/compiler/src/workflow/generation-decision-writer.ts`
- Test: `packages/compiler/src/workflow/generation-decision-writer.test.ts`
- Modify: `packages/schema/src/generation-request.ts`
- Test: `packages/schema/src/generation-request.test.ts`
- Modify: `packages/schema/src/workflow-run.ts`
- Test: `packages/schema/src/workflow-run.test.ts`
- Modify: `packages/compiler/src/workflow/build-coordinator.ts`
- Test: `packages/compiler/src/workflow/build-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/update-coordinator.ts`
- Test: `packages/compiler/src/workflow/update-coordinator.test.ts`
- Modify: `packages/compiler/src/workflow/guide-recuration.ts`
- Test: `packages/compiler/src/workflow/guide-recuration.test.ts`
- Modify: `packages/compiler/src/workflow/run-store.ts`
- Test: `packages/compiler/src/workflow/run-store.test.ts`
- Modify: `packages/compiler/src/workflow/gate-4-fixtures.ts`
- Test: `packages/compiler/src/workflow/gate-4.test.ts`
- Modify: `packages/compiler/src/workflow/recuration.ts`
- Test: `packages/compiler/src/workflow/recuration.test.ts`
- Modify: `packages/compiler/src/compile/cli.ts`
- Test: `packages/compiler/src/compile/cli.test.ts`
- Modify: `.agents/skills/curate-book-collection/SKILL.md`
- Test: `packages/compiler/src/agent-curation/skill-content-contract.test.ts`

这些文件同样构造或断言 v4 的 run 形状/状态，必须在**同一个 commit** 内更新。之前遗漏它们会导致
`npm test` 要求修改这些文件，但它们不会进入 commit：

- Test: `packages/compiler/src/workflow/handoff.test.ts`
- Test: `packages/compiler/src/workflow/curation-handoff.test.ts`
- Test: `packages/compiler/src/workflow/finalize-run.test.ts`
- Test: `packages/compiler/src/workflow/publication-receipt.test.ts`
- Test: `packages/compiler/src/publication/publication-lock.test.ts`
- Test: `packages/compiler/src/publication/transaction.test.ts`
- Test: `packages/compiler/src/actions/open-collection.test.ts`
- Test: `packages/compiler/src/agent-curation/security.test.ts`
- Test: `packages/compiler/src/agent-curation/generic-flow.e2e.test.ts`
- Test: `packages/compiler/src/agent-curation/test-support.ts`

**实施前先跑一次全仓扫描确认这份清单是否完整**，不要依赖本计划的枚举：

```fish
rg -l "awaiting_recuration_confirmation|confirm_recuration|schemaVersion: 4|WORKFLOW_RUN_SCHEMA_VERSION" packages/
```

扫描结果中的每一个文件都必须出现在本任务的 `git add` 里。

- [ ] **Step 1: Write the failing presentation-store tests**

创建 `packages/compiler/src/workflow/presentation-store.test.ts`：

```ts
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { presentationRelativePath, readPresentation, writePresentation } from "./presentation-store.js";
import { buildLocalConfirmationShown, parseAndVerifyGenerationConfirmationShown } from "./generation-confirmation-shown.js";

// runIdSchema is /^run_[0-9a-f]{32}$/ — an invalid id here would make every fixture a false positive.
const RUN_ID = "run_344f47bd64aa5ad6e7a70e070f437a2f";

const baseEffectiveConfig = {
  bookKeys: ["advantage"],
  collectionName: "谈判合集",
  skillName: "negotiation-collection",
  skillOutputPath: ".agents/skills/x",
  purpose: "reference" as const,
  depth: "study" as const,
  curationProfile: "deep" as const,
};

const roots: string[] = [];

/** The run directory must pre-exist: presentation store is not allowed to create it. */
async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "bkg-presentation-"));
  roots.push(root);
  await mkdir(join(root, `.work/collections/${RUN_ID}`), { recursive: true, mode: 0o700 });
  return root;
}
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

function presentation(revision: number, overrides: Record<string, unknown> = {}) {
  return buildLocalConfirmationShown({
    runId: RUN_ID,
    requestHash: `sha256:${"a".repeat(64)}`,
    revision,
    // candidateBooks is min(1); an empty array is not a legal presentation.
    candidateBooks: [{
      bookKey: "advantage", title: "优势谈判", chapterCount: 68, paragraphCount: 2400,
      sourceGranularity: "paragraph", traceabilityStatus: "complete", parserFingerprint: "parser-1",
    }],
    skillDestinationChoices: [
      { root: ".agents/skills", skillOutputPath: ".agents/skills/x", rootState: "existing", recommended: true },
    ],
    recurationContext: null,
    effectiveConfig: { ...baseEffectiveConfig, skillOutputPath: ".agents/skills/x" },
    chapterTransferManifest: null,
    ...overrides,
  });
}

describe("presentation store", () => {
  it("writes revision 0000 and returns the shown object's own hash", async () => {
    const root = await workspace();
    const value = presentation(0);
    const written = await writePresentation(root, RUN_ID, value);
    expect(written.relativePath).toBe(`.work/collections/${RUN_ID}/confirmations/generation-presentation-0000.json`);
    // The persisted file is byte-for-byte a GenerationConfirmationShown — no second hash field.
    const raw = JSON.parse(await readFile(join(root, written.relativePath), "utf8"));
    expect(raw.presentationHash).toBeUndefined();
    expect(written.shownHash).toBe(value.shownHash);
    expect(() => parseAndVerifyGenerationConfirmationShown(raw)).not.toThrow();
  });

  it("is idempotent for identical bytes at the same revision", async () => {
    // Recovery case: the file landed but the process died before the run CAS advanced.
    const root = await workspace();
    const value = presentation(0);
    const first = await writePresentation(root, RUN_ID, value);
    const second = await writePresentation(root, RUN_ID, value);
    expect(second.shownHash).toBe(first.shownHash);
  });

  it("refuses to overwrite the same revision with different bytes", async () => {
    const root = await workspace();
    await writePresentation(root, RUN_ID, presentation(0));
    const conflicting = presentation(0, { effectiveConfig: { ...baseEffectiveConfig, collectionName: "改名了" } });
    await expect(writePresentation(root, RUN_ID, conflicting)).rejects.toThrow(/已存在且内容不同/);
  });

  it("reads exactly the requested revision, never the newest one", async () => {
    const root = await workspace();
    const first = await writePresentation(root, RUN_ID, presentation(0));
    await writePresentation(root, RUN_ID, presentation(1));
    // approve is bound to the revision the run state recorded, so revision 0 must still resolve.
    const read = await readPresentation(root, RUN_ID, 0);
    expect(read.shownHash).toBe(first.shownHash);
  });

  it("rejects a post-write edit through the recomputed shownHash", async () => {
    const root = await workspace();
    const written = await writePresentation(root, RUN_ID, presentation(0));
    const path = join(root, written.relativePath);
    const parsed = JSON.parse(await readFile(path, "utf8"));
    await writeFile(path, JSON.stringify({ ...parsed, requestHash: `sha256:${"b".repeat(64)}` }), "utf8");
    await expect(readPresentation(root, RUN_ID, 0)).rejects.toThrow(/shownHash/);
  });

  it("rejects an invalid runId instead of deriving a path from it", async () => {
    const root = await workspace();
    await expect(readPresentation(root, "run_abc", 0)).rejects.toThrow(/runId/);
    expect(() => presentationRelativePath("../escape", 0)).toThrow(/runId/);
  });

  it("rejects a symlinked confirmations directory", async () => {
    const root = await workspace();
    await mkdir(join(root, "elsewhere"), { recursive: true });
    await symlink(join(root, "elsewhere"), join(root, `.work/collections/${RUN_ID}/confirmations`), "dir");
    await expect(writePresentation(root, RUN_ID, presentation(0))).rejects.toThrow(/symlink/);
  });

  it("rejects a symlinked ancestor at any depth, not just the leaf", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-presentation-"));
    roots.push(root);
    await mkdir(join(root, "elsewhere/collections", RUN_ID), { recursive: true });
    await mkdir(join(root, ".work"), { recursive: true });
    // A symlinked run directory previously passed, because realpath() resolved it before comparing.
    await symlink(join(root, "elsewhere/collections"), join(root, ".work/collections"), "dir");
    await expect(writePresentation(root, RUN_ID, presentation(0))).rejects.toThrow(/symlink/);
  });

  it("never creates the run directory itself", async () => {
    const root = await mkdtemp(join(tmpdir(), "bkg-presentation-"));
    roots.push(root);
    await expect(writePresentation(root, RUN_ID, presentation(0))).rejects.toThrow(/run 目录不存在/);
  });

  it("refuses to follow a pre-planted symlink at the presentation path", async () => {
    const root = await workspace();
    const target = join(root, "planted.json");
    await writeFile(target, "{}", "utf8");
    await mkdir(join(root, `.work/collections/${RUN_ID}/confirmations`), { recursive: true, mode: 0o700 });
    await symlink(target, join(root, presentationRelativePath(RUN_ID, 0)));
    // open("wx") returns EEXIST for a symlink; the idempotency read must not follow it.
    await expect(writePresentation(root, RUN_ID, presentation(0))).rejects.toThrow(/symlink/);
    await expect(readPresentation(root, RUN_ID, 0)).rejects.toThrow(/symlink/);
  });

  it("derives a stable relative path", () => {
    expect(presentationRelativePath(RUN_ID, 12)).toBe(
      `.work/collections/${RUN_ID}/confirmations/generation-presentation-0012.json`,
    );
  });
});
```

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/workflow/presentation-store.test.ts
```

Expected: FAIL with "Cannot find module './presentation-store.js'"。

- [ ] **Step 3: Extend the presentation schema**

在 `packages/compiler/src/workflow/generation-confirmation-shown.ts` 的 `baseShape` 中加入四个字段
（`revision`、`candidateBooks`、`skillDestinationChoices`、`recurationContext`）。
不要新建一个平行的 presentation 模块——已有的 `shownHash` 计算会自动覆盖新字段：

```ts
import { candidateBookSummarySchema, runIdSchema } from "@bkg/schema";

export const skillDestinationChoiceSchema = z
  .object({
    root: z.string().min(1),
    skillOutputPath: z.string().min(1),
    rootState: z.enum(["existing", "creatable"]),
    recommended: z.boolean(),
  })
  .strict();

const baseShape = {
  schemaVersion: z.literal(1),
  runId: runIdSchema,
  requestHash: sha256Schema,
  /** Monotonic per run; a revision request writes the next value and must be shown again. */
  revision: z.number().int().nonnegative(),
  /** The exact book facts the user is asked to approve, copied from the verified request. */
  candidateBooks: z.array(candidateBookSummarySchema).min(1),
  /** Every legal destination, so the selected path is a visible choice rather than a silent default. */
  skillDestinationChoices: z.array(skillDestinationChoiceSchema).min(1),
  /**
   * Why recuration is needed and what it touches, migrated from the deleted
   * `awaiting_recuration_confirmation` state. `null` for a plain build. Being inside `baseShape`
   * means `shownHash` covers it, so the displayed reason cannot be edited after display.
   */
  recurationContext: recurationContextSchema.nullable(),
  effectiveConfig: generationConfirmationDefaultsSchema,
};
```

在 `generationConfirmationShownSchema` 的 `superRefine` 中加入两条跨字段约束，且必须放在现有
`if (value.executionMode !== "remote") return` **之前**；否则 local presentation 会提前返回而跳过
destination 校验：

```ts
    if (!value.skillDestinationChoices.some((choice) => choice.skillOutputPath === value.effectiveConfig.skillOutputPath)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "effectiveConfig.skillOutputPath 必须是 skillDestinationChoices 之一",
        path: ["effectiveConfig", "skillOutputPath"],
      });
    }
    if (value.skillDestinationChoices.filter((choice) => choice.recommended).length !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "skillDestinationChoices 必须恰好有一个 recommended",
        path: ["skillDestinationChoices"],
      });
    }
```

注意这两条检查必须放在 union 的 `superRefine` 里（而不是各分支内），使 local 与 remote 都生效。
`buildLocalConfirmationShown()` / `buildRemoteConfirmationShown()` 的入参对象同步增加
`revision`、`candidateBooks`、`skillDestinationChoices`、`recurationContext` 四个必填字段并原样写入
`withoutHash`。

`generationRequestInputSchema` 与 `generationRequestSchema` 同步增加必填
`recurationContext: recurationContextSchema.nullable()`,并从 `packages/schema/src/index.ts` 导出
`recurationContextSchema`。presentation **复制**请求里的这个字段，不重新发现它——与
`candidateBooks` 同样的规则。

- [ ] **Step 4: Implement the presentation store**

创建 `packages/compiler/src/workflow/presentation-store.ts`：

```ts
import { lstat, mkdir, open, readFile } from "node:fs/promises";
import { join } from "node:path";
import { runIdSchema } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
// Extracted from run-store.ts in this same task so the ancestor walk has exactly one implementation.
import { assertNoSymlinkAncestors, runDirectoryRelativePath } from "./run-store.js";
import {
  assertShownHashValid,
  parseAndVerifyGenerationConfirmationShown,
  type GenerationConfirmationShown,
} from "./generation-confirmation-shown.js";

/** A presentation is a small canonical JSON object; anything larger is not one. */
const MAX_PRESENTATION_BYTES = 1_048_576;

export class PresentationStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PresentationStoreError";
  }
}

export function presentationRelativePath(runId: string, revision: number): string {
  // A path is never derived from an unvalidated runId — that is how "../escape" becomes a write.
  runIdSchema.parse(runId);
  if (!Number.isInteger(revision) || revision < 0 || revision > 9999) {
    throw new PresentationStoreError(`presentation revision 越界：${revision}`);
  }
  const padded = String(revision).padStart(4, "0");
  return `.work/collections/${runId}/confirmations/generation-presentation-${padded}.json`;
}

export type StoredPresentation = {
  readonly relativePath: string;
  readonly revision: number;
  /**
   * The presentation's own `shownHash`. There is deliberately no second hash: the persisted file is
   * byte-for-byte a `GenerationConfirmationShown`, whose strict Schema would reject an extra field
   * and whose `computeShownHash()` would fold that field into the hash it is meant to protect.
   * The workflow run records this value as its `presentationHash`.
   */
  readonly shownHash: string;
  readonly value: GenerationConfirmationShown;
};

/**
 * Walks EVERY ancestor segment and rejects a symlink at any depth. An earlier version realpath'd the
 * run directory and compared against it, which resolved a symlinked run directory instead of
 * rejecting it. `run-store.ts` already performs this walk for the run file; extract that loop into a
 * shared `assertNoSymlinkAncestors(workspaceRoot, relativePath)` helper and call it from both places
 * rather than maintaining two copies.
 */
async function assertSafeConfirmationsDirectory(workspaceRoot: string, runId: string): Promise<string> {
  const runRelative = runDirectoryRelativePath(runId);
  await assertNoSymlinkAncestors(workspaceRoot, runRelative);
  const runDirectory = join(workspaceRoot, runRelative);
  // The run directory must ALREADY exist. Creating it here would let a presentation write conjure a
  // run that no coordinator ever opened.
  const runStats = await lstat(runDirectory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") throw new PresentationStoreError(`run 目录不存在，presentation store 不负责创建：${runRelative}`);
    throw error;
  });
  if (!runStats.isDirectory()) throw new PresentationStoreError(`run 路径不是目录：${runRelative}`);

  const directory = join(runDirectory, "confirmations");
  try {
    const stats = await lstat(directory);
    if (stats.isSymbolicLink()) throw new PresentationStoreError(`confirmations 目录是 symlink，拒绝使用：${directory}`);
    if (!stats.isDirectory()) throw new PresentationStoreError(`confirmations 不是目录：${directory}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    // Only the missing leaf is created, never `recursive: true`.
    await mkdir(directory, { mode: 0o700 });
  }
  return directory;
}

/** Rejects a symlink or non-regular file at the exact target before any read or write. */
async function assertRegularFileOrAbsent(absolutePath: string): Promise<boolean> {
  try {
    const stats = await lstat(absolutePath);
    if (stats.isSymbolicLink()) throw new PresentationStoreError(`presentation 文件是 symlink，拒绝读写：${absolutePath}`);
    if (!stats.isFile()) throw new PresentationStoreError(`presentation 路径不是普通文件：${absolutePath}`);
    if (stats.size > MAX_PRESENTATION_BYTES) {
      throw new PresentationStoreError(`presentation 文件超过 ${MAX_PRESENTATION_BYTES} 字节：${stats.size}`);
    }
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/**
 * Compiler-owned. `wx` makes a revision write-once; an identical re-write of the same bytes is
 * idempotent so a crash between "file landed" and "run CAS advanced" can be recovered, while
 * different bytes at the same revision are a hard conflict.
 */
export async function writePresentation(
  workspaceRoot: string,
  runId: string,
  presentation: GenerationConfirmationShown,
): Promise<StoredPresentation> {
  assertShownHashValid(presentation);
  if (presentation.runId !== runId) throw new PresentationStoreError("presentation.runId 与目标 run 不一致");
  const relativePath = presentationRelativePath(runId, presentation.revision);
  const directory = await assertSafeConfirmationsDirectory(workspaceRoot, runId);
  const absolutePath = join(workspaceRoot, relativePath);
  const payload = canonicalJsonFile(presentation);
  let handle;
  try {
    handle = await open(absolutePath, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    // `wx` also returns EEXIST for a pre-planted symlink, and a bare readFile would follow it.
    await assertRegularFileOrAbsent(absolutePath);
    const existing = await readFile(absolutePath, "utf8");
    if (existing !== payload) {
      throw new PresentationStoreError(`presentation revision 已存在且内容不同，不得覆盖：${relativePath}`);
    }
    return { relativePath, revision: presentation.revision, shownHash: presentation.shownHash, value: presentation };
  }
  try {
    await handle.writeFile(payload, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  const parent = await open(directory, "r");
  try {
    await parent.sync();
  } finally {
    await parent.close();
  }
  return { relativePath, revision: presentation.revision, shownHash: presentation.shownHash, value: presentation };
}

/**
 * Reads exactly the revision the caller asks for. It never scans the directory for the newest file:
 * approve is bound to the revision and hash the run state recorded, so "pick the highest revision"
 * would let a freshly written revision silently satisfy an approval bound to an older one.
 */
export async function readPresentation(
  workspaceRoot: string,
  runId: string,
  revision: number,
): Promise<StoredPresentation> {
  const relativePath = presentationRelativePath(runId, revision);
  await assertSafeConfirmationsDirectory(workspaceRoot, runId);
  const absolutePath = join(workspaceRoot, relativePath);
  if (!(await assertRegularFileOrAbsent(absolutePath))) {
    throw new PresentationStoreError(`run ${runId} 的 presentation revision ${revision} 不存在`);
  }
  const raw = await readFile(absolutePath, "utf8");
  // parseAndVerify runs the strict Schema and recomputes shownHash, rejecting any post-write edit.
  const value = parseAndVerifyGenerationConfirmationShown(JSON.parse(raw));
  if (value.runId !== runId || value.revision !== revision) {
    throw new PresentationStoreError("presentation 的 runId/revision 与请求不一致");
  }
  return { relativePath, revision, shownHash: value.shownHash, value };
}
```

- [ ] **Step 5: Run the store tests**

```fish
npx vitest run packages/compiler/src/workflow/presentation-store.test.ts
```

Expected: PASS。

- [ ] **Step 6: Write the failing transition tests**

在 `packages/compiler/src/workflow/generation-request-cli.test.ts` 与
`packages/compiler/src/workflow/generation-decision-writer.test.ts` 中加入：

- 未展示 presentation 时调用 approve → 抛出 `presentation_not_shown`，且不写 decision 文件；
- approve 携带的 `presentationHash` 与当前 presentation 不符 → 抛出 `presentation_hash_mismatch`，
  不写 decision；
- `revise-confirmation` 写入 revision+1、把状态送回 `awaiting_generation_review`，
  且在新 presentation 被 `present-confirmation` 展示前 approve 仍然失败；
- `cancel` 不写 decision；
- 修改 Skill 名称返回 `restart_required_for_skill_name`；
- approve 之前重新运行 `discoverSkillDestinations()`；若选中路径已不安全，返回
  `confirmation_inputs_stale` 且不写 decision；
- semantic recuration 的 canonical request payload、文件内 hash 与 `recurationContext` hash 任一不一致
  都在 presentation 生成前失败；
- 对 path A 的冲突授权不能授权 path B；
- build / update / guide 三条入口都停在
  `{ status: "awaiting_generation_review", nextAction: "present_generation_confirmation" }`；
- 所有 v4 fixture/writer 在切换后不存在。

- [ ] **Step 7: Verify failure**

```fish
npx vitest run packages/compiler/src/workflow/generation-request-cli.test.ts packages/compiler/src/workflow/generation-decision-writer.test.ts
```

Expected: FAIL。

- [ ] **Step 8: Activate the v5 state and wire the store**

在同一个 commit 内完成：

1. `packages/schema/src/workflow-run.ts`：`WORKFLOW_RUN_SCHEMA_VERSION = 5`；新增

```ts
export const awaitingGenerationReviewStateSchema = waitingState(
  "awaiting_generation_review",
  "present_generation_confirmation",
  {
    /**
     * Same guarantee `awaiting_confirmation` already carries, extended one state earlier. Without it
     * the window between "entered review" and "presented" has no run-held hash, so the request file
     * could be swapped for another self-consistent one before the shown object is ever built.
     * `loadAndVerifyRunBoundGenerationRequest()` reads exactly this field.
     */
    generationRequestHash: sha256Schema,
    /** The revision `present-confirmation` must write next. Starts at 0; a revision request bumps it. */
    nextRevision: z.number().int().nonnegative(),
  },
);
```

   并把它加进 run 状态 union。`present-confirmation` 必须先确认「请求文件重算 hash ==
   `run.generationRequestHash`」才允许构造 shown 对象。

   `awaitingConfirmationStateSchema` **已经**携带 `generationRequestHash`
   （[workflow-run.ts:448](../../packages/schema/src/workflow-run.ts)，其注释描述的正是这个保护），
   原样保留；在它之上**新增**三个必填字段：

```ts
    /** Exactly the presentation this run may approve. Equal to that file's own `shownHash` — there
     *  is no second hash, because the persisted file is a strict `GenerationConfirmationShown`. */
    presentationHash: sha256Schema,
    presentationRevision: z.number().int().nonnegative(),
    presentationRelativePath: workspaceRelativePathSchema,
```

   同时从 v5 的 status/nextAction union 中**删除** `awaiting_recuration_confirmation` /
   `confirm_recuration`，并删除所有产生或批准它的 writer 与 CLI 分支。
   v4 输入直接拒绝，不加兼容分支或状态迁移。

   被删状态携带的语义信息必须**完整迁移**，否则 recuration 的原因与范围就无处展示。
   现有 `awaitingRecurationConfirmationStateSchema` 有六组字段，逐项处理如下：

```ts
/**
 * Everything the deleted `awaiting_recuration_confirmation` state carried, minus its decision.
 * Enters BOTH the generation request and the persisted presentation, so `shownHash` protects it and
 * the user sees why recuration is needed inside the one confirmation they answer.
 * `null` for a plain build.
 */
export const recurationContextSchema = z
  .object({
    reason: z.object({
      kind: z.literal("recuration-required"),
      causes: sortedUniqueArray(recurationCauseSchema, (cause) => cause, 1),
      affectedBookKeys: sortedUniqueArray(semanticKeySchema, (key) => key),
      affectedChapters: sortedUniqueArray(recurationAffectedChapterSchema, (group) => group.bookKey),
      affectedViewKeys: sortedUniqueArray(semanticKeySchema, (key) => key),
    }).strict(),
    targetDescriptorFingerprint: sha256Schema,
    previousDescriptorFingerprint: sha256Schema.nullable(),
    profileTransition: recurationProfileTransitionSchema,
    recurationRequestHash: sha256Schema,
  })
  .strict();
```

   `recurationDecision` 是唯一**不迁移**的字段：删除 `recurationDecisionSchema` 及其所有使用点。
   唯一的 `generationDecision` 就是对这份 `recurationContext` 的批准——保留第二个决定对象会把刚刚
   合并掉的「两个决定来源」重新引进来。

   `recurationRequestHash` 不能成为装饰字段。`update-coordinator.ts` 继续先构造现有 canonical
   `recuration-request.json` payload；进入 generation request 前，Compiler 从 `recurationContext` 的
   reason、两个 descriptor fingerprint 与 `profileTransition` 重建同一 payload并重算 hash，要求它、
   文件内 hash 与 `recurationContext.recurationRequestHash` 三者相等。增加测试：篡改任一 affected
   范围或 fingerprint、或把 request 文件与 context 成对替换成另一个自洽 payload，都不能绕过 run
   已绑定的 generation request hash。presentation 随后复制这份已验证 context，并由 `shownHash`
   再保护展示内容。

   `generationDecisionSchema` 增加两个字段，形成跨状态的持久审计链：

```ts
    /** The exact presentation this decision answers. Survives the run leaving awaiting_confirmation. */
    presentationHash: sha256Schema,
    presentationRevision: z.number().int().nonnegative(),
```

   没有这两个字段，run 一旦离开 `awaiting_confirmation`，「这份 decision 批准的是哪一份
   presentation」就只存在于已被覆盖的状态里，事后无法机器验证。

2. `generation-request-cli.ts`：CLI 面收敛为

```text
generation-request present-confirmation
generation-request revise-confirmation
generation-request approve-local
generation-request approve-remote
generation-request cancel
```

   `present-confirmation` 调用 `discoverSkillDestinations()`，构造扩展后的 shown 对象（revision 取自
   run 的 `nextRevision`），通过 `writePresentation()` 落盘，然后把 run CAS 推进到
   `awaiting_confirmation`，记录 `presentationHash = shown.shownHash`、`presentationRevision` 与
   `presentationRelativePath`。
   `approve-*` **不接受调用方提供的任何文件路径**：它只读 run 状态里记录的
   `presentationRevision`，调用 `readPresentation(root, runId, presentationRevision)`，
   并要求返回结果同时满足三个相等：`shownHash === run.presentationHash`、
   `shownHash === --presentation-hash` 参数、`relativePath === run.presentationRelativePath`。
   第三条防的是「revision 数字对得上但文件落在别处」。
   同时把 `run-store.ts` 里的祖先 `lstat` 遍历提取成导出的
   `assertNoSymlinkAncestors(workspaceRoot, relativePath)`，供 run 文件与 presentation 共用一份实现。
   绝不扫描 confirmations 目录取最高 revision——那会让一个新写入的 revision 悄悄满足一次绑定到旧
   revision 的批准。

3. `generation-decision-writer.ts`：`writeLocalDecision` / `writeRemoteDecision` 的入参从
   `shown: GenerationConfirmationShown` 改为 `presentation: StoredPresentation`，
   并在写 decision 前重新运行 `assertShownHashValid(presentation.value)`。删除
   `writeLocalDecisionFromShownFile` / `writeRemoteDecisionFromShownFile` 这两个接受任意路径的入口。

4. build / update / **semantic recuration** / guide-only 四条入口统一改为返回
   `{ status: "awaiting_generation_review", nextAction: "present_generation_confirmation" }`。
   `update-coordinator.ts` 中现有那段写入 `status: "awaiting_recuration_confirmation"` /
   `nextAction: "confirm_recuration"` 的代码删除；recuration 的 `causes`、`affectedBookKeys` 与
   transfer 披露改为并入同一份 generation presentation，用户只确认一次。

5. `build/update --resume` 在没有有效 decision 时返回结构化等待状态，绝不抛出「缺少 decision」
   这类会诱导 Agent 编造的错误。

6. 机械更新 Files 列表中每一个 v4 fixture 与 writer。

- [ ] **Step 9: Update the generic Skill in the same commit**

在 `.agents/skills/curate-book-collection/SKILL.md` 的 Entry branches 段落中，把现有那句
"ask the user to confirm the kebab-case Collection Skill name" 替换为：

```markdown
For a folder request, resolve the folder to an absolute path and invoke the documented high-level
`build` or `update` command. When the structured status is `awaiting_generation_review`, call
`present-confirmation`, show the user the exact `candidateBooks`, the selected `skillOutputPath`
and every other entry in `skillDestinationChoices`, then **end the current turn**. A folder request
is never approval. Call an approve action only while processing a later user message, and pass that
message's answer as the destination and configuration choice.
```

并在 `packages/compiler/src/agent-curation/skill-content-contract.test.ts` 中加入内容契约断言：
SKILL.md 必须包含 `skillDestinationChoices`、`end the current turn` 与
`A folder request is never approval`；初次展示与修订后展示两条分支都要断言。

- [ ] **Step 10: Run the full confirmation suite and commit**

```fish
rg -l "awaiting_recuration_confirmation|confirm_recuration|schemaVersion: 4|WORKFLOW_RUN_SCHEMA_VERSION" packages/
npm test
npm run typecheck
git add packages/schema/src/workflow-run.ts packages/schema/src/workflow-run.test.ts packages/schema/src/generation-request.ts packages/schema/src/generation-request.test.ts packages/compiler/src/workflow/generation-confirmation-shown.ts packages/compiler/src/workflow/generation-confirmation-shown.test.ts packages/compiler/src/workflow/presentation-store.ts packages/compiler/src/workflow/presentation-store.test.ts packages/compiler/src/workflow/generation-request-cli.ts packages/compiler/src/workflow/generation-request-cli.test.ts packages/compiler/src/workflow/generation-decision-writer.ts packages/compiler/src/workflow/generation-decision-writer.test.ts packages/compiler/src/workflow/build-coordinator.ts packages/compiler/src/workflow/build-coordinator.test.ts packages/compiler/src/workflow/update-coordinator.ts packages/compiler/src/workflow/update-coordinator.test.ts packages/compiler/src/workflow/guide-recuration.ts packages/compiler/src/workflow/guide-recuration.test.ts packages/compiler/src/workflow/recuration.ts packages/compiler/src/workflow/recuration.test.ts packages/compiler/src/workflow/run-store.ts packages/compiler/src/workflow/run-store.test.ts packages/compiler/src/workflow/gate-4-fixtures.ts packages/compiler/src/workflow/gate-4.test.ts packages/compiler/src/workflow/handoff.test.ts packages/compiler/src/workflow/curation-handoff.test.ts packages/compiler/src/workflow/finalize-run.test.ts packages/compiler/src/workflow/publication-receipt.test.ts packages/compiler/src/publication/publication-lock.test.ts packages/compiler/src/publication/transaction.test.ts packages/compiler/src/actions/open-collection.test.ts packages/compiler/src/agent-curation/security.test.ts packages/compiler/src/agent-curation/generic-flow.e2e.test.ts packages/compiler/src/agent-curation/test-support.ts packages/compiler/src/compile/cli.ts packages/compiler/src/compile/cli.test.ts .agents/skills/curate-book-collection/SKILL.md packages/compiler/src/agent-curation/skill-content-contract.test.ts
git status --short
git commit -m "feat(workflow): persist the generation presentation before any decision"
```

Expected: PASS。

---

## Phase B — Book Map quality and connection closure

### Task 4: Compute Book Map retrieval-quality facts

这是修复「三条关系」的**最高杠杆**一步。negotiation 的 Book Map 把 12 个节点全塞在 1 个主题里，
在任何检索方案下它都只能贡献 1 份文档，跨书主题对上限就是 15。不先修 Book Map，后面做什么都白搭。

**Files:**

- Create: `packages/schema/src/book-map-retrieval-quality.ts`
- Create: `packages/schema/src/book-map-retrieval-quality.test.ts`
- Modify: `packages/schema/src/index.ts`
- Create: `packages/compiler/src/agent-curation/book-map-retrieval-quality.ts`
- Create: `packages/compiler/src/agent-curation/book-map-retrieval-quality.test.ts`

- [ ] **Step 1: Write the failing risk-fact tests**

创建 `packages/compiler/src/agent-curation/book-map-retrieval-quality.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import { computeBookMapRetrievalQuality } from "./book-map-retrieval-quality.js";
import type { BookMap } from "@bkg/schema";

function item(key: string, overrides: Partial<BookMap["items"][number]> = {}): BookMap["items"][number] {
  return {
    key, type: "method", title: `方法 ${key}`, summary: `把第 ${key} 章的原则转化为可执行动作，并在对话中检验结果。`,
    sourceRefs: [`src-${key}`], provenance: "author_explicit", titleSource: "author_verbatim", ...overrides,
  } as BookMap["items"][number];
}

function map(themes: BookMap["themes"], items: BookMap["items"]): BookMap {
  return { book: "b", short_title: "b", focus_summary: "f", sources: [], themes, items, relations: [] } as BookMap;
}

describe("computeBookMapRetrievalQuality", () => {
  it("flags one theme that swallows every node", () => {
    const items = Array.from({ length: 12 }, (_, index) => item(`n${index}`));
    const facts = computeBookMapRetrievalQuality(map(
      [{ key: "t1", title: "全部", summary: "x".repeat(60), sourceRefs: ["src-n0"], itemRefs: items.map((i) => i.key) }],
      items,
    ));
    expect(facts.status).toBe("review_required");
    expect(facts.largestThemeNodeRatio).toBe(1);
    expect(facts.themeCount).toBe(1);
  });

  it("clusters nodes that differ only by chapter number", () => {
    const items = Array.from({ length: 12 }, (_, index) =>
      item(`n${index}`, { title: `第 ${index + 1} 章的行动清单`, summary: `把第 ${index + 1} 章的原则转化为可执行动作。` }));
    const facts = computeBookMapRetrievalQuality(map(
      [{ key: "t1", title: "全部", summary: "x".repeat(60), sourceRefs: ["src-n0"], itemRefs: items.map((i) => i.key) }],
      items,
    ));
    expect(facts.repeatedNodeClusters).toHaveLength(1);
    expect(facts.repeatedNodeClusters[0]!.itemRefs).toHaveLength(12);
  });

  it("flags a summary that only restates its own title", () => {
    const items = [item("n0", { title: "开场锚定报价", summary: "开场锚定报价。开场锚定报价的做法。" })];
    const facts = computeBookMapRetrievalQuality(map(
      [{ key: "t1", title: "开场", summary: "x".repeat(60), sourceRefs: ["src-n0"], itemRefs: ["n0"] }],
      items,
    ));
    expect(facts.lowDistinctivenessSummaryItems[0]!.signalCodes).toContain("title_only_restatement");
  });

  it("passes a focused small single-theme book without forcing recuration", () => {
    const items = [
      item("n0", { title: "土壤团粒结构", summary: "描述团粒如何形成孔隙，并说明它对持水与通气的影响机制。" }),
      item("n1", { title: "菌根共生", summary: "说明真菌菌丝如何扩展根系吸收面，以及交换碳与磷的条件与边界。" }),
    ];
    const facts = computeBookMapRetrievalQuality(map(
      [{ key: "t1", title: "土壤", summary: "x".repeat(60), sourceRefs: ["src-n0"], itemRefs: ["n0", "n1"] }],
      items,
    ));
    expect(facts.status).toBe("pass");
  });

  it("passes a balanced multi-theme map", () => {
    const items = Array.from({ length: 10 }, (_, index) =>
      item(`n${index}`, { title: `主题${index}`, summary: `围绕议题${index}给出独立的判断依据、适用条件与失败信号。` }));
    const facts = computeBookMapRetrievalQuality(map(
      Array.from({ length: 5 }, (_, index) => ({
        key: `t${index}`, title: `T${index}`, summary: "x".repeat(60),
        sourceRefs: [`src-n${index * 2}`], itemRefs: [`n${index * 2}`, `n${index * 2 + 1}`],
      })),
      items,
    ));
    expect(facts.status).toBe("pass");
    expect(facts.largestThemeNodeRatio).toBeCloseTo(0.2);
  });
});
```

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/agent-curation/book-map-retrieval-quality.test.ts
```

Expected: FAIL with "Cannot find module './book-map-retrieval-quality.js'"。

- [ ] **Step 3: Add the risk-fact schema**

创建 `packages/schema/src/book-map-retrieval-quality.ts`：

```ts
import { z } from "zod";
import { semanticKeySchema } from "./primitives.js";

export const bookMapRiskSignalCodeSchema = z.enum([
  "too_few_unique_features",
  "repeated_boilerplate",
  "title_only_restatement",
]);

export const bookMapRetrievalQualityFactsSchema = z
  .object({
    bookKey: semanticKeySchema,
    themeCount: z.number().int().nonnegative(),
    itemCount: z.number().int().nonnegative(),
    largestThemeNodeRatio: z.number().min(0).max(1),
    largestThemeChapterRatio: z.number().min(0).max(1),
    repeatedNodeClusters: z.array(z.object({
      itemRefs: z.array(semanticKeySchema).min(2),
      normalizedSignature: z.string().min(1),
      differingFields: z.array(z.string()),
    }).strict()),
    lowDistinctivenessSummaryItems: z.array(z.object({
      itemRef: semanticKeySchema,
      signalCodes: z.array(bookMapRiskSignalCodeSchema).min(1),
      similarItemRefs: z.array(semanticKeySchema),
    }).strict()),
    status: z.enum(["pass", "review_required"]),
  })
  .strict();

export const bookMapRetrievalQualityDecisionSchema = z
  .object({
    bookKey: semanticKeySchema,
    status: z.enum(["pass", "recuration_required"]),
    reviewedThemeRefs: z.array(semanticKeySchema),
    reviewedItemRefs: z.array(semanticKeySchema),
    reasons: z.array(z.string().min(1).max(500)),
  })
  .strict();

export type BookMapRetrievalQualityFacts = z.infer<typeof bookMapRetrievalQualityFactsSchema>;
export type BookMapRetrievalQualityDecision = z.infer<typeof bookMapRetrievalQualityDecisionSchema>;
```

从 `packages/schema/src/index.ts` 导出这两个 Schema 与类型。

- [ ] **Step 4: Implement deterministic fact computation**

创建 `packages/compiler/src/agent-curation/book-map-retrieval-quality.ts`。规范化使用 NFKC、
空白折叠、小写，并移除章节编号身份噪声。阈值全部是**确定性**的，Compiler 只报事实，
不用字符串相似度判定语义等价：

```ts
export const LARGEST_THEME_NODE_RATIO_LIMIT = 0.6;
/**
 * A single theme is only "overbroad" once the book is large enough for splitting to be meaningful.
 * A genuinely focused two-node book legitimately has one theme covering everything, so the ratio
 * rule alone would flag it. negotiation's real map — 1 theme over 12 nodes — clears this bar.
 */
export const OVERBROAD_MIN_ITEM_COUNT = 8;
export const MIN_UNIQUE_FEATURES = 8;
export const BOILERPLATE_JACCARD = 0.8;
export const BOILERPLATE_MIN_PEERS = 3;
export const TITLE_RESTATEMENT_RATIO = 0.8;
```

规则：

- 当 `itemCount >= OVERBROAD_MIN_ITEM_COUNT` **且** `largestThemeNodeRatio >
  LARGEST_THEME_NODE_RATIO_LIMIT` 时判为过宽风险。`itemCount < OVERBROAD_MIN_ITEM_COUNT` 的聚焦小书
  即使只有一个主题也不触发这条规则——这正是测试 4 与测试 1 的区别所在；
- 重复簇签名包含 item `type`、规范化 `title`、`summary`、`steps`、`when_to_use`、`limitations`；
  报告 `differingFields`，不做语义判定；
- 去掉书名、item 自身标题与章节编号特征后，剩余规范化词元/CJK bigram 少于
  `MIN_UNIQUE_FEATURES` → `too_few_unique_features`；
- 与三个及以上其他 item summary 的 Jaccard ≥ `BOILERPLATE_JACCARD` → `repeated_boilerplate`；
- summary 剩余特征中有 ≥ `TITLE_RESTATEMENT_RATIO` 已出现在自身标题里 → `title_only_restatement`；
- 任一风险非空即 `review_required`。

**明确不做的事**：重复阈值只触发 review 路由，不作为发布硬门禁；一本聚焦的小书可以有风险事实
而依然 `pass`。

- [ ] **Step 5: Define the focused review contract without activation**

当 `status === "review_required"` 时，Book Maps 阶段 request 只携带被标记的 theme/item ref 与事实，
Agent 返回 `bookMapRetrievalQualityDecisionSchema`。Compiler 校验其覆盖恰好等于被标记的 ref 集合。
`recuration_required` 的书在 Book Map 重新提交并重算事实之前不得进入 connection 阶段。

本任务**不接线**到生产 Book Maps action —— 接线由 Task 9 原子完成。

- [ ] **Step 6: Run and commit**

```fish
npx vitest run packages/schema/src/book-map-retrieval-quality.test.ts packages/compiler/src/agent-curation/book-map-retrieval-quality.test.ts
npm run typecheck
git add packages/schema/src/book-map-retrieval-quality.ts packages/schema/src/book-map-retrieval-quality.test.ts packages/schema/src/index.ts packages/compiler/src/agent-curation/book-map-retrieval-quality.ts packages/compiler/src/agent-curation/book-map-retrieval-quality.test.ts
git commit -m "feat(compiler): route weak Book Maps to focused review"
```

Expected: PASS。

---

### Task 5: Derive one document per theme and load relevant prior relations

**Files:**

- Create: `packages/schema/src/connection-retrieval.ts`
- Create: `packages/schema/src/connection-retrieval.test.ts`
- Modify: `packages/schema/src/index.ts`
- Create: `packages/compiler/src/agent-curation/theme-documents.ts`
- Create: `packages/compiler/src/agent-curation/theme-documents.test.ts`
- Create: `packages/compiler/src/agent-curation/prior-connections.ts`
- Create: `packages/compiler/src/agent-curation/prior-connections.test.ts`

- [ ] **Step 1: Write the failing derivation tests**

断言：

- 每个 Book Map theme 恰好产生一份文档，`documents.length === Σ themeCount`；
- 每个 item 只贡献给它所属的那一个 theme 文档；
- 相同的 Book Map 产生逐字节相同的输出与 hash；
- `searchText` 不包含任何 EPUB 正文或 source `quoteHint`；
- 两本书使用相同本地 theme key 时 scoped ref 仍然唯一；
- 文档总数等于主题总数——同一份文档**不会**因为参与多个书对而重复出现（这是 O(B) 而非 O(B²) 的
  机器化断言，用 `new Set(documents.map(d => scopedThemeKey(d.themeRef))).size === documents.length`
  加上总字节数上界一起验证）；
- 只加载端点两本书都在当前书集里的历史关系；
- 不同 route 中相同的 connection key 保持为不同的 scoped prior ref；
- 成员合法但 `connections.yaml` 损坏的 route，若其书集与目标不相交，不阻断本次运行；
- `collection.yaml` 本身损坏不得被归类为「无关」，必须 fail closed；
- 相关 route 的损坏或 symlink 权威 fail closed。

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/schema/src/connection-retrieval.test.ts packages/compiler/src/agent-curation/theme-documents.test.ts packages/compiler/src/agent-curation/prior-connections.test.ts
```

Expected: FAIL。

- [ ] **Step 3: Define the derived document contract**

创建 `packages/schema/src/connection-retrieval.ts`：

```ts
import { z } from "zod";
// connectionSchema lives in collection-curation.ts, not knowledge.ts.
import { connectionSchema } from "./collection-curation.js";
// scopedNodeRefSchema / scopedSourceRefSchema ALREADY EXIST in refs.ts as `"<book>/<localKey>"`
// STRING schemas, and connectionSchema.from/to/evidenceSourceRefs are typed with them. Do not
// redefine those two names here: the barrel would export the name twice, and an object-shaped ref
// could never be compared against a real connection payload. Only the two genuinely new scoped
// shapes are introduced below.
import { scopedNodeRefSchema, scopedSourceRefSchema } from "./refs.js";
import { semanticKeySchema, sha256Schema } from "./primitives.js";
import { routeKeySchema } from "./runtime.js";

export const CONNECTIONS_CONTRACT_VERSION = "2.0.0" as const;
/** Algorithm switch point, not a book-count limit. Above it, candidates come from retrieval. */
export const EXHAUSTIVE_THEME_PAIR_LIMIT = 200 as const;

/** New: themes have no pre-existing scoped ref schema, and two books may reuse a local theme key. */
export const scopedThemeRefSchema = z
  .object({ bookKey: semanticKeySchema, themeKey: semanticKeySchema })
  .strict();

/** New: a prior relation needs route scope, since equal connection keys may live in two routes. */
export const scopedPriorRefSchema = z
  .object({ routeKey: routeKeySchema, connectionKey: semanticKeySchema, connectionHash: sha256Schema })
  .strict();

export function scopedThemeKey(ref: { readonly bookKey: string; readonly themeKey: string }): string {
  return `${ref.bookKey}/${ref.themeKey}`;
}

export const derivedThemeDocumentSchema = z
  .object({
    themeRef: scopedThemeRefSchema,
    title: z.string().min(1),
    summary: z.string().min(1),
    itemRefs: z.array(scopedNodeRefSchema).min(1),
    sourceRefs: z.array(scopedSourceRefSchema).min(1),
    /** Deterministic concatenation used for lexical retrieval; never contains EPUB text. */
    searchText: z.string().min(1),
    documentHash: sha256Schema,
  })
  .strict();

export const themeDocumentCatalogSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: z.string().min(1),
    curationRequestHash: sha256Schema,
    collectionBookKeys: z.array(semanticKeySchema).min(1),
    documents: z.array(derivedThemeDocumentSchema),
    priorConnections: z.array(z.object({
      ref: scopedPriorRefSchema,
      connection: connectionSchema,
    }).strict()),
    priorAuthoritySnapshotHash: sha256Schema,
    catalogHash: sha256Schema,
  })
  .strict()
  .superRefine((value, ctx) => {
    const keys = value.documents.map((document) => scopedThemeKey(document.themeRef));
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "每个主题必须恰好物化一份文档，不得重复" });
    }
  });

export type DerivedThemeDocument = z.infer<typeof derivedThemeDocumentSchema>;
export type ThemeDocumentCatalog = z.infer<typeof themeDocumentCatalogSchema>;
export type ScopedThemeRef = z.infer<typeof scopedThemeRefSchema>;
export type ScopedPriorRef = z.infer<typeof scopedPriorRefSchema>;
```

从 `packages/schema/src/index.ts` 导出。

- [ ] **Step 4: Implement one-document-per-theme derivation**

创建 `packages/compiler/src/agent-curation/theme-documents.ts`。`searchText` 是以下字段的确定性拼接：

- `bookMap.focus_summary`；
- theme `title` 与 `summary`；
- 每个成员 item 的 `type`、`title`、`summary`、`when_to_use`、`limitations` 与 `steps`。

`theme.summary` 原样复用已被 `bookMapSchema` 限长为 40–320 graphemes 的既有字段——不截断、
不生成新摘要、不建立第二份语义画像。文档只写入
`.work/collections/<runId>/agent-curation/connections/requests/derived-theme-documents.json`，
不提交、不发布、不作为权威。没有任何模型调用参与创建。

- [ ] **Step 5: Implement relevant prior-authority discovery**

创建 `packages/compiler/src/agent-curation/prior-connections.ts`。读取候选
`collection.yaml.bookKeys` 作为 `collectionBookKeys`——这是每个 Book Map 与 connection 的
读取与校验范围，而 `affectedBookKeys` 只是 Book Map 的**写**范围。在
`withPublicationReadLock()` 下读取安全的权威成员关系；只对「书集与目标相交、且关系两端书都在目标内」
的 route 解析 `connections.yaml`。把相关权威快照哈希绑进 catalog。
只有在合法成员关系证明该 route 不相交之后，才可以忽略其损坏的 `connections.yaml`；
成员关系本身损坏或 route 相关时一律 fail closed。
永不读取 `.work`、`dist`、`.tmp` 或生成的 Skill。

- [ ] **Step 6: Run and commit**

```fish
npx vitest run packages/schema/src/connection-retrieval.test.ts packages/compiler/src/agent-curation/theme-documents.test.ts packages/compiler/src/agent-curation/prior-connections.test.ts
npm run typecheck
git add packages/schema/src/connection-retrieval.ts packages/schema/src/connection-retrieval.test.ts packages/schema/src/index.ts packages/compiler/src/agent-curation/theme-documents.ts packages/compiler/src/agent-curation/theme-documents.test.ts packages/compiler/src/agent-curation/prior-connections.ts packages/compiler/src/agent-curation/prior-connections.test.ts
git commit -m "feat(compiler): derive one retrieval document per theme"
```

Expected: PASS。

---

### Task 6: Freeze the golden retrieval fixture before any retrieval code exists

**此任务必须在 Task 7 之前完成并提交。** 如果先写检索算法再补 fixture，阈值会被拟合到 fixture 上，
测出来的召回是假的。本任务提交时，仓库里还没有任何检索实现。

**Files:**

- Create: `fixtures/connections/golden-theme-pairs.json`
- Create: `fixtures/connections/README.md`
- Create: `packages/compiler/src/agent-curation/golden-fixture.ts`
- Create: `packages/compiler/src/agent-curation/golden-fixture.test.ts`

- [ ] **Step 1: Write the failing fixture-policy test**

创建 `packages/compiler/src/agent-curation/golden-fixture.test.ts`：

```ts
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { describe, expect, it } from "vitest";
import { bookMapSchema, parseScopedRef } from "@bkg/schema";
import { goldenThemePairFixtureSchema, GOLDEN_FIXTURE_VERSION } from "./golden-fixture.js";

const workspaceRoot = join(import.meta.dirname, "..", "..", "..", "..");
const raw = readFileSync(join(workspaceRoot, "fixtures/connections/golden-theme-pairs.json"), "utf8");

describe("golden theme-pair fixture", () => {
  const fixture = goldenThemePairFixtureSchema.parse(JSON.parse(raw));

  it("is pinned to the version the code expects", () => {
    expect(fixture.version).toBe(GOLDEN_FIXTURE_VERSION);
  });

  it("carries the immutability policy in the file itself", () => {
    expect(fixture.policy).toContain("显式版本升级");
    expect(fixture.policy).toContain("不得为了让测试通过");
  });

  it("contains all three sample kinds", () => {
    const kinds = new Set(fixture.samples.map((sample) => sample.kind));
    expect(kinds).toEqual(new Set(["positive_similar_wording", "positive_different_wording", "hard_negative"]));
  });

  it("requires at least two paraphrase positives, the recall negative control", () => {
    expect(fixture.samples.filter((sample) => sample.kind === "positive_different_wording").length).toBeGreaterThanOrEqual(2);
  });

  it("records a human rationale and both-side evidence for every sample", () => {
    for (const sample of fixture.samples) {
      expect(sample.humanRationale.length).toBeGreaterThan(20);
      // evidenceSourceRefs are canonical "<book>/<localKey>" strings, matching connectionSchema.
      const scopes = new Set(sample.evidenceSourceRefs.map((ref) => parseScopedRef(ref).scope));
      expect(scopes.size).toBe(2);
    }
  });

  it("references theme and source keys that actually exist in the committed Book Maps", () => {
    // Asserting `bookKey in ["advantage","harvard"]` alone would pass for a typo'd theme key.
    // Read bytes from Git HEAD, not the mutable worktree, so an uncommitted local edit cannot make
    // the fixture appear to reference committed authority when it does not.
    const maps = new Map(["advantage", "harvard"].map((bookKey) => [
      bookKey,
      bookMapSchema.parse(parseYaml(
        execFileSync(
          "git",
          ["show", `HEAD:curation/books/${bookKey}/book-map.yaml`],
          { cwd: workspaceRoot, encoding: "utf8" },
        ),
      )),
    ]));
    for (const sample of fixture.samples) {
      for (const ref of sample.themeRefs) {
        const map = maps.get(ref.bookKey);
        expect(map, `fixture 引用了未提交到 HEAD 的书：${ref.bookKey}`).toBeDefined();
        expect(
          map!.themes.map((theme) => theme.key),
          `${ref.bookKey} 没有 theme ${ref.themeKey}`,
        ).toContain(ref.themeKey);
      }
      for (const sourceRef of sample.evidenceSourceRefs) {
        const { scope, localKey } = parseScopedRef(sourceRef);
        const map = maps.get(scope);
        expect(map, `evidence 引用了未提交到 HEAD 的书：${scope}`).toBeDefined();
        expect(
          map!.sources.map((source) => source.key),
          `${scope} 没有 source ${localKey}`,
        ).toContain(localKey);
      }
      // Evidence must cover exactly the two books named by the theme refs.
      expect(new Set(sample.evidenceSourceRefs.map((ref) => parseScopedRef(ref).scope)))
        .toEqual(new Set(sample.themeRefs.map((ref) => ref.bookKey)));
    }
  });

  it("uses two distinct books in every sample pair", () => {
    for (const sample of fixture.samples) {
      expect(sample.themeRefs[0].bookKey).not.toBe(sample.themeRefs[1].bookKey);
    }
  });
});
```

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/agent-curation/golden-fixture.test.ts
```

Expected: FAIL with "Cannot find module './golden-fixture.js'"。

- [ ] **Step 3: Define the fixture schema and version constant**

创建 `packages/compiler/src/agent-curation/golden-fixture.ts`：

```ts
import { z } from "zod";
import { scopedSourceRefSchema, scopedThemeRefSchema } from "@bkg/schema";

/** Bump only through an explicit, reviewed fixture change. Never bump to make a test pass. */
export const GOLDEN_FIXTURE_VERSION = 1 as const;

export const goldenThemePairSampleSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(["positive_similar_wording", "positive_different_wording", "hard_negative"]),
    themeRefs: z.tuple([scopedThemeRefSchema, scopedThemeRefSchema]),
    evidenceSourceRefs: z.array(scopedSourceRefSchema).min(2),
    humanRationale: z.string().min(21).max(1000),
  })
  .strict();

export const goldenThemePairFixtureSchema = z
  .object({
    version: z.literal(GOLDEN_FIXTURE_VERSION),
    policy: z.string().min(1),
    samples: z.array(goldenThemePairSampleSchema).min(6),
  })
  .strict();

export type GoldenThemePairSample = z.infer<typeof goldenThemePairSampleSchema>;
```

- [ ] **Step 4: Author the fixture from the real three-book corpus**

创建 `fixtures/connections/golden-theme-pairs.json`。样本从
`curation/books/{advantage,harvard,negotiation}/book-map.yaml` 的真实主题里人工挑选，
`policy` 字段逐字写入不可变规则：

**v1 只使用 advantage 与 harvard**，理由有三，缺一不可：

1. `curation/books/negotiation/` 是**未跟踪**数据，不在 HEAD 中（`git ls-files` 对
   `curation/books/negotiation/book-map.yaml` 报 `did not match any file`），而 Tasks 1–11 在从已提交
   基线创建的独立 worktree 中进行——干净 worktree 里根本没有 `negotiation/core-practices` 供
   fixture 或检索测试使用；
2. `advantage/book-map.yaml` 与 `harvard/book-map.yaml` 都已提交，在任何 worktree 中都存在；
3. `negotiation/core-practices` 本身就是已确认过宽、摘要泛化的主题，不适合作为检索质量的稳定真值。

Phase D 拆分 negotiation 之后，以**独立的、经过 review 的 commit** 发布 fixture v2，
加入基于新的稳定 negotiation 主题的样本。那次升级同样真实执行 `policy` 规定的版本升级流程，
而 v1 不会建立在一个已知有问题的主题上。

以下是完整内容，theme key 与 sourceRef 均取自当前仓库已提交的真实 Book Map，逐字写入。
`evidenceSourceRefs` 使用既有的 canonical scoped **字符串**形式 `"<book>/<localKey>"`，
与 `connectionSchema.evidenceSourceRefs` 的类型一致：

```json
{
  "version": 1,
  "policy": "本 fixture 是检索召回的负控。任何修改必须显式版本升级并经过 review，不得为了让测试通过随手调整阈值、增删样本或改写 humanRationale。",
  "samples": [
    {
      "id": "positive-similar-opening-frame",
      "kind": "positive_similar_wording",
      "themeRefs": [
        { "bookKey": "advantage", "themeKey": "opening-and-bargaining" },
        { "bookKey": "harvard", "themeKey": "framing-power" }
      ],
      "evidenceSourceRefs": ["advantage/chapter-ch02", "harvard/chapter-ch02"],
      "humanRationale": "两者都在讲开场如何设定后续讨论的参照点，一侧用报价、一侧用框架，术语接近，属于同一机制的两种表述。"
    },
    {
      "id": "positive-similar-deadlock-process",
      "kind": "positive_similar_wording",
      "themeRefs": [
        { "bookKey": "advantage", "themeKey": "impasse-and-concessions" },
        { "bookKey": "harvard", "themeKey": "process-power" }
      ],
      "evidenceSourceRefs": ["advantage/chapter-ch11", "harvard/chapter-ch08"],
      "humanRationale": "两者都主张僵局要靠改变推进流程而不是加大让步幅度来打破，都出现流程、僵局、步骤等共同词面。"
    },
    {
      "id": "positive-paraphrase-concession-empathy",
      "kind": "positive_different_wording",
      "themeRefs": [
        { "bookKey": "advantage", "themeKey": "impasse-and-concessions" },
        { "bookKey": "harvard", "themeKey": "empathy-power" }
      ],
      "evidenceSourceRefs": ["advantage/chapter-ch11", "harvard/chapter-ch14"],
      "humanRationale": "一侧写让步节奏与递减幅度，另一侧写先承接情绪再谈条件，词面几乎不重叠，但都是在对方立场卡死时先降低对抗强度再换取移动，机制相同。检索若退化成词面匹配就会漏掉这一条。"
    },
    {
      "id": "positive-paraphrase-power-diagnosis",
      "kind": "positive_different_wording",
      "themeRefs": [
        { "bookKey": "advantage", "themeKey": "sources-of-power" },
        { "bookKey": "harvard", "themeKey": "negotiation-diagnosis" }
      ],
      "evidenceSourceRefs": ["advantage/chapter-ch54", "harvard/chapter-ch01"],
      "humanRationale": "一侧逐项列举谈判者力量的来源，另一侧写先诊断这场谈判到底卡在哪一层，用词几乎不重叠，但都在回答同一个问题：真正决定结果的筹码在哪里。检索若退化成词面匹配就会漏掉这一条。"
    },
    {
      "id": "hard-negative-pressure-vs-empathy",
      "kind": "hard_negative",
      "themeRefs": [
        { "bookKey": "advantage", "themeKey": "pressure-and-information" },
        { "bookKey": "harvard", "themeKey": "empathy-power" }
      ],
      "evidenceSourceRefs": ["advantage/chapter-ch38", "harvard/chapter-ch14"],
      "humanRationale": "两侧都密集出现时间、压力、情绪等词，词面重叠高，但一个讲用截止期制造压力换取让步，另一个讲平复情绪以恢复理性讨论，作用方向相反，不构成可辩护的跨书关系。"
    },
    {
      "id": "hard-negative-culture-vs-future-practice",
      "kind": "hard_negative",
      "themeRefs": [
        { "bookKey": "advantage", "themeKey": "culture-and-communication" },
        { "bookKey": "harvard", "themeKey": "future-practice" }
      ],
      "evidenceSourceRefs": ["advantage/chapter-ch45", "harvard/chapter-ch20"],
      "humanRationale": "两侧都反复出现沟通、练习、长期等通用词，但一个讲跨文化沟通习惯的差异，另一个讲如何把方法固化成日常训练，除通用词汇外没有共享机制。"
    }
  ]
}
```

`positive_different_wording` 是唯一能证明检索没有退化成词面匹配的样本类型，因此至少两条；
`hard_negative` 刻意选择词面高度重叠但机制无关甚至方向相反的两个主题。

创建 `fixtures/connections/README.md`，记录挑选流程、每条样本的来源章节、
「本文件冻结于检索实现之前」这一事实与冻结日期，以及 v1 有意只覆盖 advantage/harvard 的三条理由。

- [ ] **Step 5: Run and commit — this commit contains no retrieval code**

```fish
npx vitest run packages/compiler/src/agent-curation/golden-fixture.test.ts
npm run typecheck
git add fixtures/connections/golden-theme-pairs.json fixtures/connections/README.md packages/compiler/src/agent-curation/golden-fixture.ts packages/compiler/src/agent-curation/golden-fixture.test.ts
git commit -m "test: freeze the golden theme-pair fixture before retrieval"
```

Expected: PASS。提交后用 `git log --stat -1` 确认本 commit 未包含任何检索实现文件。

---

### Task 7: Generate candidates in two modes behind one contract

**Files:**

- Create: `packages/compiler/src/agent-curation/candidate-generation.ts`
- Create: `packages/compiler/src/agent-curation/candidate-generation.test.ts`
- Create: `packages/compiler/src/agent-curation/lexical-retrieval.ts`
- Create: `packages/compiler/src/agent-curation/lexical-retrieval.test.ts`

- [ ] **Step 1: Write the failing mode-selection tests**

创建 `packages/compiler/src/agent-curation/candidate-generation.test.ts`，断言：

```ts
it("uses exhaustive mode for the real three-book corpus", () => {
  // advantage 10 themes, harvard 5, negotiation 1 → 10*5 + 10*1 + 5*1 = 65
  const result = generateThemePairCandidates(catalogWith([10, 5, 1]), { stageInputBudgetBytes: 16_777_216 });
  expect(result.mode).toBe("exhaustive");
  expect(result.candidates).toHaveLength(65);
});

it("stays exhaustive after negotiation is split into five themes", () => {
  const result = generateThemePairCandidates(catalogWith([10, 5, 5]), { stageInputBudgetBytes: 16_777_216 });
  expect(result.mode).toBe("exhaustive");
  expect(result.candidates).toHaveLength(125);
});

it("switches to retrieval above the limit", () => {
  const result = generateThemePairCandidates(catalogWith([20, 20]), { stageInputBudgetBytes: 16_777_216 });
  expect(result.mode).toBe("retrieval");
  expect(result.candidates.length).toBeLessThan(400);
});

it("blocks honestly when the encoded request exceeds the existing stage budget", () => {
  expect(() => generateThemePairCandidates(catalogWith([10, 10]), { stageInputBudgetBytes: 512 }))
    .toThrow(/connection_theme_pair_budget_exceeded/);
});

it("emits candidates only between two different books", () => {
  const result = generateThemePairCandidates(catalogWith([3, 3]), { stageInputBudgetBytes: 16_777_216 });
  for (const candidate of result.candidates) {
    expect(candidate.themeRefs[0].bookKey).not.toBe(candidate.themeRefs[1].bookKey);
  }
});

it("produces globally unique candidate keys in canonical order", () => {
  const result = generateThemePairCandidates(catalogWith([4, 4]), { stageInputBudgetBytes: 16_777_216 });
  const keys = result.candidates.map((candidate) => candidate.themePairKey);
  expect(new Set(keys).size).toBe(keys.length);
  expect(keys).toEqual([...keys].sort());
});
```

以及 `packages/compiler/src/agent-curation/lexical-retrieval.test.ts` 中对**冻结 fixture** 的断言。
本任务**只**测确定性 lexical recall——另外两类样本的断言依赖 Task 8 的 supplement 与 disposition
类型，整体放到 Task 8，**不在这里留 `it.todo`**：一个提交上去的 todo 比一个放在依赖齐备处的真实
测试弱，而且容易被当成已覆盖：

```ts
it("recalls every similar-wording positive deterministically", () => {
  // These share real vocabulary, so the lexical retriever alone must find them. This is the only
  // fixture claim a purely lexical algorithm can be held to.
  for (const sample of fixture.samples.filter((entry) => entry.kind === "positive_similar_wording")) {
    expect(deterministicPairKeys, `确定性检索漏掉相近措辞正样本 ${sample.id}：${sample.humanRationale}`)
      .toContain(themePairKey(sample.themeRefs));
  }
});

it("does not silently drop paraphrase positives without a supplement path", () => {
  // Documents the boundary rather than asserting recall: if the lexical retriever happens to find a
  // paraphrase pair that is a bonus, but the contract that must hold is checked in Task 8.
  const paraphrase = fixture.samples.filter((entry) => entry.kind === "positive_different_wording");
  expect(paraphrase.length).toBeGreaterThanOrEqual(2);
});
```

要求纯词法算法召回「词面几乎不重叠」的样本，等于要求它做语义理解——那是不可能满足的合约，
只会逼实现者去调 fixture。异词样本的真实合约在 Task 8。

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/agent-curation/candidate-generation.test.ts packages/compiler/src/agent-curation/lexical-retrieval.test.ts
```

Expected: FAIL。

- [ ] **Step 3: Implement the single candidate contract**

创建 `packages/compiler/src/agent-curation/candidate-generation.ts`。**两种模式只在候选生成函数上
分叉，返回同一个类型**——这是把「两条路径」压缩成「一个函数差异」的关键：

```ts
import { EXHAUSTIVE_THEME_PAIR_LIMIT, scopedThemeKey, type ScopedThemeRef, type ThemeDocumentCatalog } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { retrieveThemePairs } from "./lexical-retrieval.js";

export class ConnectionBudgetError extends Error {
  constructor(message: string) {
    super(`connection_theme_pair_budget_exceeded：${message}`);
    this.name = "ConnectionBudgetError";
  }
}

export type ThemePairCandidate = {
  readonly themePairKey: string;
  readonly themeRefs: readonly [ScopedThemeRef, ScopedThemeRef];
  readonly origin: "exhaustive" | "retrieval";
  readonly signalCodes: readonly string[];
};

export type CandidateGenerationResult = {
  readonly mode: "exhaustive" | "retrieval";
  readonly candidates: readonly ThemePairCandidate[];
  /**
   * Handed to the Agent and echoed back in the receipt's `deterministicCandidateSetHash`. Compiler
   * recomputes it at validation time, so the echo proves which set the Agent worked from — it is
   * never the authority for the final merged set.
   */
  readonly deterministicCandidateSetHash: string;
  readonly crossBookThemePairCount: number;
  readonly encodedRequestBytes: number;
};

export function themePairKey(refs: readonly [ScopedThemeRef, ScopedThemeRef]): string {
  const [left, right] = [scopedThemeKey(refs[0]), scopedThemeKey(refs[1])].sort();
  return `${left}|${right}`;
}

function crossBookPairs(catalog: ThemeDocumentCatalog): ThemePairCandidate[] {
  const pairs: ThemePairCandidate[] = [];
  const documents = catalog.documents;
  for (let left = 0; left < documents.length; left += 1) {
    for (let right = left + 1; right < documents.length; right += 1) {
      const leftRef = documents[left]!.themeRef;
      const rightRef = documents[right]!.themeRef;
      if (leftRef.bookKey === rightRef.bookKey) continue;
      const ordered: readonly [ScopedThemeRef, ScopedThemeRef] =
        scopedThemeKey(leftRef) < scopedThemeKey(rightRef) ? [leftRef, rightRef] : [rightRef, leftRef];
      pairs.push({ themePairKey: themePairKey(ordered), themeRefs: ordered, origin: "exhaustive", signalCodes: [] });
    }
  }
  return pairs.sort((a, b) => a.themePairKey < b.themePairKey ? -1 : a.themePairKey > b.themePairKey ? 1 : 0);
}

export function generateThemePairCandidates(
  catalog: ThemeDocumentCatalog,
  options: { readonly stageInputBudgetBytes: number },
): CandidateGenerationResult {
  const exhaustive = crossBookPairs(catalog);
  const crossBookThemePairCount = exhaustive.length;
  const candidates = crossBookThemePairCount <= EXHAUSTIVE_THEME_PAIR_LIMIT
    ? exhaustive
    : retrieveThemePairs(catalog);
  const mode = crossBookThemePairCount <= EXHAUSTIVE_THEME_PAIR_LIMIT ? "exhaustive" as const : "retrieval" as const;
  const encodedRequestBytes = Buffer.byteLength(
    JSON.stringify({ documents: catalog.documents, candidates, priorConnections: catalog.priorConnections }),
    "utf8",
  );
  if (encodedRequestBytes > options.stageInputBudgetBytes) {
    throw new ConnectionBudgetError(
      `编码后的 connections 请求为 ${encodedRequestBytes} 字节，超过现有 stage 上限 ${options.stageInputBudgetBytes}；`
      + "本阶段不做分片，请按 connection-scale-recovery 计划实施后再处理该规模",
    );
  }
  return {
    mode,
    candidates,
    deterministicCandidateSetHash: hashCanonical(candidates.map((candidate) => candidate.themePairKey)),
    crossBookThemePairCount,
    encodedRequestBytes,
  };
}
```

- [ ] **Step 4: Implement lexical retrieval for the large mode only**

创建 `packages/compiler/src/agent-curation/lexical-retrieval.ts`。规则固定为 v1，
使实现与 fixture 可复现：

- NFKC 规范化、小写、空白折叠；
- 抽取 Unicode 字母/数字连续段，外加重叠 CJK bigram；
- 仅当 `documentFrequency > max(2, floor(0.30 * documentCount))` 时丢弃特征——
  这保证 2–3 个主题的语料里只出现一次的判别性特征被保留；
- 跨书主题对共享至少 3 个剩余特征，或 title/summary 特征集 Jaccard ≥ `0.12` 时召回；
- 附加稳定 signal code `shared_rare_features` 与 `title_summary_jaccard`；
- 永不把 source key、章节编号或书名作为匹配特征。

大规模模式下 Agent 额外获得完整的 per-book 主题目录（每个主题一份，已在 Task 5 物化），
可以补充措辞不同但可能相关的主题对。补充项通过 Task 8 receipt 里的 `agentSupplementThemePairs`
字段提交，由 Compiler 校验后并入候选集合，`origin` 明确记为 `agent_supplement`——**不得**伪装成
`retrieval`，否则来源就不可审计了。这一层**不引入**单独的 book-pair selection
request/response/decision，Agent 直接补充主题对。

- [ ] **Step 5: Run against the frozen fixture and commit**

```fish
npx vitest run packages/compiler/src/agent-curation/candidate-generation.test.ts packages/compiler/src/agent-curation/lexical-retrieval.test.ts packages/compiler/src/agent-curation/golden-fixture.test.ts
npm run typecheck
git add packages/compiler/src/agent-curation/candidate-generation.ts packages/compiler/src/agent-curation/candidate-generation.test.ts packages/compiler/src/agent-curation/lexical-retrieval.ts packages/compiler/src/agent-curation/lexical-retrieval.test.ts
git commit -m "feat(compiler): generate theme-pair candidates in two modes"
```

Expected: PASS。若 fixture 正样本召回失败，**修改检索规则，不要修改 fixture**。

---

### Task 8: Require exactly one disposition per candidate and prior relation

这是唯一能打破「一对书一条关系就收工」的机制。

**Files:**

- Create: `packages/schema/src/connection-disposition.ts`
- Create: `packages/schema/src/connection-disposition.test.ts`
- Modify: `packages/schema/src/index.ts`
- Create: `packages/compiler/src/agent-curation/connection-closure.ts`
- Create: `packages/compiler/src/agent-curation/connection-closure.test.ts`
- Create: `packages/compiler/src/agent-curation/connection-fixture.integration.test.ts`

- [ ] **Step 1: Write the failing closure tests**

覆盖：

- Compiler 从 catalog 直接派生 `participatingThemeRefs`，Agent 不回声也不撰写这个完整性事实；
- 候选集合与 disposition 集合双向精确相等：候选缺 disposition 失败，disposition 无对应候选也失败；
- 每条相关 prior ref/hash 恰好一次 disposition；
- 覆盖完整时，**零条 accepted relation 合法通过**；
- 最终 connection 不在 accepted 映射中失败；accepted 映射不在最终 YAML 中失败；
- 端点、关系类型、explanation 或任一侧证据被改动即失败；
- accepted 候选的最终 YAML 与 receipt 里的严格 `proposedConnection` 不逐字段相等即失败；
- 未解析的 node/source 或单侧证据失败；
- Agent 撰写的 hash 既不被请求也不被信任；
- `candidate_found` 必须有非空候选 key 且 reason 为 null；`no_candidate` 必须零候选 key 且 reason 非 null；
- 书对闭包基于 `collectionBookKeys`：三本书恒为 3 个书对，即使
  `affectedBookKeys` 只有一本；
- **supplement 路径**：retrieval 模式下 Agent 提交的 `agentSupplementThemePairs` 被 Compiler 合并进
  `finalCandidateSet` 后，其 disposition 通过校验且 `origin` 为 `agent_supplement`；
- supplement 引用不存在的 theme、同书两个主题、与确定性候选重复、`themePairKey` 非 canonical
  或 `reason` 为空，任一情况整份 receipt 失败；
- exhaustive 模式下提交任何 supplement 即失败；
- 只提交 supplement 而不为它写 disposition 失败（证明 supplement 不能用来绕过闭包）。

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/schema/src/connection-disposition.test.ts packages/compiler/src/agent-curation/connection-closure.test.ts
```

Expected: FAIL。

- [ ] **Step 3: Define the disposition contract**

创建 `packages/schema/src/connection-disposition.ts`。这是取代
`pairAssessmentSchema` 的 v2 合约，两种候选模式共用：

```ts
import { z } from "zod";
import { connectionSchema } from "./collection-curation.js";
import { semanticKeySchema, sha256Schema } from "./primitives.js";
// Node/source refs reuse the existing `"<book>/<localKey>"` string schemas so a disposition can be
// compared field-for-field against a real connectionSchema payload.
import { scopedNodeRefSchema, scopedSourceRefSchema } from "./refs.js";
import { scopedPriorRefSchema, scopedThemeRefSchema } from "./connection-retrieval.js";

/**
 * A theme pair the Agent adds after reading the per-book theme catalog. Without this the retrieval
 * mode could not contribute anything: closure requires dispositions to equal the candidate set, so
 * an Agent-proposed pair with nowhere to be declared would simply fail validation.
 */
export const agentSupplementThemePairSchema = z
  .object({
    themePairKey: z.string().min(1),
    themeRefs: z.tuple([scopedThemeRefSchema, scopedThemeRefSchema]),
    reason: z.string().min(1).max(500),
  })
  .strict();

export const themePairDispositionSchema = z
  .object({
    themePairKey: z.string().min(1),
    themeRefs: z.tuple([scopedThemeRefSchema, scopedThemeRefSchema]),
    /** `agent_supplement` is never disguised as `retrieval`; provenance stays auditable. */
    origin: z.enum(["exhaustive", "retrieval", "agent_supplement"]),
    decision: z.enum(["candidate_found", "no_candidate"]),
    candidateKeys: z.array(semanticKeySchema),
    noCandidateReason: z.string().min(1).max(500).nullable(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.decision === "candidate_found" && (value.candidateKeys.length === 0 || value.noCandidateReason !== null)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "candidate_found 必须有候选 key 且 reason 为 null" });
    }
    if (value.decision === "no_candidate" && (value.candidateKeys.length > 0 || value.noCandidateReason === null)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "no_candidate 必须零候选 key 且给出 reason" });
    }
  });

export const candidateDispositionSchema = z
  .object({
    candidateKey: semanticKeySchema,
    themeRefs: z.tuple([scopedThemeRefSchema, scopedThemeRefSchema]),
    nodeRefs: z.tuple([scopedNodeRefSchema, scopedNodeRefSchema]),
    evidenceSourceRefs: z.array(scopedSourceRefSchema).min(2),
    /** The complete payload, parsed by the existing strict connectionSchema. No Agent-authored hash. */
    proposedConnection: connectionSchema,
    decision: z.enum(["accepted", "rejected", "profile_cap_deferred"]),
    reasonCode: z.string().min(1).max(120),
    finalConnectionKey: semanticKeySchema.nullable(),
    notes: z.string().max(500),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.candidateKey !== value.proposedConnection.key) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "candidateKey 必须等于 proposedConnection.key" });
    }
    if (value.decision === "accepted" && value.finalConnectionKey !== value.proposedConnection.key) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "accepted 候选的 finalConnectionKey 必须等于 proposedConnection.key" });
    }
    if (value.decision !== "accepted" && value.finalConnectionKey !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "rejected/deferred 候选的 finalConnectionKey 必须为 null" });
    }
  });

export const priorDispositionSchema = z
  .object({
    priorRef: scopedPriorRefSchema,
    decision: z.enum(["accepted", "rejected", "superseded"]),
    finalConnectionKey: semanticKeySchema.nullable(),
    notes: z.string().max(500),
  })
  .strict();

export const connectionDispositionReceiptSchema = z
  .object({
    schemaVersion: z.literal(2),
    catalogHash: sha256Schema,
    /**
     * Hash of the DETERMINISTIC candidate set Compiler handed over. Compiler recomputes the final
     * merged set (deterministic ∪ agentSupplementThemePairs) itself; the Agent never authors it.
     */
    deterministicCandidateSetHash: sha256Schema,
    mode: z.enum(["exhaustive", "retrieval"]),
    agentSupplementThemePairs: z.array(agentSupplementThemePairSchema),
    themePairDispositions: z.array(themePairDispositionSchema),
    candidateDispositions: z.array(candidateDispositionSchema),
    priorDispositions: z.array(priorDispositionSchema),
    receiptHash: sha256Schema,
  })
  .strict()
  .superRefine((value, ctx) => {
    // Exhaustive mode already enumerates every cross-book theme pair, so a supplement there would
    // either duplicate an existing candidate or reference a pair that does not exist.
    if (value.mode === "exhaustive" && value.agentSupplementThemePairs.length > 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "exhaustive 模式已枚举全部跨书主题对，不接受 supplement" });
    }
    const supplementKeys = value.agentSupplementThemePairs.map((entry) => entry.themePairKey);
    if (new Set(supplementKeys).size !== supplementKeys.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "agentSupplementThemePairs 不得重复" });
    }
  });

export type ConnectionDispositionReceipt = z.infer<typeof connectionDispositionReceiptSchema>;
```

`profile_cap_deferred` 只表示既有 accepted-connection 上限已满，**不**声称 Compiler 可证明的价值排序。

- [ ] **Step 4: Implement closure validation**

创建 `packages/compiler/src/agent-curation/connection-closure.ts`。Compiler 验证：

1. `participatingThemeRefs` 由 Compiler 从 catalog 文档直接派生，覆盖每一个 scoped theme ref；
2. `deterministicCandidateSetHash` 等于 Compiler 对本次确定性候选集合重算的 hash——Agent 不能改动
   这一部分；
3. 每条 `agentSupplementThemePairs` 都通过：两个 theme ref 在 catalog 中存在、分属不同书、
   `themePairKey` 是这两个 ref 的 canonical 形式、在 supplement 内唯一、且不与确定性候选重复、
   `reason` 非空。任一条不通过即整份 receipt 失败。校验通过后 **Compiler** 计算
   `finalCandidateSet = deterministic ∪ supplements` 与 `finalCandidateSetHash`，
   并把 supplement 的 `origin` 记为 `agent_supplement`；
4. `finalCandidateSet` 与 `themePairDispositions` 双向精确相等；
5. 所有 `candidateKeys` 的并集与 `candidateDispositions` 的 key 集合精确相等；
6. 候选 node/source ref 与 `proposedConnection` 通过既有严格 scoped schema；用
   `parseScopedRef()` 取出两个 node ref 的 scope，分别匹配两个 theme 的 `bookKey`；
   `evidenceSourceRefs` 同时含两个 scope；proposed payload 的 `from`/`to`/`evidenceSourceRefs`
   与 disposition 的 `nodeRefs`/`evidenceSourceRefs` 精确一致；
7. 相关 scoped prior 集合与 `priorDispositions` 精确相等；
8. 最终 connection key 集合等于 accepted/superseding 映射，且每条最终 payload 与其
   accepted proposed/prior payload **逐字段精确相等**；
9. Compiler 计算 `hashCanonical(finalConnection)` 并写入确定性验证事实；
10. 书对闭包用 `collectionBookKeys`：每个无序书对至少出现在一条 theme pair disposition 中，
    或者该书对在当前候选模式下确实没有跨书主题对（此时记录结构化理由）。

- [ ] **Step 5: Add the merged-candidate integration test, then run and commit**

新建 `packages/compiler/src/agent-curation/connection-fixture.integration.test.ts`,
承载两类依赖 supplement / disposition 的 fixture 断言（它们**不曾**存在于 Task 7）：

```ts
it("gives every paraphrase positive a reachable path into the candidate set", () => {
  // CONTRACT COVERAGE, NOT AGENT RECALL. The supplements here are hand-written fixtures, so this
  // proves the supplement channel can carry a known-correct paraphrase pair all the way into the
  // merged set and its disposition. It says NOTHING about whether a real Agent would discover it —
  // no offline test can show that. Do not cite this test as evidence of semantic recall.
  for (const sample of fixture.samples.filter((entry) => entry.kind === "positive_different_wording")) {
    expect(mergedPairKeys, `supplement 通道无法覆盖异词正样本 ${sample.id}`)
      .toContain(themePairKey(sample.themeRefs));
  }
});

it("ends every hard negative as a non-accepted disposition", () => {
  // Recall is deliberately high, so a hard negative MAY be retrieved. What must never happen is it
  // becoming an accepted relation. This asserts the outcome, not the retriever's precision.
  for (const sample of fixture.samples.filter((entry) => entry.kind === "hard_negative")) {
    const disposition = dispositionsByPairKey.get(themePairKey(sample.themeRefs));
    if (disposition === undefined) continue;
    const accepted = disposition.candidateKeys
      .map((key) => candidateDispositionsByKey.get(key))
      .filter((entry) => entry?.decision === "accepted");
    expect(accepted, `hard negative ${sample.id} 不应产生 accepted 关系`).toHaveLength(0);
  }
});
```

若第一条失败，说明 supplement 路径没打通或 fixture 样本选得不合理——**修实现或重新人工挑选样本并
显式升版**，不要下调 Jaccard 阈值让它蒙混通过。

```fish
npx vitest run packages/schema/src/connection-disposition.test.ts packages/compiler/src/agent-curation/connection-closure.test.ts packages/compiler/src/agent-curation/connection-fixture.integration.test.ts packages/compiler/src/agent-curation/lexical-retrieval.test.ts
npm run typecheck
git add packages/schema/src/connection-disposition.ts packages/schema/src/connection-disposition.test.ts packages/schema/src/index.ts packages/compiler/src/agent-curation/connection-closure.ts packages/compiler/src/agent-curation/connection-closure.test.ts packages/compiler/src/agent-curation/connection-fixture.integration.test.ts packages/compiler/src/agent-curation/lexical-retrieval.test.ts
git commit -m "feat(compiler): require one disposition per connection candidate"
```

Expected: PASS。

---

### Task 9: Activate the connections v2 contract atomically

这是**第二个原子 activation commit**（它一次性携带 Decision 122 中的 (b)(c)(d)(e) 四项切换）。
Task 4–8 在此之前都是**不可达的**附加模块；本 commit 之后没有任何 v1 connections writer 残留。

**Files:**

- Modify: `packages/compiler/src/agent-curation/actions.ts`
- Test: `packages/compiler/src/agent-curation/actions.test.ts`
- Modify: `packages/compiler/src/agent-curation/validate-connections.ts`
- Test: `packages/compiler/src/agent-curation/validate-connections.test.ts`
- Modify: `packages/compiler/src/agent-curation/validate-book-maps.ts`
- Test: `packages/compiler/src/agent-curation/validate-book-maps.test.ts`
- Modify: `packages/compiler/src/agent-curation/validate-quality.ts`
- Test: `packages/compiler/src/agent-curation/validate-quality.test.ts`
- Create: `packages/compiler/src/agent-curation/deterministic-quality.ts`
- Create: `packages/compiler/src/agent-curation/deterministic-quality.test.ts`
- Modify: `packages/compiler/src/agent-curation/stage-request.ts`
- Test: `packages/compiler/src/agent-curation/stage-request.test.ts`
- Delete: `packages/schema/src/pair-assessment.ts`
- Delete: `packages/schema/src/pair-assessment.test.ts`
- Modify: `packages/schema/src/curation-quality-review.ts`
- Test: `packages/schema/src/curation-quality-review.test.ts`
- Modify: `packages/schema/src/curation-transfer.ts`
- Test: `packages/schema/src/curation-transfer.test.ts`
- Modify: `packages/schema/src/curation-profile.ts`
- Test: `packages/schema/src/curation-profile.test.ts`
- Modify: `packages/schema/src/index.ts`
- Modify: `packages/compiler/src/agent-curation/descriptor.ts`
- Test: `packages/compiler/src/agent-curation/descriptor.test.ts`
- Modify: `packages/compiler/src/workflow/curation-transfer.ts`
- Test: `packages/compiler/src/workflow/curation-transfer.test.ts`
- Modify: `.agents/skills/curate-book-collection/SKILL.md`
- Modify: `.agents/skills/curate-book-collection/references/stages.md`
- Modify: `.agents/skills/curate-book-collection/references/profiles.md`
- Modify: `.agents/skills/curate-book-collection/references/quality-rubric.md`
- Modify: `.agents/skills/curate-book-collection/references/contract.json`
- Test: `packages/compiler/src/agent-curation/skill-content-contract.test.ts`
- Test: `packages/compiler/src/agent-curation/load-skill-contract.test.ts`
- Test: `packages/compiler/src/agent-curation/generic-flow.e2e.test.ts`
- Modify: `packages/compiler/src/compile/cli.ts`
- Test: `packages/compiler/src/compile/cli.test.ts`

- [ ] **Step 1: Write the failing activation tests**

在 `packages/compiler/src/agent-curation/actions.test.ts` 中加入这条**回归 bug 的**用例：

```ts
it("closes book pairs over collectionBookKeys, not affectedBookKeys", async () => {
  // Regression: a source-change update with affectedBookKeys = ["negotiation"] used to hit the
  // single-book rule and declare every cross-book relation illegal for the whole Collection.
  const run = { ...baseRun, affectedBookKeys: ["negotiation"] };
  await writeCandidateCollection(root, run.targetRouteKey, { bookKeys: ["advantage", "harvard", "negotiation"] });
  const facts = await validateConnectionsStage(root, run);
  expect(facts.collectionBookKeys).toEqual(["advantage", "harvard", "negotiation"]);
  expect(facts.bookPairCount).toBe(3);
});
```

并要求确定性事实包含以下 id：

```text
theme-document-participation
connection-candidate-disposition
prior-connection-disposition
connection-accepted-set
book-map-retrieval-quality
```

Agent 撰写的 `passed` / `actualCount` 必须等于 Compiler 事实。

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/agent-curation/actions.test.ts packages/compiler/src/agent-curation/validate-connections.test.ts packages/compiler/src/agent-curation/deterministic-quality.test.ts
```

Expected: FAIL。

- [ ] **Step 3: Fix the book-key scope at the source**

在 `packages/compiler/src/agent-curation/actions.ts` 中新增一个只读 helper，并在 connections
与 deterministic-quality 两处使用它替换 `run.affectedBookKeys`：

```ts
/**
 * The Collection's complete book set, read from the candidate collection.yaml. This is the read and
 * validation scope for Book Maps and connections; `run.affectedBookKeys` remains only the Book Map
 * write scope. Using the write scope here previously made a single-book update declare every
 * cross-book relation illegal.
 */
async function loadCollectionBookKeys(
  root: string,
  run: Pick<AgentCurationRun, "curationRoot" | "targetRouteKey">,
): Promise<readonly string[]> {
  const path = join(root, run.curationRoot, "collections", run.targetRouteKey, "collection.yaml");
  const collection = collectionCurationSchema.parse(parseYaml(await readFile(path, "utf8")));
  return collection.bookKeys;
}
```

这不需要任何 Schema 变更——候选 `collection.yaml` 已经携带 `bookKeys`。

- [ ] **Step 4: Replace the v1 connections path**

- 删除 `packages/schema/src/pair-assessment.ts` 及其测试，改用 Task 8 的
  `connectionDispositionReceiptSchema`；
- `validate-connections.ts` 改为调用 `connection-closure.ts`，书对闭包用
  `loadCollectionBookKeys()`；
- connections 阶段的 Agent 输出路径从
  `agent-curation/candidates/pair-assessments.json` 改为
  `agent-curation/candidates/connection-disposition-receipt.json`，并同步更新
  `stage-request.ts` 的 `stagePlan("connections")` 输入输出；
- `validate-book-maps.ts` 接线 Task 4 的风险事实与聚焦复核；`recuration_required` 的书阻止进入
  connections；
- `curation-quality-review.ts` 的 `qualityCheckIdSchema` 用上面五个新 id 替换 `pair-completeness`；
- `curation-profile.ts`：`requirePairAssessment` → `requireConnectionDisposition`。删掉 pair
  assessment 却把这个字段留在 profile 合约里，会留下一个指向已不存在概念的机器字段，
  因此 `profileContractVersion` 必须升到 `2.0.0`；三个 profile 的取值不变；
- `curation-transfer.ts`：`schemaVersion` `z.literal(1)` → `z.literal(2)`。新增必填
  `collectionBookKeys: sortedUnique(semanticKeySchema)` 并要求 `affectedBookKeys ⊆
  collectionBookKeys`；stage `bookKeys` 的既有 superRefine 从对 `affectedBookKeys` 的检查改为对
  `collectionBookKeys` 的检查；`curationTransferArtifactKind` 新增
  `theme_documents`、`connection_candidates`、`connection_disposition_receipt` 三种。
  这是一次真实的 manifest 版本切换，**必须如实声明**——少报它会让 remote confirmation 持续低报
  实际读取的 Book Map 范围（局部更新时读三本却只披露一本）。
  **不新增** ledger、`connectionTransferPolicy` 或第二套字节上限——继续使用现有
  `MAX_CURATION_STAGE_INPUT_BYTES` / `MAX_CURATION_TOTAL_INPUT_BYTES`；
- 更新每个 `computeCurationTransferManifest()` 调用方，分别传入独立推导的
  `collectionBookKeys` 与 `affectedBookKeys`：source-change update 传完整候选书集与变更子集；
  semantic recuration 两者相同；guide-only run 有完整读集与空的 Book Map 写集；
- **让 `priorAuthoritySnapshotHash` 真正具备保护作用。** Task 5 把它写进 catalog，但砍掉 revision
  状态机之后没有任何地方重算它——那样它只是一条记录，挡不住任何东西。补两个检查点，各是一次哈希
  比较，不是状态机：

```ts
/**
 * Recomputed at connections completion (publication SHARED lock) and again inside the final
 * publication EXCLUSIVE lock. A relevant prior relation changing under us invalidates every
 * disposition that was made against the old set.
 */
if (recomputed !== catalog.priorAuthoritySnapshotHash) {
  throw new ConnectionInputsStaleError(
    "connection_inputs_stale：相关历史关系权威已变化，必须重新准备 connections 阶段",
  );
}
```

  两处都失败关闭并要求重新 prepare connections——**不**静默复用旧 disposition，也不尝试局部修补。
  为这两个检查点各写一个测试：在 completion 之前改动一条相关 prior 关系，以及在 completion 之后、
  最终发布之前改动它。

- [ ] **Step 5: Bump contract versions in the same commit**

```ts
export const CONNECTIONS_CONTRACT_VERSION = "2.0.0" as const;   // connection-retrieval.ts
export const QUALITY_REVIEW_CONTRACT_VERSION = "2.0.0" as const; // curation-quality-review.ts
```

`descriptor.ts` 导入这两个常量，不再硬编码。`references/contract.json` 同步为：

```json
{
  "schemaVersion": 1,
  "skillVersion": "2.0.0",
  "profileContractVersion": "2.0.0",
  "promptVersions": {
    "chapterDigest": "1.0.0",
    "bookMap": "1.3.0",
    "connections": "2.0.0",
    "presentations": "1.0.0",
    "viewGuide": "1.0.0",
    "qualityReview": "2.0.0"
  }
}
```

`profileContractVersion` 升到 `2.0.0`，因为 `requirePairAssessment` 被
`requireConnectionDisposition` 取代——这是 profile 合约的机器字段变更，即使三个 profile 的上限数值
没变也必须升版。`references/profiles.md` 的表头「pair assessment」一列同步改为
「connection disposition」。

- [ ] **Step 6: Update the Skill's connection guidance**

在 `references/stages.md` 的 connections 行改为：

| stage | inputs | Agent outputs |
|---|---|---|
| connections | 每主题一份的派生文档、Compiler 生成的跨书主题对候选、相关历史关系 | connections YAML 与 `connection-disposition-receipt.json` |

并在 `SKILL.md` 中加入：

```markdown
Connections: Compiler hands you a candidate list it computed from the existing Book Maps — every
cross-book theme pair when the Collection is small, a retrieved subset when it is large. Disposition
**every** candidate and **every** relevant prior relation exactly once. `no_candidate` with a real
reason is a valid and expected outcome; continuing past the first accepted relation is required.
Never construct the full book, node or theme Cartesian product yourself, and never author a
connection hash — Compiler computes it.
```

在 `references/profiles.md` 的表格下方补一句：上限永远是上限，不是配额；宁可留下有依据的
`no_candidate`，也不要为了填满上限而虚构关系。

- [ ] **Step 7: Validate, run and commit atomically**

```fish
uv run --with pyyaml /Users/yijing/.codex/skills/.system/skill-creator/scripts/quick_validate.py .agents/skills/curate-book-collection
rg -l "requirePairAssessment|pairAssessment|pair-completeness|pair-assessments.json" packages/ .agents/
npx vitest run packages/schema/src/curation-quality-review.test.ts packages/schema/src/curation-transfer.test.ts packages/schema/src/curation-profile.test.ts packages/compiler/src/workflow/curation-transfer.test.ts packages/compiler/src/agent-curation/deterministic-quality.test.ts packages/compiler/src/agent-curation/validate-quality.test.ts packages/compiler/src/agent-curation/validate-book-maps.test.ts packages/compiler/src/agent-curation/validate-connections.test.ts packages/compiler/src/agent-curation/actions.test.ts packages/compiler/src/agent-curation/stage-request.test.ts packages/compiler/src/agent-curation/descriptor.test.ts packages/compiler/src/agent-curation/skill-content-contract.test.ts packages/compiler/src/agent-curation/load-skill-contract.test.ts packages/compiler/src/agent-curation/generic-flow.e2e.test.ts packages/compiler/src/compile/cli.test.ts
npm test
npm run typecheck
git add packages/schema/src/curation-quality-review.ts packages/schema/src/curation-quality-review.test.ts packages/schema/src/curation-transfer.ts packages/schema/src/curation-transfer.test.ts packages/schema/src/curation-profile.ts packages/schema/src/curation-profile.test.ts packages/schema/src/index.ts packages/compiler/src/workflow/curation-transfer.ts packages/compiler/src/workflow/curation-transfer.test.ts packages/compiler/src/agent-curation/deterministic-quality.ts packages/compiler/src/agent-curation/deterministic-quality.test.ts packages/compiler/src/agent-curation/validate-quality.ts packages/compiler/src/agent-curation/validate-quality.test.ts packages/compiler/src/agent-curation/validate-book-maps.ts packages/compiler/src/agent-curation/validate-book-maps.test.ts packages/compiler/src/agent-curation/validate-connections.ts packages/compiler/src/agent-curation/validate-connections.test.ts packages/compiler/src/agent-curation/actions.ts packages/compiler/src/agent-curation/actions.test.ts packages/compiler/src/agent-curation/stage-request.ts packages/compiler/src/agent-curation/stage-request.test.ts packages/compiler/src/agent-curation/descriptor.ts packages/compiler/src/agent-curation/descriptor.test.ts packages/compiler/src/agent-curation/skill-content-contract.test.ts packages/compiler/src/agent-curation/load-skill-contract.test.ts packages/compiler/src/agent-curation/generic-flow.e2e.test.ts packages/compiler/src/compile/cli.ts packages/compiler/src/compile/cli.test.ts .agents/skills/curate-book-collection
git rm packages/schema/src/pair-assessment.ts packages/schema/src/pair-assessment.test.ts
git commit -m "feat(skill): activate connection disposition closure"
```

Expected: PASS；版本激活与消费它的 Skill 在同一个 commit。

---

## Phase C — Snapshot launcher and acceptance

### Task 10: Serve an immutable published snapshot by plain copy

**Files:**

- Create: `packages/compiler/src/publication/snapshot-closure.ts`
- Create: `packages/compiler/src/publication/snapshot-closure.test.ts`
- Create: `packages/compiler/src/publication/serve-snapshot.ts`
- Create: `packages/compiler/src/publication/serve-snapshot.test.ts`
- Create: `scripts/serve-published-collection.ts`
- Create: `scripts/serve-published-collection.test.ts`
- Modify: `packages/web/src/build/published-dist-server.ts`
- Test: `packages/web/src/build/published-dist-server.test.ts`
- Modify: `package.json`
- Modify: `docs/running-the-app.md`

- [ ] **Step 1: Write the failing snapshot tests**

覆盖：

- 快照在**持有 read lock 期间**建立，且复制全过程都在锁内——用一个在复制中途尝试取得 exclusive
  lock 的探针断言它被阻塞到快照完成；
- 快照完成、锁释放之后，exclusive publish 可以进行，而服务器仍然存活；
- 后续 publish 之后，会话内的 index/data/shell 字节保持不变；
- `dist/**` 与 `local-sources/**` 来自同一次持锁快照；
- 无关 Collection 的 route data 与无关书的 local sources 不存在；
- root SPA shell、投影后的 root indices、目标 route data、每个成员 Book 的
  runtime/digest/coverage、发布 Skill 树、全部 content-hashed app assets，以及
  `collectionBookKeys` 对应的全部 source 都存在；
- 投影后的 `data/index.json` 与 `local-sources/index.json` 仍通过既有 runtime Schema，
  且只含目标 route 与成员书；
- `files[]` 每一项都带 `sourceSha256`；纯复制项 `sha256 === sourceSha256`，
  投影项 `sha256 !== sourceSha256`；
- overview / full graph / sources / skill 四条路径都只从快照加载；
- 后续 publish 之后，从快照服务的 source URL 仍保持其 manifest hash；
- symlink、缺失 shell、缺失 route、缺失 asset 在 `ready` 之前 fail closed；
- 缺失或不匹配的 run-bound source URL 在 `ready` 之前 fail closed；
- 复制过程中源字节变化 fail closed；
- `ENOSPC` 返回结构化启动失败并只删除自己已验证的 partial 目录，不触碰权威；
- 关闭时删除快照并关闭端口；
- 启动清理**只**删除 `.work/serve-snapshots/` 的直接子目录，且必须同时满足：`lstat` 非 symlink、
  realpath containment 通过、owner marker 可解析、记录的 pid 已不存活、超过 24 小时；
  未知条目原样保留。

- [ ] **Step 2: Verify failure**

```fish
npx vitest run packages/compiler/src/publication/snapshot-closure.test.ts packages/compiler/src/publication/serve-snapshot.test.ts scripts/serve-published-collection.test.ts packages/web/src/build/published-dist-server.test.ts
```

Expected: FAIL。

- [ ] **Step 3: Implement snapshot creation inside the read lock**

在 `withPublicationReadLock()` 内**全程持锁**完成 1–7 步。纯复制消除的是 hardlink 与 errno 回退
分支，**不是**跨文件一致性问题——复制跨越几十个文件，中途发生 publish 会产出混合两次 publication
的快照，正是要防的东西。

1. 校验 run/action/receipt/build report/dist index 与该 publication 的 local-source manifest；
   目标 `routeKey` 与 `collectionBookKeys` 从 run-bound action/index 解析，不取调用方输入；
2. 建立随机名 `0700` partial 会话目录，写入 owner marker：

```ts
type SnapshotOwnerMarker = {
  readonly sessionId: string;
  readonly pid: number;
  readonly createdAt: string;
};
```

3. 拒绝 symlink 输入，并计算这个精确闭包：

```text
dist/index.html
dist/.vite/manifest.json
dist/data/index.json                                  # projected to target route
dist/data/collections/<routeKey>/**
dist/data/books/<bookKey>.json                        # for every collectionBookKey
dist/data/books/<bookKey>/chapter-digests/**
dist/data/books/<bookKey>/chapter-coverage.json
dist/skills/<routeKey>/**                             # require collection.skillBrowsePath exact match
dist/assets/**                                        # all hashed app/lazy-view assets
local-sources/index.json                              # projected to collectionBookKeys
local-sources/books/<bookKey>/**                      # for every collectionBookKey
```

   校验 `collection.json.bookKeys`、投影索引、Book/local-source 索引与 `skillBrowsePath` containment。
   要求 `skillBrowsePath === "dist/skills/<routeKey>"`，与 Web loader 的 `/skills/<routeKey>/...`
   契约一致；在快照 `dist` 内解析时只剥掉一次前导 `dist/`，绝不拼接第二个 `dist/`。
   服务器对 `action.path` 使用 SPA fallback，不存在按 route 的 HTML 文件。
   不要只靠扫描 `index.html` 发现闭包——lazy view 会请求 `index.html` 未直接引用的 chunk；
4. 用既有 `captureWebAssetInventory()` 校验 shell/manifest/assets，然后**纯复制**闭包内所有文件、
   投影索引与选中的 local sources。不使用 hardlink，因此没有 `EXDEV`/`EPERM`/`ENOTSUP`/`EOPNOTSUPP`
   回退矩阵。实测 `dist` 6.3M、`local-sources` 1.8M，目标闭包是其子集；
5. 对**复制后**的字节计算 SHA；投影文件额外记录来源哈希；
6. 写入并 fsync `snapshot-manifest.json`：

```ts
type SnapshotManifest = {
  schemaVersion: 1;
  sessionId: string;
  runId: string;
  routeKey: string;
  publicationFingerprint: string;
  actionHash: string;
  outputManifestHash: string;
  collectionBookKeys: string[];
  files: Array<{
    root: "dist" | "local-sources";
    path: string;
    bytes: number;
    /** SHA of the bytes actually served from the snapshot. */
    sha256: string;
    /**
     * SHA of the authority file this entry came from. Equal to `sha256` for a plain copy — which
     * doubles as a copy-integrity assertion — so `sha256 !== sourceSha256` is exactly the signal
     * that this file was projected.
     */
    sourceSha256: string;
  }>;
};
```

   `outputManifestHash` 是既有的聚合 publication/build 值。逐文件 SHA 由快照创建计算，
   不要引用一个不存在的持久化 per-dist-file manifest；
7. 校验 manifest 恰好包含这个闭包、每个投影都能通过既有 runtime Schema、
   且没有目标闭包之外的 route/book 出现；
8. 把 partial 重命名为 final，fsync `serve-snapshots` 父目录，返回最终路径并释放锁。

出错时只删除 owner marker 的 sessionId 与 realpath 都匹配当前进程请求的 partial 目录。

- [ ] **Step 4: Implement readiness, lifecycle and bounded scavenging**

Launcher 只接受绝对 workspace、run ID 与 view。把快照的 `dist` 与 `local-sources` 根传给
`published-dist-server`，它绝不能回退到可变的工作区根。绑定 `127.0.0.1:0`，解析投影后的
`/data/index.json`，通过 SPA fallback 取 `action.path`，检查 HTML shell 标记，抽取必需的同源
hashed JS/CSS URL 并要求每个都返回 HTTP 200。从快照解析请求 view 的真实 loader data。
选一个属于当前 run 的 source ref，取其 `/local-sources/...` URL，要求字节与快照 manifest 的 SHA
相符，然后输出：

```ts
type PublishedCollectionReady = {
  status: "ready";
  runId: string;
  routeKey: string;
  publicationFingerprint: string;
  origin: string;
  url: string;
  snapshotId: string;
};
```

孤儿清理的最小安全集，**不得削减**：

```ts
// Automatic deletion requires liveness evidence. If a future change removes the owner marker, it
// must also remove automatic deletion and expose an explicit maintenance command instead.
const SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;
```

- 只枚举 `.work/serve-snapshots/` 的**直接子目录**，不递归查找候选；
- 对每个候选 `lstat`，是 symlink 就跳过；
- `realpath` 必须仍然包含在 `.work/serve-snapshots/` 之内；
- owner marker 必须可解析，且 `process.kill(marker.pid, 0)` 证明该进程已不存活；
- `createdAt` 早于 `SNAPSHOT_TTL_MS`；
- 以上任一条不满足就原样保留，不删除、不报错。

正常关闭时用同一组 marker/sessionId/realpath 检查后删除自己的 final 会话目录。

- [ ] **Step 5: Run and commit**

```fish
npx vitest run packages/compiler/src/publication/snapshot-closure.test.ts packages/compiler/src/publication/serve-snapshot.test.ts scripts/serve-published-collection.test.ts packages/web/src/build/published-dist-server.test.ts packages/compiler/src/actions/open-collection.test.ts
npm run typecheck
git add packages/compiler/src/publication/snapshot-closure.ts packages/compiler/src/publication/snapshot-closure.test.ts packages/compiler/src/publication/serve-snapshot.ts packages/compiler/src/publication/serve-snapshot.test.ts scripts/serve-published-collection.ts scripts/serve-published-collection.test.ts packages/web/src/build/published-dist-server.ts packages/web/src/build/published-dist-server.test.ts package.json docs/running-the-app.md
git commit -m "feat: serve verified immutable Collection snapshots"
```

Expected: PASS。

---

### Task 11: Add minimal trustworthy acceptance

**Files:**

- Create: `fixtures/p1c3/host-turn-acceptance.schema.json`
- Create: `fixtures/p1c3/published-workspace.seed.json`
- Create: `scripts/validate-p1c3-host-acceptance.ts`
- Create: `scripts/validate-p1c3-host-acceptance.test.ts`
- Create: `packages/web/e2e/gate-9-trustworthy-curation.spec.ts`
- Create: `packages/web/e2e/support/p1c3-published-launcher.ts`
- Create: `packages/web/playwright.p1c3.config.ts`
- Modify: `packages/web/package.json`
- Create: `packages/web/scripts/prepare-p1c3-published-e2e.ts`
- Create: `packages/web/scripts/prepare-p1c3-published-e2e.test.ts`
- Modify: `docs/acceptance/2026-08-17-p1-c3.md`

- [ ] **Step 1: Write host-receipt validator tests**

这份脱敏 receipt 是 host acceptance observer 导出的**证据**，不是 `approve-*` 接受的凭证，
仓库 CLI 也不声称它不可伪造。它存储两个用户轮次 ID、有序的 Agent/tool 事件、presentation 路径与
hash、展示字段的 hash、decision 路径与 hash，以及「批准前禁止出现的产物」标志位。
拒绝同轮 presentation/approval、缺少 end-turn 事件、Turn 1 出现语义写入、decision hash 过期，
或缺少路径/选项。不存储 EPUB 正文、完整推理或用户内容。
提交的 acceptance 摘要把仓库保证标为 `workflow_order_only`，把观测到的宿主行为标为
`two_user_turns_observed`。

- [ ] **Step 2: Write dynamic launcher E2E support**

Playwright 启动 `serve:collection`，解析其唯一一行 ready 输出并用 `page.goto(ready.url)`。
`playwright.p1c3.config.ts` 没有固定 `baseURL`、没有 `webServer`，绝不依赖 4173 端口。
teardown 发送 `SIGTERM`、等待退出、证明端口已关闭且快照已删除。

`prepare-p1c3-published-e2e.ts` 不得选用仓库切换前的正式权威。它校验
`fixtures/p1c3/published-workspace.seed.json`、记录其 canonical hash，并用新合同从这份仓库自有的
合成 Book Map/Collection fixture 物化 `.work/e2e/p1c3-workspace/`。它调用真实的 build/publish 路径，
只把 workspace 路径与已发布 run ID 写入 `.work/e2e/p1c3-launch.json`。fixture 含虚构摘要与证据，
不含 EPUB 正文，另含一本无关的书/route 用于测试快照排除。其测试证明准备好的 run 声明
connections 与 qualityReview 均为 `2.0.0` 且能产生 `open_collection`。

在 Web workspace 加入：

```json
"test:e2e:p1c3": "node --import tsx scripts/prepare-p1c3-published-e2e.ts && playwright test --config playwright.p1c3.config.ts"
```

- [ ] **Step 3: Verify tests fail before implementation**

```fish
npx vitest run scripts/validate-p1c3-host-acceptance.test.ts packages/web/scripts/prepare-p1c3-published-e2e.test.ts
```

Expected: FAIL。

- [ ] **Step 4: Implement the published journey**

用真实 route loader，从同一个 launcher 快照打开四条 run-bound 路径：`overview`、`full_graph`、
`sources`、`skill`。验证关系数量与索引一致、一条 accepted relation 的两书证据、发布的 owner Skill
内容、一条从快照服务且 hash 符合预期的 source 链接、390px 无溢出、键盘导航，以及没有
serious/critical 无障碍违规。断言快照 manifest 含这些旅程实际请求的 Book runtime/digest/coverage、
Skill 与 asset 文件。合成 workspace 另含一本无关的书/route；断言两者都不出现在快照 manifest 中。

- [ ] **Step 5: Perform one real two-turn host acceptance**

使用一份干净的非 negotiation EPUB 语料：

```text
Turn 1: 把这个目录里的 EPUB 做成一个 deep 知识库，完成后打开页面。
Turn 2: 确认，使用你展示的 Collection 名称和 Skill 路径。
```

Turn 1 之后断言 presentation 存在，且不存在 decision、语义生成、传输、curation 或 Skill 输出。
额外断言 Turn 1 的输出**文本**里出现了 `skillDestinationChoices` 中的候选路径——这是故障 1 的
直接验收点。私有 receipt 存到 `.work/p1c3/host-turn-acceptance.json`；只提交 PASS 摘要、run ID、
轮次 ID 与 hash。除非真的发生了两个用户轮次，否则标记 `NOT RUN`。

- [ ] **Step 6: Run and commit**

```fish
npx vitest run scripts/validate-p1c3-host-acceptance.test.ts packages/web/scripts/prepare-p1c3-published-e2e.test.ts
npm run build
npm run test:e2e:p1c3 --workspace @bkg/web -- gate-9-trustworthy-curation.spec.ts
git add fixtures/p1c3/host-turn-acceptance.schema.json fixtures/p1c3/published-workspace.seed.json scripts/validate-p1c3-host-acceptance.ts scripts/validate-p1c3-host-acceptance.test.ts packages/web/e2e/gate-9-trustworthy-curation.spec.ts packages/web/e2e/support/p1c3-published-launcher.ts packages/web/playwright.p1c3.config.ts packages/web/package.json packages/web/scripts/prepare-p1c3-published-e2e.ts packages/web/scripts/prepare-p1c3-published-e2e.test.ts docs/acceptance/2026-08-17-p1-c3.md
git commit -m "test: verify trustworthy Collection curation journey"
```

Expected: 自动化测试 PASS；人工 receipt 诚实标记 PASS 或 NOT RUN。

---

## Phase D — Formal data migration after Phase A–C is stable

Phase D 在 Tasks 1–11 于同一发布分支上通过全部新合同单元/集成测试之后开始。因为本次开发切换有意
使旧的正式 lock 失效，Tasks 9–11 不得单独合并或部署。Task 12 迁移正式权威后再跑完整回归，
只有由此产生的分支才可合并。数据迁移与代码/Skill 合同激活保持为**不同的 commit**，
使其 diff 与回滚边界保持可审计。

### 先把代码集成回 authority workspace

Tasks 1–11 在从已提交基线创建的独立 worktree 中进行，而 `negotiation-collection--f3dc36`
与 `curation/books/negotiation/` 都是**未跟踪**数据，只存在于原始 workspace
`/Users/yijing/projects/books-to-knowledge-graph`。干净 worktree 里没有这个 Collection，
Task 12 的 `update negotiation-collection--f3dc36` 在那里必然失败。

**先提交本计划文档本身**，否则原 workspace 里未跟踪的 plan 文件会和实现分支中的同路径文件冲突：

```fish
cd /Users/yijing/projects/books-to-knowledge-graph
git add docs/plans/2026-08-17-p1-c3-confirmation-and-connection-closure.md
git commit -m "docs: add P1-C3 confirmation and connection closure plan"
```

然后按以下六步处理脏文件。**「路径有交集」本身不是错误**——本次 recuration 会合法地重新生成
`curation/books/advantage/chapter-digests.lock.json`,而那正是当前那个脏文件，把交集一律视为错误会
把 Phase D 永久锁死。真正无法事后区分的是「这个文件变了是因为本次 run」还是「它本来就带着一个
来历不明的旧改动」，所以要在 recuration **之前**把后者消灭掉：

1. **记录初始脏文件。** 分别记录 tracked、staged 与 untracked 路径，合并成不依赖
   `git status --porcelain` 文本列位置的规范路径清单；同时记录 publication 之前已经存在的 transaction
   目录，以便之后唯一识别本次 publication 的 durable journal：

```fish
begin
    git diff --name-only
    git diff --cached --name-only
    git ls-files --others --exclude-standard
end | sort -u > /private/tmp/bkg-phase-d-initial-dirty.txt
if test -d .work/releases/transactions
    find .work/releases/transactions -mindepth 1 -maxdepth 1 -type d -print | sort > /private/tmp/bkg-phase-d-transactions-before.txt
else
    printf '' > /private/tmp/bkg-phase-d-transactions-before.txt
end
git stash list
```

2. **对可能被 publication 重写的既有脏文件，操作者明确选择「单独提交」或「恢复」。** 当前已知的是
   `M curation/books/advantage/chapter-digests.lock.json`。它落在本次 publication 的写入范围内，
   因此必须现在处理：要么作为独立 commit 提交并附上理由，要么 `git restore` 回退。
   **不要**把这个判断留到 recuration 之后——那时已经无法区分两种来源。
3. **重新记录「仍需保护的脏文件清单」**，即处理完第 2 步后剩下的、与本次 publication 无关的脏文件
   （`packages/compiler/src/skill/build-skill.ts`、`parser/books_to_kg/epub/container.py`、`.tmp/` 等）。
   同时明确要求 Phase D 期间不要在 authority workspace 并发编辑文件；否则事后无法把新的人工作业与
   publication 输出可靠地区分：

```fish
begin
    git diff --name-only
    git diff --cached --name-only
    git ls-files --others --exclude-standard
end | sort -u > /private/tmp/bkg-phase-d-protected.txt
```

4. **确认未跟踪 authority 完好并合并代码，然后执行 recuration。** 确认
   `curation/books/negotiation/`、`curation/collections/negotiation-collection--f3dc36/`、
   `.agents/skills/negotiation-collection/` 仍在；把 Tasks 1–11 的实现分支合并或 cherry-pick 进来
   ——**只带代码与 fixture，不带任何 `.work` 或 worktree 候选产物**；重新跑一次
   `npm test && npm run typecheck && npm run build`，确认新合同在带有这些未跟踪数据的环境下同样通过。
5. **只 stage 本次 publication 新产生、且落在实际 transaction target inventory 内的文件。**
   当前 `workflowPublicationReceiptSchema` **没有**逐文件 `outputs[]`；它只记录
   `nonReceiptTargetHashes[{targetId, hash}]`。因此不得编造 `.outputs[].relativePath`，也不能声称
   receipt 本身能给出 staging 路径。真正持久化 `{id, kind, relativePath}` 的是
   `.work/releases/transactions/<txnId>/journal.json`。Step 8 用第 1 步记录的 transaction 目录基线唯一
   找出本次 fresh publication 新增的 journal，从其 `targets[].relativePath` 建立 target-root inventory；
   再取「publication 后的 Git 变更 − 第 3 步 protected 清单」，机器验证每条候选路径等于某个 target
   root 或位于其目录下，最后才精确 stage。若没有恰好一个新 transaction，停止调查，不猜测 latest。
   不使用 `git add curation/books/advantage` 这类目录级命令。
6. **commit 前断言 staged diff 与第 3 步的保护清单无交集**：

```fish
git diff --cached --name-only | sort > /private/tmp/bkg-phase-d-staged.txt
comm -12 /private/tmp/bkg-phase-d-staged.txt /private/tmp/bkg-phase-d-protected.txt
```

   输出必须为空。非空则停止，不要提交。

这样本次合法重新生成的 `chapter-digests.lock.json` 可以提交，但不会混入无法解释的旧内容。
Task 12 结束后不要把 worktree 删掉，直到 Step 7 的完整回归通过。

### Task 12: Recurate and publish the negotiation Collection

**Files:**

- Modify through workflow only when risk review justifies it: `curation/books/{advantage,harvard,negotiation}/**`
- Modify through workflow only: `curation/collections/negotiation-collection--f3dc36/**`
- Modify through publication only: `.agents/skills/negotiation-collection/**`
- Finalize: `docs/acceptance/2026-08-17-p1-c3.md`

- [ ] **Step 1: Record migration inventory**

记录私有 run ID、当前三条关系、98 个节点的清单与受影响的正式 route。不提交 `.work`、EPUB 正文或
私有 assessment。旧私有 run 不恢复。Step 8 将从本次 fresh publication 的 durable transaction journal
读取精确 `{id, kind, relativePath}`；不要把 receipt 的 `nonReceiptTargetHashes[].targetId` 误当作路径——
receipt 当前没有保存 `relativePath`。

- [ ] **Step 2: Start a fresh update under the new contract**

```fish
set bkg_workspace /Users/yijing/projects/books-to-knowledge-graph
set bkg_prepare_response (uv run --directory parser books-to-knowledge-graph update negotiation-collection--f3dc36 --recurate --profile deep --workspace $bkg_workspace --json | string collect)
set bkg_run_id (printf '%s' $bkg_prepare_response | jq -r '.runId')
```

只依据结构化 `status`、`nextAction`、`runId`、`requestPath`、`targetRouteKey` 分支。
这是一次纯语义 recuration：复用全部 active compiled Book Package。**本计划不包含 book identity
versioning**——若这次扫描发现 Parser/Book Package/Anchor Resolver 漂移，停止并按
`docs/plans/<date>-book-identity-versioning.md` 处理，不要在这里强行 `--rebuild` 或就地改写
active key。

v5 之后语义 recuration **不再**进入 `awaiting_recuration_confirmation`。预期的首个结构化状态是
`{ status: "awaiting_generation_review", nextAction: "present_generation_confirmation" }`。
若实际返回的仍是 `awaiting_recuration_confirmation`，说明 Task 3 的删除没有覆盖
`update-coordinator.ts` 的 recuration 分支——停止并回到 Task 3 修复，不要在这里手工绕过。

- [ ] **Step 3: Prove the single merged confirmation pause**

一次 presentation 同时展示：recuration 的原因（`causes`）与影响范围、精确书单、
`.agents/skills/negotiation-collection` **以及全部 `skillDestinationChoices`**、profile 与执行配置。
用户只确认一次。展示后结束当前 turn；只有在真实的后续用户确认之后才继续。
私下记录 presentation/decision hash。

- [ ] **Step 4: Repair the weak Book Map**

用风险事实复核 negotiation 那个覆盖全部 12 个节点的单一主题、重复的章节模板方法与泛化摘要。
只做语义上站得住的主题拆分，收敛重复流程，把章节特有知识留在 ChapterDigest 中，
反复重提直到质量事实与聚焦复核通过。预期结果是 negotiation 从 1 个主题变成若干个主题——
这直接把跨书主题对从 65 提高到约 125，仍在 exhaustive 模式内。

fixture v1 有意不引用 negotiation 的任何主题，所以本步骤**不会**弄坏黄金测试，也不要在这里顺手改
fixture。v2 升级是 Task 13，在正式 authority 提交之后单独执行。

- [ ] **Step 5: Recurate connections from the candidate list**

确认：每个主题都进入了 scoped 全局目录；候选模式为 `exhaustive`；每个跨书主题候选与每条相关历史
关系都恰好有一次 disposition；最终关系由证据决定而不是由目标数量决定。
语义 recuration 把三本书都声明为可写，但实际 Book Map 编辑应限于风险标记的内容
（当前是 negotiation），除非同一次复核产生了要求改动 advantage 或 harvard 的证据。
检索始终读取全部三个候选 `collectionBookKeys`。

- [ ] **Step 6: Publish and open the snapshot**

```fish
npm run serve:collection -- --workspace $bkg_workspace --run-id $bkg_run_id --view full_graph
```

Expected: canonical ready JSON，带绝对随机端口 URL 与 snapshot ID。在报告「已打开」之前，
验证浏览器导航与一条来自同一快照的 hash-bound source 链接。

- [ ] **Step 7: Run full regression**

```fish
npm test
env UV_CACHE_DIR=/private/tmp/bkg-p1c3-final-uv-cache uv run --directory parser pytest -q
npm run typecheck
npm run lint
npm run build
npm run test:e2e:published --workspace @bkg/web
npm run test:e2e:p1c3 --workspace @bkg/web -- gate-9-trustworthy-curation.spec.ts
git diff --check
```

Expected: PASS。

- [ ] **Step 8: Commit only formal outputs**

**不使用目录级 `git add`。** 当前 publication receipt 不含逐文件路径；先构造 publication 之后的完整
Git 变更路径集合，减去 Phase D 开始前已记录的 protected 路径。逐项检查候选路径均落在 Step 1 记录的
fresh transaction journal 的 target-root inventory 内；任何越界路径都停止并调查。检查通过后，以
fish 循环逐个 stage，再执行上面第 6 步的保护清单断言。唯一允许不属于 transaction target 的路径是
本任务明确要求更新的 `docs/acceptance/2026-08-17-p1-c3.md`；它按精确路径单独放行，不扩展成 docs
目录白名单：

```fish
# workflow-receipt.json has target hashes, not `.outputs[].relativePath`; the durable transaction
# journal is the authority for target roots. A fresh, non-concurrent publication must add exactly
# one transaction directory. Never guess "the latest" if that condition is false.
find .work/releases/transactions -mindepth 1 -maxdepth 1 -type d -print | sort > /private/tmp/bkg-phase-d-transactions-after.txt
comm -13 /private/tmp/bkg-phase-d-transactions-before.txt /private/tmp/bkg-phase-d-transactions-after.txt > /private/tmp/bkg-phase-d-new-transactions.txt
test (count (cat /private/tmp/bkg-phase-d-new-transactions.txt)) -eq 1; or begin
    echo "Expected exactly one fresh publication transaction" >&2
    exit 1
end
set bkg_transaction_dir (cat /private/tmp/bkg-phase-d-new-transactions.txt)
test -f "$bkg_transaction_dir/CLEANUP_COMPLETE"; or begin
    echo "Fresh publication transaction has not completed cleanup" >&2
    exit 1
end
jq -e '.status == "cleanup_intent" and (.targets | length > 0)' "$bkg_transaction_dir/journal.json" >/dev/null
jq -r '.targets[].relativePath' "$bkg_transaction_dir/journal.json" | sort -u > /private/tmp/bkg-phase-d-target-roots.txt

begin
    git diff --name-only
    git diff --cached --name-only
    git ls-files --others --exclude-standard
end | sort -u > /private/tmp/bkg-phase-d-after.txt
comm -23 /private/tmp/bkg-phase-d-after.txt /private/tmp/bkg-phase-d-protected.txt > /private/tmp/bkg-phase-d-candidates.txt

# Validate every candidate against the journal target roots. Do not continue if any path is outside
# them or if a concurrent human edit occurred during Phase D.
while read -l bkg_output_path
    if test "$bkg_output_path" = "docs/acceptance/2026-08-17-p1-c3.md"
        continue
    end
    set bkg_path_allowed false
    while read -l bkg_target_root
        if test "$bkg_output_path" = "$bkg_target_root"; or string match -q "$bkg_target_root/*" "$bkg_output_path"
            set bkg_path_allowed true
            break
        end
    end < /private/tmp/bkg-phase-d-target-roots.txt
    if test "$bkg_path_allowed" != true
        echo "Path is outside publication transaction targets: $bkg_output_path" >&2
        exit 1
    end
end < /private/tmp/bkg-phase-d-candidates.txt

while read -l bkg_output_path
    if test "$bkg_output_path" = "docs/acceptance/2026-08-17-p1-c3.md"
        continue
    end
    test -n "$bkg_output_path"; and git add -- "$bkg_output_path"
end
git add -- docs/acceptance/2026-08-17-p1-c3.md
git diff --cached --name-only | sort > /private/tmp/bkg-phase-d-staged.txt
comm -12 /private/tmp/bkg-phase-d-staged.txt /private/tmp/bkg-phase-d-protected.txt
git status --short
```

`comm` 输出必须为空，且 staged 清单中不得出现 `.tmp`、`.work`、EPUB 或原始段落文件。确认后：

```fish
git commit -m "fix(curation): recurate negotiation semantic connections"
```

---

### Task 13: Raise the golden fixture to v2 with stable negotiation themes

只有在 Task 12 的正式 authority **已经提交**之后才执行——此时 negotiation 的新主题 key 才是稳定的、
已进入 HEAD 的事实。这是一次真实的、经过 review 的 fixture 版本升级，正是 v1 `policy` 字段所约束的
流程本身。

**Files:**

- Modify: `fixtures/connections/golden-theme-pairs.json`
- Modify: `fixtures/connections/README.md`
- Modify: `packages/compiler/src/agent-curation/golden-fixture.ts`
- Test: `packages/compiler/src/agent-curation/golden-fixture.test.ts`
- Modify: `docs/acceptance/2026-08-17-p1-c3.md`

- [ ] **Step 1: Confirm the new theme keys are committed**

```fish
git log --oneline -1 -- curation/books/negotiation/book-map.yaml
awk '/^themes:/{f=1;next} /^items:/{f=0} f && /^  - key:/{print $3}' curation/books/negotiation/book-map.yaml
```

Expected: 该文件已在 HEAD 中，且列出 Task 12 拆分后的多个主题 key。若仍只有一个主题，停止——
Task 12 Step 4 没有真正完成。

- [ ] **Step 2: Bump the version constant and the HEAD-book allowlist**

```ts
export const GOLDEN_FIXTURE_VERSION = 2 as const;
```

`goldenThemePairFixtureSchema` 的 `version` 改为 `z.literal(2)`；
Task 6 那条「引用的 theme/source key 必须存在于已提交 Book Map」的测试，其加载列表从
`["advantage", "harvard"]` 扩展为三本书。

- [ ] **Step 3: Add negotiation samples by hand**

新增至少三条样本：一条 `positive_similar_wording`、一条 `positive_different_wording`、
一条 `hard_negative`,全部使用 negotiation 的**新**主题 key 与真实 sourceRef，
并各自写明人类挑选理由与两侧证据。v1 的六条样本原样保留、不得改动。

- [ ] **Step 4: Run and commit as its own reviewed change**

```fish
npx vitest run packages/compiler/src/agent-curation/golden-fixture.test.ts packages/compiler/src/agent-curation/lexical-retrieval.test.ts packages/compiler/src/agent-curation/connection-fixture.integration.test.ts
npm test
git add fixtures/connections/golden-theme-pairs.json fixtures/connections/README.md packages/compiler/src/agent-curation/golden-fixture.ts packages/compiler/src/agent-curation/golden-fixture.test.ts docs/acceptance/2026-08-17-p1-c3.md
git commit -m "test: raise golden theme-pair fixture to v2"
```

Expected: PASS。若新样本导致检索测试失败，**修检索规则或重新人工挑选样本**，不要下调阈值。
这个 commit 必须独立于 Task 12 的 authority commit，使 fixture 变更的 diff 与 review 边界清晰可查。

---

## Follow-up plans（本计划完成后各自独立实施）

两份后续计划的素材保留在
`docs/plans/2026-08-13-p1-c3-trustworthy-orchestration-and-connection-discovery.md`，不要删除该文件。

1. **`docs/plans/<date>-book-identity-versioning.md`** — 来源于 transcript 中「同一 run 重开三次」的
   真实故障：工作区已有 Collection 复用 advantage/harvard，发布候选要求共享 bookKey 的 Book Map
   保持同一身份。素材见旧计划 Task 2 与 Task 4 中的 identity 部分：
   `deterministic_exact_source` 匹配、`reuse_active` / `isolated_rebuild`、版本键派生、
   `duplicate_source_identity_in_collection`。**触发条件**：出现第二个共享书的 Collection，
   或 Parser/Book Package/Anchor Resolver 指纹漂移。
2. **`docs/plans/<date>-connection-scale-recovery.md`** — 触发条件是
   `connection_theme_pair_budget_exceeded` 在真实 Collection 上被抛出。素材见旧计划 Task 6/8：
   分片、partition manifest、逐片 receipt、revision substate 与 transfer ledger。
   届时应先重新评估：本计划已把 payload 从 O(B²)（每个书对重复携带两侧主题文档）降为 O(B)
   （每个主题一份），原计划中大部分字节压力已经消失。

---

## Final acceptance checklist

- [ ] 一句自然语言的文件夹请求即可到达持久化的 confirmation，无需 workflow flag 或 Skill 根目录知识。
- [ ] Presentation 展示精确书单、选中的 `skillOutputPath` **以及全部 `skillDestinationChoices`**，
      然后 Agent 结束当前 turn。
- [ ] 修订后的 presentation 回到 `awaiting_generation_review`，被重新展示并再次结束 turn 之后，
      修订后的配置才可批准。
- [ ] Compiler 强制 presentation-before-decision 顺序；acceptance 摘要诚实标为
      `workflow_order_only`，不声称 host-turn 认证。
- [ ] 持久化的 presentation 文件**就是**一个严格的 `GenerationConfirmationShown`，没有额外字段、
      没有第二套 hash；workflow 记录的 `presentationHash` 等于该文件自身的 `shownHash`。
- [ ] presentation 由 Compiler 以 `wx` + fsync 写入；同 revision 同字节幂等成功（崩溃恢复），
      同 revision 不同字节硬失败。
- [ ] approve 只读 run 状态记录的精确 `presentationRevision`，**从不**扫描 confirmations 目录取最高
      revision；调用方无法提供任意 presentation 文件路径。
- [ ] presentation 路径只由通过 `runIdSchema` 的 runId 派生，且 confirmations 目录经过 symlink 与
      containment 检查。
- [ ] v5 删除了 `awaiting_recuration_confirmation` / `confirm_recuration`；语义 recuration 与 build
      走同一个 generation presentation，用户只确认一次。
- [ ] `docs/product/product-spec.md` 的 Decision 96 已**就地**标记被 122a 取代；规格中不存在把旧状态
      当作有效状态的语句。Decision 122 如实声明五项切换。
- [ ] `awaiting_generation_review` 携带 `generationRequestHash`；`present-confirmation` 先校验请求
      文件重算 hash 等于它，才构造 shown 对象。（`awaiting_confirmation` 本来就有这个字段。）
- [ ] 旧 recuration 状态的语义字段全部迁入 `recurationContext`（reason 五项、两个 descriptor
      fingerprint、`profileTransition`、`recurationRequestHash`）并由 `shownHash` 保护；
      `recurationDecision` 已删除，仓库中不存在第二个决定对象。
- [ ] `recurationRequestHash` 由 canonical recuration payload 重算，并与 request 文件及 context 三方
      一致；它不是只被复制进 presentation 的装饰字段。
- [ ] `generationDecision` 持久化 `presentationHash` 与 `presentationRevision`，run 离开
      `awaiting_confirmation` 之后审计链仍然完整。
- [ ] presentation 的祖先 symlink 检查与 `run-store.ts` 共用**一份**实现；run 目录必须已存在
      （presentation store 不创建它）；只以非 recursive 方式创建缺失的 `confirmations` 叶目录；
      读写前对目标文件 `lstat` 拒绝 symlink 与非普通文件，并施加字节上限。
- [ ] approve 断言 `relativePath === run.presentationRelativePath`，而不只是 revision 数字对得上。
- [ ] Skill destination 返回**全部**安全合法选项（existing 与 creatable 皆列出），只标一个
      recommended；不因存在某个 root 而隐藏其余选项。
- [ ] 一次跨两个宿主 turn、但只有一个 approval decision 的真实确认观察到：后一轮批准之前不存在
      语义生成、传输、curation、decision 或 Skill 输出，且第一轮输出中出现了候选落点路径。
- [ ] Skill 落点在修订与批准时都被重新校验。
- [ ] 没有引入第二份持久化的主题语义画像。
- [ ] 每个当前主题恰好产生一份 scoped 派生文档；两本书使用相同本地 theme key 时不冲突；
      同一份文档不因参与多个书对而重复。
- [ ] 书对闭包永远基于候选 `collection.yaml.bookKeys`；`affectedBookKeys = ["negotiation"]` 的
      局部更新不再把跨书关系判为非法。
- [ ] 当前三本书语料判定为 `exhaustive` 模式并产生 65 条 theme-pair disposition；
      negotiation 修复后为 125 条。
- [ ] 超过 `EXHAUSTIVE_THEME_PAIR_LIMIT` 时只更换候选生成函数；disposition Schema、receipt 与
      闭包验证器只有一份实现。
- [ ] 编码后的请求超过现有 stage/total 上限时以 `connection_theme_pair_budget_exceeded` 诚实阻断，
      不静默截断，也不新造 1 MiB 上限或 ledger。
- [ ] 黄金 fixture 在任何检索代码之前冻结提交；其 `policy` 字段与校验器共同禁止为通过测试而修改。
- [ ] fixture v1 只引用已提交到 HEAD 的 advantage/harvard 主题，因此在干净 worktree 中可运行；
      negotiation 样本留到 Phase D 之后由独立 reviewed commit 以 v2 加入。
- [ ] 三类 fixture 样本的期望强度不同：相近措辞必须由确定性检索召回（Task 7）；异词正样本必须出现在
      「确定性检索 ∪ Agent supplement」的合并集合中，hard negative 最终 disposition 不为 accepted
      （两者都在 Task 8 的集成测试里）。Task 7 **没有**提交任何 `it.todo`。
- [ ] 异词样本那条测试在代码注释与名称中明确标为 **contract coverage**，并写明它不构成真实 Agent
      语义召回的证据——supplement 是手写 fixture，任何离线测试都无法证明召回能力。
- [ ] fixture 测试**实际加载**已提交的 Book Map，验证每个 theme key、source key 与证据 scope 真实
      存在；而不是只断言 bookKey 属于某个白名单。
- [ ] `priorAuthoritySnapshotHash` 在 connections completion（shared lock）与最终 publication
      （exclusive lock）两处各重算一次，变化则 `connection_inputs_stale` 失败关闭并要求重新
      prepare connections；它不是一条只写不读的记录。
- [ ] `agentSupplementThemePairs` 使 retrieval 模式下 Agent 真的能新增候选；Compiler 校验后合并并
      计算最终候选集合，supplement 的 `origin` 记为 `agent_supplement` 而非伪装成 `retrieval`；
      exhaustive 模式拒绝任何 supplement。
- [ ] `connection-retrieval.ts` 只新增 `scopedThemeRefSchema` 与 `scopedPriorRefSchema`；
      node/source ref 复用 `refs.ts` 既有的字符串 Schema，barrel 无重名导出。
- [ ] `curationProfileContractSchema` 的 `requirePairAssessment` 已被 `requireConnectionDisposition`
      取代，`profileContractVersion` 升到 `2.0.0`，仓库中不再有指向 pair assessment 的机器字段。
- [ ] `curationTransferManifestSchema` 如实升到 `schemaVersion: 2` 并声明 `collectionBookKeys` 与三种
      新 artifact kind；remote confirmation 不再低报实际读取的 Book Map 范围。
- [ ] 每个候选与每条相关历史关系恰好一次 disposition；覆盖完整时零条 accepted relation 合法。
- [ ] 每条 accepted 最终 connection 与严格的 proposed/prior payload 精确相等；hash 由 Compiler
      而非 Agent 计算。
- [ ] 弱 Book Map 只把被标记的 theme/item 送去语义复核；重复启发式本身不是硬门禁。
- [ ] Launcher 在快照建立**全程**持有 publication shared lock，快照完成并释放锁之后才开始服务。
- [ ] 快照使用纯复制，没有 hardlink 或 errno 回退分支；`files[]` 每项都带 `sourceSha256`，
      投影项是唯一 `sha256 !== sourceSha256` 的项。
- [ ] ready 与 E2E 覆盖来自同一个不可变快照的 overview/full_graph/sources/skill，
      含投影索引、目标 route data、成员 Book runtime/digest/coverage、Skill、assets
      与一条 hash 验证过的 local-source URL；无关 route/book 数据不存在。
- [ ] 自动孤儿清理只处理直接子目录，且同时满足非 symlink、realpath containment、marker 可解析、
      pid 已不存活与 TTL 超时；任何一条不满足即原样保留。
- [ ] Schema、Skill 与 descriptor 在同一 commit 内激活各自的新合同；旧 run 不迁移。
- [ ] 本计划的任何 commit 都不含 `isolated_rebuild`、`book-pair-selection-*`、
      `connection-partition-manifest`、`connection-progress.json` 或 `connection-transfer-ledger`。
- [ ] Phase D 先提交本计划文档，再按六步处理脏文件：记录初始脏文件 → 操作者对
      publication 范围内的既有脏文件明确选择单独提交或恢复 → 重新记录保护清单 → 执行 recuration →
      唯一识别本次 fresh transaction journal → 从 publication 后 Git 变更中减去保护清单、核对每条
      候选路径均属于 journal 的 `targets[].relativePath` 后精确 stage → 断言 staged diff 与保护清单
      无交集。不得读取不存在的 `workflowReceipt.outputs[]`，也不得在出现多个新 transaction 时猜测
      latest。
- [ ] Task 12 不使用目录级 `git add`；本次合法重新生成的
      `curation/books/advantage/chapter-digests.lock.json` 可以提交，但不混入无法解释的旧内容。
- [ ] fixture v2（Task 13）作为**正式 authority 提交之后**的独立 reviewed commit 执行，
      v1 的六条样本原样保留。
- [ ] 真实两轮 receipt、随机端口 Playwright 与完整回归都通过之后，才提交正式 recuration。

## Reviewer rejection rules

拒绝这样的实现：

- 只靠强化自然语言指令来解决 confirmation；
- 在 `GenerationConfirmationShown` 上再叠加一个 `presentationHash` 之类的字段——strict Schema 会拒绝
  它，而 `computeShownHash()` 又会把它折进它本该保护的那个 hash；
- 让 approve 扫描 confirmations 目录取最高 revision，而不是读 run 状态记录的精确 revision；
- 允许调用方向 approve 动作提供任意 presentation 文件路径；
- 从未经 `runIdSchema` 校验的 runId 派生文件路径；
- 允许修订后的 presentation 未经重新展示就可批准；
- v5 之后仍保留 `awaiting_recuration_confirmation`，或让语义 recuration 需要两次用户确认；
- 只追加新 Decision 而不修改 Decision 96，让正式规格同时要求保留和删除同一个状态；
- 把 `recurationDecision` 一起迁移过去，或以任何形式保留第二个决定对象；
- 让 `awaiting_generation_review` 缺少 `generationRequestHash`，使「进入 review 后、展示前」这段窗口
  没有 run 内可比对的哈希；
- `generationDecision` 不记录 `presentationHash` / `presentationRevision`，使 run 离开
  `awaiting_confirmation` 后审计链断掉；
- 对 run 目录 `realpath` 之后再比较（那是解析 symlink 而不是拒绝它），或不逐级检查祖先；
- 让 presentation store 用 `recursive: true` 创建 run 目录；
- 在 `open("wx")` 拿到 `EEXIST` 之后直接 `readFile()`，从而跟随预埋的 symlink；
- 只比对 revision 数字而不断言 `relativePath === run.presentationRelativePath`；
- Skill destination 只返回一个既定路径，或因存在某个 root 就隐藏其余合法选项；
- 声称 Compiler 能在没有不可伪造 host capability 的前提下证明后续宿主用户轮次；
- presentation 不展示 `skillDestinationChoices`，或只展示一个既定路径；
- 生成第二份持久化语义画像，或重复携带主题文档使字节回到 O(B²)；
- 使用不带 book/route scope 的裸 theme/prior key；
- 用 `affectedBookKeys` 而不是候选 `collection.yaml.bookKeys` 推导 Collection 级检索或书对闭包；
- 把书对笛卡尔积序列化出来当作完整性证明；
- 在小 Collection 上跳过 exhaustive 枚举，或让两种模式各有一套 disposition 验证器；
- 为了让测试通过而修改黄金 fixture 的阈值、样本或 rationale；
- 在检索实现之后才补写 fixture；
- 让 fixture 引用未跟踪、不在 HEAD 中的 Book Map（干净 worktree 里根本不存在）；
- 只断言 fixture 的 bookKey 属于某个白名单，而不实际加载 Book Map 验证 theme/source key 存在；
- 提交 `it.todo` 并把它当作已覆盖；
- 把硬编码 supplement 的测试描述成真实 Agent 语义召回能力的证据；
- 把 `priorAuthoritySnapshotHash` 写进 catalog 却从不重算，使它成为一条只写不读的记录；
- 在 Phase D 使用目录级 `git add`,或把「路径交集」一律当作错误从而永久锁死 Phase D；
- 要求纯词法检索器召回「词面几乎不重叠」的异词样本——那是不可能满足的合约，只会逼人调 fixture；
- 让 retrieval 模式下的 Agent 无处提交补充候选，或把 supplement 的 `origin` 伪装成 `retrieval`；
- 在 `connection-retrieval.ts` 中重新定义 `refs.ts` 已有的 `scopedNodeRefSchema` /
  `scopedSourceRefSchema`，制造 barrel 重名导出，或用对象形 ref 去比对真实 `connectionSchema` payload；
- 从 `knowledge.ts` 导入 `connectionSchema`（它在 `collection-curation.ts`）；
- 删除 pair assessment 却把 `requirePairAssessment` 留在 profile 合约里；
- 为了维持「切换次数」的数字而隐瞒 transfer manifest 或 profile 合约的版本变更；
- 静默截断超限请求，而不是以结构化错误阻断；
- 在本计划中引入分片、partition manifest、revision 状态机、transfer ledger 或新的 1 MiB 上限；
- 在本计划中引入 book identity versioning 或 `isolated_rebuild`；
- 使用固定的最低关系数量；
- 信任 Agent 撰写的质量计数或 connection hash；
- 接受与 receipt 中完整严格 proposed/prior payload 不一致的最终 connection；
- 在整个浏览会话期间持有 publication shared lock；
- 在快照复制过程中释放锁，或只对部分文件持锁；
- 从可变权威服务 `local-sources` 而 HTML/data 来自快照；
- 快照 manifest 缺少 `sourceSha256`，使投影文件无法证明来自当前 publication；
- 在没有存活证据的情况下自动删除孤儿目录，或递归查找删除候选；
- 把无关 route/book 复制进会话快照而没有声明闭包理由；
- 遗漏四种 open view 之一所需的成员 Book runtime/digest/coverage、发布 Skill 树、投影 root index
  或 lazy-view asset；
- 声称与旧私有 run 兼容却没有明确的迁移合同；
- 把相对 route 或未经验证的 URL 当作已打开的页面上报。
