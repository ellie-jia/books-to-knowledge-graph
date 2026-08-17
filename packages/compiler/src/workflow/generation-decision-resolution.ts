import { constants as fsConstants } from "node:fs";
import { open } from "node:fs/promises";
import { join, resolve } from "node:path";
import { generationDecisionSchema, type GenerationDecision, type WorkflowRun } from "@bkg/schema";
import { readPresentationUnlocked, type StoredPresentation } from "./presentation-store.js";
import { readRun, runDirectoryRelativePath } from "./run-store.js";
import {
  assertRealpathContained,
  openVerifiedDirectory,
  RunFilesystemSafetyError,
  relativeChild,
  verifiedChildOperationPath,
  withRunFilesystemLock,
} from "./run-filesystem-safety.js";

const DECISION_FILE_NAME = "generation-decision.json";
type InvalidDecisionFile = { readonly reason: string };

export type RunBoundGenerationDecision = {
  readonly status: "ready";
  readonly run: Extract<WorkflowRun, { status: "awaiting_confirmation" }>;
  readonly decision: GenerationDecision;
  readonly presentation: StoredPresentation;
};

export type AwaitingGenerationDecision = {
  readonly status: "awaiting_confirmation";
  readonly run: Extract<WorkflowRun, { status: "awaiting_confirmation" }>;
  readonly reason: string;
};

export type FilesystemSafetyUnavailable = {
  readonly status: "filesystem_safety_unavailable";
  readonly run: Extract<WorkflowRun, { status: "awaiting_confirmation" }>;
  readonly reason: string;
};

export type GenerationDecisionResolution = RunBoundGenerationDecision | AwaitingGenerationDecision | FilesystemSafetyUnavailable;

function waiting(
  run: Extract<WorkflowRun, { status: "awaiting_confirmation" }>,
  reason: string,
): AwaitingGenerationDecision {
  return { status: "awaiting_confirmation", run, reason };
}

async function readDecisionFile(workspaceRoot: string, runId: string): Promise<GenerationDecision | InvalidDecisionFile> {
  const runRelative = runDirectoryRelativePath(runId);
  const decisionsDirectory = join(resolve(workspaceRoot), runRelative, "decisions");
  let parent;
  try {
    parent = await openVerifiedDirectory(workspaceRoot, relativeChild(runRelative, "decisions"), decisionsDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { reason: "generation decision 缺失" };
    if (error instanceof RunFilesystemSafetyError) throw error;
    return { reason: "generation decision 目录不安全" };
  }

  const decisionOperationPath = await verifiedChildOperationPath(parent, DECISION_FILE_NAME);
  let handle;
  try {
    handle = await open(decisionOperationPath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  } catch (error) {
    await parent.close();
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { reason: "generation decision 缺失" };
    if ((error as NodeJS.ErrnoException).code === "ELOOP") return { reason: "generation decision 是 symlink" };
    return { reason: "generation decision 不安全" };
  }
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) return { reason: "generation decision 不是普通文件" };
    const parsed = JSON.parse(await handle.readFile("utf8")) as unknown;
    await assertRealpathContained(workspaceRoot, decisionOperationPath);
    return generationDecisionSchema.parse(parsed);
  } catch {
    return { reason: "generation decision 无效" };
  } finally {
    await handle.close();
    await parent.close();
  }
}

/**
 * Resolves only the decision bound to the run's exact presentation revision/path/hash.
 * Missing, malformed, stale, or symlinked decision/presentation data is a durable wait, never
 * permission to continue with whatever bytes happen to be newest on disk.
 */
export async function resolveRunBoundGenerationDecision(options: {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly generationDecision?: GenerationDecision | undefined;
}): Promise<GenerationDecisionResolution> {
  return withRunFilesystemLock(options.workspaceRoot, options.runId, async () => {
    const { run } = await readRun(options.workspaceRoot, options.runId);
    if (run.status !== "awaiting_confirmation") {
      throw new Error(`run 当前状态是 ${run.status}，不是 awaiting_confirmation`);
    }
    let decisionResult: GenerationDecision | InvalidDecisionFile;
    try {
      decisionResult = options.generationDecision === undefined
        ? await readDecisionFile(options.workspaceRoot, options.runId)
        : options.generationDecision;
    } catch (error) {
      if (error instanceof RunFilesystemSafetyError) {
        return { status: "filesystem_safety_unavailable", run, reason: error.message };
      }
      throw error;
    }
    if ("reason" in decisionResult) {
      return waiting(run, decisionResult.reason);
    }
    const decision = decisionResult;
    if (decision.presentationHash !== run.presentationHash || decision.presentationRevision !== run.presentationRevision) {
      return waiting(run, "generation decision 未绑定当前 presentation");
    }
    let presentation: StoredPresentation;
    try {
      presentation = await readPresentationUnlocked(options.workspaceRoot, options.runId, run.presentationRevision);
    } catch (error) {
      if (error instanceof RunFilesystemSafetyError) {
        return { status: "filesystem_safety_unavailable", run, reason: error.message };
      }
      return waiting(run, "当前 presentation 缺失、损坏或不安全");
    }
    if (
      presentation.shownHash !== run.presentationHash
      || presentation.shownHash !== decision.presentationHash
      || presentation.revision !== decision.presentationRevision
      || presentation.relativePath !== run.presentationRelativePath
    ) {
      return waiting(run, "generation decision 与当前 presentation 不一致");
    }
    return { status: "ready", run, decision, presentation };
  });
}
