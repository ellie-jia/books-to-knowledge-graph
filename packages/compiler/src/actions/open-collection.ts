import { lstat, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { buildReportSchema, distIndexSchema, openCollectionActionSchema, openCollectionPath, type OpenCollectionAction, type OpenCollectionView, workflowPublicationReceiptSchema } from "@bkg/schema";
import { canonicalJson } from "../canonical-json.js";
import { readRun } from "../workflow/run-store.js";
import { parseCurationLock } from "../agent-curation/descriptor.js";

export class OpenCollectionActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OpenCollectionActionError";
  }
}

async function assertNoSymlinkPath(root: string, relativePath: string): Promise<string> {
  let current = resolve(root);
  for (const segment of relativePath.split("/")) {
    current = join(current, segment);
    try {
      if ((await lstat(current)).isSymbolicLink()) throw new OpenCollectionActionError(`发布产物路径不得包含 symbolic link：${relativePath}`);
    } catch (error) {
      if (error instanceof OpenCollectionActionError) throw error;
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new OpenCollectionActionError(`缺少发布产物：${relativePath}`);
      throw error;
    }
  }
  return current;
}

async function readJson<T>(root: string, relativePath: string): Promise<T> {
  const path = await assertNoSymlinkPath(root, relativePath);
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (error) {
    if (error instanceof OpenCollectionActionError) throw error;
    throw new OpenCollectionActionError(`发布产物不是合法 JSON：${relativePath}`);
  }
}

function effectiveRouteKey(run: Extract<import("@bkg/schema").WorkflowRun, { status: "published" }>): string {
  const choice = run.skillConflictChoice;
  if (!choice || choice.kind !== "rename") return run.targetRouteKey;
  const renamed = choice.renamedSkillName;
  if (!renamed || run.generationDecision?.skillName !== renamed) {
    throw new OpenCollectionActionError("Rename 的 skillConflictChoice 与 generationDecision 不一致");
  }
  return `${renamed}--${run.targetCollectionId.slice(0, 6)}`;
}

export async function buildOpenCollectionAction(options: {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly view: OpenCollectionView;
}): Promise<OpenCollectionAction> {
  const root = resolve(options.workspaceRoot);
  const { run } = await readRun(root, options.runId);
  if (run.status !== "published") throw new OpenCollectionActionError(`只有 published run 才能打开 Collection，当前是 ${run.status}`);
  const routeKey = effectiveRouteKey(run);
  const receipt = workflowPublicationReceiptSchema.parse(await readJson<unknown>(root, `compiled/collections/${run.targetCollectionId}/workflow-receipt.json`));
  if (receipt.runId !== run.runId || receipt.collectionId !== run.targetCollectionId || receipt.routeKey !== routeKey || receipt.requestHash !== run.changeSetHash) {
    throw new OpenCollectionActionError("workflow receipt 与 published run/有效 route 不匹配");
  }
  const report = buildReportSchema.parse(await readJson<unknown>(root, "build-report.json"));
  const reportCollection = report.collections.find((entry) => entry.collectionId === run.targetCollectionId && entry.routeKey === routeKey);
  if (!reportCollection || report.status !== "published" || report.publicationFingerprint !== receipt.publicationFingerprint) {
    throw new OpenCollectionActionError("build-report 与 workflow receipt 不匹配");
  }
  const index = distIndexSchema.parse(await readJson<unknown>(root, "dist/data/index.json"));
  const indexCollection = index.collections.find((entry) => entry.collectionId === run.targetCollectionId && entry.routeKey === routeKey);
  if (!indexCollection || indexCollection.crossBookEdgeCount !== reportCollection.crossBookEdgeCount || indexCollection.presentationCount !== reportCollection.presentationCount) {
    throw new OpenCollectionActionError("dist index 与 build-report 不匹配");
  }
  const lock = parseCurationLock(await readFile(await assertNoSymlinkPath(root, `curation/collections/${routeKey}/curation.lock.json`), "utf8"));
  if (lock.descriptor.collectionId !== run.targetCollectionId || lock.descriptor.routeKey !== routeKey) {
    throw new OpenCollectionActionError("curation descriptor 与 published Collection 不匹配");
  }
  return openCollectionActionSchema.parse({
    action: "open_collection",
    runId: run.runId,
    publicationFingerprint: receipt.publicationFingerprint,
    routeKey,
    view: options.view,
    path: openCollectionPath(routeKey, options.view),
  });
}

export function renderOpenCollectionAction(action: OpenCollectionAction): string {
  return canonicalJson(openCollectionActionSchema.parse(action));
}
