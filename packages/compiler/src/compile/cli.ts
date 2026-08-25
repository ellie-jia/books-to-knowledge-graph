import {
  DEFAULT_PORTABLE_EXCERPT_POLICY,
  bookKeyAssignmentSchema,
  collectionCurationSchema,
  curationCompleteSubmissionSchema,
  curationProfileSchema,
  removalDecisionSetSchema,
  skillConflictChoiceSchema,
  openCollectionViewSchema,
  workflowPublicationReceiptSchema,
  type WorkflowPublicationReceipt,
} from "@bkg/schema";
import { execFile } from "node:child_process";
import { cp, mkdir, readFile, readdir, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { parse as parseYaml } from "yaml";
import { renderOpenCollectionsAction } from "../actions/open-collections.js";
import { buildOpenCollectionAction, renderOpenCollectionAction } from "../actions/open-collection.js";
import { assertPartitions } from "../assert-partitions.js";
import { canonicalJson, canonicalJsonFile } from "../canonical-json.js";
import { curationToCompileInput, fixtureToCompileInput, type CompileInput } from "../compile-input.js";
import { loadCuration } from "../curation/load-curation.js";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import { buildDistIndex } from "../emit-dist-index.js";
import {
  buildIdentityCandidates,
  loadAuthoritativeIdentity,
} from "../identity-ledger.js";
import { loadFixture } from "../load-fixture.js";
import { DIST_DATA_DIR, DIST_SKILLS_DIR, IDENTITY_NEXT_DIR, LOCAL_SOURCES_DIR } from "../paths.js";
import { buildCollectionRuntime } from "../publication/build-candidate.js";
import type { RunGit } from "../publication/git-preflight.js";
import { withPublicationReadLock } from "../publication/publication-lock.js";
import { assertPortablePublication } from "../publication/portable-budget.js";
import { runPublish, type RunPublishDeps } from "../publication/publish.js";
import type { BuildReportVersions } from "../publication/build-report.js";
import { resolveSkillDestination } from "../skill/manifest.js";
import { validateOutputs } from "../validate-outputs.js";
import { writeAll, type OutputFile } from "../write-outputs.js";
import { assertCurrentGate1Passed, assertCurrentGate1PassedForPublish } from "./gate-1-binding.js";
import type { LoadedCuration } from "../curation/load-curation.js";
import { hasCompleteAgentPromotionCommitments } from "../agent-curation/promotion-commitments.js";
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
import { locateCollection } from "../workflow/locate-collection.js";
import { applyRenameToCandidateCuration, deriveRenameRouteKey, finalizeReadyRun } from "../workflow/workflow-publication.js";
import { assertAgentCurationGatePassed, completeAgentCuration, inspectAgentCuration, prepareAgentStage, validateAgentStage } from "../agent-curation/actions.js";
import { agentStageSchema } from "@bkg/schema";
import { resolveSource } from "../source-resolution/resolve-source.js";
import { completeSkillEvaluation } from "../skill-evaluation/complete.js";
import {
  attestSkillEvaluationIsolation,
  inspectSkillEvaluation,
  materializeSkillEvaluationReviews,
} from "../skill-evaluation/review.js";
import { prepareFormalSkillEvaluation } from "../skill-evaluation/prepare.js";
import { validateSkillEvaluation } from "../skill-evaluation/validate.js";

const execFileAsync = promisify(execFile);

export type CompileCliDeps = {
  readonly workspaceRoot: string;
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
  readonly assertGate1Passed: (
    workspaceRoot: string,
    loaded: LoadedCuration,
  ) => Promise<void>;
  readonly assertGate1PassedForPublish: RunPublishDeps["assertGate1PassedForPublish"];
  readonly runGit?: RunGit;
  readonly clock?: () => string;
  readonly runtimeVersions?: () => BuildReportVersions;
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
  | { readonly mode: "prepare"; readonly operation: "build"; readonly inputs: readonly string[]; readonly skillName: string; readonly profile?: "quick" | "standard" | "deep"; readonly candidateSeedRoot: string | null; readonly workspaceRoot: string; readonly json: boolean }
  | { readonly mode: "resume"; readonly operation: "build"; readonly runId: string; readonly workspaceRoot: string; readonly json: boolean }
  | {
      readonly mode: "prepare";
      readonly operation: "update";
      readonly target: string;
      readonly inputs: readonly string[];
      readonly rebuildBookKeys: readonly string[];
      readonly recurateGuides: boolean;
      readonly recurate?: boolean;
      readonly profile?: "quick" | "standard" | "deep";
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
    const profileRaw = readFlag(args, "profile");
    const profile = profileRaw === undefined ? undefined : curationProfileSchema.parse(profileRaw);
    const candidateSeed = readFlag(args, "candidate-seed");
    const hasPrepareFields = inputs.length > 0 || skillName !== undefined || candidateSeed !== undefined || profileRaw !== undefined;
    if (hasResume && hasPrepareFields) {
      throw new Error("build：--resume 不得与 --input/--skill-name/--profile/--candidate-seed 同时出现（prepare/resume 互斥）");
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
      ...(profile ? { profile } : {}),
      candidateSeedRoot: candidateSeed ?? null,
      workspaceRoot,
      json,
    };
  }

  const target = readFlag(args, "target");
  const profileRaw = readFlag(args, "profile");
  const profile = profileRaw === undefined ? undefined : curationProfileSchema.parse(profileRaw);
  const rebuildBookKeys = readFlags(args, "rebuild");
  assertNoDuplicateValues("update", "rebuild", rebuildBookKeys);
  const recurateGuides = args.includes("--recurate-guides");
  const recurate = args.includes("--recurate");
  if ((recurateGuides || recurate) && (inputs.length > 0 || rebuildBookKeys.length > 0)) {
    throw new Error("update：--recurate-guides 只能与 target 一起使用，不能与 --input/--rebuild 同时出现");
  }
  const hasPrepareFields = target !== undefined || inputs.length > 0 || rebuildBookKeys.length > 0 || recurateGuides || recurate || profileRaw !== undefined;
  if (hasResume && hasPrepareFields) {
    throw new Error("update：--resume 不得与 --target/--input/--rebuild/--profile/--recurate 同时出现（prepare/resume 互斥）");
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
    recurateGuides,
    ...(recurate ? { recurate } : {}),
    ...(profile ? { profile } : {}),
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
const REPEATED_FLAGS = new Set(["route", "input", "rebuild", "agent-run", "confirm"]);
const BOOLEAN_FLAGS = new Set(["allow-fixture", "dry-run", "json", "recurate-guides", "recurate"]);
const KNOWN_FLAGS: Readonly<Record<string, readonly string[]>> = {
  staging: ["route", "staging", "allow-fixture", "workspace"],
  publish: ["route", "allow-fixture", "dry-run", "workspace", "agent-run"],
  build: ["input", "skill-name", "profile", "candidate-seed", "resume", "workspace", "json"],
  update: ["target", "input", "rebuild", "profile", "resume", "workspace", "json", "recurate-guides", "recurate"],
  "open-collections": [],
  "open-collection": ["run-id", "view", "workspace"],
  "agent-curation": ["run-id", "stage", "completion", "confirm", "workspace", "json"],
  resolve: ["collection", "source", "context", "workspace", "json"],
  "skill-eval": ["workspace", "suite", "run", "case", "attempt", "phase", "json"],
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

function addOutputFile(files: Map<string, string>, file: OutputFile): void {
  const existing = files.get(file.path);
  if (existing !== undefined && existing !== file.contents) {
    throw new Error(`多个 Collection 为共享路径生成了不同内容：${file.path}`);
  }
  files.set(file.path, file.contents);
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * 加载编译输入：workspaceRoot 下存在 `fixture.json` 时是 synthetic fixture，
 * 需要显式 `--allow-fixture` 才允许继续——`compile staging` 面向正式策展，
 * 误把占位数据编译进本地 staging 会让 E1/E2 开发对着假数据调试。
 * dataOrigin 的判断依据与既有 `--release` 规则一致（规格 §7.5），只是提前到加载阶段。
 */
async function loadInput(
  workspaceRoot: string,
  routeKey: string,
  allowFixture: boolean,
  getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>,
): Promise<{ readonly input: CompileInput; readonly formalCuration?: LoadedCuration }> {
  const isFixtureWorkspace = await pathExists(join(workspaceRoot, "fixture.json"));
  if (isFixtureWorkspace && !allowFixture) {
    throw new Error(
      `${workspaceRoot} 是 synthetic fixture（存在 fixture.json）。compile staging 面向正式策展，` +
        `需要显式传入 --allow-fixture 才能编译 fixture 数据。`,
    );
  }

  if (isFixtureWorkspace) {
    const fixture = await loadFixture(workspaceRoot);
    if (fixture.routeKey !== routeKey) {
      throw new Error(`--route ${routeKey} 与 fixture.json 记录的 routeKey（${fixture.routeKey}）不一致`);
    }
    return { input: fixtureToCompileInput(fixture) };
  }

  const anchorResolverFingerprint = await getAnchorResolverFingerprint(workspaceRoot);
  const loaded = await loadCuration(workspaceRoot, routeKey, { anchorResolverFingerprint });
  return { input: curationToCompileInput(loaded), formalCuration: loaded };
}

/**
 * 内部编译命令：编译到 staging 供本地 E1/E2 开发读取，不是发布。
 * 同步生成 Skill 浏览镜像并执行 workspace 引文预算；权威 identity.lock.json 一个字节都不碰，
 * 只写 .next 候选（决定四）。Agent Skill 的真实发布仍由后续原子发布任务负责。
 */
async function runStaging(args: readonly string[], deps: CompileCliDeps): Promise<void> {
  assertWellFormedArgs("staging", args);
  const routeKeys = readFlags(args, "route");
  if (routeKeys.length === 0) throw new Error("缺少必需参数 --route");
  if (new Set(routeKeys).size !== routeKeys.length) throw new Error("--route 不得重复");
  const stagingFlag = requireFlag(args, "staging");
  const allowFixture = args.includes("--allow-fixture");
  const workspaceRoot = resolve(deps.workspaceRoot);
  const stagingRoot = resolve(workspaceRoot, stagingFlag);
  await withPublicationReadLock(workspaceRoot, async () => {
    const isFixtureWorkspace = await pathExists(join(workspaceRoot, "fixture.json"));
    if (!isFixtureWorkspace) {
      const declaredRoutes = (
        await readdir(join(workspaceRoot, "curation", "collections"), { withFileTypes: true })
      )
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      const requestedRoutes = [...routeKeys].sort();
      if (JSON.stringify(declaredRoutes) !== JSON.stringify(requestedRoutes)) {
        throw new Error(
          "正式 staging 编译必须在一次原子输出中包含全部 Collection。" +
            `当前声明：${declaredRoutes.join(", ")}；本次请求：${requestedRoutes.join(", ")}`,
        );
      }
    }

    const builds = [];
    for (const routeKey of routeKeys) {
      const loadedInput = await loadInput(
        workspaceRoot,
        routeKey,
        allowFixture,
        deps.getAnchorResolverFingerprint,
      );
      const { input } = loadedInput;
      if (loadedInput.formalCuration && !hasCompleteAgentPromotionCommitments(loadedInput.formalCuration)) {
        await deps.assertGate1Passed(workspaceRoot, loadedInput.formalCuration);
      }

      const runtime = await buildCollectionRuntime(input);
      const authoritativeIdentity = await loadAuthoritativeIdentity(workspaceRoot, input);
      const identityCandidates = buildIdentityCandidates(
        input,
        runtime.data,
        authoritativeIdentity,
        runtime.presentationKeys,
      );
      builds.push({
        input,
        localSources: runtime.localSources,
        data: runtime.data,
        bookRuntimes: runtime.bookRuntimes,
        canvas: runtime.canvas,
        methodChains: runtime.methodChains,
        viewIndex: runtime.viewIndex,
        overview: runtime.overview,
        skill: runtime.skill,
        chapterDigests: runtime.chapterDigests,
        chapterCoverageReports: runtime.chapterCoverageReports,
        identityCandidates,
      });
    }

    assertPortablePublication(
      builds.map(({ input, data, skill }) => ({
        collectionId: input.collection.id,
        routeKey: input.routeKey,
        registry: data.excerptRegistry,
        sources: data.sources,
        skill,
      })),
      DEFAULT_PORTABLE_EXCERPT_POLICY,
    );

    const distIndex = buildDistIndex(
      builds.map(({ input, data, canvas, methodChains }) => ({
        input,
        data,
        presentationCount: canvas.presets.length + methodChains.length,
      })),
    );
    for (const build of builds) {
      validateOutputs(
        build.data,
        build.localSources,
        build.bookRuntimes,
        build.overview,
        distIndex,
        build.identityCandidates,
        build.canvas,
        build.methodChains,
        build.viewIndex,
        {
          skill: build.skill,
          chapterDigests: build.chapterDigests,
          chapterCoverageReports: build.chapterCoverageReports,
        },
      );
    }

    const localBooks = new Map<
      string,
      (typeof builds)[number]["localSources"]["books"][number]
    >();
    for (const build of builds) {
      for (const book of build.localSources.books) {
        const existing = localBooks.get(book.bookKey);
        if (existing && existing.fingerprint !== book.fingerprint) {
          throw new Error(`多个 Collection 使用了内容不同的同名书籍：${book.bookKey}`);
        }
        localBooks.set(book.bookKey, book);
      }
    }

    const filesByPath = new Map<string, string>();
    addOutputFile(filesByPath, {
      path: `${DIST_DATA_DIR}/index.json`,
      contents: canonicalJsonFile(distIndex),
    });
    addOutputFile(filesByPath, {
      path: `${LOCAL_SOURCES_DIR}/index.json`,
      contents: canonicalJsonFile({
        books: [...localBooks.values()]
          .sort((left, right) => left.bookKey.localeCompare(right.bookKey))
          .map((book) => ({ bookKey: book.bookKey, path: `books/${book.bookKey}/index.json` })),
      }),
    });

    for (const build of builds) {
      const {
        input,
        data,
        bookRuntimes,
        canvas,
        methodChains,
        viewIndex,
        overview,
        skill,
        identityCandidates,
      } = build;
      const collectionDir = `${DIST_DATA_DIR}/collections/${input.routeKey}`;
      for (const file of [
        { path: `${collectionDir}/collection.json`, contents: canonicalJsonFile(data.collection) },
        { path: `${collectionDir}/nodes.json`, contents: canonicalJsonFile(data.nodes) },
        { path: `${collectionDir}/edges.json`, contents: canonicalJsonFile(data.edges) },
        { path: `${collectionDir}/sources.json`, contents: canonicalJsonFile(data.sources) },
        {
          path: `${collectionDir}/excerpt-registry.json`,
          contents: canonicalJsonFile(data.excerptRegistry),
        },
        { path: `${collectionDir}/views/overview.json`, contents: canonicalJsonFile(overview) },
        {
          path: `${collectionDir}/knowledge-canvas.json`,
          contents: canonicalJsonFile(canvas),
        },
        {
          path: `${collectionDir}/views/index.json`,
          contents: canonicalJsonFile(viewIndex),
        },
        {
          path: `${collectionDir}/skill.json`,
          contents: canonicalJsonFile(skill.collectionSkillManifest),
        },
        ...methodChains.map((chain) => ({
          path: `${collectionDir}/views/${chain.key}.json`,
          contents: canonicalJsonFile(chain),
        })),
        ...bookRuntimes.map((book) => ({
          path: `${DIST_DATA_DIR}/books/${book.key}.json`,
          contents: canonicalJsonFile(book),
        })),
        ...build.chapterCoverageReports.map((report) => ({
          path: `${DIST_DATA_DIR}/books/${report.bookKey}/chapter-coverage.json`,
          contents: canonicalJsonFile(report),
        })),
        ...build.chapterDigests.map((entry) => ({
          path: `${DIST_DATA_DIR}/books/${entry.bookKey}/chapter-digests/${entry.digest.chapterKey}.json`,
          contents: canonicalJsonFile(entry.digest),
        })),
        ...skill.files.map((file) => ({
          path: `${DIST_SKILLS_DIR}/${input.routeKey}/${file.path}`,
          contents: file.contents,
        })),
        ...Object.entries(identityCandidates.books).map(([bookKey, ledger]) => ({
          path: `${IDENTITY_NEXT_DIR}/books/${bookKey}/identity.lock.next.json`,
          contents: canonicalJsonFile(ledger),
        })),
        {
          path: `${IDENTITY_NEXT_DIR}/collections/${input.routeKey}/identity.lock.next.json`,
          contents: canonicalJsonFile(identityCandidates.collection),
        },
      ]) {
        addOutputFile(filesByPath, file);
      }
    }
    for (const book of localBooks.values()) {
      addOutputFile(filesByPath, {
        path: `${LOCAL_SOURCES_DIR}/books/${book.bookKey}/index.json`,
        contents: canonicalJsonFile(book.index),
      });
      for (const chapter of book.chapters) {
        addOutputFile(filesByPath, {
          path: `${LOCAL_SOURCES_DIR}/books/${book.bookKey}/${chapter.path}`,
          contents: chapter.contents,
        });
      }
    }
    const files: OutputFile[] = [...filesByPath]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([path, contents]) => ({ path, contents }));

    assertPartitions(files);

    await writeAll(stagingRoot, files);

    console.log(
      `compile staging: 已将 ${routeKeys.join(", ")} 写入 staging 目录（${stagingRoot}）。` +
        `这只是本地 staging 输出，供 E1/E2 开发读取，不是发布——原子替换与权威账本推进属于 P0-D3。`,
    );
  });
}

/**
 * `receivedInvocation` echoes back exactly what this process parsed from argv (workspaceRoot,
 * inputs, target, rebuildBookKeys — whichever apply to `mode`) — not required by the state-machine
 * contract itself, but load-bearing for the Task 14 cross-cwd integration test: it is the only way
 * to observe, from the adapter's captured stdout, that a workspace-relative `--input` normalized
 * the exact same way regardless of which directory `uv run --directory parser` was invoked from.
 */
function workflowRunResponse(run: Awaited<ReturnType<typeof readRun>>["run"]): WorkflowCliResponse {
  return {
    runId: run.runId,
    operation: run.operation,
    status: run.status,
    nextAction: run.nextAction,
    requestPath: run.requestPath,
    revision: run.revision,
    targetCollectionId: run.targetCollectionId,
    targetRouteKey: run.targetRouteKey,
  };
}

async function runWebBuildForWorkspace(workspaceRoot: string): Promise<void> {
  await execFileAsync("npm", ["run", "build"], { cwd: REPO_ROOT });
  const source = join(REPO_ROOT, "packages/web/dist");
  const destination = join(resolve(workspaceRoot), "packages/web/dist");
  if (resolve(source) === resolve(destination)) return;
  await mkdir(dirname(destination), { recursive: true });
  await cp(source, destination, { recursive: true, force: true });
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

export type ReadyToPublishRun = Extract<Awaited<ReturnType<typeof readRun>>["run"], { status: "ready_to_publish" }>;

/**
 * Every bookKey the state machine itself has already authorized for this run's final Collection —
 * never read from the Agent-editable `collection.yaml`. `build`: every bookKey `bookKeyAssignment`
 * assigned (there is no previous set — this is the Collection's first publish). `update`: the
 * previously-authoritative set minus anything `removalDecision` confirmed `remove` (never
 * `keep_previous`, which was never actually removed), plus anything `bookKeyAssignment` newly
 * assigned — the same removed/added priority `prepareUpdate`'s own tail applies (product-spec
 * §11.1), independent of whatever bookKeys the candidate curation happens to declare.
 */
async function computeAuthorizedBookKeys(workspaceRoot: string, run: ReadyToPublishRun): Promise<readonly string[]> {
  const addedBookKeys = run.bookKeyAssignment?.entries.map((entry) => entry.bookKey) ?? [];
  if (run.operation === "build") {
    return [...new Set(addedBookKeys)].sort();
  }
  const located = await locateCollection(workspaceRoot, run.targetCollectionId);
  const removedBookKeys = new Set(
    (run.removalDecision?.entries ?? []).filter((entry) => entry.decision === "remove").map((entry) => entry.bookKey),
  );
  const survivingBookKeys = located.collection.bookKeys.filter((bookKey) => !removedBookKeys.has(bookKey));
  return [...new Set([...survivingBookKeys, ...addedBookKeys])].sort();
}

/**
 * Derives this run's Rename target (if any) purely from its own confirmed
 * `skillConflictChoice`/`generationDecision` — never from a caller-supplied hint — and applies it to
 * the candidate curation before anything reads it. `run.targetRouteKey` itself is never mutated by
 * `resolveUpdateSkillConflictChoice`/`resolveSkillConflictChoice` (a Rename choice only records the
 * decision), so this is the *only* place a real publish ever reconstructs the new route/Skill
 * identity — previously only the Gate 4 test suite's own `driveUpdateRenameToPublish` fixture did
 * this at all, leaving a real Rename choice silently ignored on the formal CLI path.
 */
async function resolveRenameTarget(
  workspaceRoot: string,
  run: ReadyToPublishRun,
): Promise<{ readonly oldRouteKey: string; readonly newRouteKey: string } | undefined> {
  if (run.skillConflictChoice?.kind !== "rename") return undefined;
  const newSkillName = run.skillConflictChoice.renamedSkillName;
  if (!run.generationDecision) {
    throw new Error(`run ${run.runId} 选择了 rename，但 generationDecision 缺失，无法确定新 Skill 身份`);
  }
  if (run.generationDecision.skillName !== newSkillName) {
    throw new Error(
      `run ${run.runId} 的 skillConflictChoice.renamedSkillName（${newSkillName}）与已确认的` +
        `generationDecision.skillName（${run.generationDecision.skillName}）不一致`,
    );
  }
  const oldRouteKey = run.targetRouteKey;
  const newRouteKey = deriveRenameRouteKey(newSkillName, run.targetCollectionId);
  await applyRenameToCandidateCuration(
    workspaceRoot,
    run.runId,
    oldRouteKey,
    newSkillName,
    run.generationDecision.skillOutputPath,
    run.generationDecision,
  );
  return { oldRouteKey, newRouteKey };
}

/**
 * Reads back the run's own candidate `collection.yaml` (falling back to authority when curation was
 * never visited — a pure rename or no-op fold-in skips `awaiting_curation` entirely) and verifies it
 * still says exactly what the state machine already confirmed: `id` must be this run's own
 * `targetCollectionId`, `skill_name`/`skillOutputPath` must match `generationDecision`, and
 * `bookKeys` must equal `computeAuthorizedBookKeys`'s independently derived set — never just trusted
 * from the Agent-editable YAML. A normal curation edit that silently narrows or widens the declared
 * bookKeys beyond what removal/bookKey-assignment actually authorized is rejected here, before it
 * can ever reach a real publish.
 */
async function verifyReadyCollection(
  workspaceRoot: string,
  run: ReadyToPublishRun,
  authorizedBookKeys: readonly string[],
): Promise<void> {
  const candidateCollectionPath = join(
    resolve(workspaceRoot),
    `.work/collections/${run.runId}/curation/collections/${run.targetRouteKey}/collection.yaml`,
  );
  const authorityCollectionPath = join(resolve(workspaceRoot), `curation/collections/${run.targetRouteKey}/collection.yaml`);
  let raw: string;
  try {
    raw = await readFile(candidateCollectionPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    raw = await readFile(authorityCollectionPath, "utf8");
  }
  const collection = collectionCurationSchema.parse(parseYaml(raw));

  if (collection.id !== run.targetCollectionId) {
    throw new Error(
      `${run.targetRouteKey}/collection.yaml 的 id（${collection.id}）与 run 记录的 targetCollectionId` +
        `（${run.targetCollectionId}）不一致`,
    );
  }
  if (run.generationDecision) {
    const confirmedBookKeys = [...run.generationDecision.bookKeys].sort();
    const expectedBookKeys = [...authorizedBookKeys].sort();
    if (JSON.stringify(confirmedBookKeys) !== JSON.stringify(expectedBookKeys)) {
      throw new Error(
        `generationDecision.bookKeys（${confirmedBookKeys.join(", ")}）与状态机授权书单` +
          `（${expectedBookKeys.join(", ")}）不一致`,
      );
    }
    if (collection.name !== run.generationDecision.collectionName) {
      throw new Error(
        `${run.targetRouteKey}/collection.yaml 的 name（${collection.name}）与已确认的 collectionName` +
          `（${run.generationDecision.collectionName}）不一致`,
      );
    }
    if (collection.purpose !== run.generationDecision.purpose || collection.depth !== run.generationDecision.depth) {
      throw new Error(
        `${run.targetRouteKey}/collection.yaml 的 purpose/depth 与 generationDecision 不一致`,
      );
    }
    if (collection.skill_name !== run.generationDecision.skillName) {
      throw new Error(
        `${run.targetRouteKey}/collection.yaml 的 skill_name（${collection.skill_name}）与已确认的` +
          `generationDecision.skillName（${run.generationDecision.skillName}）不一致`,
      );
    }
    // Compared through resolveSkillDestination, never as raw strings: collection.yaml conventionally
    // carries a trailing slash on skillOutputPath (bootstrapPublishedCollection/prepareBuild both
    // write it that way) while generationDecision typically doesn't — the same logical target either
    // way, and this is the one normalization every other consumer of skillOutputPath already trusts.
    const [candidateSkillTarget, confirmedSkillTarget] = await Promise.all([
      resolveSkillDestination(workspaceRoot, collection.skillOutputPath, collection.skill_name),
      resolveSkillDestination(workspaceRoot, run.generationDecision.skillOutputPath, run.generationDecision.skillName),
    ]);
    if (candidateSkillTarget.relativePath !== confirmedSkillTarget.relativePath) {
      throw new Error(
        `${run.targetRouteKey}/collection.yaml 的 skillOutputPath（${collection.skillOutputPath}）与已确认的` +
          `generationDecision.skillOutputPath（${run.generationDecision.skillOutputPath}）不一致`,
      );
    }
  }
  const declaredBookKeys = [...collection.bookKeys].sort();
  const expectedBookKeys = [...authorizedBookKeys].sort();
  if (JSON.stringify(declaredBookKeys) !== JSON.stringify(expectedBookKeys)) {
    throw new Error(
      `${run.targetRouteKey}/collection.yaml 的 bookKeys（${declaredBookKeys.join(", ") || "空"}）与状态机已确认的` +
        `最终集合（${expectedBookKeys.join(", ") || "空"}）不一致；可能存在未经授权的书籍增删`,
    );
  }
}

/**
 * Exported for direct testing (see gate-4.test.ts) — the same function `runWorkflowCommand`'s own
 * `ready_to_publish` resume calls. `prepareWebAssets` defaults to the real `npm run build`
 * (`runWorkflowCommand`'s own call site never overrides it); tests substitute a cheap stand-in so a
 * real Web build isn't a precondition for exercising Rename/bookKeys-binding logic that has nothing
 * to do with it.
 */
export async function finalizeReadyWorkflowRun(
  workspaceRoot: string,
  run: ReadyToPublishRun,
  deps: RunPublishDeps,
  options: { readonly prepareWebAssets?: () => Promise<void> } = {},
): Promise<Awaited<ReturnType<typeof readRun>>["run"]> {
  const rename = await resolveRenameTarget(workspaceRoot, run);
  const allBookKeys = await computeAuthorizedBookKeys(workspaceRoot, run);
  await verifyReadyCollection(workspaceRoot, run, allBookKeys);

  const candidateBooksRoot = join(resolve(workspaceRoot), run.candidateRoot, "books");
  let candidateBookKeys: string[] = [];
  try {
    candidateBookKeys = (await readdir(candidateBooksRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && allBookKeys.includes(entry.name))
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  let curationModifiedFiles: readonly string[] = [];
  try {
    const submission = curationCompleteSubmissionSchema.parse(JSON.parse(await readFile(
      join(resolve(workspaceRoot), `.work/collections/${run.runId}/curation-complete.json`),
      "utf8",
    )));
    curationModifiedFiles = submission.modifiedFiles;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const rewrittenBookKeys = deriveRewrittenBookKeys(candidateBookKeys, curationModifiedFiles, allBookKeys);
  const result = await finalizeReadyRun({
    workspaceRoot,
    run,
    allBookKeys,
    rewrittenBookKeys,
    sourceInputs: run.inputSnapshot.sourceInputs,
    prepareWebAssets: options.prepareWebAssets ?? (() => runWebBuildForWorkspace(workspaceRoot)),
    getCurrentParserFingerprint,
    ...(rename ? { rename } : {}),
    deps: {
      workspaceRoot,
      getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint,
      assertGate1PassedForPublish: deps.assertGate1PassedForPublish,
      ...(deps.runGit ? { runGit: deps.runGit } : {}),
      ...(deps.clock ? { clock: deps.clock } : {}),
      ...(deps.runtimeVersions ? { runtimeVersions: deps.runtimeVersions } : {}),
    },
  });
  return result.run;
}

/**
 * Source rebuilds expose rewritten books under candidateRoot/books. Semantic recuration has no
 * candidate Book Package, but its verified curation-complete diff names the Book curation
 * directories that must join the same transaction. Union both signals so a successful semantic
 * publication cannot update dist while silently leaving authority Book Maps and Digests behind.
 */
export function deriveRewrittenBookKeys(
  candidateBookKeys: readonly string[],
  curationModifiedFiles: readonly string[],
  allBookKeys: readonly string[],
): string[] {
  const allowed = new Set(allBookKeys);
  const rewritten = new Set(candidateBookKeys.filter((bookKey) => allowed.has(bookKey)));
  for (const path of curationModifiedFiles) {
    const match = /^books\/([^/]+)\//u.exec(path);
    if (match && allowed.has(match[1]!)) rewritten.add(match[1]!);
  }
  return [...rewritten].sort();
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
              getCurrentParserFingerprint,
              ...(deps.clock ? { clock: deps.clock } : {}),
            });
      return workflowRunResponse(result.run);
    }
    if (run.status === "awaiting_curation") {
      await completeAgentCuration(
        invocation.workspaceRoot,
        run.runId,
        deps.clock ? { clock: deps.clock } : {},
      );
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
    if (run.status === "ready_to_publish") {
      return workflowRunResponse(await finalizeReadyWorkflowRun(invocation.workspaceRoot, run, deps));
    }
    return workflowRunResponse(run);
  }
  if (invocation.operation === "build") {
    const prepared = await prepareBuild({
      workspaceRoot: invocation.workspaceRoot,
      inputExpressions: invocation.inputs,
      proposedSkillName: invocation.skillName,
      profile: invocation.profile ?? "standard",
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
    ...(invocation.profile ? { profile: invocation.profile } : {}),
    ...(invocation.recurate ? { recurate: true } : {}),
    getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint,
    getCurrentParserFingerprint,
    ...(deps.clock ? { clock: deps.clock } : {}),
  });
  return workflowRunResponse(prepared.run);
}

/** `compile publish`：把已解析的 argv 转成结构化选项，再委托给 publication/publish.ts 的编排。 */
async function runPublishCommand(args: readonly string[], deps: CompileCliDeps): Promise<void> {
  assertWellFormedArgs("publish", args);
  const routeKeys = readFlags(args, "route");
  const allowFixture = args.includes("--allow-fixture");
  const dryRun = args.includes("--dry-run");
  const agentRunIds = readFlags(args, "agent-run");
  assertNoDuplicateValues("publish", "agent-run", agentRunIds);
  const agentCollectionIds = new Set<string>();
  const republishReceipts: WorkflowPublicationReceipt[] = [];
  for (const runId of agentRunIds) {
    const { run } = await readRun(deps.workspaceRoot, runId);
    if (run.status !== "published") throw new Error(`--agent-run ${runId} 必须是已经原子发布的 published run`);
    await assertAgentCurationGatePassed(deps.workspaceRoot, runId);
    const receipt = workflowPublicationReceiptSchema.parse(JSON.parse(await readFile(
      join(deps.workspaceRoot, `compiled/collections/${run.targetCollectionId}/workflow-receipt.json`),
      "utf8",
    )));
    if (receipt.runId !== run.runId || receipt.collectionId !== run.targetCollectionId || receipt.requestHash !== run.changeSetHash) {
      throw new Error(`--agent-run ${runId} 与现有 workflow receipt 不匹配`);
    }
    republishReceipts.push(receipt);
    agentCollectionIds.add(run.targetCollectionId);
  }

  await runPublish(
    { routeKeys, allowFixture, dryRun },
    {
      workspaceRoot: deps.workspaceRoot,
      getAnchorResolverFingerprint: deps.getAnchorResolverFingerprint,
      assertGate1PassedForPublish: async (root, original, projected, mode, reader) => {
        if (agentCollectionIds.has(original.collection.id)) return;
        return deps.assertGate1PassedForPublish(root, original, projected, mode, reader);
      },
      ...(deps.runGit ? { runGit: deps.runGit } : {}),
      ...(deps.clock ? { clock: deps.clock } : {}),
      ...(deps.runtimeVersions ? { runtimeVersions: deps.runtimeVersions } : {}),
      ...(republishReceipts.length > 0 ? { republishReceipts } : {}),
    },
  );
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
  if (subcommand === "complete") return completeAgentCuration(deps.workspaceRoot, runId);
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
      case "staging":
        await runStaging(rest, deps);
        return 0;
      case "publish":
        await runPublishCommand(rest, deps);
        return 0;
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
      case "skill-eval": {
        const result = await runSkillEvaluationCommand(rest, deps);
        console.log(canonicalJson(result));
        return 0;
      }
      default:
        throw new Error(`未知命令：${command ?? "(空)"}。可用命令：staging, publish, resolve, build, update, open-collections, open-collection, skill-eval`);
    }
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

// packages/compiler/src/compile/ → 仓库根目录，向上 4 层。默认工作区用它而不是
// process.cwd()：`npm run compile -w @bkg/compiler` 会把 cwd 切到 packages/compiler/，
// 这里必须仍然找到仓库根目录的 curation/，而不是 packages/compiler/curation/。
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
    assertGate1Passed: assertCurrentGate1Passed,
    assertGate1PassedForPublish: assertCurrentGate1PassedForPublish,
  }).then((code) => {
    process.exitCode = code;
  });
}
