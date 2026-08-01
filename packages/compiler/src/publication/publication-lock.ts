import { resolve } from "node:path";
import {
  acquireBookWriteLock,
  acquireLockBroker,
  type BookWriteLockHandle,
  type LockBrokerHandle,
} from "../curation/book-write-lock.js";

export type PublicationLockMode = "shared" | "exclusive";

async function acquirePublicationLock(
  workspaceRoot: string,
  mode: PublicationLockMode,
  operation: string,
): Promise<LockBrokerHandle> {
  return acquireLockBroker(
    [
      "hold-publication-lock",
      "--workspace",
      resolve(workspaceRoot),
      "--mode",
      mode,
      "--operation",
      operation,
      "--language",
      "typescript",
    ],
    {
      resourceLabel: "publication",
      contentionMessage: `workspace publication lock 被占用（mode=${mode}），请稍后重试`,
    },
  );
}

/**
 * Holds the workspace publication lock in shared mode for `fn`'s entire duration. Every
 * multi-file reader of `dist/` + `local-sources/` (Compiler staging, the Resolver, a future
 * local service) must go through this: shared holders may coexist with each other, but never
 * with an in-progress publish, so a reader can never observe a tree half-renamed by a
 * publication transaction.
 */
export async function withPublicationReadLock<T>(
  workspaceRoot: string,
  fn: () => Promise<T>,
): Promise<T> {
  const handle = await acquirePublicationLock(workspaceRoot, "shared", "read");
  try {
    return await fn();
  } finally {
    await handle.release();
  }
}

export type PublicationWriteContext = {
  /**
   * Acquires every per-book exclusive lock in a fixed (sorted, de-duplicated) order — the same
   * order every caller uses, so a publisher and a per-book writer (`analyze`, `lock-book`) can
   * never deadlock waiting on each other in reverse order. If any lock in the set is already
   * held, every lock acquired so far is released (in reverse) before the contention error
   * propagates. Once `fn` settles (return or throw), every acquired lock is released in reverse
   * acquisition order, then the publication lock itself is released by the enclosing call.
   */
  readonly withSortedBookLocks: <T>(
    bookKeys: readonly string[],
    fn: (lockedBookKeys: readonly string[]) => Promise<T>,
  ) => Promise<T>;
};

async function releaseAllReverse(handles: readonly BookWriteLockHandle[]): Promise<void> {
  for (let index = handles.length - 1; index >= 0; index -= 1) {
    await handles[index]!.release();
  }
}

async function withSortedBookLocksImpl<T>(
  workspaceRoot: string,
  bookKeys: readonly string[],
  fn: (lockedBookKeys: readonly string[]) => Promise<T>,
): Promise<T> {
  const sortedUniqueKeys = [...new Set(bookKeys)].sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  const acquired: BookWriteLockHandle[] = [];
  try {
    for (const bookKey of sortedUniqueKeys) {
      acquired.push(await acquireBookWriteLock(workspaceRoot, bookKey, { operation: "publish" }));
    }
  } catch (error) {
    await releaseAllReverse(acquired);
    throw error;
  }

  try {
    return await fn(sortedUniqueKeys);
  } finally {
    await releaseAllReverse(acquired);
  }
}

/**
 * Holds the workspace publication lock exclusively for `fn`'s entire duration — no shared reader
 * and no other publisher may hold it concurrently. `fn` receives a `PublicationWriteContext` for
 * acquiring the sorted per-book locks it needs; it does not receive a pre-computed book list,
 * because discovering which books a publish touches (Task 13) must itself happen while already
 * holding this lock, or a book could be added/removed between discovery and acquisition.
 */
export async function withPublicationWriteLock<T>(
  workspaceRoot: string,
  fn: (context: PublicationWriteContext) => Promise<T>,
): Promise<T> {
  const handle = await acquirePublicationLock(workspaceRoot, "exclusive", "publish");
  try {
    return await fn({
      withSortedBookLocks: (bookKeys, bodyFn) => withSortedBookLocksImpl(workspaceRoot, bookKeys, bodyFn),
    });
  } finally {
    await handle.release();
  }
}
