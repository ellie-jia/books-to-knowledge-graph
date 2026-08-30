import { listActiveCollectionContexts, type ActiveCollectionContext } from "../collection-storage/active-collection.js";

/**
 * The optimistic concurrency boundary shared by every activation path (legacy direct-activation
 * and the Plan B learning pipeline): expensive generation may happen concurrently, but the exact
 * predecessor build captured when preparation began must still be the live one immediately before
 * a sealed candidate is allowed to become the new `current.json`.
 */

export class PredecessorMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PredecessorMismatchError";
  }
}

export type BuildPredecessor = {
  readonly buildId: string;
  readonly manifestHash: string;
};

/** `predecessor: null` means "this Collection has never been activated before". */
export async function assertPredecessorIsStillCurrent(
  workspaceRoot: string,
  collectionId: string,
  predecessor: BuildPredecessor | null,
): Promise<void> {
  const active = (await listActiveCollectionContexts(workspaceRoot)).filter(
    (context) => context.collection.id === collectionId,
  );
  if (!predecessor) {
    if (active.length !== 0) {
      throw new PredecessorMismatchError(`首次 build 的 Collection 已被其他操作激活；拒绝覆盖 current.json`);
    }
    return;
  }
  if (active.length !== 1) {
    throw new PredecessorMismatchError(`predecessor 已不存在或存在重复 active route；操作已 stale`);
  }
  const current = active[0]!.build;
  if (current.buildId !== predecessor.buildId || current.manifestHash !== predecessor.manifestHash) {
    throw new PredecessorMismatchError(
      `predecessor 已变化；期望 ${predecessor.buildId}/${predecessor.manifestHash}，` +
        `实际 ${current.buildId}/${current.manifestHash}`,
    );
  }
}

/** Idempotency check: is exactly this sealed build already the active one for this route? */
export async function findAlreadyActivatedBuild(
  workspaceRoot: string,
  collectionId: string,
  routeKey: string,
  buildId: string,
  manifestHash: string,
): Promise<ActiveCollectionContext | null> {
  const matching = (await listActiveCollectionContexts(workspaceRoot)).filter(
    (context) => context.collection.id === collectionId,
  );
  if (matching.length !== 1) return null;
  const context = matching[0]!;
  return context.routeKey === routeKey &&
    context.build.buildId === buildId &&
    context.build.manifestHash === manifestHash
    ? context
    : null;
}
