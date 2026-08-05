import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  getCurrentAnchorResolverFingerprint,
  runLockBook,
  runValidate,
  runValidateBook,
} from "./cli.js";
import { RESOLVER_FINGERPRINT, ROUTE_KEY, writeFormalWorkspace } from "./formal-workspace.test-support.js";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshRoot(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-curation-cli-"));
  return tempRoot;
}

const fakeResolverFingerprint = async (): Promise<string> => RESOLVER_FINGERPRINT;

describe("runLockBook", () => {
  it("still writes the authoritative lock after the candidate/authoritative split (regression)", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    await rm(join(root, "curation/books/book-a/anchors.lock.json"));

    const result = await runLockBook({
      workspaceRoot: root,
      bookKey: "book-a",
      confirmLabels: [],
      getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
    });

    expect(result.exitCode).toBe(0);
    const onDisk = JSON.parse(await readFile(join(root, "curation/books/book-a/anchors.lock.json"), "utf8"));
    expect(onDisk["core-concept"]?.migration.status).toBe("unchanged");
  });
});

describe("runValidateBook", () => {
  it("passes with --allow-missing-lock before any lock exists", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    await rm(join(root, "curation/books/book-a/anchors.lock.json"));
    const result = await runValidateBook({
      workspaceRoot: root,
      bookKey: "book-a",
      allowMissingLock: true,
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });
    expect(result.exitCode).toBe(0);
  });

  it("fails without --allow-missing-lock when the lock is absent", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    await rm(join(root, "curation/books/book-a/anchors.lock.json"));
    const result = await runValidateBook({
      workspaceRoot: root,
      bookKey: "book-a",
      allowMissingLock: false,
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });
    expect(result.exitCode).toBe(2);
  });

  it("passes and validates the lock when one already exists", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    const result = await runValidateBook({
      workspaceRoot: root,
      bookKey: "book-a",
      allowMissingLock: false,
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });
    expect(result.exitCode).toBe(0);
  });

  it("emits a canonical source manifest sorted by label", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    // --emit-source-manifest 现在要求落在 .work/ 之内（containment 校验 + 自动建父目录）。
    const outPath = join(root, ".work/collections/test-collection/book-a.sources.json");
    const result = await runValidateBook({
      workspaceRoot: root,
      bookKey: "book-a",
      allowMissingLock: false,
      emitSourceManifestPath: outPath,
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });
    expect(result.exitCode).toBe(0);
    const manifest = JSON.parse(await readFile(outPath, "utf8"));
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.bookKey).toBe("book-a");
    expect(manifest.anchorResolverFingerprint).toBe(RESOLVER_FINGERPRINT);
    expect(manifest.bookMapFingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(manifest.bookMapFileSha256).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(manifest.sources).toEqual([
      { label: "core-concept", chapterHint: "第一章", rangeHint: "p001-p001", quoteHint: "核心概念" },
    ]);
    // 只含已预算的 quoteHint 摘录，不含完整解析原文
    expect(JSON.stringify(manifest)).not.toContain("第一段正文");
  });

  it("resolves a relative --emit-source-manifest path against --workspace, not the invoking process's cwd", async () => {
    // 回归测试：文档示例都用 --workspace . 并从仓库根目录发起，cwd 与
    // workspaceRoot 恰好相同，掩盖了 resolve(path) 按 cwd 解析相对路径的问题。
    // 这里测试进程 cwd 是仓库根目录，workspaceRoot 是完全不同的临时目录。
    const root = await freshRoot();
    expect(root).not.toBe(process.cwd());
    await writeFormalWorkspace(root);
    const relativeOutPath = ".work/collections/test-collection/book-a.sources.json";
    const result = await runValidateBook({
      workspaceRoot: root,
      bookKey: "book-a",
      allowMissingLock: false,
      emitSourceManifestPath: relativeOutPath,
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });
    expect(result.exitCode).toBe(0);
    const manifest = JSON.parse(await readFile(join(root, relativeOutPath), "utf8"));
    expect(manifest.bookKey).toBe("book-a");
  });

  it("rejects an --emit-source-manifest path that escapes .work/", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    await expect(
      runValidateBook({
        workspaceRoot: root,
        bookKey: "book-a",
        allowMissingLock: false,
        emitSourceManifestPath: join(root, "book-a.sources.json"), // 不在 .work/ 之内
        getAnchorResolverFingerprint: fakeResolverFingerprint,
      }),
    ).rejects.toThrow(/\.work/);
  });

  it("rejects an invalid bookKey before touching the filesystem", async () => {
    const root = await freshRoot();
    await expect(
      runValidateBook({
        workspaceRoot: root,
        bookKey: "../escape",
        allowMissingLock: true,
        getAnchorResolverFingerprint: fakeResolverFingerprint,
      }),
    ).rejects.toThrow();
  });
});

describe("runValidate", () => {
  it("exits 0 for a fully resolved two-book collection", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    const result = await runValidate({
      workspaceRoot: root,
      routeKey: ROUTE_KEY,
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });
    expect(result.exitCode).toBe(0);
    expect(result.messages.some((m) => m.startsWith("curationFingerprint:"))).toBe(true);
    expect(result.messages.some((m) => m.startsWith("gate1SemanticFingerprint:"))).toBe(true);
  });

  it("exits 1 when isolated sources remain", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root, { bookALockOverrides: { status: "changed" } });
    const result = await runValidate({
      workspaceRoot: root,
      routeKey: ROUTE_KEY,
      getAnchorResolverFingerprint: fakeResolverFingerprint,
    });
    expect(result.exitCode).toBe(1);
  });
});

describe("getCurrentAnchorResolverFingerprint (real subprocess)", () => {
  it(
    "obtains a canonical fingerprint from the actual Python resolver command",
    async () => {
      const fingerprint = await getCurrentAnchorResolverFingerprint(process.cwd());
      expect(fingerprint).toMatch(/^resolver_[0-9a-f]{12}$/);
    },
    30_000,
  );
});
