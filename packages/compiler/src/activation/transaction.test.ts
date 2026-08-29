import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  ActivationError,
  beginActivation,
  collectionCurrentRelativePath,
  computeTargetContentHash,
  discardActivationCandidate,
  readCurrent,
  recoverActivation,
  runActivation,
  runActivationSafely,
  sealActivationCandidate,
  assertNoActiveActivation,
  type ActivationTarget,
} from "./transaction.js";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshRoot(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-activation-"));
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

const ROUTE = "route-x--abc123";
const CURRENT_PATH = collectionCurrentRelativePath(ROUTE);
const CURRENT_TARGET: ActivationTarget = { id: "current-target", kind: "collection-current", relativePath: CURRENT_PATH };
const DIR_TARGET: ActivationTarget = { id: "dir-target", kind: "dist", relativePath: "dist" };

function currentPointerJson(buildIdHexChar: string, manifestHashHexChar: string): string {
  return JSON.stringify({
    schemaVersion: 1,
    collectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
    routeKey: ROUTE,
    buildId: `build_${buildIdHexChar.repeat(64)}`,
    manifestHash: `sha256:${manifestHashHexChar.repeat(64)}`,
  });
}

const OLD_POINTER_JSON = currentPointerJson("1", "a");
const NEW_POINTER_JSON = currentPointerJson("2", "b");

async function writeCandidate(root: string, targets: readonly ActivationTarget[] = [CURRENT_TARGET, DIR_TARGET]) {
  const handle = await beginActivation(root, targets);
  await writeText(handle.candidateRoot, CURRENT_PATH, NEW_POINTER_JSON);
  await writeText(handle.candidateRoot, "dist/data.json", '{"marker":"new"}');
  return handle;
}

describe("beginActivation validation", () => {
  it("atomically replaces the complete route roster so rename retires the old route", async () => {
    const root = await freshRoot();
    await writeText(root, "collections/old-route--abc123/current.json", OLD_POINTER_JSON);
    const target: ActivationTarget = { id: "routes", kind: "collection-routes", relativePath: "collections" };
    const handle = await beginActivation(root, [target]);
    await writeText(handle.candidateRoot, "collections/new-route--abc123/current.json", NEW_POINTER_JSON);
    await sealActivationCandidate(root, handle);
    await runActivationSafely(root, handle);
    expect(await readText(root, "collections/old-route--abc123/current.json")).toBeNull();
    expect(await readText(root, "collections/new-route--abc123/current.json")).toBe(NEW_POINTER_JSON);
  });

  it("rolls back an interrupted route rename and allows an idempotent retry", async () => {
    const root = await freshRoot();
    await writeText(root, "collections/old-route--abc123/current.json", OLD_POINTER_JSON);
    const target: ActivationTarget = { id: "routes", kind: "collection-routes", relativePath: "collections" };
    const interrupted = await beginActivation(root, [target]);
    await writeText(interrupted.candidateRoot, "collections/new-route--abc123/current.json", NEW_POINTER_JSON);
    await sealActivationCandidate(root, interrupted);
    await expect(runActivationSafely(root, interrupted, {
      onStep(label) {
        if (label === "target:routes:promote_rename") throw new Error("injected route rename failure");
      },
    })).rejects.toThrow("injected route rename failure");
    expect(await readText(root, "collections/old-route--abc123/current.json")).toBe(OLD_POINTER_JSON);
    expect(await readText(root, "collections/new-route--abc123/current.json")).toBeNull();

    const retry = await beginActivation(root, [target]);
    await writeText(retry.candidateRoot, "collections/new-route--abc123/current.json", NEW_POINTER_JSON);
    await sealActivationCandidate(root, retry);
    await runActivationSafely(root, retry);
    await recoverActivation(root);
    await recoverActivation(root);
    expect(await readText(root, "collections/old-route--abc123/current.json")).toBeNull();
    expect(await readText(root, "collections/new-route--abc123/current.json")).toBe(NEW_POINTER_JSON);
  });
  it("rejects an empty target list", async () => {
    const root = await freshRoot();
    await expect(beginActivation(root, [])).rejects.toThrow(ActivationError);
  });

  it("rejects a duplicate target id", async () => {
    const root = await freshRoot();
    await expect(
      beginActivation(root, [CURRENT_TARGET, { ...CURRENT_TARGET, relativePath: "other.json" }]),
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
      beginActivation(root, [{ id: "bad", kind: "collection-current", relativePath }]),
    ).rejects.toThrow();
  });

  it("rejects overlapping targets (parent/child)", async () => {
    const root = await freshRoot();
    await expect(
      beginActivation(root, [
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
      beginActivation(root, [{ id: "a", kind: "dist", relativePath: "linked-dir/inner" }]),
    ).rejects.toThrow(/symbolic link/);
  });

  it("rejects a candidate target whose ancestor escapes through a symlink", async () => {
    const root = await freshRoot();
    const outside = join(tempRoot, "candidate-outside");
    await mkdir(outside, { recursive: true });
    const handle = await beginActivation(root, [{ id: "a", kind: "dist", relativePath: "nested/dist" }]);
    const linked = await symlink(outside, join(handle.candidateRoot, "nested")).then(
      () => true,
      () => false,
    );
    if (!linked) return;
    await mkdir(join(outside, "dist"), { recursive: true });
    await writeFile(join(outside, "dist", "escaped.txt"), "outside", "utf8");

    await expect(sealActivationCandidate(root, handle)).rejects.toThrow(/symbolic link|candidate/i);
    await expect(readFile(join(outside, "dist", "escaped.txt"), "utf8")).resolves.toBe("outside");
  });

  it("rejects a candidate root replaced with a symlink outside its operation", async () => {
    const root = await freshRoot();
    const outside = join(tempRoot, "candidate-root-outside");
    await mkdir(join(outside, "dist"), { recursive: true });
    await writeFile(join(outside, "dist", "escaped.txt"), "outside", "utf8");
    const handle = await beginActivation(root, [{ id: "a", kind: "dist", relativePath: "dist" }]);
    await rm(handle.candidateRoot, { recursive: true });
    const linked = await symlink(outside, handle.candidateRoot).then(() => true, () => false);
    if (!linked) return;

    await expect(sealActivationCandidate(root, handle)).rejects.toThrow(/symbolic link|candidate/i);
    await expect(readFile(join(outside, "dist", "escaped.txt"), "utf8")).resolves.toBe("outside");
  });

  it("ignores a forged post-seal candidateRoot and remains bound to the operation journal", async () => {
    const root = await freshRoot();
    const handle = await beginActivation(root, [{ id: "a", kind: "dist", relativePath: "dist" }]);
    await writeText(handle.candidateRoot, "dist/data.json", '{"safe":true}');
    await sealActivationCandidate(root, handle);
    const outside = join(tempRoot, "forged-candidate-root");
    await writeText(outside, "dist/data.json", '{"forged":true}');

    await runActivation(root, { ...handle, candidateRoot: outside });

    await expect(readFile(join(root, "dist/data.json"), "utf8")).resolves.toBe('{"safe":true}');
    await expect(readFile(join(outside, "dist/data.json"), "utf8")).resolves.toBe('{"forged":true}');
  });

  it("rejects a collection-current target whose existing destination is a directory, not a file", async () => {
    const root = await freshRoot();
    await mkdir(join(root, CURRENT_PATH), { recursive: true });
    await expect(beginActivation(root, [CURRENT_TARGET])).rejects.toThrow(/期望文件/);
  });

  it("creates a private (0700) candidate directory", async () => {
    const root = await freshRoot();
    const handle = await beginActivation(root, [CURRENT_TARGET]);
    const { stat } = await import("node:fs/promises");
    const info = await stat(handle.candidateRoot);
    expect(info.mode & 0o777).toBe(0o700);
  });
});

describe("sealActivationCandidate", () => {
  it("throws when a target's candidate content was never written", async () => {
    const root = await freshRoot();
    const handle = await beginActivation(root, [CURRENT_TARGET]);
    await expect(sealActivationCandidate(root, handle)).rejects.toThrow(/未写入/);
  });

  it("seals an explicit remove target only when its candidate stays absent", async () => {
    const root = await freshRoot();
    await writeText(root, ".agents/skills/old-skill/SKILL.md", "old owner\n");
    const target: ActivationTarget = {
      id: "retired-skill",
      kind: "remove",
      relativePath: ".agents/skills/old-skill",
    };
    const handle = await beginActivation(root, [target]);
    const journal = await sealActivationCandidate(root, handle);
    expect(journal.targets[0]).toMatchObject({ destinationExisted: true, oldTreeHash: expect.any(String) });

    const invalid = await beginActivation(root, [{ ...target, id: "invalid-remove" }]);
    await writeText(invalid.candidateRoot, ".agents/skills/old-skill/SKILL.md", "unexpected\n");
    await expect(sealActivationCandidate(root, invalid)).rejects.toThrow(/删除目标不得写入/);
  });

  it("records destinationExisted=false and oldTreeHash=null for a first-ever activation", async () => {
    const root = await freshRoot();
    const handle = await writeCandidate(root);
    const journal = await sealActivationCandidate(root, handle);
    for (const target of journal.targets) {
      expect(target.destinationExisted).toBe(false);
      expect(target.oldTreeHash).toBeNull();
      expect(target.state).toBe("pending");
    }
  });

  it("records destinationExisted=true and a matching oldTreeHash when content already exists", async () => {
    const root = await freshRoot();
    await writeText(root, CURRENT_PATH, OLD_POINTER_JSON);
    const handle = await writeCandidate(root);
    const journal = await sealActivationCandidate(root, handle);
    const currentTarget = journal.targets.find((target) => target.id === "current-target")!;
    expect(currentTarget.destinationExisted).toBe(true);
    expect(currentTarget.oldTreeHash).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it("is deterministic: sealing twice with identical candidate bytes yields the same newTreeHash", async () => {
    const root = await freshRoot();
    const handle = await writeCandidate(root);
    const journal = await sealActivationCandidate(root, handle);

    const root2 = await freshRoot();
    tempRoot = root; // keep the first root's cleanup registered too
    const handle2 = await writeCandidate(root2);
    const journal2 = await sealActivationCandidate(root2, handle2);

    expect(journal.targets.map((t) => t.newTreeHash).sort()).toEqual(
      journal2.targets.map((t) => t.newTreeHash).sort(),
    );
    await rm(root2, { recursive: true, force: true });
  });
});

describe("runActivation (happy path)", () => {
  it("promotes a first-ever activation with no prior destination", async () => {
    const root = await freshRoot();
    const handle = await writeCandidate(root);
    await sealActivationCandidate(root, handle);
    await runActivation(root, handle);

    expect(await readText(root, CURRENT_PATH)).toBe(NEW_POINTER_JSON);
    expect(await readText(root, "dist/data.json")).toBe('{"marker":"new"}');
    expect(await exists(join(root, ".work/activation/ACTIVE.json"))).toBe(false);
  });

  it("backs up and replaces existing content, and leaves no backup after cleanup", async () => {
    const root = await freshRoot();
    await writeText(root, CURRENT_PATH, OLD_POINTER_JSON);
    await writeText(root, "dist/data.json", '{"marker":"old"}');
    const handle = await writeCandidate(root);
    await sealActivationCandidate(root, handle);
    await runActivation(root, handle);

    expect(await readText(root, CURRENT_PATH)).toBe(NEW_POINTER_JSON);
    expect(await readText(root, "dist/data.json")).toBe('{"marker":"new"}');

    const opDir = join(root, ".work/activation/operations", handle.operationId);
    expect(await exists(opDir)).toBe(false);
  });

  it("removes the operation directory and ACTIVE.json entirely on success", async () => {
    const root = await freshRoot();
    const handle = await writeCandidate(root);
    await sealActivationCandidate(root, handle);
    await runActivation(root, handle);

    expect(await exists(join(root, ".work/activation/ACTIVE.json"))).toBe(false);
    expect(await exists(join(root, ".work/activation/operations", handle.operationId))).toBe(false);
  });

  it("leaves an unrelated file untouched", async () => {
    const root = await freshRoot();
    await writeText(root, "curation/books/book-a/book-map.yaml", "book: book-a\n");
    const handle = await writeCandidate(root);
    await sealActivationCandidate(root, handle);
    await runActivation(root, handle);

    expect(await readText(root, "curation/books/book-a/book-map.yaml")).toBe("book: book-a\n");
  });

  it("retires an old Skill directory inside the committed transaction", async () => {
    const root = await freshRoot();
    await writeText(root, ".agents/skills/old-skill/SKILL.md", "old owner\n");
    const target: ActivationTarget = { id: "retired-skill", kind: "remove", relativePath: ".agents/skills/old-skill" };
    const handle = await beginActivation(root, [target]);
    await sealActivationCandidate(root, handle);
    await runActivationSafely(root, handle);
    expect(await readText(root, ".agents/skills/old-skill/SKILL.md")).toBeNull();
  });
});

describe("runActivationSafely", () => {
  it("discards an unactivated candidate when activation fails before ACTIVE is written", async () => {
    const root = await freshRoot();
    const handle = await writeCandidate(root);
    await sealActivationCandidate(root, handle);
    await writeText(root, `.work/activation/operations/${handle.operationId}/journal.json`, "{invalid journal");

    await expect(runActivationSafely(root, handle)).rejects.toThrow(/journal/);
    expect(await exists(join(root, ".work/activation/ACTIVE.json"))).toBe(false);
    expect(await exists(join(root, ".work/activation/operations", handle.operationId))).toBe(false);
  });

  it("rolls back to the previous version when a normal exception interrupts activation before COMMITTED", async () => {
    const root = await freshRoot();
    await writeText(root, CURRENT_PATH, OLD_POINTER_JSON);
    await writeText(root, "dist/data.json", '{"marker":"old"}');
    const handle = await writeCandidate(root);
    await sealActivationCandidate(root, handle);

    await expect(
      runActivationSafely(root, handle, {
        onStep(label) {
          if (label === "target:current-target:promote_rename") throw new Error("injected activation failure");
        },
      }),
    ).rejects.toThrow("injected activation failure");

    expect(await readText(root, CURRENT_PATH)).toBe(OLD_POINTER_JSON);
    expect(await readText(root, "dist/data.json")).toBe('{"marker":"old"}');
    expect(await exists(join(root, ".work/activation/ACTIVE.json"))).toBe(false);
    expect(await exists(join(root, ".work/activation/operations", handle.operationId))).toBe(false);
  });

  it("restores the previous live target when post-rename verification detects tampering", async () => {
    const root = await freshRoot();
    await writeText(root, CURRENT_PATH, OLD_POINTER_JSON);
    await writeText(root, "dist/data.json", '{"marker":"old"}');
    const handle = await writeCandidate(root);
    await sealActivationCandidate(root, handle);

    await expect(
      runActivationSafely(root, handle, {
        async onStep(label) {
          if (label === "target:dir-target:renamed_before_verify") {
            await writeText(root, "dist/data.json", '{"marker":"tampered"}');
          }
        },
      }),
    ).rejects.toThrow(/rename 后 hash 不匹配/);

    expect(await readText(root, CURRENT_PATH)).toBe(OLD_POINTER_JSON);
    expect(await readText(root, "dist/data.json")).toBe('{"marker":"old"}');
    expect(await exists(join(root, ".work/activation/ACTIVE.json"))).toBe(false);
    expect(await exists(join(root, ".work/activation/operations", handle.operationId))).toBe(false);
  });

  it("rolls back an identical old/new target interrupted at backup_intent", async () => {
    const root = await freshRoot();
    await writeText(root, CURRENT_PATH, OLD_POINTER_JSON);
    const handle = await beginActivation(root, [CURRENT_TARGET]);
    await writeText(handle.candidateRoot, CURRENT_PATH, OLD_POINTER_JSON);
    await sealActivationCandidate(root, handle);

    await expect(
      runActivationSafely(root, handle, {
        onStep(label) {
          if (label === "target:current-target:backup_intent") throw new Error("identical target interruption");
        },
      }),
    ).rejects.toThrow("identical target interruption");

    expect(await readText(root, CURRENT_PATH)).toBe(OLD_POINTER_JSON);
    expect(await exists(join(root, ".work/activation/ACTIVE.json"))).toBe(false);
    expect(await exists(join(root, ".work/activation/operations", handle.operationId))).toBe(false);
  });

  it("restores a retired Skill when activation fails before COMMITTED", async () => {
    const root = await freshRoot();
    await writeText(root, ".agents/skills/old-skill/SKILL.md", "old owner\n");
    const target: ActivationTarget = { id: "retired-skill", kind: "remove", relativePath: ".agents/skills/old-skill" };
    const handle = await beginActivation(root, [target]);
    await sealActivationCandidate(root, handle);

    await expect(runActivationSafely(root, handle, {
      onStep(label) {
        if (label === "target:retired-skill:promoted") throw new Error("injected Skill retirement failure");
      },
    })).rejects.toThrow("injected Skill retirement failure");

    expect(await readText(root, ".agents/skills/old-skill/SKILL.md")).toBe("old owner\n");
    expect(await exists(join(root, ".work/activation/ACTIVE.json"))).toBe(false);
  });

  it("finishes the committed version when cleanup throws after COMMITTED is durable", async () => {
    const root = await freshRoot();
    await writeText(root, CURRENT_PATH, OLD_POINTER_JSON);
    await writeText(root, "dist/data.json", '{"marker":"old"}');
    const handle = await writeCandidate(root);
    await sealActivationCandidate(root, handle);

    await expect(
      runActivationSafely(root, handle, {
        onStep(label) {
          if (label === "committed") throw new Error("injected cleanup failure");
        },
      }),
    ).resolves.toBeUndefined();

    expect(await readText(root, CURRENT_PATH)).toBe(NEW_POINTER_JSON);
    expect(await readText(root, "dist/data.json")).toBe('{"marker":"new"}');
    expect(await exists(join(root, ".work/activation/ACTIVE.json"))).toBe(false);
    expect(await exists(join(root, ".work/activation/operations", handle.operationId))).toBe(false);
  });
});

describe("discardActivationCandidate", () => {
  it("removes the candidate without ever touching the destination or writing ACTIVE.json", async () => {
    const root = await freshRoot();
    await writeText(root, CURRENT_PATH, OLD_POINTER_JSON);
    const handle = await writeCandidate(root);
    await sealActivationCandidate(root, handle);

    await discardActivationCandidate(root, handle);

    expect(await readText(root, CURRENT_PATH)).toBe(OLD_POINTER_JSON);
    expect(await exists(join(root, ".work/activation/ACTIVE.json"))).toBe(false);
    expect(await exists(join(root, ".work/activation/operations", handle.operationId))).toBe(false);
  });

  it("refuses to discard an activation after ACTIVE has made it recoverable", async () => {
    const root = await freshRoot();
    const handle = await writeCandidate(root);
    await sealActivationCandidate(root, handle);
    await expect(
      runActivation(root, handle, {
        onStep(label) {
          if (label === "active_pointer_written") throw new Error("stop after ACTIVE");
        },
      }),
    ).rejects.toThrow("stop after ACTIVE");

    await expect(discardActivationCandidate(root, handle)).rejects.toThrow(/ACTIVE/);
    expect(await exists(join(root, ".work/activation/operations", handle.operationId))).toBe(true);
  });
});

describe("recoverActivation: no active operation", () => {
  it("is a no-op when ACTIVE.json does not exist and there is no leftover operation directory", async () => {
    const root = await freshRoot();
    const result = await recoverActivation(root);
    expect(result).toEqual({ action: "none" });
  });

  it("cleans up an orphan operation directory with a legitimate CLEANUP_COMPLETE marker", async () => {
    const root = await freshRoot();
    const opDir = join(root, ".work/activation/operations/op_orphan01");
    await mkdir(opDir, { recursive: true });
    await writeText(
      root,
      ".work/activation/operations/op_orphan01/CLEANUP_COMPLETE",
      JSON.stringify({ schemaVersion: 1, operationId: "op_orphan01" }),
    );

    const result = await recoverActivation(root);
    expect(result).toEqual({ action: "none" });
    expect(await exists(opDir)).toBe(false);
  });

  it("blocks and preserves evidence for an unexplained leftover operation directory", async () => {
    const root = await freshRoot();
    const opDir = join(root, ".work/activation/operations/op_mystery1");
    await mkdir(opDir, { recursive: true });
    await writeText(root, ".work/activation/operations/op_mystery1/journal.json", "{}");

    await expect(recoverActivation(root)).rejects.toThrow(ActivationError);
    expect(await exists(opDir)).toBe(true);
  });

  it("blocks when CLEANUP_COMPLETE's recorded operationId does not match its directory name", async () => {
    const root = await freshRoot();
    const opDir = join(root, ".work/activation/operations/op_orphan02");
    await mkdir(opDir, { recursive: true });
    await writeText(
      root,
      ".work/activation/operations/op_orphan02/CLEANUP_COMPLETE",
      JSON.stringify({ schemaVersion: 1, operationId: "op_different" }),
    );

    await expect(recoverActivation(root)).rejects.toThrow(ActivationError);
    expect(await exists(opDir)).toBe(true);
  });
});

describe("recoverActivation: malicious or corrupted journal", () => {
  async function activeOperationWithBadJournal(root: string, journalContents: string): Promise<string> {
    const id = "op_bad00000001";
    await writeText(root, ".work/activation/ACTIVE.json", JSON.stringify({ operationId: id }));
    await writeText(root, `.work/activation/operations/${id}/journal.json`, journalContents);
    return id;
  }

  it("blocks on an unparsable journal and prints the journal path, not a guess", async () => {
    const root = await freshRoot();
    await activeOperationWithBadJournal(root, "{not valid json");
    await expect(recoverActivation(root)).rejects.toThrow(/journal/);
  });

  it.each([
    ["absolute relativePath", "/etc/passwd"],
    ["parent traversal", "../escape"],
    [".git path", ".git/config"],
    ["malformed newTreeHash", CURRENT_PATH],
  ])("blocks on a hand-written journal with %s and does not touch the destination", async (_label, badPath) => {
    const root = await freshRoot();
    await writeText(root, CURRENT_PATH, OLD_POINTER_JSON);
    const targets =
      badPath === CURRENT_PATH
        ? [
            {
              id: "current-target",
              kind: "collection-current",
              relativePath: CURRENT_PATH,
              state: "pending",
              destinationExisted: true,
              oldTreeHash: `sha256:${"1".repeat(64)}`,
              newTreeHash: "not-a-valid-hash",
            },
          ]
        : [
            {
              id: "current-target",
              kind: "collection-current",
              relativePath: badPath,
              state: "pending",
              destinationExisted: false,
              oldTreeHash: null,
              newTreeHash: `sha256:${"1".repeat(64)}`,
            },
          ];
    await activeOperationWithBadJournal(
      root,
      JSON.stringify({ schemaVersion: 1, operationId: "op_bad00000001", status: "active", targets }),
    );

    await expect(recoverActivation(root)).rejects.toThrow(ActivationError);
    expect(await readText(root, CURRENT_PATH)).toBe(OLD_POINTER_JSON);
  });

  it("blocks on duplicate target ids within the journal", async () => {
    const root = await freshRoot();
    const target = {
      id: "dup",
      kind: "collection-current",
      relativePath: CURRENT_PATH,
      state: "pending",
      destinationExisted: false,
      oldTreeHash: null,
      newTreeHash: `sha256:${"1".repeat(64)}`,
    };
    await activeOperationWithBadJournal(
      root,
      JSON.stringify({
        schemaVersion: 1,
        operationId: "op_bad00000001",
        status: "active",
        targets: [target, { ...target, relativePath: "other.json" }],
      }),
    );

    await expect(recoverActivation(root)).rejects.toThrow(/重复/);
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
    await activeOperationWithBadJournal(
      root,
      JSON.stringify({ schemaVersion: 1, operationId: "op_bad00000001", status: "active", targets }),
    );

    await expect(recoverActivation(root)).rejects.toThrow(/overlap/);
  });

  it("blocks and preserves evidence when destination bytes match neither old nor new hash", async () => {
    const root = await freshRoot();
    await writeText(root, CURRENT_PATH, OLD_POINTER_JSON);
    const handle = await beginActivation(root, [CURRENT_TARGET]);
    await writeText(handle.candidateRoot, CURRENT_PATH, NEW_POINTER_JSON);
    await sealActivationCandidate(root, handle);
    await expect(
      runActivation(root, handle, {
        onStep(label) {
          if (label === "active_pointer_written") throw new Error("stop after ACTIVE");
        },
      }),
    ).rejects.toThrow("stop after ACTIVE");
    await writeText(root, CURRENT_PATH, '{"marker":"unknown"}');

    await expect(recoverActivation(root)).rejects.toThrow(/hash|唯一判断/);
    expect(await readText(root, CURRENT_PATH)).toBe('{"marker":"unknown"}');
    expect(await exists(join(root, ".work/activation/ACTIVE.json"))).toBe(true);
    expect(await exists(join(root, ".work/activation/operations", handle.operationId))).toBe(true);
  });

  it("rejects an unknown schemaVersion", async () => {
    const root = await freshRoot();
    await activeOperationWithBadJournal(
      root,
      JSON.stringify({ schemaVersion: 5, operationId: "op_bad00000001", status: "active", targets: [] }),
    );
    await expect(recoverActivation(root)).rejects.toThrow(/schemaVersion 不匹配/);
  });
});

describe("recoverActivation: idempotence", () => {
  it("running recovery twice after a clean activation is a no-op the second time", async () => {
    const root = await freshRoot();
    const handle = await writeCandidate(root);
    await sealActivationCandidate(root, handle);
    await runActivation(root, handle);

    expect(await recoverActivation(root)).toEqual({ action: "none" });
    expect(await recoverActivation(root)).toEqual({ action: "none" });
  });
});

describe("assertNoActiveActivation", () => {
  it("does not throw when there is no active operation", async () => {
    const root = await freshRoot();
    await expect(assertNoActiveActivation(root)).resolves.toBeUndefined();
  });

  it("throws a diagnostic error when ACTIVE.json is present", async () => {
    const root = await freshRoot();
    await writeText(root, ".work/activation/ACTIVE.json", JSON.stringify({ operationId: "op_diag00000001" }));
    await expect(assertNoActiveActivation(root)).rejects.toThrow(/activation_in_progress/);
  });
});

describe("readCurrent", () => {
  it("returns null when the Collection has never activated", async () => {
    const root = await freshRoot();
    expect(await readCurrent(root, ROUTE)).toBeNull();
  });

  it("returns the validated pointer after a real activation promotes it", async () => {
    const root = await freshRoot();
    const handle = await writeCandidate(root);
    await sealActivationCandidate(root, handle);
    await runActivation(root, handle);

    const current = await readCurrent(root, ROUTE);
    expect(current).toEqual(JSON.parse(NEW_POINTER_JSON));
  });

  it("throws on an unparsable current.json rather than returning a stale value", async () => {
    const root = await freshRoot();
    await writeText(root, CURRENT_PATH, "{not valid json");
    await expect(readCurrent(root, ROUTE)).rejects.toThrow(ActivationError);
  });

  it("throws on valid JSON that fails the pointer schema, wrapped as ActivationError", async () => {
    const root = await freshRoot();
    await writeText(root, CURRENT_PATH, JSON.stringify({ schemaVersion: 1, routeKey: ROUTE }));
    await expect(readCurrent(root, ROUTE)).rejects.toThrow(ActivationError);
  });
});

describe("real-process crash recovery (SIGKILL at every durable boundary)", () => {
  const holderScript = fileURLToPath(new URL("./transaction-crash-holder.ts", import.meta.url));

  async function startAndWaitForReady(root: string, stopAfterLabel: string) {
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
    return child;
  }

  async function runUntilReadyThenKill(root: string, stopAfterLabel: string): Promise<void> {
    const child = await startAndWaitForReady(root, stopAfterLabel);
    child.kill("SIGKILL");
    await new Promise<void>((resolvePromise) => child.once("close", () => resolvePromise()));
  }

  async function runContendingHolder(root: string): Promise<{ code: number | null; stderr: string }> {
    const child = spawn(process.execPath, ["--import", "tsx", holderScript, root, "never-reached"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
    const code = await new Promise<number | null>((resolvePromise, reject) => {
      child.once("error", reject);
      child.once("close", resolvePromise);
    });
    return { code, stderr };
  }

  const HOLDER_ROUTE_CURRENT_PATH = collectionCurrentRelativePath("route-x");

  async function setupPriorContent(root: string): Promise<void> {
    await writeText(root, HOLDER_ROUTE_CURRENT_PATH, OLD_POINTER_JSON);
    await writeText(root, "dist/data.json", '{"marker":"old"}');
    await writeText(root, ".agents/skills/old-skill/SKILL.md", "old owner\n");
  }

  const ROLLED_BACK_LABELS = [
    "active_pointer_written",
    "target:current-target:backup_intent",
    "target:current-target:backup_rename",
    "target:current-target:backed_up",
    "target:current-target:promote_intent",
    "target:current-target:promote_rename",
    "target:current-target:promoted", // only current-target done; dir-target never started — must still fully roll back
  ];

  it.each(["active_pointer_written", "target:current-target:promoted"])(
    "rejects a real competing activation at '%s' without any loser target mutation",
    async (label) => {
      const root = await freshRoot();
      await setupPriorContent(root);
      const holder = await startAndWaitForReady(root, label);
      const before = {
        current: await readText(root, HOLDER_ROUTE_CURRENT_PATH),
        dist: await readText(root, "dist/data.json"),
        skill: await readText(root, ".agents/skills/old-skill/SKILL.md"),
      };

      const contender = await runContendingHolder(root);
      expect(contender.code).not.toBe(0);
      // Assert the stable semantic error type emitted by the child process, not localized lock text.
      expect(contender.stderr).toContain("BookLockContentionError");
      expect({
        current: await readText(root, HOLDER_ROUTE_CURRENT_PATH),
        dist: await readText(root, "dist/data.json"),
        skill: await readText(root, ".agents/skills/old-skill/SKILL.md"),
      }).toEqual(before);

      holder.kill("SIGKILL");
      await new Promise<void>((resolvePromise) => holder.once("close", () => resolvePromise()));
      expect((await recoverActivation(root)).action).toBe("rolled_back");
      expect(await readText(root, HOLDER_ROUTE_CURRENT_PATH)).toBe(OLD_POINTER_JSON);
      expect(await readText(root, "dist/data.json")).toBe('{"marker":"old"}');
      expect(await readText(root, ".agents/skills/old-skill/SKILL.md")).toBe("old owner\n");
    },
    20_000,
  );

  it.each(ROLLED_BACK_LABELS)(
    "rolls back to the prior content when killed right after '%s'",
    async (label) => {
      const root = await freshRoot();
      await setupPriorContent(root);
      await runUntilReadyThenKill(root, label);

      const result = await recoverActivation(root);
      expect(result.action).toBe("rolled_back");

      expect(await readText(root, HOLDER_ROUTE_CURRENT_PATH)).toBe(OLD_POINTER_JSON);
      expect(await readText(root, "dist/data.json")).toBe('{"marker":"old"}');
      expect(await readText(root, ".agents/skills/old-skill/SKILL.md")).toBe("old owner\n");
      expect(await exists(join(root, ".work/activation/ACTIVE.json"))).toBe(false);

      // idempotent: a second recovery pass is a clean no-op
      expect(await recoverActivation(root)).toEqual({ action: "none" });
    },
    20_000,
  );

  const COMMITTED_RESUMED_LABELS = [
    "committed",
    "cleanup_intent",
    "backup_deleted:current-target",
    "backup_deleted:retired-skill-target",
    "cleanup_complete",
  ];

  it.each(COMMITTED_RESUMED_LABELS)(
    "resumes to completion (never rolls back) when killed right after '%s'",
    async (label) => {
      const root = await freshRoot();
      await setupPriorContent(root);
      await runUntilReadyThenKill(root, label);

      const result = await recoverActivation(root);
      expect(result.action).toBe("committed_resumed");

      expect(await readText(root, HOLDER_ROUTE_CURRENT_PATH)).toBe('{"marker":"new"}');
      expect(await readText(root, "dist/data.json")).toBe('{"marker":"new"}');
      expect(await readText(root, ".agents/skills/old-skill/SKILL.md")).toBeNull();
      expect(await exists(join(root, ".work/activation/ACTIVE.json"))).toBe(false);

      expect(await recoverActivation(root)).toEqual({ action: "none" });
    },
    20_000,
  );

  it(
    "cleans up an orphan left by a kill right after 'active_pointer_cleared' (ACTIVE.json gone, directory not yet removed)",
    async () => {
      const root = await freshRoot();
      await setupPriorContent(root);
      await runUntilReadyThenKill(root, "active_pointer_cleared");

      expect(await exists(join(root, ".work/activation/ACTIVE.json"))).toBe(false);
      const result = await recoverActivation(root);
      expect(result).toEqual({ action: "none" });

      expect(await readText(root, HOLDER_ROUTE_CURRENT_PATH)).toBe('{"marker":"new"}');
      expect(await readText(root, "dist/data.json")).toBe('{"marker":"new"}');
      expect(await readText(root, ".agents/skills/old-skill/SKILL.md")).toBeNull();
    },
    20_000,
  );

  it(
    "requires no recovery at all when killed after 'operation_dir_removed' (fully done already)",
    async () => {
      const root = await freshRoot();
      await setupPriorContent(root);
      await runUntilReadyThenKill(root, "operation_dir_removed");

      expect(await recoverActivation(root)).toEqual({ action: "none" });
      expect(await readText(root, HOLDER_ROUTE_CURRENT_PATH)).toBe('{"marker":"new"}');
      expect(await readText(root, "dist/data.json")).toBe('{"marker":"new"}');
      expect(await readText(root, ".agents/skills/old-skill/SKILL.md")).toBeNull();
    },
    20_000,
  );

  it("activates cleanly to completion when never interrupted", async () => {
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
    expect(await readText(root, HOLDER_ROUTE_CURRENT_PATH)).toBe('{"marker":"new"}');
    expect(await readText(root, "dist/data.json")).toBe('{"marker":"new"}');
    expect(await readText(root, ".agents/skills/old-skill/SKILL.md")).toBeNull();
  });
});

describe("computeTargetContentHash", () => {
  it("returns null for an absent target", async () => {
    const root = await freshRoot();
    expect(await computeTargetContentHash(root, { relativePath: "does/not/exist.json" })).toBeNull();
  });

  it("returns a real hash for a present file target", async () => {
    const root = await freshRoot();
    await writeText(root, CURRENT_PATH, OLD_POINTER_JSON);
    expect(await computeTargetContentHash(root, { relativePath: CURRENT_PATH })).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it("matches sealActivationCandidate's own computed newTreeHash for the same candidate content", async () => {
    const root = await freshRoot();
    const handle = await beginActivation(root, [CURRENT_TARGET]);
    await writeText(handle.candidateRoot, CURRENT_PATH, NEW_POINTER_JSON);
    const preSealHash = await computeTargetContentHash(handle.candidateRoot, CURRENT_TARGET);
    const journal = await sealActivationCandidate(root, handle);
    expect(journal.targets[0]!.newTreeHash).toBe(preSealHash);
  });

  it("changes when the underlying content changes", async () => {
    const root = await freshRoot();
    await writeText(root, CURRENT_PATH, '{"marker":"a"}');
    const before = await computeTargetContentHash(root, { relativePath: CURRENT_PATH });
    await writeText(root, CURRENT_PATH, '{"marker":"b"}');
    const after = await computeTargetContentHash(root, { relativePath: CURRENT_PATH });
    expect(after).not.toBe(before);
  });
});
