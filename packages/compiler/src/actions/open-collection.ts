import { resolve } from "node:path";
import { openCollectionActionSchema, openCollectionPath, type OpenCollectionAction, type OpenCollectionView } from "@bkg/schema";
import { canonicalJson } from "../canonical-json.js";
import { readCurrent } from "../activation/transaction.js";
import { readRun } from "../workflow/run-store.js";

export class OpenCollectionActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OpenCollectionActionError";
  }
}

/**
 * A `completed` run's own `targetRouteKey`/`completedBuild.buildId` is the entire contract now —
 * `direct-activation.ts` seals and activates one Collection build directly, with no separate
 * publish step, no publication receipt, and no rename applied after the fact (a rename is resolved
 * into `targetRouteKey` before activation; see `curation-handoff.ts`'s `completeCurationHandoff`).
 * `readCurrent` cross-checks against the live activation pointer so a run whose build was since
 * superseded by a later activation of the same Collection can never be opened as if it were current.
 */
export async function buildOpenCollectionAction(options: {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly view: OpenCollectionView;
}): Promise<OpenCollectionAction> {
  const root = resolve(options.workspaceRoot);
  const { run } = await readRun(root, options.runId);
  if (run.status !== "completed") throw new OpenCollectionActionError(`只有 completed run 才能打开 Collection，当前是 ${run.status}`);
  const routeKey = run.targetRouteKey;
  const current = await readCurrent(root, routeKey);
  if (!current || current.buildId !== run.completedBuild.buildId) {
    throw new OpenCollectionActionError(`run 的 build（${run.completedBuild.buildId}）已不是 Collection 当前激活的 build`);
  }
  return openCollectionActionSchema.parse({
    action: "open_collection",
    runId: run.runId,
    buildId: run.completedBuild.buildId,
    routeKey,
    view: options.view,
    path: openCollectionPath(routeKey, options.view),
  });
}

export function renderOpenCollectionAction(action: OpenCollectionAction): string {
  return canonicalJson(openCollectionActionSchema.parse(action));
}
