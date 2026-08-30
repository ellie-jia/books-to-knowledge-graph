import {
  bookKeyAssignmentSchema,
  removalDecisionSetSchema,
  skillConflictChoiceSchema,
  openCollectionViewSchema,
} from "@bkg/schema";
import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderOpenCollectionsAction } from "../actions/open-collections.js";
import { buildOpenCollectionAction, renderOpenCollectionAction } from "../actions/open-collection.js";
import { canonicalJson } from "../canonical-json.js";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import {
  prepareBuild,
  resolveBookKeyAssignment,
  resolveBuildGenerationConfirmation,
  resolveSkillConflictChoice,
} from "../workflow/build-coordinator.js";
import { currentParserFingerprintFor, runParserCapabilities } from "../workflow/parser-worker.js";
import { readRun } from "../workflow/run-store.js";
import {
  prepareUpdate,
  resolveGenerationConfirmation,
  resolveRemovalConfirmation,
  resolveUpdateBookKeyAssignment,
  resolveUpdateSkillConflictChoice,
} from "../workflow/update-coordinator.js";
import { prepareGuideRecuration, resolveGuideGenerationConfirmation } from "../workflow/guide-recuration.js";
import { resolveRunBoundGenerationDecision } from "../workflow/generation-decision-resolution.js";
import { activateHandoffChild } from "../workflow/handoff.js";
import { completeAgentCuration, inspectAgentCuration, prepareAgentStage, validateAgentStage } from "../agent-curation/actions.js";
import { agentStageSchema } from "@bkg/schema";
import { resolveSource } from "../source-resolution/resolve-source.js";
import { importLegacySeeds } from "../migration/import-legacy-seeds.js";
import { migrateActiveBuildPackageTreeHashes } from "../migration/attest-package-tree-hashes.js";
// TEMPORARY (plan Task 9) — remove this import and the "rebuild-experiment" case below once every
// existing Collection has accepted or rejected its migration candidate.
import { runRebuildExperimentCommand } from "../migration/rebuild-experiment-cli.js";
import { runGcLibraryCommand, runPruneBuildsCommand } from "../library/gc-cli.js";
import { completeSkillEvaluation } from "../skill-evaluation/complete.js";
import {
  attestSkillEvaluationIsolation,
  inspectSkillEvaluation,
  materializeSkillEvaluationReviews,
} from "../skill-evaluation/review.js";
import { prepareFormalSkillEvaluation } from "../skill-evaluation/prepare.js";
import { validateSkillEvaluation } from "../skill-evaluation/validate.js";
import {
  completeLearningBook,
  completeLearningSynthesis,
  inspectLearningAgentWork,
  prepareLearningAgentWork,
} from "../learning-curation/runner.js";

export type CompileCliDeps = {
  readonly workspaceRoot: string;
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
  readonly clock?: () => string;
};

function readFlag(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

function readFlags(args: readonly string[], name: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === `--${name}`) {
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`--${name} 缺少参数值`);
      }
      values.push(value);
    }
  }
  return values;
}

function requireFlag(args: readonly string[], name: string): string {
  const value = readFlag(args, name);
  if (value === undefined) throw new Error(`缺少必需参数 --${name}`);
  return value;
}

function assertNoDuplicateValues(command: string, name: string, values: readonly string[]): void {
  if (new Set(values).size !== values.length) {
    throw new Error(`${command}：--${name} 不得传入重复值`);
  }
}

function assertAbsoluteWorkspace(command: string, value: string): string {
  if (!isAbsolute(value)) {
    throw new Error(`${command}：--workspace 必须是绝对路径：${value}`);
  }
  return value;
}

// --- Workflow (build/update) invocation grammar -------------------------------------------------
// Product-spec §8.1's four mutually exclusive forms:
//   build  <INPUT> [<INPUT> ...] --skill-name <NAME> [--candidate-seed <ABS>] --workspace <ABS> [--json]
//   build  --resume <RUN_ID>     --workspace <ABS> [--json]
//   update <TARGET> [<INPUT> ...] [--rebuild <BOOK_KEY> ...] --workspace <ABS> [--json]
//   update --resume <RUN_ID>      --workspace <ABS> [--json]
// The Python-facing CLI uses positional <INPUT>/<TARGET>; this TypeScript layer uses repeated
// `--input`/a single `--target` instead — parser/books_to_kg/workflow_adapter.py is what maps one
// grammar onto the other before spawning this process, never the other way around.

export type WorkflowInvocation =
  | { readonly mode: "prepare"; readonly operation: "build"; readonly inputs: readonly string[]; readonly skillName: string; readonly candidateSeedRoot: string | null; readonly focus?: string; readonly workspaceRoot: string; readonly json: boolean }
  | { readonly mode: "resume"; readonly operation: "build"; readonly runId: string; readonly workspaceRoot: string; readonly json: boolean }
  | {
      readonly mode: "prepare";
      readonly operation: "update";
      readonly target: string;
      readonly inputs: readonly string[];
      readonly rebuildBookKeys: readonly string[];
      readonly keepPreviousBookKeys: readonly string[];
      readonly focus?: string;
      readonly recurateGuides: boolean;
      readonly recurate?: boolean;
      readonly workspaceRoot: string;
      readonly json: boolean;
    }
  | { readonly mode: "resume"; readonly operation: "update"; readonly runId: string; readonly workspaceRoot: string; readonly json: boolean };

export function parseWorkflowInvocation(
  operation: "build" | "update",
  args: readonly string[],
): WorkflowInvocation {
  assertWellFormedArgs(operation, args);
  const resume = readFlag(args, "resume");
  const inputs = readFlags(args, "input");
  const workspaceRoot = assertAbsoluteWorkspace(operation, requireFlag(args, "workspace"));
  const json = args.includes("--json");
  const hasResume = resume !== undefined;

  if (operation === "build") {
    const skillName = readFlag(args, "skill-name");
    const candidateSeed = readFlag(args, "candidate-seed");
    const focus = readFlag(args, "focus");
    const hasPrepareFields = inputs.length > 0 || skillName !== undefined || candidateSeed !== undefined || focus !== undefined;
    if (hasResume && hasPrepareFields) {
      throw new Error("build：--resume 不得与 --input/--skill-name/--candidate-seed 同时出现（prepare/resume 互斥）");
    }
    if (!hasResume && inputs.length === 0) {
      throw new Error(
        "build：必须提供至少一个 --input，或改用 --resume 恢复既有 run",
      );
    }
    if (hasResume) return { mode: "resume", operation: "build", runId: resume!, workspaceRoot, json };
    if (skillName === undefined) throw new Error("build：prepare 必须提供 --skill-name");
    if (candidateSeed !== undefined && !isAbsolute(candidateSeed)) {
      throw new Error(`build：--candidate-seed 必须是绝对路径：${candidateSeed}`);
    }
    return {
      mode: "prepare",
      operation: "build",
      inputs,
      skillName,
      candidateSeedRoot: candidateSeed ?? null,
      ...(focus ? { focus } : {}),
      workspaceRoot,
      json,
    };
  }

  const target = readFlag(args, "target");
  const rebuildBookKeys = readFlags(args, "rebuild");
  assertNoDuplicateValues("update", "rebuild", rebuildBookKeys);
  const keepPreviousBookKeys = readFlags(args, "keep-previous");
  const focus = readFlag(args, "focus");
  assertNoDuplicateValues("update", "keep-previous", keepPreviousBookKeys);
  const recurateGuides = args.includes("--recurate-guides");
  const recurate = args.includes("--recurate");
  if (recurateGuides && focus !== undefined) {
    throw new Error("update：--focus 只用于完整学习综合，不能与仅重做导读的 --recurate-guides 同时出现");
  }
  if ((recurateGuides || recurate) && (inputs.length > 0 || rebuildBookKeys.length > 0 || keepPreviousBookKeys.length > 0)) {
    throw new Error("update：--recurate-guides/--recurate 只能与 target 一起使用，不能与 --input/--rebuild/--keep-previous 同时出现");
  }
  const hasPrepareFields = target !== undefined || inputs.length > 0 || rebuildBookKeys.length > 0 || keepPreviousBookKeys.length > 0 || focus !== undefined || recurateGuides || recurate;
  if (hasResume && hasPrepareFields) {
    throw new Error("update：--resume 不得与 --target/--input/--rebuild/--recurate 同时出现（prepare/resume 互斥）");
  }
  if (hasResume) return { mode: "resume", operation: "update", runId: resume!, workspaceRoot, json };
  if (target === undefined) {
    throw new Error("update：缺少必需参数 --target，或改用 --resume 恢复既有 run");
  }
  return {
    mode: "prepare",
    operation: "update",
    target,
    inputs,
    rebuildBookKeys,
    keepPreviousBookKeys,
    ...(focus ? { focus } : {}),
    recurateGuides,
    ...(recurate ? { recurate } : {}),
    workspaceRoot,
    json,
  };
}

/** The stable stdout projection of the persisted workflow-run machine contract. */
export type WorkflowCliResponse = {
  readonly runId: string | null;
  readonly operation: "build" | "update";
  readonly status: string;
  readonly nextAction: string | null;
  readonly requestPath: string | null;
  readonly [extra: string]: unknown;
};

/**
 * `--json` only switches stdout's rendering — never state, artifacts, or exit code (§8.1). JSON
 * mode is exactly `canonicalJson` (sorted keys, no extra whitespace, non-ASCII left readable) with
 * no trailing newline of its own — the caller's own `console.log`/`print` supplies exactly one, so
 * TypeScript and Python golden-match byte for byte on the same logical response.
 */
export function renderWorkflowResponse(response: WorkflowCliResponse, json: boolean): string {
  if (json) return canonicalJson(response);
  const lines = [`${response.operation}: status=${response.status}`];
  if (response.runId) lines.push(`runId=${response.runId}`);
  if (response.nextAction) lines.push(`nextAction=${response.nextAction}`);
  if (response.requestPath) lines.push(`requestPath=${response.requestPath}`);
  const blockedReason = response.blockedReason as { readonly message?: string } | undefined;
  if (blockedReason?.message) lines.push(blockedReason.message);
  return lines.join("\n");
}

/**
 * 每个命令允许的 flag 集合（声明式 schema）。`--workspace` 出现在每个命令里是因为真实入口
 * （文件末尾的 isEntrypoint 分支）总是把它原样留在传给 main() 的 argv 里，即使各命令自己的
 * 逻辑从不读它——workspaceRoot 权威地来自 deps.workspaceRoot。
 */
const REPEATED_FLAGS = new Set(["route", "input", "rebuild", "keep-previous", "confirm"]);
const BOOLEAN_FLAGS = new Set(["allow-fixture", "json", "recurate-guides", "recurate"]);
const KNOWN_FLAGS: Readonly<Record<string, readonly string[]>> = {
  build: ["input", "skill-name", "candidate-seed", "focus", "resume", "workspace", "json"],
  update: ["target", "input", "rebuild", "keep-previous", "focus", "resume", "workspace", "json", "recurate-guides", "recurate"],
  "open-collections": [],
  "open-collection": ["run-id", "view", "workspace"],
  "agent-curation": ["run-id", "stage", "completion", "confirm", "workspace", "json"],
  "learning-curation": ["run-id", "book", "provider", "model", "workspace", "json"],
  resolve: ["collection", "source", "context", "workspace", "json"],
  "skill-eval": ["workspace", "suite", "run", "case", "attempt", "phase", "json"],
  "import-legacy-seeds": ["route", "workspace", "json"],
  "migrate-package-tree-hashes": ["workspace", "json"],
};

/**
 * 严格解析：未知 flag、拼错的 flag（含 `--foo=bar` 这种本项目从不支持的写法，因为
 * `foo=bar` 整体会被当成一个不存在的 flag 名）、重复的 singleton flag、多余的位置参数
 * 全部在这里统一拒绝，四个命令共用同一套规则，不必各自重新实现一遍。
 */
function assertWellFormedArgs(command: string, args: readonly string[]): void {
  const allowed = new Set(KNOWN_FLAGS[command] ?? []);
  const seenSingleton = new Set<string>();
  let index = 0;
  while (index < args.length) {
    const token = args[index]!;
    if (!token.startsWith("--")) {
      throw new Error(`${command}：无法识别的参数：${token}`);
    }
    const name = token.slice(2);
    if (!allowed.has(name)) {
      throw new Error(`${command}：未知参数 --${name}`);
    }
    if (BOOLEAN_FLAGS.has(name)) {
      if (seenSingleton.has(name)) throw new Error(`${command}：--${name} 不得重复`);
      seenSingleton.add(name);
      index += 1;
      continue;
    }
    const value = args[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`${command}：--${name} 缺少参数值`);
    }
    if (!REPEATED_FLAGS.has(name)) {
      if (seenSingleton.has(name)) throw new Error(`${command}：--${name} 不得重复`);
      seenSingleton.add(name);
    }
    index += 2;
  }
}

/**
 * `receivedInvocation` echoes back exactly what this process parsed from argv (workspaceRoot,
 * inputs, target, rebuildBookKeys — whichever apply to `mode`) — not required by the state-machine
 * contract itself, but load-bearing for the Task 14 cross-cwd integration test: it is the only way
 * to observe, from the adapter's captured stdout, that a workspace-relative `--input` normalized
 * the exact same way regardless of which directory `uv run --directory parser` was invoked from.
 */
function workflowRunResponse(run: Awaited<ReturnType<typeof readRun>>["run"]): WorkflowCliResponse {
  const base = {
    runId: run.runId,
    operation: run.operation,
    status: run.status,
    nextAction: run.nextAction,
    requestPath: run.requestPath,
    revision: run.revision,
    targetCollectionId: run.targetCollectionId,
    targetRouteKey: run.targetRouteKey,
  };
  if (run.status === "completed") {
    return {
      ...base,
      activatedRouteKey: run.completedBuild.routeKey,
      buildId: run.completedBuild.buildId,
      path: `/collections/${run.completedBuild.routeKey}`,
    };
  }
  return base;
}

/**
 * The current Parser fingerprint for one book's own `(sourceFormat, parserProfile)` — not a
 * single global EPUB-only value, since a mixed-format Collection's PDF/DOCX/HTML/text books each
 * live in their own fingerprint space (Task 8, product-spec §8.2). `null` means that exact pair
 * isn't currently available; callers must treat that the same as a mismatch, never as "unchanged".
 */
async function getCurrentParserFingerprint(sourceFormat: string, parserProfile: string): Promise<string | null> {
  const report = await runParserCapabilities();
  return currentParserFingerprintFor(report, sourceFormat, parserProfile);
}

async function runWorkflowCommand(invocation: WorkflowInvocation, deps: CompileCliDeps): Promise<WorkflowCliResponse> {
  if (resolve(invocation.workspaceRoot) !== resolve(deps.workspaceRoot)) {
    throw new Error(
      `${invocation.operation}：argv --workspace（${invocation.workspaceRoot}）与 CLI workspace（${deps.workspaceRoot}）不一致`,
    );
  }
  if (invocation.mode === "resume") {
    const { run } = await readRun(invocation.workspaceRoot, invocation.runId);
    if (run.operation !== invocation.operation) {
      throw new Error(
        `${invocation.operation}：run ${invocation.runId} 属于 ${run.operation}，必须使用对应 operation 恢复`,
      );
    }
    const decisionsRoot = join(invocation.workspaceRoot, `.work/collections/${run.runId}/decisions`);
    const readDecision = async (fileName: string): Promise<unknown> =>
      JSON.parse(await readFile(join(decisionsRoot, fileName), "utf8"));
    if (run.status === "awaiting_removal_confirmation") {
      const result = await resolveRemovalConfirmation({
        workspaceRoot: invocation.workspaceRoot,
        runId: run.runId,
        removalDecision: removalDecisionSetSchema.parse(await readDecision("removal-decision.json")),
        getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint,
        ...(deps.clock ? { clock: deps.clock } : {}),
      });
      return workflowRunResponse(result.run);
    }
    if (run.status === "awaiting_book_keys") {
      const assignment = bookKeyAssignmentSchema.parse(await readDecision("book-key-assignment.json"));
      const result =
        run.operation === "build"
          ? await resolveBookKeyAssignment({
              workspaceRoot: invocation.workspaceRoot,
              runId: run.runId,
              assignment,
              getCurrentParserFingerprint,
              getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint,
              ...(deps.clock ? { clock: deps.clock } : {}),
            })
          : await resolveUpdateBookKeyAssignment({
              workspaceRoot: invocation.workspaceRoot,
              runId: run.runId,
              assignment,
              getCurrentParserFingerprint,
              getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint,
              ...(deps.clock ? { clock: deps.clock } : {}),
            });
      return workflowRunResponse(result.run);
    }
    if (run.status === "awaiting_skill_conflict_choice") {
      const choice = skillConflictChoiceSchema.parse(await readDecision("skill-conflict-choice.json"));
      const result =
        run.operation === "build"
          ? await resolveSkillConflictChoice({
              workspaceRoot: invocation.workspaceRoot,
              runId: run.runId,
              choice,
              getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint,
              ...(deps.clock ? { clock: deps.clock } : {}),
            })
          : await resolveUpdateSkillConflictChoice({
              workspaceRoot: invocation.workspaceRoot,
              runId: run.runId,
              choice,
              getCurrentParserFingerprint,
              getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint,
              ...(deps.clock ? { clock: deps.clock } : {}),
            });
      return workflowRunResponse("run" in result ? result.run : result.parentRun);
    }
    if (run.status === "awaiting_confirmation") {
      const binding = await resolveRunBoundGenerationDecision({ workspaceRoot: invocation.workspaceRoot, runId: run.runId });
      if (binding.status === "filesystem_safety_unavailable") {
        return {
          runId: binding.run.runId,
          operation: binding.run.operation,
          status: "filesystem_safety_unavailable",
          nextAction: "confirm_generation",
          requestPath: binding.run.requestPath,
          revision: binding.run.revision,
          reason: binding.reason,
        };
      }
      if (binding.status === "awaiting_confirmation") return workflowRunResponse(binding.run);
      const generationDecision = binding.decision;
      const result =
        run.operation === "build"
          ? await resolveBuildGenerationConfirmation({
              workspaceRoot: invocation.workspaceRoot,
              runId: run.runId,
              generationDecision,
              ...(deps.clock ? { clock: deps.clock } : {}),
            })
          : run.curationScope === "view_guides"
            ? await resolveGuideGenerationConfirmation({
                workspaceRoot: invocation.workspaceRoot,
                runId: run.runId,
                generationDecision,
                ...(deps.clock ? { clock: deps.clock } : {}),
              })
            : await resolveGenerationConfirmation({
              workspaceRoot: invocation.workspaceRoot,
              runId: run.runId,
              generationDecision,
              getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint,
              getCurrentParserFingerprint,
              ...(deps.clock ? { clock: deps.clock } : {}),
            });
      return workflowRunResponse(result.run);
    }
    if (run.status === "awaiting_curation") {
      await completeAgentCuration(invocation.workspaceRoot, run.runId, {
        getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint,
        ...(deps.clock ? { clock: deps.clock } : {}),
      });
      return workflowRunResponse((await readRun(invocation.workspaceRoot, run.runId)).run);
    }
    if (run.status === "awaiting_handoff_activation") {
      return workflowRunResponse((await activateHandoffChild({
        workspaceRoot: invocation.workspaceRoot,
        childRunId: run.runId,
        getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint,
        ...(deps.clock ? { clock: deps.clock } : {}),
      })).run);
    }
    return workflowRunResponse(run);
  }
  if (invocation.operation === "build") {
    const prepared = await prepareBuild({
      workspaceRoot: invocation.workspaceRoot,
      inputExpressions: invocation.inputs,
      proposedSkillName: invocation.skillName,
      ...(invocation.focus ? { focus: invocation.focus } : {}),
      ...(invocation.candidateSeedRoot ? { candidateSeedRoot: invocation.candidateSeedRoot } : {}),
      ...(deps.clock ? { clock: deps.clock } : {}),
    });
    return workflowRunResponse(prepared.run);
  }
  if (invocation.recurateGuides) {
    const preparedGuides = await prepareGuideRecuration({
      workspaceRoot: invocation.workspaceRoot,
      target: invocation.target,
      ...(deps.clock ? { clock: deps.clock } : {}),
    });
    return workflowRunResponse(preparedGuides);
  }
  const prepared = await prepareUpdate({
    workspaceRoot: invocation.workspaceRoot,
    target: invocation.target,
    ...(invocation.inputs.length > 0 ? { inputExpressions: invocation.inputs } : {}),
    rebuildBookKeys: invocation.rebuildBookKeys,
    keepPreviousBookKeys: invocation.keepPreviousBookKeys,
    ...(invocation.focus ? { focus: invocation.focus } : {}),
    ...(invocation.recurate ? { recurate: true } : {}),
    getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint,
    getCurrentParserFingerprint,
    ...(deps.clock ? { clock: deps.clock } : {}),
  });
  return workflowRunResponse(prepared.run);
}

async function runResolveCommand(args: readonly string[], deps: CompileCliDeps): Promise<void> {
  assertWellFormedArgs("resolve", args);
  if (!args.includes("--json")) throw new Error("resolve：Agent 调用必须显式传入 --json");
  const context = requireFlag(args, "context");
  if (context !== "span" && context !== "chapter") throw new Error("resolve：--context 必须是 span 或 chapter");
  const workspaceFlag = readFlag(args, "workspace");
  const workspaceRoot = workspaceFlag === undefined ? deps.workspaceRoot : assertAbsoluteWorkspace("resolve", workspaceFlag);
  const result = await resolveSource({
    workspaceRoot,
    collectionId: requireFlag(args, "collection"),
    sourceKey: requireFlag(args, "source"),
    context,
  });
  console.log(canonicalJson(result));
}

/**
 * One-way, zero-Agent migration: replays a pre-isolation Collection's already-authoritative
 * `curation/` content through the normal build+activation pipeline so it gets a real `current.json`
 * / buildId for the first time. See `migration/import-legacy-seeds.ts`.
 */
async function runImportLegacySeedsCommand(args: readonly string[], deps: CompileCliDeps): Promise<Record<string, unknown>> {
  assertWellFormedArgs("import-legacy-seeds", args);
  if (!args.includes("--json")) throw new Error("import-legacy-seeds：必须显式传入 --json");
  const routeKey = requireFlag(args, "route");
  const result = await importLegacySeeds(deps.workspaceRoot, routeKey, {
    anchorResolverFingerprint: await deps.getAnchorResolverFingerprint(deps.workspaceRoot),
    ...(deps.clock ? { clock: deps.clock } : {}),
  });
  return result;
}

async function runPackageTreeHashMigrationCommand(
  args: readonly string[],
  deps: CompileCliDeps,
): Promise<Record<string, unknown>> {
  assertWellFormedArgs("migrate-package-tree-hashes", args);
  if (!args.includes("--json")) throw new Error("migrate-package-tree-hashes：必须显式传入 --json");
  const workspace = assertAbsoluteWorkspace("migrate-package-tree-hashes", requireFlag(args, "workspace"));
  if (resolve(workspace) !== resolve(deps.workspaceRoot)) {
    throw new Error("migrate-package-tree-hashes：argv --workspace 与 CLI workspace 不一致");
  }
  return migrateActiveBuildPackageTreeHashes(deps.workspaceRoot);
}

async function runAgentCurationCommand(args: readonly string[], deps: CompileCliDeps): Promise<Record<string, unknown>> {
  const [subcommand, ...rest] = args;
  if (!subcommand || !["inspect", "prepare-stage", "validate-stage", "complete"].includes(subcommand)) {
    throw new Error("agent-curation：命令必须是 inspect|prepare-stage|validate-stage|complete");
  }
  assertWellFormedArgs("agent-curation", rest);
  const runId = requireFlag(rest, "run-id");
  const stageRaw = readFlag(rest, "stage");
  const stage = stageRaw === undefined ? undefined : agentStageSchema.parse(stageRaw);
  const confirmAnchorValues = readFlags(rest, "confirm");
  if (confirmAnchorValues.length > 0 && (subcommand !== "validate-stage" || stage !== "book-maps")) {
    throw new Error("agent-curation：--confirm 仅在 validate-stage --stage book-maps 时可用");
  }
  if (subcommand === "inspect") return inspectAgentCuration(deps.workspaceRoot, runId);
  if (subcommand === "complete") {
    return completeAgentCuration(deps.workspaceRoot, runId, {
      getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint,
      ...(deps.clock ? { clock: deps.clock } : {}),
    });
  }
  if (!stage) throw new Error(`${subcommand}：缺少 --stage`);
  if (subcommand === "prepare-stage") return prepareAgentStage(deps.workspaceRoot, runId, stage);
  return validateAgentStage(
    deps.workspaceRoot,
    runId,
    stage,
    readFlag(rest, "completion"),
    parseBookQualifiedAnchorConfirmations(confirmAnchorValues),
  );
}

async function runLearningCurationCommand(args: readonly string[], deps: CompileCliDeps): Promise<Record<string, unknown>> {
  const [subcommand, ...rest] = args;
  if (!subcommand || !["inspect", "prepare-books", "complete-book", "complete-synthesis"].includes(subcommand)) {
    throw new Error("learning-curation：命令必须是 inspect|prepare-books|complete-book|complete-synthesis");
  }
  assertWellFormedArgs("learning-curation", rest);
  if (!rest.includes("--json")) throw new Error("learning-curation：必须显式传入 --json");
  const runId = requireFlag(rest, "run-id");
  const has = (name: string) => readFlag(rest, name) !== undefined;
  if (subcommand === "inspect") {
    if (has("book") || has("provider") || has("model")) throw new Error("learning-curation inspect：不接受 --book/--provider/--model");
    return inspectLearningAgentWork(deps.workspaceRoot, runId);
  }
  if (subcommand === "prepare-books") {
    if (has("book")) throw new Error("learning-curation prepare-books：不接受 --book");
    return prepareLearningAgentWork(deps.workspaceRoot, runId, requireFlag(rest, "provider"), requireFlag(rest, "model"));
  }
  if (subcommand === "complete-book") {
    if (has("provider") || has("model")) throw new Error("learning-curation complete-book：不接受 --provider/--model");
    return completeLearningBook(deps.workspaceRoot, runId, requireFlag(rest, "book"));
  }
  if (has("book") || has("provider") || has("model")) throw new Error("learning-curation complete-synthesis：不接受 --book/--provider/--model");
  return completeLearningSynthesis(deps.workspaceRoot, runId);
}

/**
 * Anchor labels are only unique inside one Book. Keep the CLI confirmation explicitly qualified so
 * a multi-book run can never apply one book's human decision to another book with a missing or
 * coincidentally identical label.
 */
export function parseBookQualifiedAnchorConfirmations(
  values: readonly string[],
): ReadonlyMap<string, readonly string[]> {
  const byBook = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const value of values) {
    const separator = value.indexOf(":");
    if (separator <= 0 || separator === value.length - 1) {
      throw new Error("agent-curation：--confirm 必须使用 <bookKey>:<sourceLabel>");
    }
    const bookKey = value.slice(0, separator);
    const label = value.slice(separator + 1);
    const qualified = `${bookKey}\0${label}`;
    if (seen.has(qualified)) {
      throw new Error(`agent-curation：--confirm 不得重复：${value}`);
    }
    seen.add(qualified);
    const labels = byBook.get(bookKey) ?? [];
    labels.push(label);
    byBook.set(bookKey, labels);
  }
  return byBook;
}

function assertSkillEvalWorkspace(args: readonly string[], deps: CompileCliDeps, command: string): string {
  const workspace = assertAbsoluteWorkspace(command, requireFlag(args, "workspace"));
  if (resolve(workspace) !== resolve(deps.workspaceRoot)) {
    throw new Error(`${command}：argv --workspace 与 CLI workspace 不一致`);
  }
  return workspace;
}

function assertSkillEvalNoFlags(args: readonly string[], names: readonly string[], command: string): void {
  for (const name of ["suite", "run", "case", "attempt", "phase"] as const) {
    if (!names.includes(name) && readFlag(args, name) !== undefined) throw new Error(`${command}：不允许 --${name}`);
  }
}

async function runSkillEvaluationCommand(args: readonly string[], deps: CompileCliDeps): Promise<Record<string, unknown>> {
  const [subcommand, ...rest] = args;
  if (!subcommand || !["prepare", "inspect", "attest-isolation", "validate", "complete"].includes(subcommand)) {
    throw new Error("skill-eval：命令必须是 prepare|inspect|attest-isolation|validate|complete");
  }
  assertWellFormedArgs("skill-eval", rest);
  if (!rest.includes("--json")) throw new Error(`skill-eval ${subcommand}：必须显式传入 --json`);
  const workspace = assertSkillEvalWorkspace(rest, deps, `skill-eval ${subcommand}`);
  const command = `skill-eval ${subcommand}`;
  if (subcommand === "prepare") {
    if (readFlag(rest, "suite") !== "formal") throw new Error(`${command}：--suite 必须是 formal`);
    assertSkillEvalNoFlags(rest, ["suite"], command);
    const prepared = await prepareFormalSkillEvaluation(workspace);
    const inspection = await inspectSkillEvaluation(workspace, prepared.evaluationRunId);
    return { evaluationRunId: prepared.evaluationRunId, suiteHash: prepared.suiteHash, phase: inspection.phase, requests: inspection.requests };
  }
  const runId = requireFlag(rest, "run");
  if (subcommand === "inspect") {
    assertSkillEvalNoFlags(rest, ["run"], command);
    return inspectSkillEvaluation(workspace, runId);
  }
  if (subcommand === "attest-isolation") {
    assertSkillEvalNoFlags(rest, ["run", "case", "attempt", "phase"], command);
    const caseId = requireFlag(rest, "case");
    const phase = readFlag(rest, "phase");
    if (phase !== "producer" && phase !== "reviewer") throw new Error(`${command}：--phase 必须是 producer 或 reviewer`);
    const attemptRaw = requireFlag(rest, "attempt");
    if (!/^[12]$/u.test(attemptRaw)) throw new Error(`${command}：--attempt 必须是 1 或 2`);
    return attestSkillEvaluationIsolation(workspace, { evaluationRunId: runId, caseId, attempt: Number(attemptRaw) as 1 | 2, phase });
  }
  assertSkillEvalNoFlags(rest, ["run"], command);
  if (subcommand === "validate") {
    const validation = await validateSkillEvaluation(workspace, runId);
    const reviews = validation.status === "pass" ? await materializeSkillEvaluationReviews(workspace, runId, validation) : null;
    const inspection = reviews?.status === "pass" ? await inspectSkillEvaluation(workspace, runId) : null;
    return { validation, ...(reviews ? { reviewPreparation: { status: reviews.status, requests: inspection?.requests ?? [] } } : {}) };
  }
  return completeSkillEvaluation(workspace, runId);
}

export async function main(argv: readonly string[], deps: CompileCliDeps): Promise<number> {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case "resolve":
        await runResolveCommand(rest, deps);
        return 0;
      case "build":
      case "update": {
        const invocation = parseWorkflowInvocation(command, rest);
        const response = await runWorkflowCommand(invocation, deps);
        console.log(renderWorkflowResponse(response, invocation.json));
        return response.status === "blocked" || response.status === "stale" ? 1 : 0;
      }
      case "open-collections":
        assertWellFormedArgs("open-collections", rest);
        console.log(renderOpenCollectionsAction());
        return 0;
      case "open-collection": {
        assertWellFormedArgs("open-collection", rest);
        const workspace = assertAbsoluteWorkspace("open-collection", requireFlag(rest, "workspace"));
        if (resolve(workspace) !== resolve(deps.workspaceRoot)) throw new Error("open-collection：argv --workspace 与 CLI workspace 不一致");
        const view = openCollectionViewSchema.parse(requireFlag(rest, "view"));
        const action = await buildOpenCollectionAction({ workspaceRoot: workspace, runId: requireFlag(rest, "run-id"), view });
        console.log(renderOpenCollectionAction(action));
        return 0;
      }
      case "agent-curation": {
        const result = await runAgentCurationCommand(rest, deps);
        console.log(canonicalJson(result));
        return 0;
      }
      case "learning-curation": {
        const result = await runLearningCurationCommand(rest, deps);
        console.log(canonicalJson(result));
        return 0;
      }
      case "skill-eval": {
        const result = await runSkillEvaluationCommand(rest, deps);
        console.log(canonicalJson(result));
        return 0;
      }
      case "import-legacy-seeds": {
        const result = await runImportLegacySeedsCommand(rest, deps);
        console.log(canonicalJson(result));
        return 0;
      }
      case "migrate-package-tree-hashes": {
        const result = await runPackageTreeHashMigrationCommand(rest, deps);
        console.log(canonicalJson(result));
        return 0;
      }
      // TEMPORARY (plan Task 9) — remove once every existing Collection has accepted or rejected
      // its migration candidate.
      case "rebuild-experiment": {
        const result = await runRebuildExperimentCommand(rest);
        console.log(canonicalJson(result));
        return 0;
      }
      case "prune-builds": {
        const workspace = assertAbsoluteWorkspace("prune-builds", readFlag(rest, "workspace") ?? deps.workspaceRoot);
        const result = await runPruneBuildsCommand(workspace, rest);
        console.log(canonicalJson(result));
        return 0;
      }
      case "gc-library": {
        const workspace = assertAbsoluteWorkspace("gc-library", readFlag(rest, "workspace") ?? deps.workspaceRoot);
        const result = await runGcLibraryCommand(workspace, rest);
        console.log(canonicalJson(result));
        return 0;
      }
      default:
        throw new Error(`未知命令：${command ?? "(空)"}。可用命令：resolve, build, update, open-collections, open-collection, agent-curation, learning-curation, skill-eval, import-legacy-seeds, migrate-package-tree-hashes, rebuild-experiment, prune-builds, gc-library`);
    }
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

// packages/compiler/src/compile/ → 仓库根目录，向上 4 层。默认工作区用它而不是
// process.cwd()：`npm run compile -w @bkg/compiler` 会把 cwd 切到 packages/compiler/，
// 这里必须仍然找到仓库根目录，而不是 packages/compiler/。
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

const isEntrypoint =
  process.argv[1]?.endsWith("compile/cli.ts") || process.argv[1]?.endsWith("compile/cli.js");
if (isEntrypoint) {
  const argv = process.argv.slice(2);
  const workspaceFlagIndex = argv.indexOf("--workspace");
  const workspaceRoot = workspaceFlagIndex >= 0 ? argv[workspaceFlagIndex + 1]! : REPO_ROOT;
  main(argv, {
    workspaceRoot,
    getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
  }).then((code) => {
    process.exitCode = code;
  });
}
