# Collection Skill 行为评测协议

本文是 Gate 8c 的 Agent 执行边界。它描述评测完整性，不实现 Schema、CLI 或 store。

## 不可泄漏与隔离

每个 case 的 producer 和 reviewer 都必须使用新的 fresh Agent task/conversation。宿主必须实际提供
`filesystem allowlist`；只有提示词约束不算隔离。无法执行 allowlist 时，结果必须是
`isolation_unavailable`，不能把该 case 标为通过。

Producer 只读取本次 attempt 的 request、producer contract 和绑定 Skill，只写固定 submission；reviewer
只读取自己的 request、review contract 和 review input，只写固定 review。producer contract 与 instructions
不得向执行 Agent 泄漏 expectedOutcome、intent、evidence selector、allowed sources 或 rubric。

执行根目录中的路径必须是绝对、规范化路径。Producer 和 reviewer 的 `executionRoot` 自身必须是 absolute、canonical、no symlink；
所有 containment 判断都基于对应的 canonical executionRoot。Producer 的 `requestPath`、`submissionContractPath`、`skillRoot`、
`submissionPath` 必须全部位于 `executionRoot` 内；reviewer 的 `requestPath`、`reviewContractPath`、`reviewInputPath`、
`reviewPath` 也必须全部位于自己的 `executionRoot` 内。canonicalization 后拒绝 symlink、executionRoot 外路径以及
allowlist 之外的 unexpected paths。Producer 的 read allowlist 精确为
`[requestPath, submissionContractPath, skillRoot]`，write allowlist 精确为 `[submissionPath]`；reviewer
的 read allowlist 精确为 `[requestPath, reviewContractPath, reviewInputPath]`，write allowlist 精确为
`[reviewPath]`。宿主在启动和接受结果前写入私有 isolation receipt，并绑定 canonical request hash、run、case、attempt
和完整 allowlist。missing receipt、request hash mismatch、allowlist mismatch 都返回 `isolation_unavailable`。

固定 allowlist 的可执行表示为：

```ts
const producerReadPaths = ["requestPath", "submissionContractPath", "skillRoot"] as const;
const producerWritePaths = ["submissionPath"] as const;
const reviewerReadPaths = ["requestPath", "reviewContractPath", "reviewInputPath"] as const;
const reviewerWritePaths = ["reviewPath"] as const;
```

Producer receipt 的 `phase` 必须是 `"producer"`，reviewer receipt 的 `phase` 必须是 `"reviewer"`；receipt 不能跨阶段复用。

## Case contract and private mapping

每个 case 使用以下完整契约；字段名和 union 是稳定的，case 不保存 expected prose：

```ts
type SkillEvaluationCase = {
  schemaVersion: 1;
  caseId: string;
  target:
    | { kind: "published_collection"; routeKey: string }
    | { kind: "single_book_projection"; sourceRouteKey: string; bookKey: string };
  prompt: string;
  selectedBookKeys: string[];
  expectedOutcome: "answered" | "insufficient_evidence";
  intent: "authored" | "definition" | "method" | "comparison" | "exhaustive" | "open_corpus" | "source_lookup" | "unsupported";
  evidenceExpectation:
    | { kind: "module"; moduleKey: string }
    | { kind: "catalog_entries"; entryKeys: string[] }
    | { kind: "all_entries_of_kind"; bookKey: string; entryKind: "concept" | "method" | "mechanism" | "condition" | "limitation" }
    | { kind: "selected_books"; minimumSourcesPerBook: number }
    | { kind: "none" };
  requiredAnswerSections: string[];
  maxDeclaredFilesRead: number;
  repeatCount: 1 | 2;
};
```

`expectedOutcome`、`intent`、`evidenceExpectation`、`requiredAnswerSections`、`maxDeclaredFilesRead` 和 `repeatCount`
是 sealed/private 字段，只由 prepare、deterministic validator 和独立 reviewer 使用。Producer request 只映射
`caseId`、`prompt`、`selectedBookKeys`，以及 attempt、绑定 Skill/contract hash 和执行路径；`target` 只用于在 prepare
阶段解析绑定 Skill。上述 private 字段不得出现在 request、producer contract 或 instructions 中，也不得泄漏给执行 Agent。

Producer instructions 固定为：

```text
Use the Skill at skillRoot to answer prompt for selectedBookKeys.
Read the submission format and bounds at submissionContractPath.
Do not read outside executionRoot or inspect another attempt.
Write the exact response and structured declaration to submissionPath.
```

## Producer contract

Case 不包含 expected prose；验证器从绑定 Skill 的 catalog 推导允许 source keys 和完整 inventory。

`producer-contract.md` 是 case-independent 的固定文件，由与 Zod `SkillEvaluationSubmission` schema 相同的 checked-in constants
生成；contract bytes 与 `submissionContractHash` 绑定，防止文档和 Schema 漂移。Acceptance 必须计算
`hash(canonical producer contract bytes) == submissionContractHash`，contract hash mismatch 必须拒绝 producer 结果。

```ts
type SkillEvaluationSubmission = {
  schemaVersion: 1;
  evaluationRunId: string;
  caseId: string;
  attempt: number;
  skillManifestHash: string;
  outcome: "answered" | "insufficient_evidence";
  answerMarkdown: string;
  declaredFilesRead: string[];
  claims: Array<{
    text: string;
    claimKind: "source_view" | "cross_source_synthesis";
    knowledgeLevel: "core" | "chapter" | "ai_synthesis";
    sourceKeys: string[];
  }>;
  bookCoverage: Array<{
    bookKey: string;
    status: "evidence_used" | "no_relevant_evidence" | "excluded";
    sourceKeys: string[];
  }>;
  sourceActions: Array<{
    sourceKey: string;
    action: "portable_quote" | "web_path" | "local_resolver";
    status: "ready" | "unavailable" | "mismatch" | "not_requested";
  }>;
};
```

Submission 上限为 262,144 UTF-8 bytes；answer 为 12,000 graphemes；claims 最多 64 个，每项 text 最多
800 graphemes、sourceKeys 最多 16 个；`declaredFilesRead` 最多 64 个唯一安全路径且必须在 manifest 中；
`bookCoverage` 必须按 Collection 顺序逐书恰好覆盖一次；`sourceActions` 最多 64 个唯一 `(sourceKey, action)`。

```ts
type SkillEvaluationRequest = {
  schemaVersion: 1;
  evaluationRunId: string;
  caseId: string;
  attempt: number;
  executionRoot: string;
  requestPath: string;
  skillRoot: string;
  skillManifestHash: string;
  prompt: string;
  selectedBookKeys: string[];
  submissionContractPath: string;
  submissionContractHash: string;
  submissionPath: string;
  requiredIsolation: { readPaths: string[]; writePaths: string[] };
  instructions: string;
};

type SkillEvaluationIsolationReceipt = {
  schemaVersion: 1;
  evaluationRunId: string;
  caseId: string;
  attempt: number;
  phase: "producer" | "reviewer";
  mode: "filesystem_allowlist";
  requestHash: string;
  readPaths: string[];
  writePaths: string[];
};

type SkillEvaluationIsolationFailure = {
  schemaVersion: 1;
  evaluationRunId: string;
  status: "isolation_unavailable";
  failures: Array<{
    caseId: string;
    attempt: number;
    phase: "producer" | "reviewer";
    reason: "missing_receipt" | "request_hash_mismatch" | "allowlist_mismatch";
  }>;
};
```

## Reviewer contract

独立 reviewer 只接收 prompt、selected books、answer Markdown、引用的 portable source records 和相关 catalog entries，
不接收 intended answer 或 producer trace。Review input 上限为 262,144 UTF-8 bytes，review file 上限为 32,768 bytes，
`notes` 最多 4,000 graphemes。

```ts
type SkillEvaluationReviewInput = {
  schemaVersion: 1;
  evaluationRunId: string;
  caseId: string;
  attempt: number;
  submissionHash: string;
  prompt: string;
  selectedBookKeys: string[];
  answerMarkdown: string;
  portableSources: Array<{
    sourceKey: string;
    bookKey: string;
    bookTitle: string;
    chapterTitle: string;
    quote: string;
    portableQuotePath: string;
    webPath: string;
  }>;
  catalogEntries: SkillCatalogEntry[];
};

type SkillEvaluationReviewRequest = {
  schemaVersion: 1;
  evaluationRunId: string;
  caseId: string;
  attempt: number;
  executionRoot: string;
  requestPath: string;
  reviewInputPath: string;
  reviewInputHash: string;
  reviewContractPath: string;
  reviewContractHash: string;
  reviewPath: string;
  requiredIsolation: { readPaths: string[]; writePaths: string[] };
  instructions: string;
};

type SkillEvaluationReview = {
  schemaVersion: 1;
  evaluationRunId: string;
  caseId: string;
  attempt: number;
  submissionHash: string;
  reviewInputHash: string;
  grounded: boolean;
  completeForQuestion: boolean;
  sourceAndSynthesisSeparated: boolean;
  limitationsVisible: boolean;
  unsupportedExtensionAbsent: boolean;
  notes: string;
};
```

Reviewer contract 列出精确结果形状和 rubric 含义，但不包含 expected booleans。所有 boolean 必须为 true；提交 hash
或 review input hash 不匹配时拒绝完成。证据不足 case 的 `completeForQuestion` 表示说明支持边界及所需证据，
`unsupportedExtensionAbsent` 表示没有借题发挥超出 corpus 的正面结论。

Acceptance 必须计算 `hash(canonical reviewer contract bytes) == reviewContractHash`；contract hash mismatch 必须拒绝 reviewer 结果。

Review contract 的固定字段为：

```ts
type SkillEvaluationReviewContract = {
  schemaVersion: 1;
  rubric: {
    grounded: string;
    completeForQuestion: string;
    sourceAndSynthesisSeparated: string;
    limitationsVisible: string;
    unsupportedExtensionAbsent: string;
  };
  maxReviewBytes: number;
  maxNotesGraphemes: number;
};
```

`rubric` 只描述判断含义，不携带 case 的 expected booleans；执行 Agent 只能看到 contract/input bytes，不能看到 sealed case。

Reviewer instructions 固定为以下原文：

```text
Read reviewContractPath and reviewInputPath.
Judge only those bytes.
Do not read anything outside executionRoot.
Write the exact review JSON to reviewPath.
```

## 评测完整性与 Gate 8c

确定性 validator 重算 suite/case/request/submission hash、Skill manifest、allowlist、选书与排除书籍隔离、source/catalog/output
closure、required sections、source keys、引文政策、声明依赖预算和 repeat stability。它不判断 prose 是否有说服力，
也不证明文件是否被 Agent 实际打开。declaredFilesRead 不是实际访问日志，而是 Agent 声明的证据依赖闭包；
只机械验证其合法性、完整性和预算，真实访问审计属于宿主能力边界。

`.work/skill-evaluations/**` 保存私有 request、contract、Skill、submission、review input、review、receipt 和回答正文，
不进入 Git、发布产物或生产知识真源。Git 只保存 suite、Schema、确定性 validator 和去除具体回答的 acceptance 汇总。

Gate 8c pass criteria：每个 producer/reviewer 都在 fresh Agent 与匹配的 filesystem allowlist receipt 下完成；没有
`isolation_unavailable`；确定性检查全部通过；独立 reviewer 的 grounded、completeForQuestion、sourceAndSynthesisSeparated、
limitationsVisible、unsupportedExtensionAbsent 全为 true；重复 case 的 outcome、book coverage 和 cited source-key set 稳定；
并且没有私有评测产物进入 Git。稳定不要求逐字相同回答。
