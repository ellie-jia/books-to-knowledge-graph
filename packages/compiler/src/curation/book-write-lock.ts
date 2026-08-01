import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";

const REPOSITORY_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const BROKER_CONTENTION_EXIT_CODE = 3;

/** Raised for any kernel-lock contention: a per-book write lock or the workspace publication lock. */
export class BookLockContentionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BookLockContentionError";
  }
}

export function bookWriteLockDir(workspaceRoot: string, bookKey: string): string {
  // The historical name is retained to avoid a breaking API rename. This is
  // now a persistent regular file whose kernel lock carries ownership.
  return join(resolve(workspaceRoot), ".work/locks/books", `${bookKey}.lock`);
}

export type LockBrokerHandle = { readonly release: () => Promise<void> };
export type BookWriteLockHandle = LockBrokerHandle;

export type AcquireBookWriteLockOptions = {
  readonly operation: string;
};

type BrokerState =
  | { readonly status: "starting" }
  | { readonly status: "held" }
  | { readonly status: "closed"; readonly code: number | null; readonly stderr: string };

function spawnLockBroker(
  args: readonly string[],
  options: { readonly resourceLabel: string; readonly contentionMessage: string },
): {
  readonly child: ChildProcessWithoutNullStreams;
  readonly ready: Promise<void>;
  readonly closed: Promise<{ readonly code: number | null; readonly stderr: string }>;
  readonly state: () => BrokerState;
} {
  const child = spawn(
    "uv",
    ["run", "--directory", "parser", "books-to-knowledge-graph", ...args],
    { cwd: REPOSITORY_ROOT, stdio: ["pipe", "pipe", "pipe"] },
  );

  let currentState: BrokerState = { status: "starting" };
  let stdout = "";
  let stderr = "";
  let resolveReady!: () => void;
  let rejectReady!: (error: Error) => void;
  const ready = new Promise<void>((resolvePromise, rejectPromise) => {
    resolveReady = resolvePromise;
    rejectReady = rejectPromise;
  });
  const closed = new Promise<{ readonly code: number | null; readonly stderr: string }>((resolvePromise) => {
    child.once("close", (code) => {
      currentState = { status: "closed", code, stderr };
      if (!stdout.includes('"status":"locked"')) {
        if (code === BROKER_CONTENTION_EXIT_CODE) {
          rejectReady(new BookLockContentionError(options.contentionMessage));
        } else {
          rejectReady(
            new Error(`${options.resourceLabel} lock broker 在获取锁前退出（exit ${String(code)}）：${stderr.trim()}`),
          );
        }
      }
      resolvePromise({ code, stderr });
    });
  });

  child.stdout.on("data", (chunk: Buffer) => {
    stdout += chunk.toString("utf8");
    if (currentState.status === "starting" && stdout.includes('"status":"locked"')) {
      currentState = { status: "held" };
      resolveReady();
    }
  });
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });
  child.once("error", (error) => {
    if (currentState.status === "starting") rejectReady(error);
  });

  return { child, ready, closed, state: () => currentState };
}

/**
 * Generic cross-language kernel-lock acquisition, shared by the per-book write lock (always
 * exclusive) and the workspace publication lock (shared or exclusive): spawns the given parser
 * CLI subcommand, waits for its `{"status":"locked"}` stdout marker, and returns a handle whose
 * `release()` closes stdin and waits for the broker to exit cleanly.
 *
 * Node does not expose POSIX flock in the supported runtime, so a lightweight parser subprocess
 * holds the same kernel lock used by Python writers/readers. The broker reads stdin until
 * release; if the TypeScript parent crashes, the pipe closes and the operating system releases
 * the lock when the broker exits — no stale-lock recovery is ever needed.
 */
export async function acquireLockBroker(
  args: readonly string[],
  options: { readonly resourceLabel: string; readonly contentionMessage: string },
): Promise<LockBrokerHandle> {
  const broker = spawnLockBroker(args, options);
  try {
    await broker.ready;
  } catch (error) {
    broker.child.stdin.end();
    throw error;
  }

  let released = false;
  return {
    release: async () => {
      if (released) return;
      released = true;
      const stateBeforeRelease = broker.state();
      if (stateBeforeRelease.status === "closed") {
        throw new Error(
          `${options.resourceLabel} lock broker 在 release 前意外退出（exit ${String(stateBeforeRelease.code)}）：${stateBeforeRelease.stderr.trim()}`,
        );
      }
      broker.child.stdin.end();
      const result = await broker.closed;
      if (result.code !== 0) {
        throw new Error(`${options.resourceLabel} lock broker 释放失败（exit ${String(result.code)}）：${result.stderr.trim()}`);
      }
    },
  };
}

export async function acquireBookWriteLock(
  workspaceRoot: string,
  bookKey: string,
  options: AcquireBookWriteLockOptions,
): Promise<BookWriteLockHandle> {
  await mkdir(join(resolve(workspaceRoot), ".work/locks/books"), { recursive: true });

  return acquireLockBroker(
    [
      "hold-book-lock",
      "--workspace",
      resolve(workspaceRoot),
      "--book-key",
      bookKey,
      "--operation",
      options.operation,
      "--language",
      "typescript",
    ],
    {
      resourceLabel: bookKey,
      contentionMessage: `${bookKey}：写锁被占用，请稍后重试（${bookWriteLockDir(workspaceRoot, bookKey)}）`,
    },
  );
}

export async function withBookWriteLock<T>(
  workspaceRoot: string,
  bookKey: string,
  operation: string,
  fn: () => Promise<T>,
): Promise<T> {
  const handle = await acquireBookWriteLock(workspaceRoot, bookKey, { operation });
  try {
    return await fn();
  } finally {
    await handle.release();
  }
}
