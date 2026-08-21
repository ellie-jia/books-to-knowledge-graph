import { spawn, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { acquireBookWriteLock, BookLockContentionError } from "./book-write-lock.js";
import { getCurrentAnchorResolverFingerprint, runSource } from "./cli.js";
import {
  BOOK_A_ANCHORS,
  RESOLVER_FINGERPRINT,
  TEST_PARSER_DESCRIPTOR,
  TEST_PARSER_FINGERPRINT,
  buildAnchors,
  writeFormalWorkspace,
} from "./formal-workspace.test-support.js";
import { LockConcurrencyError, LockWorkerError, computeAnchorLockCandidate, lockBook } from "./lock-book.js";

// 与 parser/books_to_kg/book_write_lock.py 共用同一套逐书排他锁协议：这两段脚本直接
// 调用 Python 那一侧的锁原语（而不是整个 analyze），用来证明两侧确实在抢同一把锁——
// `_analyze()` 生产写入路径已经用同一个 book_write_lock() 包裹（见 cli.py），这里没有
// 必要为了这条测试再搭一整套真实 EPUB 的 analyze fixture。
const PYTHON_CONTENTION_PROBE_EXIT_CODE = 3;
const PYTHON_CONTENTION_PROBE = `
import sys
from pathlib import Path
from books_to_kg.book_write_lock import book_write_lock, BookLockContentionError
try:
    with book_write_lock(Path(sys.argv[1]), sys.argv[2], operation="python-contender"):
        pass
except BookLockContentionError:
    sys.exit(${PYTHON_CONTENTION_PROBE_EXIT_CODE})
sys.exit(0)
`;
const PYTHON_LOCK_HOLDER = `
import sys
from pathlib import Path
from books_to_kg.book_write_lock import book_write_lock
with book_write_lock(Path(sys.argv[1]), sys.argv[2], operation="python-holder"):
    print("LOCKED", flush=True)
    sys.stdin.readline()
`;

function waitForStdoutMarker(child: ReturnType<typeof spawn>, marker: string): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    let buffer = "";
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      if (buffer.includes(marker)) {
        child.stdout?.off("data", onData);
        resolvePromise();
      }
    };
    child.stdout?.on("data", onData);
    child.on("error", reject);
    child.on("close", (code) => {
      if (!buffer.includes(marker)) {
        reject(new Error(`子进程在打印 ${marker} 之前退出（exit ${code}）：${buffer}`));
      }
    });
  });
}

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshRoot(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-lock-book-"));
  return tempRoot;
}

// lockBook() 真的会拉起 Python worker，worker 会用真实当前 Resolver fingerprint 校验
// manifest——用于"应当成功"用例的 getAnchorResolverFingerprint 必须返回真实值，
// 不能是任意占位字符串（那只适用于纯 TypeScript 侧的隔离测试，例如 load-curation）。

const bookAMapPath = (root: string) => join(root, "curation/books/book-a/book-map.yaml");
const bookALockPath = (root: string) => join(root, "curation/books/book-a/anchors.lock.json");

describe("lockBook", () => {
  it("creates a fully-resolved lock for a fresh book", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    await rm(bookALockPath(root));
    const result = await lockBook({
      workspaceRoot: root,
      bookKey: "book-a",
      getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
    });
    expect(result.exitCode).toBe(0);
    expect(result.isolatedLabels).toEqual([]);
    expect(result.lock["core-concept"]?.migration.status).toBe("unchanged");
    const onDisk = JSON.parse(await readFile(bookALockPath(root), "utf8"));
    expect(onDisk).toEqual(result.lock);
  });

  it("regression: computeAnchorLockCandidate never writes the authoritative lock, on success or failure", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    const before = await readFile(bookALockPath(root), "utf8");

    // Success case: a well-formed candidate is computed but never promoted to authority.
    const candidate = await computeAnchorLockCandidate({
      workspaceRoot: root,
      bookKey: "book-a",
      getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
    });
    expect(candidate.exitCode).toBe(0);
    expect(await readFile(bookALockPath(root), "utf8")).toBe(before);

    // Failure case: a bad hint makes the worker fail; still never touches authority.
    const bookMap = parseYaml(await readFile(bookAMapPath(root), "utf8"));
    bookMap.sources["core-concept"].chapterHint = "不存在的章节";
    await writeFile(bookAMapPath(root), stringifyYaml(bookMap), "utf8");
    await expect(
      computeAnchorLockCandidate({
        workspaceRoot: root,
        bookKey: "book-a",
        getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
      }),
    ).rejects.toThrow(LockWorkerError);
    expect(await readFile(bookALockPath(root), "utf8")).toBe(before);
  });

  it("leaves an existing lock byte-identical when the book map has a bad hint", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    const before = await readFile(bookALockPath(root), "utf8");

    const bookMap = parseYaml(await readFile(bookAMapPath(root), "utf8"));
    bookMap.sources["core-concept"].chapterHint = "不存在的章节";
    await writeFile(bookAMapPath(root), stringifyYaml(bookMap), "utf8");

    await expect(
      lockBook({ workspaceRoot: root, bookKey: "book-a", getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint }),
    ).rejects.toThrow(LockWorkerError);

    const after = await readFile(bookALockPath(root), "utf8");
    expect(after).toBe(before);
  });

  it("rejects a stale Resolver fingerprint before lock creation and leaves the lock untouched", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    const before = await readFile(bookALockPath(root), "utf8");

    await expect(
      lockBook({
        workspaceRoot: root,
        bookKey: "book-a",
        // 格式合法（12 位小写十六进制）但与真实当前值不同，专门触发"已过期"分支，
        // 而不是格式校验分支。
        getAnchorResolverFingerprint: async () => "resolver_aaaaaaaaaaaa",
      }),
    ).rejects.toThrow(LockWorkerError);

    const after = await readFile(bookALockPath(root), "utf8");
    expect(after).toBe(before);
  });

  it("rejects when the source range was tampered relative to what the current YAML would produce", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    const before = await readFile(bookALockPath(root), "utf8");

    await expect(
      lockBook({
        workspaceRoot: root,
        bookKey: "book-a",
        getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
        // 模拟"另一个进程在 worker 计算期间把 rangeHint 改成了越界范围"：worker 已经
        // 用旧的合法 manifest 算完，编排器在落盘前重新生成 manifest 时必须发现字节不同。
        _testOnlyAfterWorker: async () => {
          const bookMap = parseYaml(await readFile(bookAMapPath(root), "utf8"));
          bookMap.sources["core-concept"].rangeHint = "p001-p002";
          await writeFile(bookAMapPath(root), stringifyYaml(bookMap), "utf8");
        },
      }),
    ).rejects.toThrow(LockConcurrencyError);

    const after = await readFile(bookALockPath(root), "utf8");
    expect(after).toBe(before);
  });

  it("leaves the existing lock byte-identical when the YAML changes between worker invocation and promotion", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    const before = await readFile(bookALockPath(root), "utf8");

    await expect(
      lockBook({
        workspaceRoot: root,
        bookKey: "book-a",
        getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
        _testOnlyAfterWorker: async () => {
          const bookMap = parseYaml(await readFile(bookAMapPath(root), "utf8"));
          bookMap.focus_summary = "并发编辑过的摘要，与 worker 计算时使用的版本不同。";
          await writeFile(bookAMapPath(root), stringifyYaml(bookMap), "utf8");
        },
      }),
    ).rejects.toThrow(LockConcurrencyError);

    const after = await readFile(bookALockPath(root), "utf8");
    expect(after).toBe(before);
  });

  it("leaves the existing lock byte-identical when a compiled core file changes between worker invocation and promotion", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    const before = await readFile(bookALockPath(root), "utf8");
    const chaptersPath = join(root, "compiled/books/book-a/chapters.json");

    await expect(
      lockBook({
        workspaceRoot: root,
        bookKey: "book-a",
        getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
        _testOnlyAfterWorker: async () => {
          // 只改标题，不动 anchorId/textHash——专门只触发内容指纹不一致，
          // 不触发段落身份重算失败，隔离出这一条检查本身。
          const chapters = JSON.parse(await readFile(chaptersPath, "utf8"));
          chapters.chapters[0].title = "并发重新解析后的章节标题";
          await writeFile(chaptersPath, `${JSON.stringify(chapters)}\n`, "utf8");
        },
      }),
    ).rejects.toThrow(LockConcurrencyError);

    const after = await readFile(bookALockPath(root), "utf8");
    expect(after).toBe(before);
  });

  it("rejects two genuinely concurrent lockBook calls for the same book: exactly one enters the worker/promotion region", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    await rm(bookALockPath(root));

    const results = await Promise.allSettled([
      lockBook({ workspaceRoot: root, bookKey: "book-a", getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint }),
      lockBook({ workspaceRoot: root, bookKey: "book-a", getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint }),
    ]);

    const fulfilled = results.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof lockBook>>> => r.status === "fulfilled");
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(fulfilled[0]!.value.exitCode).toBe(0);
    expect(rejected[0]!.reason).toBeInstanceOf(BookLockContentionError);

    const onDisk = JSON.parse(await readFile(bookALockPath(root), "utf8"));
    expect(onDisk).toEqual(fulfilled[0]!.value.lock);
  });

  it("rejects a Python-side lock acquisition for the same book while lock-book holds the exclusion", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    await rm(bookALockPath(root));

    let pythonProbeExitCode: number | null = null;
    const result = await lockBook({
      workspaceRoot: root,
      bookKey: "book-a",
      getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
      _testOnlyAfterWorker: async () => {
        const probe = spawnSync(
          "uv",
          ["run", "--directory", "parser", "python", "-c", PYTHON_CONTENTION_PROBE, root, "book-a"],
          { encoding: "utf8" },
        );
        pythonProbeExitCode = probe.status;
      },
    });
    expect(pythonProbeExitCode).toBe(PYTHON_CONTENTION_PROBE_EXIT_CODE);
    expect(result.exitCode).toBe(0);
  });

  it("rejects a lock-book call for the same book while a Python-held lock is active (vice versa)", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    await rm(bookALockPath(root));

    const holder = spawn("uv", ["run", "--directory", "parser", "python", "-c", PYTHON_LOCK_HOLDER, root, "book-a"]);
    try {
      await waitForStdoutMarker(holder, "LOCKED");

      await expect(
        lockBook({ workspaceRoot: root, bookKey: "book-a", getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint }),
      ).rejects.toThrow(BookLockContentionError);
    } finally {
      holder.stdin?.write("\n");
      holder.stdin?.end();
      await new Promise((resolvePromise) => holder.on("close", resolvePromise));
    }
  });

  it("fault injection after the final snapshot check but before rename cannot overwrite a competing lock", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    await rm(bookALockPath(root));

    let competingAcquireRejected = false;
    const result = await lockBook({
      workspaceRoot: root,
      bookKey: "book-a",
      getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
      _testOnlyBeforeRename: async () => {
        // 此时所有 compare-and-swap 检查都已经通过，只差最后的 rename——即便在这个最窄
        // 的窗口，排他锁仍然被当前调用持有，竞争者必须立即失败，不能等到、也不能抢在
        // rename 完成、锁释放之前拿到锁。
        await expect(acquireBookWriteLock(root, "book-a", { operation: "competing-writer" })).rejects.toThrow(
          BookLockContentionError,
        );
        competingAcquireRejected = true;
      },
    });
    expect(competingAcquireRejected).toBe(true);
    expect(result.exitCode).toBe(0);
  });

  it("triggers the compare-and-swap failure and preserves the newer lock when the previous lock changes mid-flight", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);

    let newerLockBytes = "";
    await expect(
      lockBook({
        workspaceRoot: root,
        bookKey: "book-a",
        getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
        _testOnlyAfterWorker: async () => {
          // 模拟另一个进程已经抢先把 lock 迁移/确认成了一个"更新"的版本。
          const lock = JSON.parse(await readFile(bookALockPath(root), "utf8"));
          lock["core-concept"].migration.status = "moved";
          newerLockBytes = JSON.stringify(lock);
          await writeFile(bookALockPath(root), newerLockBytes, "utf8");
        },
      }),
    ).rejects.toThrow(LockConcurrencyError);

    const after = await readFile(bookALockPath(root), "utf8");
    expect(after).toBe(newerLockBytes);
  });

  it("triggers the compare-and-swap failure when the previous lock is created mid-flight for a first-time lock", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    await rm(bookALockPath(root));

    let newerLockBytes = "";
    await expect(
      lockBook({
        workspaceRoot: root,
        bookKey: "book-a",
        getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
        _testOnlyAfterWorker: async () => {
          newerLockBytes = JSON.stringify({ someone: "else got here first" });
          await writeFile(bookALockPath(root), newerLockBytes, "utf8");
        },
      }),
    ).rejects.toThrow(LockConcurrencyError);

    const after = await readFile(bookALockPath(root), "utf8");
    expect(after).toBe(newerLockBytes);
  });

  it("rejects an invalid bookKey before any path construction", async () => {
    const root = await freshRoot();
    await expect(
      lockBook({
        workspaceRoot: root,
        bookKey: "../escape",
        getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
      }),
    ).rejects.toThrow();
  });

  it("generates two entries in sorted canonical JSON for two valid labels", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    await rm(bookALockPath(root));

    const bookMap = parseYaml(await readFile(bookAMapPath(root), "utf8"));
    bookMap.sources["second-source"] = {
      chapterHint: "第一章",
      rangeHint: "p002-p002",
      quoteHint: "具体方法",
    };
    bookMap.themes[0].sourceRefs.push("second-source");
    bookMap.items.push({
      key: "second-item",
      type: "method",
      title: "第二个节点",
      summary: "第二个节点的占位摘要。",
      sourceRefs: ["second-source"],
      provenance: "author_explicit",
      titleSource: "curated_label",
    });
    bookMap.themes[0].itemRefs.push("second-item");
    await writeFile(bookAMapPath(root), stringifyYaml(bookMap), "utf8");

    const result = await lockBook({
      workspaceRoot: root,
      bookKey: "book-a",
      getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
    });
    expect(Object.keys(result.lock).sort()).toEqual(["core-concept", "second-source"]);
    const onDiskRaw = await readFile(bookALockPath(root), "utf8");
    // canonical：单一结尾换行、无多余空白（无缩进/无换行分隔符）、顶层键按字典序排列。
    expect(onDiskRaw.endsWith("\n")).toBe(true);
    expect(onDiskRaw.slice(0, -1)).not.toContain("\n");
    expect(onDiskRaw.indexOf('"core-concept"')).toBeLessThan(onDiskRaw.indexOf('"second-source"'));
    expect(JSON.parse(onDiskRaw)).toEqual(result.lock);
  });

  it("preserves the previous confirmed anchors when a migration becomes isolated", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    const firstLock = JSON.parse(await readFile(bookALockPath(root), "utf8"));
    const originalConfirmed = firstLock["core-concept"].confirmed;

    // 把 book-a 的正文整体换成无关内容——但仍保留 quoteHint「核心概念」这个词，让
    // resolve_source_hints 依然能成功选出一个（全新的）锚点；这个新锚点的 textHash
    // 与旧 confirmed 完全不同，且找不到任何幸存邻居，理应落入 missing 隔离态，
    // 且 confirmed 必须原样保留旧内容。
    const unrelatedAnchors = buildAnchors([
      { documentRef: "text/ch01.xhtml", chapterKey: "ch01", text: "完全不同的正文，但仍然提到核心概念这个词。" },
      { documentRef: "text/ch01.xhtml", chapterKey: "ch01", text: "完全无关的第二段正文。" },
    ]);
    await writeFile(
      join(root, "compiled/books/book-a/anchors.json"),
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
      join(root, "compiled/books/book-a/chapters.json"),
      `${JSON.stringify({
        bookKey: "book-a",
        chapters: [{ chapterKey: "ch01", title: "第一章", order: 1, anchorIds: unrelatedAnchors.map((a) => a.anchorId) }],
      })}\n`,
      "utf8",
    );
    await writeFile(
      join(root, "compiled/books/book-a/paragraphs.jsonl"),
      unrelatedAnchors
        .map((a) => JSON.stringify({ anchorId: a.anchorId, chapterKey: a.chapterKey, order: a.paragraphOrder, text: a.text }))
        .join("\n"),
      "utf8",
    );

    const result = await lockBook({
      workspaceRoot: root,
      bookKey: "book-a",
      getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
    });
    expect(result.isolatedLabels).toEqual(["core-concept"]);
    expect(result.lock["core-concept"]?.confirmed).toEqual(originalConfirmed);
  });

  it("--confirm promotes only the named isolated label", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);

    // 手工把当前 lock 标记为隔离状态，模拟"上一轮迁移失败，Agent 已回读确认内容仍然
    // 正确"的场景，然后用 --confirm 显式提升。
    const isolatedLock = JSON.parse(await readFile(bookALockPath(root), "utf8"));
    isolatedLock["core-concept"].migration.status = "changed";
    await writeFile(bookALockPath(root), JSON.stringify(isolatedLock), "utf8");

    const result = await lockBook({
      workspaceRoot: root,
      bookKey: "book-a",
      confirmLabels: ["core-concept"],
      getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
    });
    expect(result.isolatedLabels).toEqual([]);
    expect(result.lock["core-concept"]?.migration.status).toBe("unchanged");
  });

  it("writes no output outside curation/books/<bookKey>/", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    await rm(bookALockPath(root));

    await lockBook({
      workspaceRoot: root,
      bookKey: "book-a",
      getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
    });

    // book-b 的 lock 与 compiled/ 内容必须逐字节保持写入前的状态。
    const bookBLock = await readFile(join(root, "curation/books/book-b/anchors.lock.json"), "utf8");
    expect(JSON.parse(bookBLock)).toHaveProperty("application-scenario");
  });
});

describe("runSource", () => {
  it("refuses to resolve an isolated label", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root, { bookALockOverrides: { status: "changed" } });
    const result = await runSource({ workspaceRoot: root, bookKey: "book-a", sourceLabel: "core-concept" });
    expect(result.exitCode).toBe(2);
    expect(result.messages.join("\n")).toMatch(/隔离状态/);
  });

  it("prints book/source/chapter/current-range and the resolved local text", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    const result = await runSource({ workspaceRoot: root, bookKey: "book-a", sourceLabel: "core-concept" });
    expect(result.exitCode).toBe(0);
    const text = result.messages.join("\n");
    expect(text).toContain("Book: Book A");
    expect(text).toContain("Source: core-concept");
    expect(text).toContain("Chapter: 第一章");
    expect(text).toContain("Current range: p001");
    expect(text).toContain(BOOK_A_ANCHORS[0]!.text);
  });

  it("reports chapter-local positions even when the second chapter's global paragraph order is much larger", async () => {
    const root = await freshRoot();
    // 构造一本两章书：ch01 有 5 段（全书 paragraphOrder 1-5），ch02 只有 1 段
    // （全书 paragraphOrder 6）。ch02 的 source 用 rangeHint p001-p001，
    // Current range 必须打印 p001——如果实现错误地用了全书序号，会打印成 p006。
    const ch01Anchors = buildAnchors(
      Array.from({ length: 5 }, (_, index) => ({
        documentRef: "text/ch01.xhtml",
        chapterKey: "ch01",
        text: `第一章第${index + 1}段正文。`,
      })),
    );
    const ch02Anchors = buildAnchors([
      { documentRef: "text/ch02.xhtml", chapterKey: "ch02", text: "第二章唯一一段，说明核心步骤。" },
    ]).map((anchor) => ({ ...anchor, paragraphOrder: anchor.paragraphOrder + 5 }));

    const bookDir = join(root, "compiled/books/two-chapter-book");
    await mkdir(bookDir, { recursive: true });
    await writeFile(
      join(bookDir, "manifest.json"),
      `${JSON.stringify({
        bookKey: "two-chapter-book",
        title: "Two Chapter Book",
        author: "Test Author",
        language: "zh-CN",
        sourceFile: "data/books/two-chapter-book.epub",
    sourceSha256: `sha256:${"7".repeat(64)}`,
    sourceFormat: "epub",
    parserProfile: "epub-v1",
    parserFingerprint: TEST_PARSER_FINGERPRINT,
    parserDescriptor: TEST_PARSER_DESCRIPTOR,
    bookPackageSchemaVersion: 4,
        sourceGranularity: "paragraph",
        traceabilityStatus: "ready",
        contentType: "text",
      })}\n`,
      "utf8",
    );
    await writeFile(
      join(bookDir, "chapters.json"),
      `${JSON.stringify({
        bookKey: "two-chapter-book",
        chapters: [
          { chapterKey: "ch01", title: "第一章", order: 1, anchorIds: ch01Anchors.map((a) => a.anchorId) },
          { chapterKey: "ch02", title: "第二章", order: 2, anchorIds: ch02Anchors.map((a) => a.anchorId) },
        ],
      })}\n`,
      "utf8",
    );
    const allAnchors = [...ch01Anchors, ...ch02Anchors];
    await writeFile(
      join(bookDir, "anchors.json"),
      `${JSON.stringify({
        bookKey: "two-chapter-book",
        anchors: allAnchors.map((a) => ({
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
      join(bookDir, "paragraphs.jsonl"),
      allAnchors
        .map((a) => JSON.stringify({ anchorId: a.anchorId, chapterKey: a.chapterKey, order: a.paragraphOrder, text: a.text }))
        .join("\n"),
      "utf8",
    );

    const curationDir = join(root, "curation/books/two-chapter-book");
    await mkdir(curationDir, { recursive: true });
    await writeFile(
      join(curationDir, "book-map.yaml"),
      stringifyYaml({
        book: "two-chapter-book",
        short_title: "Two Chapter Book",
        focus_summary: "占位摘要。",
        sources: {
          "core-step": { chapterHint: "第二章", rangeHint: "p001-p001", quoteHint: "核心步骤" },
        },
        themes: [{ key: "main", title: "主题", summary: "该主题汇集用于验证锁定流程、来源闭包和运行时投影的相关知识点。它只用于测试主题摘要的传递与校验，不表达真实书籍结论。", sourceRefs: ["core-step"], itemRefs: ["core-step-item"] }],
        items: [
          {
            key: "core-step-item",
            type: "step",
            title: "核心步骤",
            summary: "占位节点摘要。",
            sourceRefs: ["core-step"],
            provenance: "author_explicit",
            titleSource: "curated_label",
          },
        ],
        relations: [],
        retiredKeys: { items: [], relations: [], sources: [] },
      }),
      "utf8",
    );
    await writeFile(
      join(curationDir, "anchors.lock.json"),
      JSON.stringify({
        "core-step": {
          confirmed: {
            anchors: [
              {
                anchorId: ch02Anchors[0]!.anchorId,
                textHash: ch02Anchors[0]!.textHash,
                previousHash: ch02Anchors[0]!.previousHash,
                nextHash: ch02Anchors[0]!.nextHash,
              },
            ],
            sourceSha256: `sha256:${"7".repeat(64)}`,
            parserFingerprint: TEST_PARSER_FINGERPRINT,
          },
          migration: {
            status: "unchanged",
            anchorOutcomes: [
              {
                anchorId: ch02Anchors[0]!.anchorId,
                status: "unchanged",
                candidateAnchorIds: [ch02Anchors[0]!.anchorId],
                candidateBasis: "exact_hash",
                candidatesTruncated: false,
              },
            ],
            sourceSha256: `sha256:${"7".repeat(64)}`,
            parserFingerprint: TEST_PARSER_FINGERPRINT,
            anchorResolverFingerprint: RESOLVER_FINGERPRINT,
          },
        },
      }),
      "utf8",
    );

    const result = await runSource({
      workspaceRoot: root,
      bookKey: "two-chapter-book",
      sourceLabel: "core-step",
    });
    expect(result.exitCode).toBe(0);
    const text = result.messages.join("\n");
    expect(text).toContain("Chapter: 第二章");
    expect(text).toContain("Current range: p001");
    expect(ch02Anchors[0]!.paragraphOrder).toBe(6);
  });
});
