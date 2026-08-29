import { pathToFileURL } from "node:url";
import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { generationDepthSchema, generationPurposeSchema, type ChapterTransferEstimate, type CurationTransferEstimate } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { discoverSkillDestinations, type SkillDestinationChoice } from "./skill-destinations.js";
import {
  buildLocalConfirmationShown,
  buildRemoteConfirmationShown,
  type GenerationConfirmationShown,
} from "./generation-confirmation-shown.js";
import { invalidateGenerationDecision, writeLocalDecision, writeRemoteDecision } from "./generation-decision-writer.js";
import { parseAndVerifyGenerationRequest } from "./generation-request.js";
import { readPresentation, writePresentation } from "./presentation-store.js";
import { RunFilesystemSafetyError } from "./run-filesystem-safety.js";
import { casAdvanceRun, readRun } from "./run-store.js";

export class GenerationRequestCliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GenerationRequestCliError";
  }
}

function runBaseFields(run: Awaited<ReturnType<typeof readRun>>["run"]) {
  return {
    schemaVersion: run.schemaVersion,
    runId: run.runId,
    operation: run.operation,
    revision: run.revision,
    previousHash: run.previousHash,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    targetCollectionId: run.targetCollectionId,
    targetRouteKey: run.targetRouteKey,
    predecessor: run.predecessor ?? null,
    candidateRoot: run.candidateRoot,
    inputSnapshot: run.inputSnapshot,
    changeSetHash: run.changeSetHash,
    curationScope: run.curationScope,
    guideRecurationAuthoritySnapshotHash: run.guideRecurationAuthoritySnapshotHash,
    bookKeyAssignment: run.bookKeyAssignment,
    removalDecision: run.removalDecision,
    skillConflictChoice: run.skillConflictChoice,
    generationDecision: run.generationDecision,
  };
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

async function assertRecurationRequestBinding(workspaceRoot: string, runId: string, request: Awaited<ReturnType<typeof parseAndVerifyGenerationRequest>>): Promise<void> {
  if (request.recurationContext === null) return;
  const relativePath = `.work/collections/${runId}/recuration-request.json`;
  const raw = await readFile(resolve(workspaceRoot, relativePath), "utf8");
  const file = JSON.parse(raw) as Record<string, unknown>;
  const context = request.recurationContext;
  const payload = {
    schemaVersion: 1,
    kind: "recuration-required" as const,
    causes: context.reason.causes,
    affectedBookKeys: context.reason.affectedBookKeys,
    affectedChapters: context.reason.affectedChapters,
    affectedViewKeys: context.reason.affectedViewKeys,
    targetDescriptorFingerprint: context.targetDescriptorFingerprint,
    previousDescriptorFingerprint: context.previousDescriptorFingerprint,
    profileTransition: context.profileTransition,
  };
  const expectedHash = hashCanonical(payload);
  if (context.recurationRequestHash !== expectedHash || file.recurationRequestHash !== expectedHash) {
    throw new GenerationRequestCliError("confirmation_inputs_stale: recuration request hash 不匹配");
  }
  const filePayload = { ...file };
  delete filePayload.recurationRequestHash;
  if (hashCanonical(filePayload) !== expectedHash) {
    throw new GenerationRequestCliError("confirmation_inputs_stale: recuration request 内容与 context 不匹配");
  }
}

async function loadRunBoundRequest(workspaceRoot: string, runId: string) {
  const { run } = await readRun(workspaceRoot, runId);
  if (run.status !== "awaiting_generation_review" && run.status !== "awaiting_confirmation") {
    throw new GenerationRequestCliError(`run 当前状态是 ${run.status}，不是 awaiting_generation_review/awaiting_confirmation`);
  }
  const runRoot = resolve(workspaceRoot, `.work/collections/${runId}`);
  const requestAbsolutePath = resolve(workspaceRoot, run.requestPath);
  if (requestAbsolutePath !== runRoot && !requestAbsolutePath.startsWith(`${runRoot}${sep}`)) {
    throw new GenerationRequestCliError(`generation-request.json 的路径逃出了 run 目录：${run.requestPath}`);
  }
  const request = parseAndVerifyGenerationRequest(
    await readFile(requestAbsolutePath, "utf8"),
    run.generationRequestHash,
    run.generationRequestHash,
  );
  await assertRecurationRequestBinding(workspaceRoot, runId, request);
  return { run, request };
}

function chooseDestination(
  choices: readonly SkillDestinationChoice[],
  selectedPath: string,
): SkillDestinationChoice {
  const selected = choices.find((choice) => choice.skillOutputPath === selectedPath);
  if (!selected) throw new GenerationRequestCliError("confirmation_inputs_stale");
  return selected;
}

export type ShowConfirmationOptions = {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly executionMode: "local" | "remote";
  readonly skillName?: string | undefined;
  readonly revision: number;
  readonly candidateBooks: Parameters<typeof buildLocalConfirmationShown>[0]["candidateBooks"];
  readonly skillDestinationChoices: readonly SkillDestinationChoice[];
  readonly recurationContext: Parameters<typeof buildLocalConfirmationShown>[0]["recurationContext"];
  readonly selectedSkillOutputPath?: string | undefined;
  readonly collectionName?: string | undefined;
  readonly purpose?: string | undefined;
  readonly depth?: "reference" | "study" | undefined;
  readonly remote?: {
    readonly provider: string;
    readonly model: string;
    readonly estimatedInputTokens: number;
    readonly estimatedOutputTokens: number;
    readonly estimateMethod: string;
  } | undefined;
};

const RESERVED_PROVIDER_NEUTRAL_METHODS = new Set([
  "ceil_transfer_utf8_bytes_div_3",
  "chunks_times_2048_target",
  "deterministic_manifest_fallback",
]);

export function buildShownFromRequest(options: ShowConfirmationOptions & {
  readonly request: Awaited<ReturnType<typeof loadRunBoundRequest>>["request"];
}): GenerationConfirmationShown {
  const { request } = options;
  const selectedPath = options.selectedSkillOutputPath ?? request.confirmationDefaults.skillOutputPath;
  chooseDestination(options.skillDestinationChoices, selectedPath);
  const effectiveConfig = {
    bookKeys: request.confirmationDefaults.bookKeys,
    collectionName: options.collectionName ?? request.confirmationDefaults.collectionName,
    skillName: request.confirmationDefaults.skillName,
    skillOutputPath: selectedPath,
    purpose: generationPurposeSchema.parse(options.purpose ?? request.confirmationDefaults.purpose),
    depth: generationDepthSchema.parse(options.depth ?? request.confirmationDefaults.depth),
    curationProfile: request.confirmationDefaults.curationProfile,
  };
  if (effectiveConfig.collectionName.trim().length === 0) throw new GenerationRequestCliError("collectionName 不能为空");

  if (options.executionMode === "local") {
    if (options.remote) throw new GenerationRequestCliError("本地模式不接受 provider/model/estimate 参数");
    return buildLocalConfirmationShown({
      runId: options.runId,
      requestHash: request.requestHash,
      revision: options.revision,
      candidateBooks: request.candidateBooks,
      skillDestinationChoices: options.skillDestinationChoices,
      recurationContext: request.recurationContext,
      effectiveConfig,
      chapterTransferManifest: request.chapterTransferManifest,
      curationTransferManifest: request.curationTransferManifest,
    });
  }
  if (!request.chapterTransferManifest && !request.curationTransferManifest) {
    throw new GenerationRequestCliError("chapterTransferManifest 与 curationTransferManifest 都为 null：无法证明远程传输范围，只能使用 local 模式");
  }
  if (!options.remote) throw new GenerationRequestCliError("远程模式需要 provider/model/estimate 参数");
  if (RESERVED_PROVIDER_NEUTRAL_METHODS.has(options.remote.estimateMethod)) {
    throw new GenerationRequestCliError(`estimateMethod 不能使用保留的 provider-neutral 方法名：${options.remote.estimateMethod}`);
  }
  if (request.chapterTransferManifest && options.remote.estimatedOutputTokens > request.chapterTransferManifest.totals.maxOutputTokens) {
    throw new GenerationRequestCliError(`estimatedOutputTokens（${options.remote.estimatedOutputTokens}）超过了 chapterTransferManifest.totals.maxOutputTokens（${request.chapterTransferManifest.totals.maxOutputTokens}）`);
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
    revision: options.revision,
    candidateBooks: request.candidateBooks,
    skillDestinationChoices: options.skillDestinationChoices,
    recurationContext: request.recurationContext,
    effectiveConfig,
    chapterTransferManifest: request.chapterTransferManifest,
    curationTransferManifest: request.curationTransferManifest,
    chapterTransferEstimate: request.chapterTransferManifest ? chapterTransferEstimate : null,
    curationTransferEstimate: request.curationTransferManifest ? curationTransferEstimate : null,
    provider: options.remote.provider,
  });
}

export async function presentConfirmation(options: {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly executionMode: "local" | "remote";
  readonly skillName?: string | undefined;
  readonly selectedSkillOutputPath?: string | undefined;
  readonly collectionName?: string | undefined;
  readonly purpose?: string | undefined;
  readonly depth?: "reference" | "study" | undefined;
  readonly remote?: ShowConfirmationOptions["remote"] | undefined;
}) {
  const { run, request } = await loadRunBoundRequest(options.workspaceRoot, options.runId);
  if (run.status !== "awaiting_generation_review") throw new GenerationRequestCliError("run 当前不在 awaiting_generation_review");
  // Reconcile before any new discovery/build work. If the prior revise CAS committed and the
  // process died before cleanup, this makes replaying present-confirmation sufficient to recover.
  await invalidateGenerationDecision(options.workspaceRoot, options.runId);
  if (options.skillName !== undefined && options.skillName !== request.confirmationDefaults.skillName) {
    throw new GenerationRequestCliError("restart_required_for_skill_name");
  }
  const choices = await discoverSkillDestinations(options.workspaceRoot, request.confirmationDefaults.skillName);
  const shown = buildShownFromRequest({ ...options, revision: run.nextRevision, candidateBooks: request.candidateBooks, skillDestinationChoices: choices, recurationContext: request.recurationContext, request });
  const stored = await writePresentation(options.workspaceRoot, options.runId, shown);
  const { nextRevision: _nextRevision, ...reviewRun } = run;
  const advanced = await casAdvanceRun(options.workspaceRoot, {
    ...reviewRun,
    status: "awaiting_confirmation",
    nextAction: "confirm_generation",
    revision: run.revision + 1,
    previousHash: (await readRun(options.workspaceRoot, options.runId)).hash,
    updatedAt: new Date().toISOString(),
    presentationHash: stored.shownHash,
    presentationRevision: stored.revision,
    presentationRelativePath: stored.relativePath,
  });
  return { shown, run: advanced.run };
}

export async function reviseConfirmation(options: { readonly workspaceRoot: string; readonly runId: string }) {
  const { run } = await readRun(options.workspaceRoot, options.runId);
  if (run.status !== "awaiting_confirmation") throw new GenerationRequestCliError("run 当前不在 awaiting_confirmation");
  const {
    presentationHash: _presentationHash,
    presentationRevision: _presentationRevision,
    presentationRelativePath: _presentationRelativePath,
    ...confirmationRun
  } = run;
  const advanced = await casAdvanceRun(options.workspaceRoot, {
    ...confirmationRun,
    status: "awaiting_generation_review",
    nextAction: "present_generation_confirmation",
    revision: run.revision + 1,
    previousHash: (await readRun(options.workspaceRoot, options.runId)).hash,
    updatedAt: new Date().toISOString(),
    nextRevision: run.presentationRevision + 1,
  });
  // Deletion is deliberately after the CAS. If the process dies before this line, the run is
  // already back in review and present-confirmation will idempotently reconcile the old file.
  await invalidateGenerationDecision(options.workspaceRoot, options.runId);
  return advanced.run;
}

async function approve(options: {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly presentationHash: string;
  readonly mode: "local" | "remote";
}) {
  const { run } = await readRun(options.workspaceRoot, options.runId);
  if (run.status !== "awaiting_confirmation") throw new GenerationRequestCliError("presentation_not_shown");
  const presentation = await readPresentation(options.workspaceRoot, options.runId, run.presentationRevision);
  if (presentation.shownHash !== run.presentationHash || presentation.shownHash !== options.presentationHash || presentation.relativePath !== run.presentationRelativePath) {
    throw new GenerationRequestCliError("presentation_hash_mismatch");
  }
  const choices = await discoverSkillDestinations(options.workspaceRoot, presentation.value.effectiveConfig.skillName).catch(() => null);
  if (!choices || !choices.some((choice) => choice.skillOutputPath === presentation.value.effectiveConfig.skillOutputPath)) {
    throw new GenerationRequestCliError("confirmation_inputs_stale");
  }
  return options.mode === "local"
    ? writeLocalDecision({ workspaceRoot: options.workspaceRoot, runId: options.runId, presentation })
    : writeRemoteDecision({ workspaceRoot: options.workspaceRoot, runId: options.runId, presentation });
}

export function approveLocal(options: { readonly workspaceRoot: string; readonly runId: string; readonly presentationHash: string }) {
  return approve({ ...options, mode: "local" });
}

export function approveRemote(options: { readonly workspaceRoot: string; readonly runId: string; readonly presentationHash: string }) {
  return approve({ ...options, mode: "remote" });
}

export async function cancel(options: { readonly workspaceRoot: string; readonly runId: string; readonly reason?: string }) {
  const { run, hash } = await readRun(options.workspaceRoot, options.runId);
  if (run.status !== "awaiting_generation_review" && run.status !== "awaiting_confirmation") {
    throw new GenerationRequestCliError(`run 当前状态是 ${run.status}，不能 cancel`);
  }
  const advanced = await casAdvanceRun(options.workspaceRoot, {
    ...runBaseFields(run),
    status: "cancelled",
    nextAction: null,
    requestPath: null,
    revision: run.revision + 1,
    previousHash: hash,
    updatedAt: new Date().toISOString(),
    cancelledReason: options.reason ?? "用户取消生成确认",
  });
  return advanced.run;
}

export async function main(argv: readonly string[]): Promise<CommandResult> {
  const [command, ...args] = argv;
  const workspaceRoot = requireFlag(args, "workspace");
  const runId = requireFlag(args, "run");
  try {
    if (command === "present-confirmation") {
      const executionMode = requireFlag(args, "execution-mode");
      if (executionMode !== "local" && executionMode !== "remote") throw new GenerationRequestCliError("--execution-mode 必须是 local 或 remote");
      const result = await presentConfirmation({
        workspaceRoot, runId, executionMode,
        skillName: readFlag(args, "skill-name"),
        selectedSkillOutputPath: readFlag(args, "skill-output-path"),
        collectionName: readFlag(args, "collection-name"),
        purpose: readFlag(args, "purpose"),
        depth: readFlag(args, "depth") as "reference" | "study" | undefined,
        remote: executionMode === "remote" ? {
          provider: requireFlag(args, "provider"), model: requireFlag(args, "model"),
          estimatedInputTokens: Number(requireFlag(args, "estimated-input-tokens")),
          estimatedOutputTokens: Number(requireFlag(args, "estimated-output-tokens")),
          estimateMethod: requireFlag(args, "estimate-method"),
        } : undefined,
      });
      return { exitCode: 0, messages: [JSON.stringify(result.shown, null, 2)] };
    }
    if (command === "revise-confirmation") return { exitCode: 0, messages: [JSON.stringify(await reviseConfirmation({ workspaceRoot, runId }))] };
    if (command === "approve-local" || command === "approve-remote") {
      const decision = command === "approve-local"
        ? await approveLocal({ workspaceRoot, runId, presentationHash: requireFlag(args, "presentation-hash") })
        : await approveRemote({ workspaceRoot, runId, presentationHash: requireFlag(args, "presentation-hash") });
      return { exitCode: 0, messages: [JSON.stringify(decision, null, 2)] };
    }
    if (command === "cancel") return { exitCode: 0, messages: [JSON.stringify(await cancel({ workspaceRoot, runId }))] };
    throw new GenerationRequestCliError(`未知子命令：${String(command)}`);
  } catch (error) {
    if (error instanceof RunFilesystemSafetyError) {
      const nextAction = command === "present-confirmation" || command === "revise-confirmation"
        ? "present_generation_confirmation"
        : "confirm_generation";
      return {
        exitCode: 1,
        messages: [JSON.stringify({ status: "filesystem_safety_unavailable", nextAction, runId, reason: error.message })],
      };
    }
    return { exitCode: 1, messages: [error instanceof Error ? error.message : String(error)] };
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await main(process.argv.slice(2));
  for (const message of result.messages) console.log(message);
  process.exitCode = result.exitCode;
}
