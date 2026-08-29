import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import { buildAnchors, writeFormalWorkspace } from "../curation/formal-workspace.test-support.js";
import {
  PrepareAnchorLocksError,
  assertAuthorityLockUnchangedSince,
  computeAuthorityLockHash,
  prepareAnchorLocks,
  prepareBookLock,
  readAuthorityLockHash,
  type PrepareAnchorLocksOptions,
} from "./prepare-anchor-locks.js";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshRoot(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-prepare-anchor-locks-"));
  await writeFormalWorkspace(tempRoot);
  return tempRoot;
}

const authorityLockPath = (root: string, bookKey: string) =>
  join(root, "curation/books", bookKey, "anchors.lock.json");

function baseOptions(root: string, candidateRoot: string): PrepareAnchorLocksOptions {
  return {
    workspaceRoot: root,
    candidateCompiledRoot: join(candidateRoot, "compiled"),
    candidateCurationRoot: join(candidateRoot, "curation"),
    predecessorAuthorityRoot: join(root, "curation"),
    getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
  };
}

describe("prepareBookLock — reuse_unchanged", () => {
  it("copies the authoritative lock byte-for-byte to the candidate root without touching candidateCompiledRoot at all", async () => {
    const root = await freshRoot();
    const candidateRoot = join(root, ".work/collections/run_x");
    // candidateCompiledRoot 指向一个根本不存在的目录：reuse_unchanged 绝不应该尝试读它。
    const options = baseOptions(root, candidateRoot);

    const prepared = await prepareBookLock(options, { bookKey: "book-a", plan: "reuse_unchanged" });

    const authoritativeBytes = await readFile(authorityLockPath(root, "book-a"), "utf8");
    const candidateBytes = await readFile(
      join(options.candidateCurationRoot, "books/book-a/anchors.lock.json"),
      "utf8",
    );
    expect(candidateBytes).toBe(authoritativeBytes);
    expect(prepared.plan).toBe("reuse_unchanged");
    expect(prepared.isolatedLabels).toEqual([]);
    expect(prepared.requiresAgentReview).toBe(false);
  });

  it("throws when there is no authoritative lock to reuse", async () => {
    const root = await freshRoot();
    await rm(authorityLockPath(root, "book-a"));
    const options = baseOptions(root, join(root, ".work/collections/run_x"));

    await expect(prepareBookLock(options, { bookKey: "book-a", plan: "reuse_unchanged" })).rejects.toThrow(
      PrepareAnchorLocksError,
    );
  });
});

describe("prepareBookLock — migrate", () => {
  it("reads the candidate Book Package (not the authoritative one) and never writes authority", async () => {
    const root = await freshRoot();
    const candidateRoot = join(root, ".work/collections/run_x");
    // 候选 compiled root 是权威 compiled/books/book-a 的独立拷贝：证明 worker 读的是这一份。
    await cp(join(root, "compiled/books/book-a"), join(candidateRoot, "compiled/books/book-a"), { recursive: true });
    const authoritativeBefore = await readFile(authorityLockPath(root, "book-a"), "utf8");
    const options = baseOptions(root, candidateRoot);

    const prepared = await prepareBookLock(options, { bookKey: "book-a", plan: "migrate" });

    expect(prepared.lock["core-concept"]?.migration.status).toBe("unchanged");
    const candidateBytes = await readFile(
      join(options.candidateCurationRoot, "books/book-a/anchors.lock.json"),
      "utf8",
    );
    expect(JSON.parse(candidateBytes)).toEqual(prepared.lock);
    expect(await readFile(authorityLockPath(root, "book-a"), "utf8")).toBe(authoritativeBefore);
  });

  it("marks requiresAgentReview when the candidate content produces an isolated migration status", async () => {
    const root = await freshRoot();
    const candidateRoot = join(root, ".work/collections/run_x");
    await cp(join(root, "compiled/books/book-a"), join(candidateRoot, "compiled/books/book-a"), { recursive: true });

    // 候选正文整体替换为无关内容，但保留 quoteHint「核心概念」这个词，触发 missing 隔离态
    // （手法与 curation/lock-book.test.ts「preserves the previous confirmed anchors...」一致）。
    const unrelatedAnchors = buildAnchors([
      { documentRef: "text/ch01.xhtml", chapterKey: "ch01", text: "完全不同的正文，但仍然提到核心概念这个词。" },
      { documentRef: "text/ch01.xhtml", chapterKey: "ch01", text: "完全无关的第二段正文。" },
    ]);
    await writeFile(
      join(candidateRoot, "compiled/books/book-a/anchors.json"),
      `${JSON.stringify({
        bookKey: "book-a",
        anchors: unrelatedAnchors.map((a) => ({
          anchorId: a.anchorId,
          documentRef: a.documentRef,
          sourcePosition: { kind: "epub", href: a.documentRef, fragment: null },
          textHash: a.textHash,
          occurrenceIndexAmongSameHash: a.occurrenceIndexAmongSameHash,
          previousHash: a.previousHash,
          nextHash: a.nextHash,
          chapterKey: a.chapterKey,
          paragraphOrder: a.paragraphOrder,
        })),
      })}\n`,
      "utf8",
    );
    await writeFile(
      join(candidateRoot, "compiled/books/book-a/chapters.json"),
      JSON.stringify({
        bookKey: "book-a",
        chapters: [{ chapterKey: "ch01", title: "第一章", order: 1, anchorIds: unrelatedAnchors.map((a) => a.anchorId) }],
      }),
      "utf8",
    );
    await writeFile(
      join(candidateRoot, "compiled/books/book-a/paragraphs.jsonl"),
      unrelatedAnchors
        .map((a) => JSON.stringify({ anchorId: a.anchorId, chapterKey: a.chapterKey, order: a.paragraphOrder, text: a.text }))
        .join("\n"),
      "utf8",
    );

    const options = baseOptions(root, candidateRoot);
    const prepared = await prepareBookLock(options, { bookKey: "book-a", plan: "migrate" });

    expect(prepared.lock["core-concept"]?.migration.status).toBe("missing");
    expect(prepared.isolatedLabels).toEqual(["core-concept"]);
    expect(prepared.requiresAgentReview).toBe(true);
    // 隔离状态绝不自动提升 confirmed：旧的确认内容必须原样保留。
    expect(prepared.lock["core-concept"]?.confirmed).toEqual(
      JSON.parse(await readFile(authorityLockPath(root, "book-a"), "utf8"))["core-concept"].confirmed,
    );
  });

  it("regression: never writes the authoritative lock on worker failure either", async () => {
    const root = await freshRoot();
    const candidateRoot = join(root, ".work/collections/run_x");
    await cp(join(root, "compiled/books/book-a"), join(candidateRoot, "compiled/books/book-a"), { recursive: true });
    // compiled Book Package 缺失一份核心文件：worker 必须失败。
    await rm(join(candidateRoot, "compiled/books/book-a/paragraphs.jsonl"));
    const authoritativeBefore = await readFile(authorityLockPath(root, "book-a"), "utf8");
    const options = baseOptions(root, candidateRoot);

    await expect(prepareBookLock(options, { bookKey: "book-a", plan: "migrate" })).rejects.toThrow();
    expect(await readFile(authorityLockPath(root, "book-a"), "utf8")).toBe(authoritativeBefore);
  });
});

describe("prepareBookLock — create", () => {
  it("creates a first-version lock when no authoritative lock exists yet", async () => {
    const root = await freshRoot();
    await rm(authorityLockPath(root, "book-a"));
    const candidateRoot = join(root, ".work/collections/run_x");
    await cp(join(root, "compiled/books/book-a"), join(candidateRoot, "compiled/books/book-a"), { recursive: true });
    await cp(join(root, "curation/books/book-a"), join(candidateRoot, "curation/books/book-a"), { recursive: true });
    await rm(join(candidateRoot, "curation/books/book-a/anchors.lock.json"), { force: true });
    const options = baseOptions(root, candidateRoot);

    const prepared = await prepareBookLock(options, { bookKey: "book-a", plan: "create" });

    expect(prepared.plan).toBe("create");
    expect(prepared.authorityLockHashAtPrepareTime).toBeNull();
    expect(prepared.lock["core-concept"]?.migration.status).toBe("unchanged");
    await expect(readFile(join(root, "curation/books/book-a/book-map.yaml"), "utf8")).resolves.toBeTruthy();
    await expect(readFile(authorityLockPath(root, "book-a"), "utf8")).rejects.toThrow();
  });

  it("creates from a candidate-only Book Map without creating an authority orphan", async () => {
    const root = await freshRoot();
    const candidateRoot = join(root, ".work/collections/run_x");
    await cp(join(root, "compiled/books/book-a"), join(candidateRoot, "compiled/books/book-a"), { recursive: true });
    await cp(join(root, "curation/books/book-a"), join(candidateRoot, "curation/books/book-a"), { recursive: true });
    await rm(join(candidateRoot, "curation/books/book-a/anchors.lock.json"));
    await rm(join(root, "curation/books/book-a"), { recursive: true });

    const prepared = await prepareBookLock(baseOptions(root, candidateRoot), { bookKey: "book-a", plan: "create" });

    expect(prepared.lock["core-concept"]?.migration.status).toBe("unchanged");
    await expect(readFile(join(root, "curation/books/book-a/book-map.yaml"), "utf8")).rejects.toThrow();
    await expect(readFile(authorityLockPath(root, "book-a"), "utf8")).rejects.toThrow();
  });
});

describe("prepareAnchorLocks (plural)", () => {
  it("stages multiple books independently in one call", async () => {
    const root = await freshRoot();
    const candidateRoot = join(root, ".work/collections/run_x");
    await cp(join(root, "compiled/books/book-b"), join(candidateRoot, "compiled/books/book-b"), { recursive: true });
    const options = baseOptions(root, candidateRoot);

    const prepared = await prepareAnchorLocks(options, [
      { bookKey: "book-a", plan: "reuse_unchanged" },
      { bookKey: "book-b", plan: "migrate" },
    ]);

    expect(prepared.map((entry) => entry.bookKey).sort()).toEqual(["book-a", "book-b"]);
    expect(
      await readFile(join(options.candidateCurationRoot, "books/book-a/anchors.lock.json"), "utf8"),
    ).toBeTruthy();
    expect(
      await readFile(join(options.candidateCurationRoot, "books/book-b/anchors.lock.json"), "utf8"),
    ).toBeTruthy();
  });
});

describe("authority lock hashing and resume drift detection", () => {
  it("computeAuthorityLockHash returns null for absent, a stable hash for present", async () => {
    const root = await freshRoot();
    const options = baseOptions(root, join(root, ".work/hash"));
    const hash = await readAuthorityLockHash(options, "book-a");
    expect(hash).not.toBeNull();
    expect(hash).toBe(await readAuthorityLockHash(options, "book-a"));

    await rm(authorityLockPath(root, "book-a"));
    expect(await readAuthorityLockHash(options, "book-a")).toBeNull();
    expect(computeAuthorityLockHash(null)).toBeNull();
  });

  it("assertAuthorityLockUnchangedSince passes when the authoritative lock still matches", async () => {
    const root = await freshRoot();
    const options = baseOptions(root, join(root, ".work/hash"));
    const hash = await readAuthorityLockHash(options, "book-a");
    await expect(assertAuthorityLockUnchangedSince(options, "book-a", hash)).resolves.not.toThrow();
  });

  it("assertAuthorityLockUnchangedSince throws once the authoritative lock has drifted since prepare time", async () => {
    const root = await freshRoot();
    const options = baseOptions(root, join(root, ".work/hash"));
    const hashAtPrepareTime = await readAuthorityLockHash(options, "book-a");

    // 权威 lock 在恢复前被别的进程改写（这里直接模拟，不经过完整 lockBook 流程）。
    await writeFile(
      authorityLockPath(root, "book-a"),
      JSON.stringify({ "core-concept": JSON.parse(await readFile(authorityLockPath(root, "book-a"), "utf8"))["core-concept"] }),
      "utf8",
    );

    await expect(
      assertAuthorityLockUnchangedSince(options, "book-a", hashAtPrepareTime),
    ).resolves.not.toThrow(); // 字节级改写但内容相同（重新排序/加空白）不改变 canonical hash

    await rm(authorityLockPath(root, "book-a"));
    await expect(assertAuthorityLockUnchangedSince(options, "book-a", hashAtPrepareTime)).rejects.toThrow(
      PrepareAnchorLocksError,
    );
  });
});
