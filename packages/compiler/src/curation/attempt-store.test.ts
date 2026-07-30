import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AttemptStoreError, attemptsRootFor, commitSemanticAttempt, nextAttemptNumber } from "./attempt-store.js";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshRoot(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-attempt-store-"));
  return tempRoot;
}

const COLLECTION_ID = "019d02d4-8a10-7a68-bc37-12825b7b3caa";

function baseOptions(root: string, overrides: Partial<Parameters<typeof commitSemanticAttempt>[0]> = {}) {
  return {
    workspaceRoot: root,
    collectionId: COLLECTION_ID,
    attempt: 1,
    reason: "调整跨书关系切片后仍未达到增量价值门槛",
    strategyChange: "下一轮改用 knowledge_to_action 类型重新评估 c2，并补充第二个高价值关系",
    assessmentYamlBytes: "schemaVersion: 1\nattempt: 1\n",
    reportJsonBytes: '{"passed":false}',
    curationFingerprint: `sha256:${"a".repeat(64)}`,
    gateEvaluatorFingerprint: `sha256:${"b".repeat(64)}`,
    ...overrides,
  };
}

describe("commitSemanticAttempt", () => {
  it("creates attempt-01 on the first explicit semantic commitment", async () => {
    const root = await freshRoot();
    const commit = await commitSemanticAttempt(baseOptions(root));
    expect(commit.attempt).toBe(1);

    const attemptDir = join(attemptsRootFor(root, COLLECTION_ID), "attempt-01");
    for (const file of ["assessment.yaml", "report.json", "commit.json"]) {
      expect(await readFile(join(attemptDir, file), "utf8")).toBeTruthy();
    }
    const onDiskCommit = JSON.parse(await readFile(join(attemptDir, "commit.json"), "utf8"));
    expect(onDiskCommit).toEqual(commit);
  });

  it("requires assessment.attempt to equal the next available number", async () => {
    const root = await freshRoot();
    await expect(commitSemanticAttempt(baseOptions(root, { attempt: 2 }))).rejects.toThrow(AttemptStoreError);
  });

  it("creates attempt-02 and attempt-03 as later commitments use the next available number", async () => {
    const root = await freshRoot();
    await commitSemanticAttempt(baseOptions(root, { attempt: 1 }));
    await commitSemanticAttempt(
      baseOptions(root, { attempt: 2, assessmentYamlBytes: "schemaVersion: 1\nattempt: 2\n" }),
    );
    const commit3 = await commitSemanticAttempt(
      baseOptions(root, { attempt: 3, assessmentYamlBytes: "schemaVersion: 1\nattempt: 3\n" }),
    );
    expect(commit3.attempt).toBe(3);
    const dirs = await readdir(attemptsRootFor(root, COLLECTION_ID));
    expect(dirs.sort()).toEqual(["attempt-01", "attempt-02", "attempt-03"]);
  });

  it("rejects a fourth explicit semantic commitment", async () => {
    const root = await freshRoot();
    await commitSemanticAttempt(baseOptions(root, { attempt: 1 }));
    await commitSemanticAttempt(
      baseOptions(root, { attempt: 2, assessmentYamlBytes: "schemaVersion: 1\nattempt: 2\n" }),
    );
    await commitSemanticAttempt(
      baseOptions(root, { attempt: 3, assessmentYamlBytes: "schemaVersion: 1\nattempt: 3\n" }),
    );
    await expect(
      commitSemanticAttempt(baseOptions(root, { attempt: 4, assessmentYamlBytes: "schemaVersion: 1\nattempt: 4\n" })),
    ).rejects.toThrow(AttemptStoreError);
    const dirs = await readdir(attemptsRootFor(root, COLLECTION_ID));
    expect(dirs.sort()).toEqual(["attempt-01", "attempt-02", "attempt-03"]);
  });

  it("is idempotent when retrying an identical commitment", async () => {
    const root = await freshRoot();
    const first = await commitSemanticAttempt(baseOptions(root));
    const second = await commitSemanticAttempt(baseOptions(root));
    expect(second).toEqual(first);
    const dirs = await readdir(attemptsRootFor(root, COLLECTION_ID));
    expect(dirs).toEqual(["attempt-01"]);
  });

  it("rejects overwriting an existing attempt directory with different content", async () => {
    const root = await freshRoot();
    await commitSemanticAttempt(baseOptions(root));
    await expect(
      commitSemanticAttempt(baseOptions(root, { reason: "一个完全不同的理由" })),
    ).rejects.toThrow(AttemptStoreError);
    // 现有目录必须保持字节不变
    const onDisk = JSON.parse(
      await readFile(join(attemptsRootFor(root, COLLECTION_ID), "attempt-01", "commit.json"), "utf8"),
    );
    expect(onDisk.reason).toBe("调整跨书关系切片后仍未达到增量价值门槛");
  });

  it("leaves no partial attempt directory visible when a fault is injected before rename", async () => {
    const root = await freshRoot();
    await expect(
      commitSemanticAttempt(
        baseOptions(root, {
          _testOnlyBeforeRename: async () => {
            throw new Error("模拟进程在 rename 之前崩溃");
          },
        }),
      ),
    ).rejects.toThrow("模拟进程在 rename 之前崩溃");

    const attemptsRoot = attemptsRootFor(root, COLLECTION_ID);
    const dirs = await readdir(attemptsRoot).catch(() => []);
    // 不能有任何 attempt-01（不完整或完整）留下；临时目录（以 . 开头）也不能残留可见的已提交状态。
    expect(dirs.filter((name) => !name.startsWith("."))).toEqual([]);
    expect(await nextAttemptNumber(root, COLLECTION_ID)).toBe(1);
  });

  it("rejects an out-of-range attempt number", async () => {
    const root = await freshRoot();
    await expect(commitSemanticAttempt(baseOptions(root, { attempt: 0 }))).rejects.toThrow(AttemptStoreError);
    await expect(commitSemanticAttempt(baseOptions(root, { attempt: 5 }))).rejects.toThrow(AttemptStoreError);
  });

  it("rejects an empty strategyChange", async () => {
    const root = await freshRoot();
    await expect(commitSemanticAttempt(baseOptions(root, { strategyChange: "   " }))).rejects.toThrow(
      AttemptStoreError,
    );
  });

  it("records strategyChange in commit.json", async () => {
    const root = await freshRoot();
    const commit = await commitSemanticAttempt(baseOptions(root));
    expect(commit.strategyChange).toBe(
      "下一轮改用 knowledge_to_action 类型重新评估 c2，并补充第二个高价值关系",
    );
    const onDisk = JSON.parse(
      await readFile(join(attemptsRootFor(root, COLLECTION_ID), "attempt-01", "commit.json"), "utf8"),
    );
    expect(onDisk.strategyChange).toBe(commit.strategyChange);
  });

  it("treats a different strategyChange as different content when retrying the same attempt number", async () => {
    const root = await freshRoot();
    await commitSemanticAttempt(baseOptions(root));
    await expect(
      commitSemanticAttempt(baseOptions(root, { strategyChange: "改成一个完全不同的下一步计划" })),
    ).rejects.toThrow(AttemptStoreError);
  });
});

describe("nextAttemptNumber", () => {
  it("is 1 when no attempts exist yet", async () => {
    const root = await freshRoot();
    expect(await nextAttemptNumber(root, COLLECTION_ID)).toBe(1);
  });

  it("advances after each committed attempt", async () => {
    const root = await freshRoot();
    await commitSemanticAttempt(baseOptions(root, { attempt: 1 }));
    expect(await nextAttemptNumber(root, COLLECTION_ID)).toBe(2);
  });
});
