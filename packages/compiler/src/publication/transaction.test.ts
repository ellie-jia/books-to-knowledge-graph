import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  TransactionError,
  beginPublicationTransaction,
  commitPublicationTransaction,
  commitPublicationTransactionSafely,
  computeTargetContentHash,
  discardPublicationCandidate,
  recoverPublication,
  sealPublicationCandidate,
  assertNoActivePublication,
  type TransactionTarget,
} from "./transaction.js";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshRoot(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-transaction-"));
  return tempRoot;
}

async function writeText(root: string, relativePath: string, contents: string): Promise<void> {
  const target = join(root, ...relativePath.split("/"));
  await mkdir(join(target, ".."), { recursive: true });
  await writeFile(target, contents, "utf8");
}

async function readText(root: string, relativePath: string): Promise<string | null> {
  try {
    return await readFile(join(root, ...relativePath.split("/")), "utf8");
  } catch {
    return null;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await readFile(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EISDIR") return true;
    return false;
  }
}

const FILE_TARGET: TransactionTarget = { id: "file-target", kind: "build-report", relativePath: "build-report.json" };
const DIR_TARGET: TransactionTarget = { id: "dir-target", kind: "dist", relativePath: "dist" };

async function writeCandidate(root: string, targets: readonly TransactionTarget[] = [FILE_TARGET, DIR_TARGET]) {
  const handle = await beginPublicationTransaction(root, targets);
  await writeText(handle.candidateRoot, "build-report.json", '{"marker":"new"}');
  await writeText(handle.candidateRoot, "dist/data.json", '{"marker":"new"}');
  return handle;
}

describe("beginPublicationTransaction validation", () => {
  it("rejects an empty target list", async () => {
    const root = await freshRoot();
    await expect(beginPublicationTransaction(root, [])).rejects.toThrow(TransactionError);
  });

  it("rejects a duplicate target id", async () => {
    const root = await freshRoot();
    await expect(
      beginPublicationTransaction(root, [FILE_TARGET, { ...FILE_TARGET, relativePath: "other.json" }]),
    ).rejects.toThrow(/重复/);
  });

  it.each([
    ["absolute path", "/etc/passwd"],
    ["empty path", ""],
    ["parent traversal", "../escape.json"],
    ["current-dir segment", "./x.json"],
    [".git path", ".git/hooks/pre-commit"],
    [".work path", ".work/locks/publication.lock"],
  ])("rejects a target with %s", async (_label, relativePath) => {
    const root = await freshRoot();
    await expect(
      beginPublicationTransaction(root, [{ id: "bad", kind: "build-report", relativePath }]),
    ).rejects.toThrow();
  });

  it("rejects overlapping targets (parent/child)", async () => {
    const root = await freshRoot();
    await expect(
      beginPublicationTransaction(root, [
        { id: "a", kind: "dist", relativePath: "dist" },
        { id: "b", kind: "dist", relativePath: "dist/data" },
      ]),
    ).rejects.toThrow(/overlap/);
  });

  it("rejects a target whose existing ancestor is a symlink", async () => {
    const root = await freshRoot();
    const outside = join(tempRoot, "outside");
    await mkdir(outside, { recursive: true });
    const linked = await symlink(outside, join(root, "linked-dir")).then(
      () => true,
      () => false,
    );
    if (!linked) return;

    await expect(
      beginPublicationTransaction(root, [{ id: "a", kind: "dist", relativePath: "linked-dir/inner" }]),
    ).rejects.toThrow(/symbolic link/);
  });

  it("creates a private (0700) candidate directory", async () => {
    const root = await freshRoot();
    const handle = await beginPublicationTransaction(root, [FILE_TARGET]);
    const { stat } = await import("node:fs/promises");
    const info = await stat(handle.candidateRoot);
    expect(info.mode & 0o777).toBe(0o700);
  });
});

describe("sealPublicationCandidate", () => {
  it("throws when a target's candidate content was never written", async () => {
    const root = await freshRoot();
    const handle = await beginPublicationTransaction(root, [FILE_TARGET]);
    await expect(sealPublicationCandidate(root, handle)).rejects.toThrow(/未写入/);
  });

  it("records destinationExisted=false and oldTreeHash=null for a first-ever publish", async () => {
    const root = await freshRoot();
    const handle = await writeCandidate(root);
    const journal = await sealPublicationCandidate(root, handle);
    for (const target of journal.targets) {
      expect(target.destinationExisted).toBe(false);
      expect(target.oldTreeHash).toBeNull();
      expect(target.state).toBe("pending");
    }
  });

  it("records destinationExisted=true and a matching oldTreeHash when content already exists", async () => {
    const root = await freshRoot();
    await writeText(root, "build-report.json", '{"marker":"old"}');
    const handle = await writeCandidate(root);
    const journal = await sealPublicationCandidate(root, handle);
    const fileTarget = journal.targets.find((target) => target.id === "file-target")!;
    expect(fileTarget.destinationExisted).toBe(true);
    expect(fileTarget.oldTreeHash).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it("is deterministic: sealing twice with identical candidate bytes yields the same newTreeHash", async () => {
    const root = await freshRoot();
    const handle = await writeCandidate(root);
    const journal = await sealPublicationCandidate(root, handle);

    const root2 = await freshRoot();
    tempRoot = root; // keep the first root's cleanup registered too
    const handle2 = await writeCandidate(root2);
    const journal2 = await sealPublicationCandidate(root2, handle2);

    expect(journal.targets.map((t) => t.newTreeHash).sort()).toEqual(
      journal2.targets.map((t) => t.newTreeHash).sort(),
    );
    await rm(root2, { recursive: true, force: true });
  });
});

describe("commitPublicationTransaction (happy path)", () => {
  it("promotes a first-ever publish with no prior destination", async () => {
    const root = await freshRoot();
    const handle = await writeCandidate(root);
    await sealPublicationCandidate(root, handle);
    await commitPublicationTransaction(root, handle);

    expect(await readText(root, "build-report.json")).toBe('{"marker":"new"}');
    expect(await readText(root, "dist/data.json")).toBe('{"marker":"new"}');
    expect(await exists(join(root, ".work/releases/ACTIVE.json"))).toBe(false);
  });

  it("backs up and replaces existing content, and leaves no backup after cleanup", async () => {
    const root = await freshRoot();
    await writeText(root, "build-report.json", '{"marker":"old"}');
    await writeText(root, "dist/data.json", '{"marker":"old"}');
    const handle = await writeCandidate(root);
    await sealPublicationCandidate(root, handle);
    await commitPublicationTransaction(root, handle);

    expect(await readText(root, "build-report.json")).toBe('{"marker":"new"}');
    expect(await readText(root, "dist/data.json")).toBe('{"marker":"new"}');

    const txnDir = join(root, ".work/releases/transactions", handle.transactionId);
    expect(await exists(txnDir)).toBe(false);
  });

  it("removes the transaction directory and ACTIVE.json entirely on success", async () => {
    const root = await freshRoot();
    const handle = await writeCandidate(root);
    await sealPublicationCandidate(root, handle);
    await commitPublicationTransaction(root, handle);

    expect(await exists(join(root, ".work/releases/ACTIVE.json"))).toBe(false);
    expect(await exists(join(root, ".work/releases/transactions", handle.transactionId))).toBe(false);
  });

  it("leaves an unrelated file untouched", async () => {
    const root = await freshRoot();
    await writeText(root, "curation/books/book-a/book-map.yaml", "book: book-a\n");
    const handle = await writeCandidate(root);
    await sealPublicationCandidate(root, handle);
    await commitPublicationTransaction(root, handle);

    expect(await readText(root, "curation/books/book-a/book-map.yaml")).toBe("book: book-a\n");
  });
});

describe("commitPublicationTransactionSafely", () => {
  it("discards an unactivated candidate when commit fails before ACTIVE is written", async () => {
    const root = await freshRoot();
    const handle = await writeCandidate(root);
    await sealPublicationCandidate(root, handle);
    await writeText(
      root,
      `.work/releases/transactions/${handle.transactionId}/journal.json`,
      "{invalid journal",
    );

    await expect(commitPublicationTransactionSafely(root, handle)).rejects.toThrow(/journal/);
    expect(await exists(join(root, ".work/releases/ACTIVE.json"))).toBe(false);
    expect(await exists(join(root, ".work/releases/transactions", handle.transactionId))).toBe(false);
  });

  it("rolls back to the previous version when a normal exception interrupts commit before COMMITTED", async () => {
    const root = await freshRoot();
    await writeText(root, "build-report.json", '{"marker":"old"}');
    await writeText(root, "dist/data.json", '{"marker":"old"}');
    const handle = await writeCandidate(root);
    await sealPublicationCandidate(root, handle);

    await expect(
      commitPublicationTransactionSafely(root, handle, {
        onStep(label) {
          if (label === "target:file-target:promote_rename") throw new Error("injected commit failure");
        },
      }),
    ).rejects.toThrow("injected commit failure");

    expect(await readText(root, "build-report.json")).toBe('{"marker":"old"}');
    expect(await readText(root, "dist/data.json")).toBe('{"marker":"old"}');
    expect(await exists(join(root, ".work/releases/ACTIVE.json"))).toBe(false);
    expect(await exists(join(root, ".work/releases/transactions", handle.transactionId))).toBe(false);
  });

  it("rolls back an identical old/new target interrupted at backup_intent", async () => {
    const root = await freshRoot();
    await writeText(root, "build-report.json", '{"marker":"same"}');
    const handle = await beginPublicationTransaction(root, [FILE_TARGET]);
    await writeText(handle.candidateRoot, "build-report.json", '{"marker":"same"}');
    await sealPublicationCandidate(root, handle);

    await expect(
      commitPublicationTransactionSafely(root, handle, {
        onStep(label) {
          if (label === "target:file-target:backup_intent") throw new Error("identical target interruption");
        },
      }),
    ).rejects.toThrow("identical target interruption");

    expect(await readText(root, "build-report.json")).toBe('{"marker":"same"}');
    expect(await exists(join(root, ".work/releases/ACTIVE.json"))).toBe(false);
    expect(await exists(join(root, ".work/releases/transactions", handle.transactionId))).toBe(false);
  });

  it("finishes the committed version when cleanup throws after COMMITTED is durable", async () => {
    const root = await freshRoot();
    await writeText(root, "build-report.json", '{"marker":"old"}');
    await writeText(root, "dist/data.json", '{"marker":"old"}');
    const handle = await writeCandidate(root);
    await sealPublicationCandidate(root, handle);

    await expect(
      commitPublicationTransactionSafely(root, handle, {
        onStep(label) {
          if (label === "committed") throw new Error("injected cleanup failure");
        },
      }),
    ).resolves.toBeUndefined();

    expect(await readText(root, "build-report.json")).toBe('{"marker":"new"}');
    expect(await readText(root, "dist/data.json")).toBe('{"marker":"new"}');
    expect(await exists(join(root, ".work/releases/ACTIVE.json"))).toBe(false);
    expect(await exists(join(root, ".work/releases/transactions", handle.transactionId))).toBe(false);
  });
});

describe("discardPublicationCandidate", () => {
  it("removes the candidate without ever touching the destination or writing ACTIVE.json", async () => {
    const root = await freshRoot();
    await writeText(root, "build-report.json", '{"marker":"old"}');
    const handle = await writeCandidate(root);
    await sealPublicationCandidate(root, handle);

    await discardPublicationCandidate(root, handle);

    expect(await readText(root, "build-report.json")).toBe('{"marker":"old"}');
    expect(await exists(join(root, ".work/releases/ACTIVE.json"))).toBe(false);
    expect(await exists(join(root, ".work/releases/transactions", handle.transactionId))).toBe(false);
  });

  it("refuses to discard a transaction after ACTIVE has made it recoverable", async () => {
    const root = await freshRoot();
    const handle = await writeCandidate(root);
    await sealPublicationCandidate(root, handle);
    await expect(
      commitPublicationTransaction(root, handle, {
        onStep(label) {
          if (label === "active_pointer_written") throw new Error("stop after ACTIVE");
        },
      }),
    ).rejects.toThrow("stop after ACTIVE");

    await expect(discardPublicationCandidate(root, handle)).rejects.toThrow(/ACTIVE/);
    expect(await exists(join(root, ".work/releases/transactions", handle.transactionId))).toBe(true);
  });
});

describe("recoverPublication: no active transaction", () => {
  it("is a no-op when ACTIVE.json does not exist and there is no leftover transaction directory", async () => {
    const root = await freshRoot();
    const result = await recoverPublication(root);
    expect(result).toEqual({ action: "none" });
  });

  it("cleans up an orphan transaction directory with a legitimate CLEANUP_COMPLETE marker", async () => {
    const root = await freshRoot();
    const txnDir = join(root, ".work/releases/transactions/txn_orphan01");
    await mkdir(txnDir, { recursive: true });
    await writeText(
      root,
      ".work/releases/transactions/txn_orphan01/CLEANUP_COMPLETE",
      JSON.stringify({ schemaVersion: 1, transactionId: "txn_orphan01" }),
    );

    const result = await recoverPublication(root);
    expect(result).toEqual({ action: "none" });
    expect(await exists(txnDir)).toBe(false);
  });

  it("blocks and preserves evidence for an unexplained leftover transaction directory", async () => {
    const root = await freshRoot();
    const txnDir = join(root, ".work/releases/transactions/txn_mystery1");
    await mkdir(txnDir, { recursive: true });
    await writeText(root, ".work/releases/transactions/txn_mystery1/journal.json", "{}");

    await expect(recoverPublication(root)).rejects.toThrow(TransactionError);
    expect(await exists(txnDir)).toBe(true);
  });

  it("blocks when CLEANUP_COMPLETE's recorded transactionId does not match its directory name", async () => {
    const root = await freshRoot();
    const txnDir = join(root, ".work/releases/transactions/txn_orphan02");
    await mkdir(txnDir, { recursive: true });
    await writeText(
      root,
      ".work/releases/transactions/txn_orphan02/CLEANUP_COMPLETE",
      JSON.stringify({ schemaVersion: 1, transactionId: "txn_different" }),
    );

    await expect(recoverPublication(root)).rejects.toThrow(TransactionError);
    expect(await exists(txnDir)).toBe(true);
  });
});

describe("recoverPublication: malicious or corrupted journal", () => {
  async function activeTransactionWithBadJournal(root: string, journalContents: string): Promise<string> {
    const id = "txn_bad00000001";
    await writeText(root, ".work/releases/ACTIVE.json", JSON.stringify({ transactionId: id }));
    await writeText(root, `.work/releases/transactions/${id}/journal.json`, journalContents);
    return id;
  }

  it("blocks on an unparsable journal and prints the journal path, not a guess", async () => {
    const root = await freshRoot();
    await activeTransactionWithBadJournal(root, "{not valid json");
    await expect(recoverPublication(root)).rejects.toThrow(/journal/);
  });

  it.each([
    ["absolute relativePath", "/etc/passwd"],
    ["parent traversal", "../escape"],
    [".git path", ".git/config"],
    ["malformed newTreeHash", "build-report.json"],
  ])("blocks on a hand-written journal with %s and does not touch the destination", async (_label, badPath) => {
    const root = await freshRoot();
    await writeText(root, "build-report.json", '{"marker":"old"}');
    const targets =
      badPath === "build-report.json"
        ? [
            {
              id: "file-target",
              kind: "build-report",
              relativePath: "build-report.json",
              state: "pending",
              destinationExisted: true,
              oldTreeHash: `sha256:${"1".repeat(64)}`,
              newTreeHash: "not-a-valid-hash",
            },
          ]
        : [
            {
              id: "file-target",
              kind: "build-report",
              relativePath: badPath,
              state: "pending",
              destinationExisted: false,
              oldTreeHash: null,
              newTreeHash: `sha256:${"1".repeat(64)}`,
            },
          ];
    await activeTransactionWithBadJournal(
      root,
      JSON.stringify({ schemaVersion: 1, transactionId: "txn_bad00000001", status: "active", targets }),
    );

    await expect(recoverPublication(root)).rejects.toThrow(TransactionError);
    expect(await readText(root, "build-report.json")).toBe('{"marker":"old"}');
  });

  it("blocks on duplicate target ids within the journal", async () => {
    const root = await freshRoot();
    const target = {
      id: "dup",
      kind: "build-report",
      relativePath: "build-report.json",
      state: "pending",
      destinationExisted: false,
      oldTreeHash: null,
      newTreeHash: `sha256:${"1".repeat(64)}`,
    };
    await activeTransactionWithBadJournal(
      root,
      JSON.stringify({
        schemaVersion: 1,
        transactionId: "txn_bad00000001",
        status: "active",
        targets: [target, { ...target, relativePath: "other.json" }],
      }),
    );

    await expect(recoverPublication(root)).rejects.toThrow(/重复/);
  });

  it("blocks on overlapping targets within the journal", async () => {
    const root = await freshRoot();
    const targets = [
      {
        id: "a",
        kind: "dist",
        relativePath: "dist",
        state: "pending",
        destinationExisted: false,
        oldTreeHash: null,
        newTreeHash: `sha256:${"1".repeat(64)}`,
      },
      {
        id: "b",
        kind: "dist",
        relativePath: "dist/data",
        state: "pending",
        destinationExisted: false,
        oldTreeHash: null,
        newTreeHash: `sha256:${"2".repeat(64)}`,
      },
    ];
    await activeTransactionWithBadJournal(
      root,
      JSON.stringify({ schemaVersion: 1, transactionId: "txn_bad00000001", status: "active", targets }),
    );

    await expect(recoverPublication(root)).rejects.toThrow(/overlap/);
  });

  it("blocks and preserves evidence when destination bytes match neither old nor new hash", async () => {
    const root = await freshRoot();
    await writeText(root, "build-report.json", '{"marker":"old"}');
    const handle = await beginPublicationTransaction(root, [FILE_TARGET]);
    await writeText(handle.candidateRoot, "build-report.json", '{"marker":"new"}');
    await sealPublicationCandidate(root, handle);
    await expect(
      commitPublicationTransaction(root, handle, {
        onStep(label) {
          if (label === "active_pointer_written") throw new Error("stop after ACTIVE");
        },
      }),
    ).rejects.toThrow("stop after ACTIVE");
    await writeText(root, "build-report.json", '{"marker":"unknown"}');

    await expect(recoverPublication(root)).rejects.toThrow(/hash|唯一判断/);
    expect(await readText(root, "build-report.json")).toBe('{"marker":"unknown"}');
    expect(await exists(join(root, ".work/releases/ACTIVE.json"))).toBe(true);
    expect(await exists(join(root, ".work/releases/transactions", handle.transactionId))).toBe(true);
  });
});

describe("recoverPublication: idempotence", () => {
  it("running recovery twice after a clean commit is a no-op the second time", async () => {
    const root = await freshRoot();
    const handle = await writeCandidate(root);
    await sealPublicationCandidate(root, handle);
    await commitPublicationTransaction(root, handle);

    expect(await recoverPublication(root)).toEqual({ action: "none" });
    expect(await recoverPublication(root)).toEqual({ action: "none" });
  });
});

describe("assertNoActivePublication", () => {
  it("does not throw when there is no active transaction", async () => {
    const root = await freshRoot();
    await expect(assertNoActivePublication(root)).resolves.toBeUndefined();
  });

  it("throws a diagnostic error when ACTIVE.json is present", async () => {
    const root = await freshRoot();
    await writeText(root, ".work/releases/ACTIVE.json", JSON.stringify({ transactionId: "txn_diag00000001" }));
    await expect(assertNoActivePublication(root)).rejects.toThrow(/publication_in_progress/);
  });
});

describe("real-process crash recovery (SIGKILL at every durable boundary)", () => {
  const holderScript = fileURLToPath(new URL("./transaction-crash-holder.ts", import.meta.url));

  async function runUntilReadyThenKill(root: string, stopAfterLabel: string): Promise<void> {
    const child = spawn(process.execPath, ["--import", "tsx", holderScript, root, stopAfterLabel], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const marker = `READY:${stopAfterLabel}`;
    await new Promise<void>((resolvePromise, reject) => {
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
        if (stdout.includes(marker)) {
          child.kill("SIGKILL");
          resolvePromise();
        }
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });
      child.once("error", reject);
      child.once("close", (code) => {
        if (!stdout.includes(marker)) {
          reject(new Error(`holder exited before ${marker} (exit ${String(code)}); stdout=${stdout}; stderr=${stderr}`));
        }
      });
    });
    await new Promise<void>((resolvePromise) => child.once("close", () => resolvePromise()));
  }

  async function setupPriorContent(root: string): Promise<void> {
    await writeText(root, "build-report.json", '{"marker":"old"}');
    await writeText(root, "dist/data.json", '{"marker":"old"}');
  }

  const ROLLED_BACK_LABELS = [
    "active_pointer_written",
    "target:file-target:backup_intent",
    "target:file-target:backup_rename",
    "target:file-target:backed_up",
    "target:file-target:promote_intent",
    "target:file-target:promote_rename",
    "target:file-target:promoted", // only file-target done; dir-target never started — must still fully roll back
  ];

  it.each(ROLLED_BACK_LABELS)(
    "rolls back to the prior content when killed right after '%s'",
    async (label) => {
      const root = await freshRoot();
      await setupPriorContent(root);
      await runUntilReadyThenKill(root, label);

      const result = await recoverPublication(root);
      expect(result.action).toBe("rolled_back");

      expect(await readText(root, "build-report.json")).toBe('{"marker":"old"}');
      expect(await readText(root, "dist/data.json")).toBe('{"marker":"old"}');
      expect(await exists(join(root, ".work/releases/ACTIVE.json"))).toBe(false);

      // idempotent: a second recovery pass is a clean no-op
      expect(await recoverPublication(root)).toEqual({ action: "none" });
    },
    20_000,
  );

  const COMMITTED_RESUMED_LABELS = ["committed", "cleanup_intent", "backup_deleted:file-target", "cleanup_complete"];

  it.each(COMMITTED_RESUMED_LABELS)(
    "resumes to completion (never rolls back) when killed right after '%s'",
    async (label) => {
      const root = await freshRoot();
      await setupPriorContent(root);
      await runUntilReadyThenKill(root, label);

      const result = await recoverPublication(root);
      expect(result.action).toBe("committed_resumed");

      expect(await readText(root, "build-report.json")).toBe('{"marker":"new"}');
      expect(await readText(root, "dist/data.json")).toBe('{"marker":"new"}');
      expect(await exists(join(root, ".work/releases/ACTIVE.json"))).toBe(false);

      expect(await recoverPublication(root)).toEqual({ action: "none" });
    },
    20_000,
  );

  it(
    "cleans up an orphan left by a kill right after 'active_pointer_cleared' (ACTIVE.json gone, directory not yet removed)",
    async () => {
      const root = await freshRoot();
      await setupPriorContent(root);
      await runUntilReadyThenKill(root, "active_pointer_cleared");

      expect(await exists(join(root, ".work/releases/ACTIVE.json"))).toBe(false);
      const result = await recoverPublication(root);
      expect(result).toEqual({ action: "none" });

      expect(await readText(root, "build-report.json")).toBe('{"marker":"new"}');
      expect(await readText(root, "dist/data.json")).toBe('{"marker":"new"}');
    },
    20_000,
  );

  it(
    "requires no recovery at all when killed after 'transaction_dir_removed' (fully done already)",
    async () => {
      const root = await freshRoot();
      await setupPriorContent(root);
      await runUntilReadyThenKill(root, "transaction_dir_removed");

      expect(await recoverPublication(root)).toEqual({ action: "none" });
      expect(await readText(root, "build-report.json")).toBe('{"marker":"new"}');
      expect(await readText(root, "dist/data.json")).toBe('{"marker":"new"}');
    },
    20_000,
  );

  it("commits cleanly to completion when never interrupted", async () => {
    const root = await freshRoot();
    await setupPriorContent(root);
    const child = spawn(process.execPath, ["--import", "tsx", holderScript, root, "__never__"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout = await new Promise<string>((resolvePromise, reject) => {
      let out = "";
      child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString("utf8")));
      child.once("error", reject);
      child.once("close", () => resolvePromise(out));
    });
    expect(stdout).toContain("DONE");
    expect(await readText(root, "build-report.json")).toBe('{"marker":"new"}');
    expect(await readText(root, "dist/data.json")).toBe('{"marker":"new"}');
  });
});

describe("workflow target kinds (compiled-book / book-curation / collection-curation)", () => {
  const WORKFLOW_TARGETS: readonly TransactionTarget[] = [
    { id: "compiled-book:book-a", kind: "compiled-book", relativePath: "compiled/books/book-a" },
    { id: "book-curation:book-a", kind: "book-curation", relativePath: "curation/books/book-a" },
    { id: "collection-curation:route-x", kind: "collection-curation", relativePath: "curation/collections/route-x" },
  ];

  it.each(WORKFLOW_TARGETS)("commits a full round trip for the $kind directory target", async (target) => {
    const root = await freshRoot();
    const handle = await beginPublicationTransaction(root, [target]);
    await writeText(handle.candidateRoot, `${target.relativePath}/marker.json`, '{"marker":"new"}');
    await sealPublicationCandidate(root, handle);
    await commitPublicationTransaction(root, handle);
    expect(await readText(root, `${target.relativePath}/marker.json`)).toBe('{"marker":"new"}');
  });

  it("reuses the generic CAS-drift check: a destination that changed between seal and commit blocks recovery-free commit", async () => {
    const root = await freshRoot();
    const target = WORKFLOW_TARGETS[1]!; // book-curation
    const handle = await beginPublicationTransaction(root, [target]);
    await writeText(handle.candidateRoot, `${target.relativePath}/book-map.yaml`, "book: a\n");
    await sealPublicationCandidate(root, handle);
    // 权威内容在 seal 之后、commit 之前发生了变化（例如另一个进程写入）。
    await writeText(root, `${target.relativePath}/book-map.yaml`, "book: a\nunexpected: true\n");
    await expect(commitPublicationTransaction(root, handle)).rejects.toThrow(TransactionError);
  });

  it("rejects declaring book-curation together with a nested file target under the same book (parent/child overlap)", async () => {
    const root = await freshRoot();
    await expect(
      beginPublicationTransaction(root, [
        { id: "book-curation:book-a", kind: "book-curation", relativePath: "curation/books/book-a" },
        {
          id: "book-identity:book-a",
          kind: "book-identity",
          relativePath: "curation/books/book-a/identity.lock.json",
        },
      ]),
    ).rejects.toThrow(/overlap/);
  });

  it("rejects declaring collection-curation together with a nested file target under the same route (parent/child overlap)", async () => {
    const root = await freshRoot();
    await expect(
      beginPublicationTransaction(root, [
        { id: "collection-curation:route-x", kind: "collection-curation", relativePath: "curation/collections/route-x" },
        {
          id: "collection-identity:route-x",
          kind: "collection-identity",
          relativePath: "curation/collections/route-x/identity.lock.json",
        },
      ]),
    ).rejects.toThrow(/overlap/);
  });

  it("accepts compiled-book, book-curation, and collection-curation together as non-overlapping siblings", async () => {
    const root = await freshRoot();
    const handle = await beginPublicationTransaction(root, WORKFLOW_TARGETS);
    for (const target of WORKFLOW_TARGETS) {
      await writeText(handle.candidateRoot, `${target.relativePath}/marker.json`, '{"marker":"new"}');
    }
    const journal = await sealPublicationCandidate(root, handle);
    expect(journal.targets).toHaveLength(3);
  });

  it("rejects a book-curation target whose existing destination is a plain file, not a directory", async () => {
    const root = await freshRoot();
    // curation/books/book-a 已经是一个文件，而不是 book-curation 期望的目录；
    // validateTargetAncestorsForKind 在 beginPublicationTransaction 阶段就会发现这一点。
    await writeText(root, "curation/books/book-a", "not a directory");
    await expect(beginPublicationTransaction(root, [WORKFLOW_TARGETS[1]!])).rejects.toThrow(/期望目录/);
  });
});

describe("obsolete-directory tombstones", () => {
  const OBSOLETE_COLLECTION_TARGET: TransactionTarget = {
    id: "obsolete:route-old",
    kind: "obsolete-directory",
    relativePath: "curation/collections/route-old",
  };
  const OBSOLETE_SKILL_TARGET: TransactionTarget = {
    id: "obsolete:old-skill",
    kind: "obsolete-directory",
    relativePath: ".agents/skills/old-skill",
  };

  it("commits a full round trip: an obsolete Collection curation directory disappears with no candidate leaf", async () => {
    const root = await freshRoot();
    await writeText(root, "curation/collections/route-old/collection.yaml", "route: old\n");
    const handle = await beginPublicationTransaction(root, [OBSOLETE_COLLECTION_TARGET]);
    const journal = await sealPublicationCandidate(root, handle);
    expect(journal.targets[0]!.newTreeHash).toBeNull();
    await commitPublicationTransaction(root, handle);
    expect(await exists(join(root, "curation/collections/route-old"))).toBe(false);
    expect(await exists(join(root, ".work/releases/ACTIVE.json"))).toBe(false);
    expect(await exists(join(root, ".work/releases/transactions", handle.transactionId))).toBe(false);
  });

  it("commits a full round trip: an obsolete Skill directory left behind by a rename disappears", async () => {
    const root = await freshRoot();
    await writeText(root, ".agents/skills/old-skill/SKILL.md", "# old\n");
    const handle = await beginPublicationTransaction(root, [OBSOLETE_SKILL_TARGET]);
    await sealPublicationCandidate(root, handle);
    await commitPublicationTransaction(root, handle);
    expect(await exists(join(root, ".agents/skills/old-skill"))).toBe(false);
  });

  it("is a safe no-op when the tombstoned destination never existed", async () => {
    const root = await freshRoot();
    const handle = await beginPublicationTransaction(root, [OBSOLETE_COLLECTION_TARGET]);
    await sealPublicationCandidate(root, handle);
    await commitPublicationTransaction(root, handle);
    expect(await exists(join(root, "curation/collections/route-old"))).toBe(false);
  });

  it("tombstones an obsolete Collection curation directory in the same transaction that promotes its replacement", async () => {
    const root = await freshRoot();
    await writeText(root, "curation/collections/route-old/collection.yaml", "route: old\n");
    const newTarget: TransactionTarget = {
      id: "collection-curation:route-new",
      kind: "collection-curation",
      relativePath: "curation/collections/route-new",
    };
    const handle = await beginPublicationTransaction(root, [OBSOLETE_COLLECTION_TARGET, newTarget]);
    await writeText(handle.candidateRoot, "curation/collections/route-new/collection.yaml", "route: new\n");
    await sealPublicationCandidate(root, handle);
    await commitPublicationTransaction(root, handle);
    expect(await exists(join(root, "curation/collections/route-old"))).toBe(false);
    expect(await readText(root, "curation/collections/route-new/collection.yaml")).toBe("route: new\n");
  });

  it("rejects sealing when a caller mistakenly writes candidate content for an obsolete-directory target", async () => {
    const root = await freshRoot();
    const handle = await beginPublicationTransaction(root, [OBSOLETE_COLLECTION_TARGET]);
    await writeText(handle.candidateRoot, "curation/collections/route-old/marker.json", '{"marker":"new"}');
    await expect(sealPublicationCandidate(root, handle)).rejects.toThrow(/不得写入候选内容/);
  });

  it("rejects an obsolete-directory target pointed at compiled/books/<bookKey>", async () => {
    const root = await freshRoot();
    await expect(
      beginPublicationTransaction(root, [
        { id: "obsolete:book-a", kind: "obsolete-directory", relativePath: "compiled/books/book-a" },
      ]),
    ).rejects.toThrow(/compiled\/books/);
  });

  it("rejects an obsolete-directory target pointed at curation/books/<bookKey>", async () => {
    const root = await freshRoot();
    await expect(
      beginPublicationTransaction(root, [
        { id: "obsolete:book-a", kind: "obsolete-directory", relativePath: "curation/books/book-a" },
      ]),
    ).rejects.toThrow(/curation\/books/);
  });

  it("rejects an obsolete-directory target outside the Collection-curation/Skill allowlist", async () => {
    const root = await freshRoot();
    await expect(
      beginPublicationTransaction(root, [{ id: "obsolete:dist", kind: "obsolete-directory", relativePath: "dist" }]),
    ).rejects.toThrow(/只允许旧 Collection curation 目录或旧 Skill 目录/);
  });

  it("rejects an obsolete-directory target one level too deep under an approved Skill root", async () => {
    const root = await freshRoot();
    await expect(
      beginPublicationTransaction(root, [
        {
          id: "obsolete:nested",
          kind: "obsolete-directory",
          relativePath: ".agents/skills/old-skill/nested",
        },
      ]),
    ).rejects.toThrow(/只允许旧 Collection curation 目录或旧 Skill 目录/);
  });

  it("restores the obsolete directory when a fault interrupts commit before COMMITTED is durable", async () => {
    const root = await freshRoot();
    await writeText(root, "curation/collections/route-old/collection.yaml", "route: old\n");
    const handle = await beginPublicationTransaction(root, [OBSOLETE_COLLECTION_TARGET]);
    await sealPublicationCandidate(root, handle);

    await expect(
      commitPublicationTransaction(root, handle, {
        onStep(label) {
          if (label === "target:obsolete:route-old:backed_up") throw new Error("injected pre-promote failure");
        },
      }),
    ).rejects.toThrow("injected pre-promote failure");

    // Mid-flight: the fault fired right after backup moved the directory out of the way, so the
    // destination is legitimately absent here — recovery, not this snapshot, is what restores it.
    expect(await exists(join(root, "curation/collections/route-old"))).toBe(false);
    expect(await exists(join(root, ".work/releases/ACTIVE.json"))).toBe(true);

    const result = await recoverPublication(root);
    expect(result).toEqual({ action: "rolled_back", transactionId: handle.transactionId });
    expect(await readText(root, "curation/collections/route-old/collection.yaml")).toBe("route: old\n");
    expect(await exists(join(root, ".work/releases/ACTIVE.json"))).toBe(false);

    // Repeated recovery after a clean rollback is a no-op, matching every other target kind.
    expect(await recoverPublication(root)).toEqual({ action: "none" });
  });

  it("keeps the obsolete directory deleted and finishes cleanup when a fault interrupts commit after COMMITTED is durable", async () => {
    const root = await freshRoot();
    await writeText(root, "curation/collections/route-old/collection.yaml", "route: old\n");
    const handle = await beginPublicationTransaction(root, [OBSOLETE_COLLECTION_TARGET]);
    await sealPublicationCandidate(root, handle);

    await expect(
      commitPublicationTransaction(root, handle, {
        onStep(label) {
          if (label === "committed") throw new Error("injected post-commit failure");
        },
      }),
    ).rejects.toThrow("injected post-commit failure");

    expect(await exists(join(root, "curation/collections/route-old"))).toBe(false);
    expect(await exists(join(root, ".work/releases/ACTIVE.json"))).toBe(true);

    const result = await recoverPublication(root);
    expect(result).toEqual({ action: "committed_resumed", transactionId: handle.transactionId });
    expect(await exists(join(root, "curation/collections/route-old"))).toBe(false);
    expect(await exists(join(root, ".work/releases/ACTIVE.json"))).toBe(false);
    expect(await exists(join(root, ".work/releases/transactions", handle.transactionId))).toBe(false);

    expect(await recoverPublication(root)).toEqual({ action: "none" });
  });

  it("reuses the generic CAS-drift check: an obsolete directory that changed between seal and commit blocks recovery-free commit", async () => {
    const root = await freshRoot();
    await writeText(root, "curation/collections/route-old/collection.yaml", "route: old\n");
    const handle = await beginPublicationTransaction(root, [OBSOLETE_COLLECTION_TARGET]);
    await sealPublicationCandidate(root, handle);
    // 权威内容在 seal 之后、commit 之前发生了变化（例如另一个进程写入）。
    await writeText(root, "curation/collections/route-old/collection.yaml", "route: old\nunexpected: true\n");
    await expect(commitPublicationTransaction(root, handle)).rejects.toThrow(TransactionError);
  });
});

describe("workflow-receipt target kind", () => {
  const RECEIPT_TARGET: TransactionTarget = {
    id: "workflow-receipt:collection-x",
    kind: "workflow-receipt",
    relativePath: "compiled/collections/collection-x/workflow-receipt.json",
  };

  it("commits a full round trip for a workflow-receipt file target", async () => {
    const root = await freshRoot();
    const handle = await beginPublicationTransaction(root, [RECEIPT_TARGET]);
    await writeText(handle.candidateRoot, RECEIPT_TARGET.relativePath, '{"marker":"receipt"}');
    await sealPublicationCandidate(root, handle);
    await commitPublicationTransaction(root, handle);
    expect(await readText(root, RECEIPT_TARGET.relativePath)).toBe('{"marker":"receipt"}');
  });

  it("rejects a workflow-receipt target whose existing destination is a directory, not a file", async () => {
    const root = await freshRoot();
    await mkdir(join(root, RECEIPT_TARGET.relativePath), { recursive: true });
    await expect(beginPublicationTransaction(root, [RECEIPT_TARGET])).rejects.toThrow(/期望文件/);
  });

  it("commits alongside ordinary targets in the same transaction (a real workflow publish shape)", async () => {
    const root = await freshRoot();
    const targets = [FILE_TARGET, RECEIPT_TARGET];
    const handle = await beginPublicationTransaction(root, targets);
    await writeText(handle.candidateRoot, "build-report.json", '{"marker":"new"}');
    await writeText(handle.candidateRoot, RECEIPT_TARGET.relativePath, '{"marker":"receipt"}');
    await sealPublicationCandidate(root, handle);
    await commitPublicationTransaction(root, handle);
    expect(await readText(root, "build-report.json")).toBe('{"marker":"new"}');
    expect(await readText(root, RECEIPT_TARGET.relativePath)).toBe('{"marker":"receipt"}');
  });
});

describe("journal schemaVersion: v1/v2 dual acceptance", () => {
  async function activeTransactionWithJournal(root: string, journal: unknown): Promise<string> {
    const id = "txn_versiontest001";
    await writeText(root, ".work/releases/ACTIVE.json", JSON.stringify({ transactionId: id }));
    await writeText(root, `.work/releases/transactions/${id}/journal.json`, JSON.stringify(journal));
    return id;
  }

  it("a freshly sealed journal is always written as the current version (v2)", async () => {
    const root = await freshRoot();
    const handle = await beginPublicationTransaction(root, [FILE_TARGET]);
    await writeText(handle.candidateRoot, "build-report.json", '{"marker":"new"}');
    await sealPublicationCandidate(root, handle);
    const journal = JSON.parse(
      await readText(root, `.work/releases/transactions/${handle.transactionId}/journal.json`) ?? "{}",
    ) as { schemaVersion: number };
    expect(journal.schemaVersion).toBe(2);
  });

  it("recovers a hand-written v1 journal that uses only pre-v2 target kinds", async () => {
    const root = await freshRoot();
    await writeText(root, "build-report.json", '{"marker":"old"}');
    // 借用真实的 beginPublicationTransaction 拿到一个具备正确目录结构的 candidate 根，写入真实
    // candidate 内容，但不调用 sealPublicationCandidate（那会写出 v2 journal）——转而手写一份
    // schemaVersion=1 的 journal，newTreeHash/oldTreeHash 都取自真实内容的哈希，模拟"这份 journal
    // 是升级到 v2 之前、由旧代码 seal 出来的、进程随后崩溃在 pending 状态"的场景。
    const handle = await beginPublicationTransaction(root, [FILE_TARGET]);
    await writeText(handle.candidateRoot, "build-report.json", '{"marker":"new"}');
    const realOldTreeHash = await computeTargetContentHash(root, { relativePath: "build-report.json" });
    const realNewTreeHash = await computeTargetContentHash(handle.candidateRoot, FILE_TARGET);
    await writeText(
      root,
      `.work/releases/transactions/${handle.transactionId}/journal.json`,
      JSON.stringify({
        schemaVersion: 1,
        transactionId: handle.transactionId,
        status: "active",
        targets: [
          {
            id: "file-target",
            kind: "build-report",
            relativePath: "build-report.json",
            state: "pending",
            destinationExisted: true,
            oldTreeHash: realOldTreeHash,
            newTreeHash: realNewTreeHash,
          },
        ],
      }),
    );
    await writeText(root, ".work/releases/ACTIVE.json", JSON.stringify({ transactionId: handle.transactionId }));

    const result = await recoverPublication(root);
    expect(result).toEqual({ action: "rolled_back", transactionId: handle.transactionId });
    expect(await readText(root, "build-report.json")).toBe('{"marker":"old"}');
  });

  it("rejects a v1 journal that declares a workflow-receipt target (introduced in v2)", async () => {
    const root = await freshRoot();
    await activeTransactionWithJournal(root, {
      schemaVersion: 1,
      transactionId: "txn_versiontest001",
      status: "active",
      targets: [
        {
          id: "workflow-receipt:x",
          kind: "workflow-receipt",
          relativePath: "compiled/collections/x/workflow-receipt.json",
          state: "pending",
          destinationExisted: false,
          oldTreeHash: null,
          newTreeHash: `sha256:${"1".repeat(64)}`,
        },
      ],
    });

    await expect(recoverPublication(root)).rejects.toThrow(/schemaVersion 1/);
  });

  it("rejects an unknown schemaVersion", async () => {
    const root = await freshRoot();
    await activeTransactionWithJournal(root, {
      schemaVersion: 5,
      transactionId: "txn_versiontest001",
      status: "active",
      targets: [],
    });

    await expect(recoverPublication(root)).rejects.toThrow(/schemaVersion 不匹配/);
  });
});

describe("computeTargetContentHash", () => {
  it("returns null for an absent target", async () => {
    const root = await freshRoot();
    expect(await computeTargetContentHash(root, { relativePath: "does/not/exist.json" })).toBeNull();
  });

  it("returns a real hash for a present file target", async () => {
    const root = await freshRoot();
    await writeText(root, "build-report.json", '{"marker":"x"}');
    expect(await computeTargetContentHash(root, { relativePath: "build-report.json" })).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it("matches sealPublicationCandidate's own computed newTreeHash for the same candidate content", async () => {
    const root = await freshRoot();
    const handle = await beginPublicationTransaction(root, [FILE_TARGET]);
    await writeText(handle.candidateRoot, "build-report.json", '{"marker":"new"}');
    const preSealHash = await computeTargetContentHash(handle.candidateRoot, FILE_TARGET);
    const journal = await sealPublicationCandidate(root, handle);
    expect(journal.targets[0]!.newTreeHash).toBe(preSealHash);
  });

  it("changes when the underlying content changes", async () => {
    const root = await freshRoot();
    await writeText(root, "build-report.json", '{"marker":"a"}');
    const before = await computeTargetContentHash(root, { relativePath: "build-report.json" });
    await writeText(root, "build-report.json", '{"marker":"b"}');
    const after = await computeTargetContentHash(root, { relativePath: "build-report.json" });
    expect(after).not.toBe(before);
  });
});
