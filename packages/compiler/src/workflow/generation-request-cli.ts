import { lstat, readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import {
  generationDepthSchema,
  generationPurposeSchema,
  type ChapterTransferEstimate,
  type CurationTransferEstimate,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { resolveSkillDestination } from "../skill/manifest.js";
import {
  buildLocalConfirmationShown,
  buildRemoteConfirmationShown,
  parseAndVerifyGenerationConfirmationShown,
  type GenerationConfirmationShown,
} from "./generation-confirmation-shown.js";
import { writeLocalDecision, writeRemoteDecision } from "./generation-decision-writer.js";
import { parseAndVerifyGenerationRequest } from "./generation-request.js";
import { readRun, runDirectoryRelativePath } from "./run-store.js";

/**
 * The read-only/write CLI surface a human operator drives directly (see
 * docs/agent/curation-workflow.md): `verify-confirmation` and `show-confirmation` never write
 * anything, so a substituted request or a tampered hash fails *before* any provider/model/consent
 * prompt is ever shown; `write-local-decision`/`write-remote-decision` are the only callers of
 * `generation-decision-writer.ts`.
 */

export class GenerationRequestCliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GenerationRequestCliError";
  }
}

export type CommandResult = { readonly exitCode: number; readonly messages: readonly string[] };

function readFlag(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

function requireFlag(args: readonly string[], name: string): string {
  const value = readFlag(args, name);
  if (value === undefined) throw new GenerationRequestCliError(`缺少必需参数 --${name}`);
  return value;
}

/** Loads the run, requires `awaiting_confirmation/confirm_generation`, and fully re-verifies the run-bound request — the one shared gate every subcommand passes through before doing anything else. */
async function loadAndVerifyRunBoundGenerationRequest(workspaceRoot: string, runId: string) {
  const { run } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_confirmation" || run.nextAction !== "confirm_generation") {
    throw new GenerationRequestCliError(
      `run 当前状态是 ${run.status}/${String(run.nextAction)}，不是 awaiting_confirmation/confirm_generation`,
    );
  }
  const runRoot = resolve(workspaceRoot, runDirectoryRelativePath(runId));
  const requestAbsolutePath = resolve(workspaceRoot, run.requestPath);
  if (requestAbsolutePath !== runRoot && !requestAbsolutePath.startsWith(`${runRoot}${sep}`)) {
    throw new GenerationRequestCliError(`generation-request.json 的路径逃出了 run 目录：${run.requestPath}`);
  }
  const raw = await readFile(requestAbsolutePath, "utf8");
  // No decision exists yet at this stage; binding the run's own generationRequestHash into both
  // hash-comparison arguments makes the third (decision-vs-request) check a no-op rather than
  // asserting something false about a decision that doesn't exist.
  const request = parseAndVerifyGenerationRequest(raw, run.generationRequestHash, run.generationRequestHash);
  return { run, request };
}

export type VerifyConfirmationOptions = { readonly workspaceRoot: string; readonly runId: string };

/** Emits nothing on success; throws before any prompt/output on any drift. */
export async function verifyConfirmation(options: VerifyConfirmationOptions): Promise<void> {
  await loadAndVerifyRunBoundGenerationRequest(options.workspaceRoot, options.runId);
}

export type ShowConfirmationOverrides = {
  readonly collectionName?: string | undefined;
  readonly purpose?: string | undefined;
  readonly depth?: "reference" | "study" | undefined;
  readonly skillOutputPath?: string | undefined;
};

export type ShowConfirmationOptions = {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly executionMode: "local" | "remote";
  readonly overrides?: ShowConfirmationOverrides;
  readonly remote?:
    | {
        readonly provider: string;
        readonly model: string;
        readonly estimatedInputTokens: number;
        readonly estimatedOutputTokens: number;
        readonly estimateMethod: string;
      }
    | undefined;
};

const RESERVED_PROVIDER_NEUTRAL_METHODS = new Set([
  "ceil_transfer_utf8_bytes_div_3",
  "chunks_times_2048_target",
  "deterministic_manifest_fallback",
]);

export async function showConfirmation(options: ShowConfirmationOptions): Promise<GenerationConfirmationShown> {
  const { request } = await loadAndVerifyRunBoundGenerationRequest(options.workspaceRoot, options.runId);
  const overrides = options.overrides ?? {};

  const collectionName = overrides.collectionName ?? request.confirmationDefaults.collectionName;
  if (collectionName.trim().length === 0) throw new GenerationRequestCliError("collectionName 不能为空");
  const purpose = generationPurposeSchema.parse(overrides.purpose ?? request.confirmationDefaults.purpose);
  const depth = generationDepthSchema.parse(overrides.depth ?? request.confirmationDefaults.depth);

  let skillOutputPath = request.confirmationDefaults.skillOutputPath;
  if (overrides.skillOutputPath !== undefined) {
    // Re-derives the exact same normalized/approved-root validation `resolveSkillDestination`
    // already applies at build/update time — an override can only rename within that policy,
    // never invent an unapproved destination.
    const resolved = await resolveSkillDestination(
      options.workspaceRoot,
      overrides.skillOutputPath,
      request.confirmationDefaults.skillName,
    );
    skillOutputPath = resolved.relativePath;
  }

  const effectiveConfig = {
    bookKeys: request.confirmationDefaults.bookKeys,
    collectionName,
    skillName: request.confirmationDefaults.skillName,
    skillOutputPath,
    purpose,
    depth,
    curationProfile: request.confirmationDefaults.curationProfile,
  };

  if (options.executionMode === "local") {
    if (options.remote) {
      throw new GenerationRequestCliError("本地模式不接受 provider/model/estimate 参数");
    }
    return buildLocalConfirmationShown({
      runId: options.runId,
      requestHash: request.requestHash,
      effectiveConfig,
      chapterTransferManifest: request.chapterTransferManifest,
      curationTransferManifest: request.curationTransferManifest,
    });
  }

  if (!request.chapterTransferManifest && !request.curationTransferManifest) {
    throw new GenerationRequestCliError(
      "chapterTransferManifest 与 curationTransferManifest 都为 null：无法证明远程传输范围，只能使用 local 模式",
    );
  }
  if (!options.remote) {
    throw new GenerationRequestCliError("远程模式需要 --provider --model --estimated-input-tokens --estimated-output-tokens --estimate-method");
  }
  if (RESERVED_PROVIDER_NEUTRAL_METHODS.has(options.remote.estimateMethod)) {
    throw new GenerationRequestCliError(
      `estimateMethod 不能使用保留的 provider-neutral 方法名：${options.remote.estimateMethod}；必须是实际 provider/model 的 tokenizer、API 或 host estimator`,
    );
  }
  if (request.chapterTransferManifest && options.remote.estimatedOutputTokens > request.chapterTransferManifest.totals.maxOutputTokens) {
    throw new GenerationRequestCliError(
      `estimatedOutputTokens（${options.remote.estimatedOutputTokens}）超过了 chapterTransferManifest.totals.maxOutputTokens（${request.chapterTransferManifest.totals.maxOutputTokens}）`,
    );
  }

  const chapterTransferEstimate: ChapterTransferEstimate = {
    requestHash: request.requestHash,
    provider: options.remote.provider,
    model: options.remote.model,
    estimatedInputTokens: options.remote.estimatedInputTokens,
    estimatedOutputTokens: options.remote.estimatedOutputTokens,
    estimateMethod: options.remote.estimateMethod,
  };
  const curationTransferEstimate: CurationTransferEstimate = {
    provider: options.remote.provider,
    model: options.remote.model,
    estimatedInputTokens: options.remote.estimatedInputTokens,
    estimatedOutputTokens: options.remote.estimatedOutputTokens,
    method: options.remote.estimateMethod,
  };

  if (request.curationTransferManifest && (
    curationTransferEstimate.estimatedInputTokens > request.curationTransferManifest.totals.maxInputTokens
    || curationTransferEstimate.estimatedOutputTokens > request.curationTransferManifest.totals.maxOutputTokens
  )) throw new GenerationRequestCliError("remote estimate 超过 curationTransferManifest token ceilings");

  return buildRemoteConfirmationShown({
    runId: options.runId,
    requestHash: request.requestHash,
    effectiveConfig,
    chapterTransferManifest: request.chapterTransferManifest,
    curationTransferManifest: request.curationTransferManifest,
    chapterTransferEstimate: request.chapterTransferManifest ? chapterTransferEstimate : null,
    curationTransferEstimate: request.curationTransferManifest ? curationTransferEstimate : null,
    provider: options.remote.provider,
  });
}

/** `byteLength(canonicalJsonFile(verifiedGenerationRequest)) + 65_536` — bounds shown-only overhead while scaling with arbitrarily large valid chapter inventories. */
async function readBoundedShownFile(workspaceRoot: string, runId: string, shownPath: string): Promise<string> {
  const { request } = await loadAndVerifyRunBoundGenerationRequest(workspaceRoot, runId);
  const runRoot = resolve(workspaceRoot, runDirectoryRelativePath(runId));
  const absolutePath = resolve(workspaceRoot, shownPath);
  if (absolutePath !== runRoot && !absolutePath.startsWith(`${runRoot}${sep}`)) {
    throw new GenerationRequestCliError(`--shown 必须位于当前 run 目录之内：${shownPath}`);
  }
  const info = await lstat(absolutePath);
  if (info.isSymbolicLink()) throw new GenerationRequestCliError(`--shown 不得是 symbolic link：${shownPath}`);
  if (!info.isFile()) throw new GenerationRequestCliError(`--shown 必须是普通文件：${shownPath}`);
  const maxBytes = Buffer.byteLength(canonicalJsonFile(request), "utf8") + 65_536;
  if (info.size > maxBytes) {
    throw new GenerationRequestCliError(`--shown 文件超过 ${maxBytes} 字节上限：${shownPath}`);
  }
  return readFile(absolutePath, "utf8");
}

export type WriteDecisionOptions = { readonly workspaceRoot: string; readonly runId: string; readonly shownPath: string };

export async function writeLocalDecisionFromShownFile(options: WriteDecisionOptions) {
  const raw = await readBoundedShownFile(options.workspaceRoot, options.runId, options.shownPath);
  const shown = parseAndVerifyGenerationConfirmationShown(JSON.parse(raw));
  if (shown.executionMode !== "local") {
    throw new GenerationRequestCliError("write-local-decision 需要一个 executionMode=local 的 --shown 文件");
  }
  return writeLocalDecision({ workspaceRoot: options.workspaceRoot, runId: options.runId, shown });
}

export async function writeRemoteDecisionFromShownFile(options: WriteDecisionOptions) {
  const raw = await readBoundedShownFile(options.workspaceRoot, options.runId, options.shownPath);
  const shown = parseAndVerifyGenerationConfirmationShown(JSON.parse(raw));
  if (shown.executionMode !== "remote") {
    throw new GenerationRequestCliError("write-remote-decision 需要一个 executionMode=remote 的 --shown 文件");
  }
  return writeRemoteDecision({ workspaceRoot: options.workspaceRoot, runId: options.runId, shown });
}

export async function main(argv: readonly string[]): Promise<CommandResult> {
  const [command, ...args] = argv;
  const workspaceRoot = requireFlag(args, "workspace");
  const runId = requireFlag(args, "run");

  try {
    if (command === "verify-confirmation") {
      await verifyConfirmation({ workspaceRoot, runId });
      return { exitCode: 0, messages: [] };
    }
    if (command === "show-confirmation") {
      const executionMode = requireFlag(args, "execution-mode");
      if (executionMode !== "local" && executionMode !== "remote") {
        throw new GenerationRequestCliError("--execution-mode 必须是 local 或 remote");
      }
      const overrides: ShowConfirmationOverrides = {
        collectionName: readFlag(args, "collection-name"),
        purpose: readFlag(args, "purpose"),
        depth: readFlag(args, "depth") as "reference" | "study" | undefined,
        skillOutputPath: readFlag(args, "skill-output-path"),
      };
      const shown = await showConfirmation({
        workspaceRoot,
        runId,
        executionMode,
        overrides,
        remote:
          executionMode === "remote"
            ? {
                provider: requireFlag(args, "provider"),
                model: requireFlag(args, "model"),
                estimatedInputTokens: Number(requireFlag(args, "estimated-input-tokens")),
                estimatedOutputTokens: Number(requireFlag(args, "estimated-output-tokens")),
                estimateMethod: requireFlag(args, "estimate-method"),
              }
            : undefined,
      });
      return { exitCode: 0, messages: [JSON.stringify(shown, null, 2)] };
    }
    if (command === "write-local-decision") {
      const decision = await writeLocalDecisionFromShownFile({ workspaceRoot, runId, shownPath: requireFlag(args, "shown") });
      return { exitCode: 0, messages: [JSON.stringify(decision, null, 2)] };
    }
    if (command === "write-remote-decision") {
      const decision = await writeRemoteDecisionFromShownFile({ workspaceRoot, runId, shownPath: requireFlag(args, "shown") });
      return { exitCode: 0, messages: [JSON.stringify(decision, null, 2)] };
    }
    throw new GenerationRequestCliError(`未知子命令：${String(command)}`);
  } catch (error) {
    return { exitCode: 1, messages: [error instanceof Error ? error.message : String(error)] };
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await main(process.argv.slice(2));
  for (const message of result.messages) console.log(message);
  process.exitCode = result.exitCode;
}
