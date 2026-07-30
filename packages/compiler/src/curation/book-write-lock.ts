import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";

const REPOSITORY_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const BROKER_CONTENTION_EXIT_CODE = 3;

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

export type BookWriteLockHandle = { readonly release: () => Promise<void> };

export type AcquireBookWriteLockOptions = {
  readonly operation: string;
};

type BrokerState =
  | { readonly status: "starting" }
  | { readonly status: "held" }
  | { readonly status: "closed"; readonly code: number | null; readonly stderr: string };

function startLockBroker(
  workspaceRoot: string,
  bookKey: string,
  operation: string,
): {
  readonly child: ChildProcessWithoutNullStreams;
  readonly ready: Promise<void>;
  readonly closed: Promise<{ readonly code: number | null; readonly stderr: string }>;
  readonly state: () => BrokerState;
} {
  const child = spawn(
    "uv",
    [
      "run",
      "--directory",
      "parser",
      "books-to-knowledge-graph",
      "hold-book-lock",
      "--workspace",
      resolve(workspaceRoot),
      "--book-key",
      bookKey,
      "--operation",
      operation,
      "--language",
      "typescript",
    ],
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
          rejectReady(
            new BookLockContentionError(`${bookKey}：写锁被占用，请稍后重试（${bookWriteLockDir(workspaceRoot, bookKey)}）`),
          );
        } else {
          rejectReady(new Error(`逐书写锁 broker 在获取锁前退出（exit ${String(code)}）：${stderr.trim()}`));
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
 * Acquire the cross-language per-book lock without waiting.
 *
 * Node does not expose POSIX flock in the supported runtime, so a lightweight
 * parser subprocess holds the same kernel lock used by Python writers. The
 * broker reads stdin until release; if the TypeScript parent crashes, the pipe
 * closes and the operating system releases the lock when the broker exits.
 */
export async function acquireBookWriteLock(
  workspaceRoot: string,
  bookKey: string,
  options: AcquireBookWriteLockOptions,
): Promise<BookWriteLockHandle> {
  await mkdir(join(resolve(workspaceRoot), ".work/locks/books"), { recursive: true });

  const broker = startLockBroker(workspaceRoot, bookKey, options.operation);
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
          `逐书写锁 broker 在 release 前意外退出（exit ${String(stateBeforeRelease.code)}）：${stateBeforeRelease.stderr.trim()}`,
        );
      }
      broker.child.stdin.end();
      const result = await broker.closed;
      if (result.code !== 0) {
        throw new Error(`逐书写锁 broker 释放失败（exit ${String(result.code)}）：${result.stderr.trim()}`);
      }
    },
  };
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
