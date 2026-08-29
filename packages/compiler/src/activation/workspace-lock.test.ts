import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { BookLockContentionError, acquireBookWriteLock } from "../curation/book-write-lock.js";
import { withWorkspaceReadLock, withWorkspaceWriteLock } from "../activation/workspace-lock.js";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshRoot(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-workspace-lock-"));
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

describe("withWorkspaceWriteLock", () => {
  it("releases the exclusive lock once fn settles, and it is immediately reusable", async () => {
    const root = await freshRoot();
    await withWorkspaceWriteLock(root, async () => undefined);
    await withWorkspaceWriteLock(root, async () => undefined); // would hang/throw if the first leaked
  });

  it("releases the lock even when fn throws", async () => {
    const root = await freshRoot();
    await expect(
      withWorkspaceWriteLock(root, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    await withWorkspaceWriteLock(root, async () => undefined);
  });

  it("rejects a second concurrent exclusive activator immediately", async () => {
    const root = await freshRoot();
    const order: string[] = [];
    // subprocess broker startup is not instant; synchronize on the lock actually being held
    // instead of a fixed sleep, or this assertion races the first activator's own acquisition.
    let signalHeld!: () => void;
    const held = new Promise<void>((resolvePromise) => {
      signalHeld = resolvePromise;
    });
    let releaseHold!: () => void;
    const canRelease = new Promise<void>((resolvePromise) => {
      releaseHold = resolvePromise;
    });

    const first = withWorkspaceWriteLock(root, async () => {
      order.push("first-start");
      signalHeld();
      await canRelease;
      order.push("first-end");
    });
    await held;
    const startedAt = Date.now();
    await expect(withWorkspaceWriteLock(root, async () => order.push("second-start"))).rejects.toThrow(
      BookLockContentionError,
    );
    expect(Date.now() - startedAt).toBeLessThan(1_000);

    releaseHold();
    await first;
    expect(order).toEqual(["first-start", "first-end"]);
  });

  it("mutually excludes an exclusive activator and any shared reader, in both directions", async () => {
    const root = await freshRoot();

    await withWorkspaceWriteLock(root, async () => {
      await expect(withWorkspaceReadLock(root, async () => undefined)).rejects.toThrow(BookLockContentionError);
    });

    await withWorkspaceReadLock(root, async () => {
      await expect(withWorkspaceWriteLock(root, async () => undefined)).rejects.toThrow(BookLockContentionError);
    });
  });

  it("acquires per-book locks in sorted order regardless of the requested order, and releases them all when fn returns", async () => {
    const root = await freshRoot();

    await withWorkspaceWriteLock(root, async (publication) => {
      const lockedKeys = await publication.withSortedBookLocks(["book-c", "book-a", "book-b"], async (keys) => {
        expect(keys).toEqual(["book-a", "book-b", "book-c"]);
        // 仍在 fn 内部：三本书都应该已经被锁定，analyze/lock-book 必须失败。
        await expect(acquireBookWriteLock(root, "book-a", { operation: "analyze" })).rejects.toThrow(
          BookLockContentionError,
        );
        return keys;
      });
      expect(lockedKeys).toEqual(["book-a", "book-b", "book-c"]);
    });

    // fn 返回后，全部书锁必须已经释放。
    for (const bookKey of ["book-a", "book-b", "book-c"]) {
      const handle = await acquireBookWriteLock(root, bookKey, { operation: "after-publish" });
      await handle.release();
    }
  });

  it("de-duplicates repeated book keys before acquiring", async () => {
    const root = await freshRoot();
    await withWorkspaceWriteLock(root, async (publication) => {
      const lockedKeys = await publication.withSortedBookLocks(["book-a", "book-a", "book-b"], async (keys) => keys);
      expect(lockedKeys).toEqual(["book-a", "book-b"]);
    });
  });

  it("releases every already-acquired book lock, in reverse order, when a later book lock in the set is already held", async () => {
    const root = await freshRoot();
    // 模拟 book-c 已经被一次并发的 analyze/lock-book 持有。
    const externalHolder = await acquireBookWriteLock(root, "book-c", { operation: "analyze" });
    try {
      await expect(
        withWorkspaceWriteLock(root, (publication) =>
          publication.withSortedBookLocks(["book-a", "book-b", "book-c"], async () => {
            throw new Error("fn must not run when acquisition itself fails");
          }),
        ),
      ).rejects.toThrow(BookLockContentionError);

      // book-a 和 book-b 必须已经被释放，即使它们成功获取在先。
      const reacquiredA = await acquireBookWriteLock(root, "book-a", { operation: "verify" });
      const reacquiredB = await acquireBookWriteLock(root, "book-b", { operation: "verify" });
      await reacquiredA.release();
      await reacquiredB.release();
    } finally {
      await externalHolder.release();
    }
  });

  it("releases every acquired book lock, in reverse order, when fn throws inside withSortedBookLocks", async () => {
    const root = await freshRoot();
    await expect(
      withWorkspaceWriteLock(root, (publication) =>
        publication.withSortedBookLocks(["book-a", "book-b"], async () => {
          throw new Error("boom");
        }),
      ),
    ).rejects.toThrow("boom");

    const reacquiredA = await acquireBookWriteLock(root, "book-a", { operation: "verify" });
    const reacquiredB = await acquireBookWriteLock(root, "book-b", { operation: "verify" });
    await reacquiredA.release();
    await reacquiredB.release();
  });

  it("blocks a per-book writer for as long as the activator holds the sorted book locks", async () => {
    const root = await freshRoot();
    const order: string[] = [];
    // subprocess broker startup is not instant; synchronize on the lock actually being held
    // instead of a fixed sleep, or this assertion races the activator's own acquisition.
    let signalHeld!: () => void;
    const held = new Promise<void>((resolvePromise) => {
      signalHeld = resolvePromise;
    });
    let releaseHold!: () => void;
    const canRelease = new Promise<void>((resolvePromise) => {
      releaseHold = resolvePromise;
    });

    const publish = withWorkspaceWriteLock(root, (publication) =>
      publication.withSortedBookLocks(["book-a"], async () => {
        order.push("publish-holds-book-a");
        signalHeld();
        await canRelease;
        order.push("publish-releases-book-a");
      }),
    );
    await held;
    await expect(acquireBookWriteLock(root, "book-a", { operation: "lock-book" })).rejects.toThrow(
      BookLockContentionError,
    );

    releaseHold();
    await publish;
    const handle = await acquireBookWriteLock(root, "book-a", { operation: "lock-book" });
    order.push("lock-book-acquired-after-publish");
    await handle.release();

    expect(order).toEqual([
      "publish-holds-book-a",
      "publish-releases-book-a",
      "lock-book-acquired-after-publish",
    ]);
  });

  it(
    "never overlaps exclusive activation holders across 20 rounds of 12 racers",
    async () => {
      const root = await freshRoot();
      for (let round = 0; round < 20; round += 1) {
        let currentlyHeld = 0;
        let maxConcurrentHolders = 0;
        const unexpectedErrors: unknown[] = [];

        await Promise.all(
          Array.from({ length: 12 }, () =>
            withWorkspaceWriteLock(root, async () => {
              currentlyHeld += 1;
              maxConcurrentHolders = Math.max(maxConcurrentHolders, currentlyHeld);
              await sleep(2);
              currentlyHeld -= 1;
            }).catch((error: unknown) => {
              if (!(error instanceof BookLockContentionError)) unexpectedErrors.push(error);
            }),
          ),
        );

        expect(unexpectedErrors).toEqual([]);
        expect(maxConcurrentHolders).toBe(1);
      }
    },
    // Each round spawns 12 real `uv run` subprocesses; under full-suite parallel load this
    // stress test alone can approach the default 5s timeout even though it never overlaps.
    30_000,
  );

  it("becomes reusable when the TypeScript holder process is killed", async () => {
    const root = await freshRoot();
    const holderScript = fileURLToPath(new URL("../activation/workspace-lock-crash-holder.ts", import.meta.url));
    const child = spawn(process.execPath, ["--import", "tsx", holderScript, root, "exclusive"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    try {
      await waitForMarker(child, "LOCKED");
      child.kill("SIGKILL");
      await new Promise<void>((resolvePromise) => child.once("close", () => resolvePromise()));

      let recovered = false;
      for (let attempt = 0; attempt < 20 && !recovered; attempt += 1) {
        try {
          await withWorkspaceWriteLock(root, async () => undefined);
          recovered = true;
        } catch (error) {
          if (!(error instanceof BookLockContentionError)) throw error;
          await sleep(25);
        }
      }
      expect(recovered).toBe(true);
    } finally {
      if (child.exitCode === null) child.kill("SIGKILL");
    }
  });
});

describe("withWorkspaceWriteLock: a long-held critical section never leaks its exclusivity contract", () => {
  it("blocks a second exclusive activator and a shared reader for the entire duration a real async critical section runs, then releases cleanly", async () => {
    const root = await freshRoot();

    let signalHeld!: () => void;
    const held = new Promise<void>((resolvePromise) => {
      signalHeld = resolvePromise;
    });
    let releaseHold!: () => void;
    const canRelease = new Promise<void>((resolvePromise) => {
      releaseHold = resolvePromise;
    });

    const holderPromise = withWorkspaceWriteLock(root, async () => {
      signalHeld();
      await canRelease;
      return "done";
    });

    await held;
    // 仍在同一把锁被持有期间：第二个 exclusive activator 和一个 shared reader 都必须立即失败，不能插队。
    await expect(withWorkspaceWriteLock(root, async () => undefined)).rejects.toThrow(BookLockContentionError);
    await expect(withWorkspaceReadLock(root, async () => undefined)).rejects.toThrow(BookLockContentionError);

    releaseHold();
    expect(await holderPromise).toBe("done");

    // 持有者结束后锁立即可复用。
    await withWorkspaceWriteLock(root, async () => undefined);
  });
});

describe("withWorkspaceReadLock", () => {
  it("allows multiple shared readers to coexist", async () => {
    const root = await freshRoot();
    let currentlyHeld = 0;
    let maxConcurrentHolders = 0;

    await Promise.all(
      Array.from({ length: 6 }, () =>
        withWorkspaceReadLock(root, async () => {
          currentlyHeld += 1;
          maxConcurrentHolders = Math.max(maxConcurrentHolders, currentlyHeld);
          await sleep(30);
          currentlyHeld -= 1;
        }),
      ),
    );

    expect(maxConcurrentHolders).toBeGreaterThan(1);
  });

  it("holds the lock for fn's entire duration: an activator cannot start midway through a read", async () => {
    const root = await freshRoot();
    const order: string[] = [];
    let releaseReader!: () => void;
    const readerPaused = new Promise<void>((resolvePromise) => {
      releaseReader = resolvePromise;
    });
    let signalPaused!: () => void;
    const pausedSignal = new Promise<void>((resolvePromise) => {
      signalPaused = resolvePromise;
    });

    const reader = withWorkspaceReadLock(root, async () => {
      order.push("read-first-file");
      signalPaused();
      await readerPaused;
      order.push("read-last-file");
    });

    await pausedSignal;
    // reader 仍在它自己的 read 区间内部：activator 必须立即失败，不能插进来。
    await expect(withWorkspaceWriteLock(root, async () => order.push("publish"))).rejects.toThrow(
      BookLockContentionError,
    );

    releaseReader();
    await reader;
    // 现在 reader 已经彻底结束，activator 必须能拿到锁。
    await withWorkspaceWriteLock(root, async () => order.push("publish"));

    expect(order).toEqual(["read-first-file", "read-last-file", "publish"]);
  });

  it("releases the shared lock even when fn throws", async () => {
    const root = await freshRoot();
    await expect(
      withWorkspaceReadLock(root, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    await withWorkspaceWriteLock(root, async () => undefined);
  });

  it("becomes reusable when a shared TypeScript holder process is killed", async () => {
    const root = await freshRoot();
    const holderScript = fileURLToPath(new URL("../activation/workspace-lock-crash-holder.ts", import.meta.url));
    const child = spawn(process.execPath, ["--import", "tsx", holderScript, root, "shared"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    try {
      await waitForMarker(child, "LOCKED");
      child.kill("SIGKILL");
      await new Promise<void>((resolvePromise) => child.once("close", () => resolvePromise()));

      let recovered = false;
      for (let attempt = 0; attempt < 20 && !recovered; attempt += 1) {
        try {
          await withWorkspaceWriteLock(root, async () => undefined);
          recovered = true;
        } catch (error) {
          if (!(error instanceof BookLockContentionError)) throw error;
          await sleep(25);
        }
      }
      expect(recovered).toBe(true);
    } finally {
      if (child.exitCode === null) child.kill("SIGKILL");
    }
  });
});
