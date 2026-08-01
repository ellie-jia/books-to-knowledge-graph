import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  BookLockContentionError,
  acquireBookWriteLock,
  bookWriteLockDir,
  withBookWriteLock,
} from "./book-write-lock.js";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshRoot(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-book-lock-"));
  return tempRoot;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function waitForMarker(child: ReturnType<typeof spawn>, marker: string): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    let stdout = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
      if (stdout.includes(marker)) resolvePromise();
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (!stdout.includes(marker)) reject(new Error(`holder exited before ${marker} (exit ${String(code)})`));
    });
  });
}

describe("acquireBookWriteLock", () => {
  it("acquires the persistent kernel-lock file and clears diagnostics on release", async () => {
    const root = await freshRoot();
    const handle = await acquireBookWriteLock(root, "book-a", { operation: "test" });
    const lockPath = bookWriteLockDir(root, "book-a");

    expect(lockPath).toBe(join(root, ".work/locks/books/book-a.lock"));
    const holder = JSON.parse(await readFile(lockPath, "utf8"));
    expect(holder.language).toBe("typescript");
    expect(holder.operation).toBe("test");

    await handle.release();
    expect(await readFile(lockPath, "utf8")).toBe("");
  });

  it("is idempotent to call release twice", async () => {
    const root = await freshRoot();
    const handle = await acquireBookWriteLock(root, "book-a", { operation: "test" });
    await handle.release();
    await expect(handle.release()).resolves.toBeUndefined();
  });

  it("fails immediately when the same book lock is already held", async () => {
    const root = await freshRoot();
    const first = await acquireBookWriteLock(root, "book-a", { operation: "first" });
    const startedAt = Date.now();

    await expect(acquireBookWriteLock(root, "book-a", { operation: "second" })).rejects.toThrow(
      BookLockContentionError,
    );
    expect(Date.now() - startedAt).toBeLessThan(1_500);
    await first.release();
  });

  it("succeeds again once the holder releases", async () => {
    const root = await freshRoot();
    const first = await acquireBookWriteLock(root, "book-a", { operation: "first" });
    await expect(acquireBookWriteLock(root, "book-a", { operation: "second" })).rejects.toThrow(
      BookLockContentionError,
    );
    await first.release();

    const second = await acquireBookWriteLock(root, "book-a", { operation: "second" });
    await second.release();
  });

  it("ignores stale diagnostic bytes because kernel ownership is authoritative", async () => {
    const root = await freshRoot();
    const lockPath = bookWriteLockDir(root, "book-a");
    await mkdir(join(root, ".work/locks/books"), { recursive: true });
    await writeFile(lockPath, '{"pid":2147483647,"operation":"crashed"}', {
      encoding: "utf8",
      flag: "a",
    });

    const handle = await acquireBookWriteLock(root, "book-a", { operation: "recovering" });
    const holder = JSON.parse(await readFile(lockPath, "utf8"));
    expect(holder.operation).toBe("recovering");
    await handle.release();
  });

  it("becomes reusable when the TypeScript holder process is killed", async () => {
    const root = await freshRoot();
    const holderScript = fileURLToPath(new URL("./book-write-lock-crash-holder.ts", import.meta.url));
    const child = spawn(process.execPath, ["--import", "tsx", holderScript, root, "book-a"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    try {
      await waitForMarker(child, "LOCKED");
      child.kill("SIGKILL");
      await new Promise<void>((resolvePromise) => child.once("close", () => resolvePromise()));

      // The broker exits when its parent pipe closes. Allow that EOF to
      // propagate, then prove no manual cleanup or stale timeout is needed.
      let recovered: Awaited<ReturnType<typeof acquireBookWriteLock>> | null = null;
      for (let attempt = 0; attempt < 20 && !recovered; attempt += 1) {
        try {
          recovered = await acquireBookWriteLock(root, "book-a", { operation: "after-crash" });
        } catch (error) {
          if (!(error instanceof BookLockContentionError)) throw error;
          await sleep(25);
        }
      }
      expect(recovered).not.toBeNull();
      await recovered?.release();
    } finally {
      if (child.exitCode === null) child.kill("SIGKILL");
    }
  });

  it("never overlaps holders under concurrent contention", async () => {
    const root = await freshRoot();
    let currentlyHeld = 0;
    let maxConcurrentHolders = 0;
    const unexpectedErrors: unknown[] = [];

    await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        withBookWriteLock(root, "book-a", `racer-${index}`, async () => {
          currentlyHeld += 1;
          maxConcurrentHolders = Math.max(maxConcurrentHolders, currentlyHeld);
          await sleep(25);
          currentlyHeld -= 1;
        }).catch((error: unknown) => {
          if (!(error instanceof BookLockContentionError)) unexpectedErrors.push(error);
        }),
      ),
    );

    expect(unexpectedErrors).toEqual([]);
    expect(maxConcurrentHolders).toBe(1);
  });
});

describe("withBookWriteLock", () => {
  it("releases the lock even when the callback throws", async () => {
    const root = await freshRoot();
    await expect(
      withBookWriteLock(root, "book-a", "test", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    const handle = await acquireBookWriteLock(root, "book-a", { operation: "after-failure" });
    await handle.release();
  });

  it("rejects a concurrent operation without entering its callback", async () => {
    const root = await freshRoot();
    const order: string[] = [];
    // subprocess broker startup is not instant; synchronize on the lock actually being held
    // instead of a fixed sleep, or this assertion races the first acquisition under load.
    let signalHeld!: () => void;
    const held = new Promise<void>((resolvePromise) => {
      signalHeld = resolvePromise;
    });
    let releaseHold!: () => void;
    const canRelease = new Promise<void>((resolvePromise) => {
      releaseHold = resolvePromise;
    });

    const first = withBookWriteLock(root, "book-a", "first", async () => {
      order.push("first-start");
      signalHeld();
      await canRelease;
      order.push("first-end");
    });
    await held;
    const second = withBookWriteLock(root, "book-a", "second", async () => {
      order.push("second-start");
    }).catch((error: unknown) => {
      expect(error).toBeInstanceOf(BookLockContentionError);
    });
    await second;
    releaseHold();

    await first;
    expect(order).toEqual(["first-start", "first-end"]);
  });
});
