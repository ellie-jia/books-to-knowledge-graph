import { resolve } from "node:path";
import { acquireBookWriteLock, acquireLockBroker, type BookWriteLockHandle } from "../curation/book-write-lock.js";

export type WorkspaceLockMode = "shared" | "exclusive";

async function acquireWorkspaceLock(workspaceRoot: string, mode: WorkspaceLockMode, operation: string) {
  return acquireLockBroker(
    ["hold-activation-lock", "--workspace", resolve(workspaceRoot), "--mode", mode, "--operation", operation, "--language", "typescript"],
    { resourceLabel: "activation", contentionMessage: `workspace activation lock is busy (mode=${mode})` },
  );
}

export async function withWorkspaceReadLock<T>(workspaceRoot: string, fn: () => Promise<T>): Promise<T> {
  const handle = await acquireWorkspaceLock(workspaceRoot, "shared", "read-active-mirrors");
  try { return await fn(); } finally { await handle.release(); }
}

export type WorkspaceWriteContext = {
  readonly withSortedBookLocks: <T>(bookKeys: readonly string[], fn: (bookKeys: readonly string[]) => Promise<T>) => Promise<T>;
};

async function releaseAllReverse(handles: readonly BookWriteLockHandle[]): Promise<void> {
  for (let index = handles.length - 1; index >= 0; index -= 1) await handles[index]!.release();
}

async function withSortedBookLocks<T>(workspaceRoot: string, bookKeys: readonly string[], fn: (keys: readonly string[]) => Promise<T>): Promise<T> {
  const keys = [...new Set(bookKeys)].sort();
  const handles: BookWriteLockHandle[] = [];
  try {
    for (const key of keys) handles.push(await acquireBookWriteLock(workspaceRoot, key, { operation: "activate" }));
  } catch (error) {
    await releaseAllReverse(handles);
    throw error;
  }
  try { return await fn(keys); } finally { await releaseAllReverse(handles); }
}

export async function withWorkspaceWriteLock<T>(workspaceRoot: string, fn: (context: WorkspaceWriteContext) => Promise<T>): Promise<T> {
  const handle = await acquireWorkspaceLock(workspaceRoot, "exclusive", "activate");
  try {
    return await fn({ withSortedBookLocks: (bookKeys, body) => withSortedBookLocks(workspaceRoot, bookKeys, body) });
  } finally {
    await handle.release();
  }
}
