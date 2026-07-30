import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { gate1AssessmentSchema, routeKeySchema, semanticKeySchema, type Gate1Assessment } from "@bkg/schema";
import { parse as parseYaml } from "yaml";
import { canonicalJsonFile } from "../canonical-json.js";
import { CURATION_BOOKS_DIR } from "../paths.js";
import { AttemptStoreError, commitSemanticAttempt } from "./attempt-store.js";
import { Gate1InputError, evaluateGate1, type Gate1Result } from "./gate-1.js";
import {
  checkLockLabelsMatchBookMap,
  inspectFormalLockSources,
  loadBookForCuration,
  loadBookLock,
  loadCuration,
  type LoadedBook,
} from "./load-curation.js";
import { lockBook } from "./lock-book.js";
import { buildCanonicalSourceManifest } from "./source-manifest.js";

const execFileAsync = promisify(execFile);

export type CommandResult = { readonly exitCode: number; readonly messages: readonly string[] };

function readFlag(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

function requireFlag(args: readonly string[], name: string): string {
  const value = readFlag(args, name);
  if (value === undefined) throw new Error(`缺少必需参数 --${name}`);
  return value;
}

function readRepeatedFlag(args: readonly string[], name: string): string[] {
  const values: string[] = [];
  args.forEach((arg, index) => {
    if (arg === `--${name}` && args[index + 1] !== undefined) values.push(args[index + 1]!);
  });
  return values;
}

const WORK_DIR = ".work";

/**
 * 所有写进 `.work/` 的产物（gate-1 报告、诊断用 source manifest 等）都走这一个入口：
 * 先校验解析后的绝对路径确实落在 `<workspaceRoot>/.work/` 之内，再自动创建父目录。
 * 顺序不能反过来——先建目录再校验，等于允许在 containment 检查生效前就已经在
 * 工作区之外创建了目录。
 */
async function resolveWorkOutputPath(workspaceRoot: string, targetPath: string): Promise<string> {
  const workRoot = resolve(workspaceRoot, WORK_DIR);
  // 用 resolve(workspaceRoot, targetPath) 而不是 resolve(targetPath)：targetPath
  // 是绝对路径时后者与前者等价（path.resolve 从右向左处理，遇到绝对路径就不再
  // 使用前面的片段），但 targetPath 是相对路径时，裸的 resolve(targetPath) 会按
  // 当前进程的 cwd 解析，而不是按 --workspace 指向的工作区——当调用方不是从
  // 工作区目录本身发起（例如脚本化调用、或从别的目录传入 --workspace）时，
  // 计划文档里写的 `.work/collections/...` 这类相对路径就会被错误解析或误判为
  // 逃出 .work/。
  const resolved = resolve(workspaceRoot, targetPath);
  if (resolved !== workRoot && !resolved.startsWith(`${workRoot}${sep}`)) {
    throw new Error(`路径必须位于 ${WORK_DIR}/ 之内：${resolved}`);
  }
  await mkdir(dirname(resolved), { recursive: true });
  return resolved;
}

/**
 * 调用 Python 侧确定性命令获取当前 Resolver fingerprint。以参数数组方式调用，不经过
 * shell，避免任何形式的命令注入；`loadCuration`/`loadBookForCuration` 本身从不自行
 * 拉起子进程，全部由 CLI 层显式获取后传入。
 *
 * 特意不传 `cwd`：`--directory parser` 依赖 `npm run curate` 一律从仓库根目录发起
 * 这一惯例（继承 `process.cwd()`），与 `workspaceRoot`（`--workspace` 指向的
 * curation/compiled 根目录）是两个独立概念——保留该参数只是为了匹配
 * `(workspaceRoot: string) => Promise<string>` 这个跨命令共用的注入点签名。
 */
export async function getCurrentAnchorResolverFingerprint(_workspaceRoot: string): Promise<string> {
  const { stdout } = await execFileAsync("uv", [
    "run",
    "--directory",
    "parser",
    "books-to-knowledge-graph",
    "resolver-fingerprint",
  ]);
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error(`resolver-fingerprint 输出不是合法 JSON：${stdout}`);
  }
  const fingerprint =
    typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)["anchorResolverFingerprint"]
      : undefined;
  if (typeof fingerprint !== "string" || !/^resolver_[0-9a-f]{12}$/.test(fingerprint)) {
    throw new Error(`resolver-fingerprint 输出的 anchorResolverFingerprint 格式无效：${stdout}`);
  }
  return fingerprint;
}

export type ValidateBookOptions = {
  readonly workspaceRoot: string;
  readonly bookKey: string;
  readonly allowMissingLock: boolean;
  readonly emitSourceManifestPath?: string;
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
};

export async function runValidateBook(options: ValidateBookOptions): Promise<CommandResult> {
  const workspaceRoot = resolve(options.workspaceRoot);
  semanticKeySchema.parse(options.bookKey);
  const bookKey = options.bookKey;
  const messages: string[] = [];

  const loaded = await loadBookForCuration(workspaceRoot, bookKey);

  const lock = await loadBookLock(workspaceRoot, bookKey);
  let lockStatusMessage: string;
  if (!lock) {
    if (!options.allowMissingLock) {
      return {
        exitCode: 2,
        messages: [
          `${bookKey}：anchors.lock.json 不存在。首次生成锁之前需要显式传入 --allow-missing-lock。`,
        ],
      };
    }
    lockStatusMessage = "lock 尚不存在（--allow-missing-lock）";
  } else {
    checkLockLabelsMatchBookMap(bookKey, loaded.bookMap, lock);
    const anchorResolverFingerprint = await options.getAnchorResolverFingerprint(workspaceRoot);
    const book: LoadedBook = {
      manifest: loaded.manifest,
      chapters: loaded.chapters,
      anchors: loaded.anchors,
      paragraphs: loaded.paragraphs,
      bookMap: loaded.bookMap,
      anchorsLock: lock,
    };
    const isolated = inspectFormalLockSources(book, { anchorResolverFingerprint });
    if (isolated.length > 0) {
      return {
        exitCode: 2,
        messages: [`${bookKey}：存在 ${isolated.length} 个隔离来源，需要 Agent 显式确认：${isolated.join(", ")}`],
      };
    }
    lockStatusMessage = "lock 已全部解析";
  }
  messages.push(`${bookKey}：Book Package 与 Book Map 校验通过（${lockStatusMessage}）`);

  if (options.emitSourceManifestPath) {
    const bookMapPath = join(resolve(workspaceRoot, CURATION_BOOKS_DIR), bookKey, "book-map.yaml");
    const bookMapRaw = await readFile(bookMapPath, "utf8");
    const anchorResolverFingerprint = await options.getAnchorResolverFingerprint(workspaceRoot);
    const manifest = buildCanonicalSourceManifest(bookKey, loaded.bookMap, bookMapRaw, anchorResolverFingerprint);
    const emitPath = await resolveWorkOutputPath(workspaceRoot, options.emitSourceManifestPath);
    await writeFile(emitPath, canonicalJsonFile(manifest), "utf8");
    messages.push(`已写出诊断用 source manifest：${options.emitSourceManifestPath}`);
  }

  return { exitCode: 0, messages };
}

export type ValidateOptions = {
  readonly workspaceRoot: string;
  readonly routeKey: string;
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
};

export async function runValidate(options: ValidateOptions): Promise<CommandResult> {
  const workspaceRoot = resolve(options.workspaceRoot);
  routeKeySchema.parse(options.routeKey);
  const anchorResolverFingerprint = await options.getAnchorResolverFingerprint(workspaceRoot);

  const loaded = await loadCuration(workspaceRoot, options.routeKey, { anchorResolverFingerprint });

  const messages = [
    `books: ${loaded.books.length}`,
    `book maps: valid`,
    `book package content fingerprints: valid`,
    `source locks: ${loaded.isolatedSourceRefs.length === 0 ? "all resolved" : `${loaded.isolatedSourceRefs.length} isolated`}`,
    `declared cross-book connections: ${loaded.connections.connections.length}`,
    `curationFingerprint: ${loaded.curationFingerprint}`,
  ];

  if (loaded.isolatedSourceRefs.length > 0) {
    messages.push(`isolated sources: ${loaded.isolatedSourceRefs.join(", ")}`);
    return { exitCode: 1, messages };
  }
  return { exitCode: 0, messages };
}

export type LockBookCommandOptions = {
  readonly workspaceRoot: string;
  readonly bookKey: string;
  readonly confirmLabels: readonly string[];
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
};

/** `lock-book` 是唯一的公开 lock 写入路径；实际的解析/比较/落盘逻辑在 lock-book.ts。 */
export async function runLockBook(options: LockBookCommandOptions): Promise<CommandResult> {
  semanticKeySchema.parse(options.bookKey);
  const result = await lockBook({
    workspaceRoot: options.workspaceRoot,
    bookKey: options.bookKey,
    confirmLabels: options.confirmLabels,
    getAnchorResolverFingerprint: options.getAnchorResolverFingerprint,
  });
  const statusLine =
    result.isolatedLabels.length > 0
      ? `存在 ${result.isolatedLabels.length} 个隔离来源：${result.isolatedLabels.join(", ")}`
      : "全部来源已解析";
  return { exitCode: result.exitCode, messages: [`${options.bookKey}：lock 已更新（${statusLine}）`] };
}

const ISOLATED_MIGRATION_STATUSES = new Set(["changed", "ambiguous", "missing"]);

function paddedParagraphNumber(position: number): string {
  return `p${String(position).padStart(3, "0")}`;
}

export type SourceCommandOptions = {
  readonly workspaceRoot: string;
  readonly bookKey: string;
  readonly sourceLabel: string;
};

/**
 * 只读命令：把当前 lock 解析出的锚点范围打印为本地原文，供 Agent 核对来源是否
 * 支持它标注的语义。输出只到终端，绝不写入 curation/dist/日志/Gate 报告/Skill 文件。
 */
export async function runSource(options: SourceCommandOptions): Promise<CommandResult> {
  const workspaceRoot = resolve(options.workspaceRoot);
  semanticKeySchema.parse(options.bookKey);
  const bookKey = options.bookKey;
  const label = options.sourceLabel;

  const loaded = await loadBookForCuration(workspaceRoot, bookKey);
  if (!(label in loaded.bookMap.sources)) {
    return { exitCode: 2, messages: [`${bookKey}：book-map.yaml 中不存在 source label ${label}`] };
  }

  const lock = await loadBookLock(workspaceRoot, bookKey);
  if (!lock) {
    return { exitCode: 2, messages: [`${bookKey}：anchors.lock.json 不存在，请先运行 curate lock-book`] };
  }
  const entry = lock[label];
  if (!entry) {
    return { exitCode: 2, messages: [`${bookKey}：source label ${label} 在 anchors.lock.json 中缺失`] };
  }
  if (ISOLATED_MIGRATION_STATUSES.has(entry.migration.status)) {
    return {
      exitCode: 2,
      messages: [
        `${bookKey}/${label}：来源处于隔离状态（${entry.migration.status}），curate source 拒绝解析隔离来源`,
      ],
    };
  }

  const anchorIds = entry.confirmed.anchors.map((anchor) => anchor.anchorId);
  const chapter = loaded.chapters.chapters.find((candidate) =>
    anchorIds.every((anchorId) => candidate.anchorIds.includes(anchorId)),
  );
  if (!chapter) {
    return { exitCode: 2, messages: [`${bookKey}/${label}：解析出的锚点不属于同一个当前章节`] };
  }

  // Current range 必须来自该章节自己的 anchorIds 局部位置，不能用全书 paragraphOrder——
  // 否则第二章开始时的全书序号会让打印出的 range 与 Book Map 里的 rangeHint 对不上。
  const localPositions = anchorIds.map((anchorId) => chapter.anchorIds.indexOf(anchorId) + 1);
  const rangeLabel =
    localPositions.length === 1
      ? paddedParagraphNumber(localPositions[0]!)
      : `${paddedParagraphNumber(Math.min(...localPositions))}-${paddedParagraphNumber(Math.max(...localPositions))}`;

  const paragraphByAnchorId = new Map(loaded.paragraphs.map((paragraph) => [paragraph.anchorId, paragraph]));
  const text = anchorIds.map((anchorId) => paragraphByAnchorId.get(anchorId)?.text ?? "").join("\n\n");

  return {
    exitCode: 0,
    messages: [
      `Book: ${loaded.manifest.title}`,
      `Source: ${label}`,
      `Chapter: ${chapter.title}`,
      `Current range: ${rangeLabel}`,
      "",
      text,
    ],
  };
}

async function readAssessmentFile(
  workspaceRoot: string,
  path: string,
): Promise<{ readonly raw: string; readonly assessment: Gate1Assessment }> {
  // resolve(workspaceRoot, path)：见 resolveWorkOutputPath 顶部注释，相对路径必须
  // 按 --workspace 解析，不能依赖调用方进程的 cwd 恰好等于工作区根目录。
  const raw = await readFile(resolve(workspaceRoot, path), "utf8");
  const assessment = gate1AssessmentSchema.parse(parseYaml(raw));
  return { raw, assessment };
}

export type Gate1CommandOptions = {
  readonly workspaceRoot: string;
  readonly routeKey: string;
  readonly assessmentPath: string;
  readonly outPath: string;
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
};

/** 只评估、只写工作报告，从不消耗尝试次数——语义失败的提交由 commit-semantic-attempt 单独处理。 */
export async function runGate1(options: Gate1CommandOptions): Promise<CommandResult> {
  const workspaceRoot = resolve(options.workspaceRoot);
  routeKeySchema.parse(options.routeKey);

  let assessment: Gate1Assessment;
  try {
    ({ assessment } = await readAssessmentFile(workspaceRoot, options.assessmentPath));
  } catch (error) {
    return { exitCode: 2, messages: [`无法读取或解析 --assessment：${errorMessage(error)}`] };
  }

  const anchorResolverFingerprint = await options.getAnchorResolverFingerprint(workspaceRoot);
  const loaded = await loadCuration(workspaceRoot, options.routeKey, { anchorResolverFingerprint });

  let result: Gate1Result;
  try {
    result = evaluateGate1(loaded, assessment);
  } catch (error) {
    if (error instanceof Gate1InputError) return { exitCode: 2, messages: [error.message] };
    throw error;
  }

  const reportBytes = canonicalJsonFile(result);
  const outPath = await resolveWorkOutputPath(workspaceRoot, options.outPath);
  await writeFile(outPath, reportBytes, "utf8");

  const messages = [
    `passed: ${result.passed}`,
    `gateEvaluatorFingerprint: ${result.gateEvaluatorFingerprint}`,
    `passingConnectionKeys: ${result.passingConnectionKeys.join(", ") || "(none)"}`,
    `hasHighValueRelationType: ${result.hasHighValueRelationType}`,
    `hasExecutablePath: ${result.hasExecutablePath}`,
    ...result.failures.map((failure) => `- [${failure.code}] ${failure.message}`),
  ];
  return { exitCode: result.passed ? 0 : 1, messages };
}

export type CommitSemanticAttemptCommandOptions = {
  readonly workspaceRoot: string;
  readonly routeKey: string;
  readonly assessmentPath: string;
  readonly reportPath: string;
  readonly reason: string;
  readonly strategyChange: string;
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Agent 只在明确把一次 Gate 1 失败归类为 Prompt/curation 语义失败后才调用它。
 * assessment/report 各自只从磁盘读一次，之后全程复用同一份不可变字节：重新评估
 * 用它、与 --report 的比对用它、最终提交进 attempt store 的也是这同一份，不会出现
 * "校验时读到一个版本、提交时又读到另一个版本"的窗口。
 * 结果与 --report 磁盘字节完全一致，就同时证明了 report 与 assessment、当前 curation
 * 快照、当前 evaluator fingerprint 三者都对得上，不需要分别比较三次。
 */
export async function runCommitSemanticAttempt(
  options: CommitSemanticAttemptCommandOptions,
): Promise<CommandResult> {
  const workspaceRoot = resolve(options.workspaceRoot);
  routeKeySchema.parse(options.routeKey);
  if (!options.reason.trim()) {
    return { exitCode: 2, messages: ["--reason 不能为空"] };
  }
  if (!options.strategyChange.trim()) {
    return { exitCode: 2, messages: ["--strategy-change 不能为空"] };
  }

  let assessmentRaw: string;
  let assessment: Gate1Assessment;
  try {
    ({ raw: assessmentRaw, assessment } = await readAssessmentFile(workspaceRoot, options.assessmentPath));
  } catch (error) {
    return { exitCode: 2, messages: [`无法读取或解析 --assessment：${errorMessage(error)}`] };
  }

  let reportRaw: string;
  try {
    // resolve(workspaceRoot, path)：见 resolveWorkOutputPath 顶部注释。
    reportRaw = await readFile(resolve(workspaceRoot, options.reportPath), "utf8");
  } catch (error) {
    return { exitCode: 2, messages: [`无法读取 --report：${errorMessage(error)}`] };
  }

  const anchorResolverFingerprint = await options.getAnchorResolverFingerprint(workspaceRoot);
  const loaded = await loadCuration(workspaceRoot, options.routeKey, { anchorResolverFingerprint });

  let freshResult: Gate1Result;
  try {
    freshResult = evaluateGate1(loaded, assessment);
  } catch (error) {
    if (error instanceof Gate1InputError) return { exitCode: 2, messages: [error.message] };
    throw error;
  }

  if (canonicalJsonFile(freshResult) !== reportRaw) {
    return {
      exitCode: 2,
      messages: ["--report 与当前 assessment/curation 重新评估的结果不一致；请先重新运行 gate-1 生成最新报告"],
    };
  }
  if (freshResult.passed) {
    return { exitCode: 2, messages: ["Gate 1 已通过，不能作为语义失败尝试提交"] };
  }

  try {
    const commit = await commitSemanticAttempt({
      workspaceRoot,
      collectionId: loaded.collection.id,
      attempt: assessment.attempt,
      reason: options.reason,
      strategyChange: options.strategyChange,
      assessmentYamlBytes: assessmentRaw,
      reportJsonBytes: reportRaw,
      curationFingerprint: loaded.curationFingerprint,
      gateEvaluatorFingerprint: freshResult.gateEvaluatorFingerprint,
    });
    return {
      exitCode: 0,
      messages: [
        `attempt-${String(commit.attempt).padStart(2, "0")} 已记录：${commit.reason}`,
        `下一步：${commit.strategyChange}`,
      ],
    };
  } catch (error) {
    if (error instanceof AttemptStoreError) return { exitCode: 2, messages: [error.message] };
    throw error;
  }
}

function parseArgs(argv: readonly string[]): { readonly command: string; readonly rest: readonly string[] } {
  const [command, ...rest] = argv;
  return { command: command ?? "", rest };
}

async function main(argv: readonly string[]): Promise<number> {
  const { command, rest } = parseArgs(argv);
  let result: CommandResult;
  try {
    switch (command) {
      case "validate-book": {
        const workspaceRoot = requireFlag(rest, "workspace");
        const bookKey = requireFlag(rest, "book-key");
        const allowMissingLock = rest.includes("--allow-missing-lock");
        const emitSourceManifestPath = readFlag(rest, "emit-source-manifest");
        result = await runValidateBook({
          workspaceRoot,
          bookKey,
          allowMissingLock,
          ...(emitSourceManifestPath !== undefined ? { emitSourceManifestPath } : {}),
          getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
        });
        break;
      }
      case "validate": {
        const workspaceRoot = requireFlag(rest, "workspace");
        const routeKey = requireFlag(rest, "route-key");
        result = await runValidate({
          workspaceRoot,
          routeKey,
          getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
        });
        break;
      }
      case "lock-book": {
        const workspaceRoot = requireFlag(rest, "workspace");
        const bookKey = requireFlag(rest, "book-key");
        const confirmLabels = readRepeatedFlag(rest, "confirm");
        result = await runLockBook({
          workspaceRoot,
          bookKey,
          confirmLabels,
          getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
        });
        break;
      }
      case "source": {
        const workspaceRoot = requireFlag(rest, "workspace");
        const bookKey = requireFlag(rest, "book-key");
        const sourceLabel = requireFlag(rest, "source");
        result = await runSource({ workspaceRoot, bookKey, sourceLabel });
        break;
      }
      case "gate-1": {
        const workspaceRoot = requireFlag(rest, "workspace");
        const routeKey = requireFlag(rest, "route-key");
        const assessmentPath = requireFlag(rest, "assessment");
        const outPath = requireFlag(rest, "out");
        result = await runGate1({
          workspaceRoot,
          routeKey,
          assessmentPath,
          outPath,
          getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
        });
        break;
      }
      case "commit-semantic-attempt": {
        const workspaceRoot = requireFlag(rest, "workspace");
        const routeKey = requireFlag(rest, "route-key");
        const assessmentPath = requireFlag(rest, "assessment");
        const reportPath = requireFlag(rest, "report");
        const reason = requireFlag(rest, "reason");
        const strategyChange = requireFlag(rest, "strategy-change");
        result = await runCommitSemanticAttempt({
          workspaceRoot,
          routeKey,
          assessmentPath,
          reportPath,
          reason,
          strategyChange,
          getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
        });
        break;
      }
      default:
        console.error(
          `未知命令：${command || "(空)"}。可用命令：validate-book, validate, lock-book, source, gate-1, commit-semantic-attempt`,
        );
        return 2;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  for (const message of result.messages) {
    (result.exitCode === 0 ? console.log : console.error)(message);
  }
  return result.exitCode;
}

const isEntrypoint = process.argv[1]?.endsWith("cli.ts") || process.argv[1]?.endsWith("cli.js");
if (isEntrypoint) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
