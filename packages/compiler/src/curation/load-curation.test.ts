import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stringify as stringifyYaml } from "yaml";
import { captureAuthorityInventory, createInventoryReader } from "../publication/authority-inventory.js";
import { ROUTE_KEY, RESOLVER_FINGERPRINT, writeFormalWorkspace } from "./formal-workspace.test-support.js";
import { loadCandidateCuration, loadCuration } from "./load-curation.js";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value)}\n`, "utf8");
}

async function writeYaml(path: string, value: unknown): Promise<void> {
  await writeFile(path, stringifyYaml(value), "utf8");
}

async function freshRoot(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-curation-"));
  return tempRoot;
}

const validOptions = { anchorResolverFingerprint: RESOLVER_FINGERPRINT };

describe("loadCuration", () => {
  it("loads a valid two-book collection", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    const loaded = await loadCuration(root, ROUTE_KEY, validOptions);
    expect(loaded.books.map((b) => b.manifest.bookKey).sort()).toEqual(["book-a", "book-b"]);
    expect(loaded.connections.connections).toHaveLength(1);
    expect(loaded.isolatedSourceRefs).toEqual([]);
    expect(loaded.curationFingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("rejects a missing compiled book named by collection.yaml", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    await rm(join(root, "compiled/books/book-b"), { recursive: true, force: true });
    await expect(loadCuration(root, ROUTE_KEY, validOptions)).rejects.toThrow(/book-b/);
  });

  it("ignores an unrelated compiled book not declared by collection.yaml", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root, { includeUnrelatedBook: true });
    const loaded = await loadCuration(root, ROUTE_KEY, validOptions);
    expect(loaded.books.map((b) => b.manifest.bookKey).sort()).toEqual(["book-a", "book-b"]);
  });

  it("rejects an extra lock label not present in the book map", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root, { extraLockLabel: true });
    await expect(loadCuration(root, ROUTE_KEY, validOptions)).rejects.toThrow(/undeclared-label/);
  });

  it("loads with isolatedSourceRefs when a source lock is in a changed status", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root, { bookALockOverrides: { status: "changed" } });
    const loaded = await loadCuration(root, ROUTE_KEY, validOptions);
    expect(loaded.isolatedSourceRefs).toEqual(["book-a/core-concept"]);
  });

  it("rejects a non-isolated lock entry whose confirmed.sourceSha256 is stale", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root, {
      bookALockOverrides: { sourceSha256: `sha256:${"9".repeat(64)}` },
    });
    await expect(loadCuration(root, ROUTE_KEY, validOptions)).rejects.toThrow(/sourceSha256/);
  });

  it("rejects a lock produced by a stale Resolver fingerprint", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root, { bookALockOverrides: { resolverFingerprint: "resolver_stale00000" } });
    await expect(loadCuration(root, ROUTE_KEY, validOptions)).rejects.toThrow(/anchorResolverFingerprint/);
  });

  it("rejects a confirmed anchor with a stale textHash", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    const lockPath = join(root, "curation/books/book-a/anchors.lock.json");
    const lock = JSON.parse(await readFile(lockPath, "utf8"));
    lock["core-concept"].confirmed.anchors[0].textHash = `sha256:${"1".repeat(64)}`;
    await writeJson(lockPath, lock);
    await expect(loadCuration(root, ROUTE_KEY, validOptions)).rejects.toThrow(/textHash/);
  });

  it("rejects when current paragraph text no longer reproduces anchors.json (manifest and lock otherwise unchanged)", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    const paragraphsPath = join(root, "compiled/books/book-a/paragraphs.jsonl");
    const lines = (await readFile(paragraphsPath, "utf8")).split("\n").map((line) => JSON.parse(line));
    lines[0].text = "被悄悄改写过的正文，与 anchors.json 不再一致。";
    await writeFile(paragraphsPath, lines.map((l) => JSON.stringify(l)).join("\n"), "utf8");
    await expect(loadCuration(root, ROUTE_KEY, validOptions)).rejects.toThrow(/无法由当前段落正文重新推出|不一致/);
  });

  it("rejects when quoteHint no longer matches the resolved span", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root, { bookAQuoteHint: "完全不存在于原文的引用" });
    await expect(loadCuration(root, ROUTE_KEY, validOptions)).rejects.toThrow(/quoteHint/);
  });

  it("rejects an author_term title absent from every one of its own source spans", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root, {
      bookAItemTitleSource: "author_term",
      bookAItemTitle: "完全不在原文中出现的术语",
    });
    await expect(loadCuration(root, ROUTE_KEY, validOptions)).rejects.toThrow(/author_term/);
  });

  it("accepts an author_term title that is a continuous substring of its own source span", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root, {
      bookAItemTitleSource: "author_term",
      bookAItemTitle: "核心概念",
    });
    const loaded = await loadCuration(root, ROUTE_KEY, validOptions);
    expect(loaded.books.find((b) => b.manifest.bookKey === "book-a")).toBeTruthy();
  });

  it("rejects connection evidence resolving to only one endpoint book at the schema level", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    await writeYaml(join(root, `curation/collections/${ROUTE_KEY}/connections.yaml`), {
      connections: [
        {
          key: "core-concept-enables-scenario",
          title: "核心概念如何应用",
          from: "book-a/core-concept-item",
          to: "book-b/application-scenario-item",
          type: "knowledge_to_action",
          explanation: "前者给出核心概念，后者说明该概念在具体场景下如何应用。",
          evidenceSourceRefs: ["book-a/core-concept", "book-a/core-concept"],
        },
      ],
    });
    await expect(loadCuration(root, ROUTE_KEY, validOptions)).rejects.toThrow();
  });

  it("rejects a non-ready manifest", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root, { bookATraceability: "degraded" });
    await expect(loadCuration(root, ROUTE_KEY, validOptions)).rejects.toThrow(/ready/);
  });

  it("rejects a document-granularity manifest", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root, { bookAGranularity: "document" });
    await expect(loadCuration(root, ROUTE_KEY, validOptions)).rejects.toThrow(/paragraph/);
  });

  it("rejects an invalid route-key argument before any filesystem access", async () => {
    const root = await freshRoot();
    // 不写任何文件：如果实现在校验前就访问文件系统，会得到 ENOENT 而不是校验错误。
    await expect(loadCuration(root, "../escape", validOptions)).rejects.toThrow();
  });

  it("rejects a traversal route-key argument", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    await expect(loadCuration(root, "../../etc--passwd1", validOptions)).rejects.toThrow();
  });

  it("rejects a missing anchors.lock.json for a declared book", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root, { skipBookBLock: true });
    await expect(loadCuration(root, ROUTE_KEY, validOptions)).rejects.toThrow(
      /book-b.*anchors\.lock\.json|lock-book/,
    );
  });
});

describe("loadCandidateCuration", () => {
  it("loads from the candidate root, completely ignoring a different authoritative root's content", async () => {
    const authorityRoot = await freshRoot();
    await writeFormalWorkspace(authorityRoot);

    const candidateRoot = await mkdtemp(join(tmpdir(), "bkg-curation-candidate-"));
    try {
      await writeFormalWorkspace(candidateRoot, { bookAItemTitle: "候选根中的标题" });

      const loaded = await loadCandidateCuration(candidateRoot, ROUTE_KEY, validOptions);

      expect(loaded.books.find((b) => b.manifest.bookKey === "book-a")?.bookMap.items[0]?.title).toBe(
        "候选根中的标题",
      );
    } finally {
      await rm(candidateRoot, { recursive: true, force: true });
    }
  });

  it("runs the exact same validation as the authoritative path — being under .work never relaxes a check", async () => {
    const candidateRoot = await mkdtemp(join(tmpdir(), "bkg-curation-candidate-"));
    try {
      await writeFormalWorkspace(candidateRoot, { skipBookBLock: true });
      await expect(loadCandidateCuration(candidateRoot, ROUTE_KEY, validOptions)).rejects.toThrow(
        /book-b.*anchors\.lock\.json|lock-book/,
      );
    } finally {
      await rm(candidateRoot, { recursive: true, force: true });
    }
  });

  it("rejects a missing compiled book exactly like loadCuration does", async () => {
    const candidateRoot = await mkdtemp(join(tmpdir(), "bkg-curation-candidate-"));
    try {
      await writeFormalWorkspace(candidateRoot);
      await rm(join(candidateRoot, "compiled/books/book-b"), { recursive: true, force: true });
      await expect(loadCandidateCuration(candidateRoot, ROUTE_KEY, validOptions)).rejects.toThrow(/book-b/);
    } finally {
      await rm(candidateRoot, { recursive: true, force: true });
    }
  });
});

describe("loadCuration bound to an AuthorityReader", () => {
  it("resolves entirely from a captured inventory, ignoring bytes written to disk afterward", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    const inventory = await captureAuthorityInventory(root, [ROUTE_KEY], {
      getAnchorResolverFingerprint: async () => RESOLVER_FINGERPRINT,
    });
    const reader = createInventoryReader(inventory);

    // 捕获之后再改磁盘：只改 collection.yaml 的 name，不碰 book-map/paragraphs——
    // 后两者互相交叉校验（quoteHint 必须是解析范围内的连续原文摘录），单独改一边会让
    // "从磁盘加载" 的对照组本身就失败，测不出 reader 隔离与否。
    const collectionPath = join(root, `curation/collections/${ROUTE_KEY}/collection.yaml`);
    const mutatedCollectionYaml = (await readFile(collectionPath, "utf8")).replace(
      "Curation Test Collection",
      "Tampered After Capture",
    );
    await writeFile(collectionPath, mutatedCollectionYaml, "utf8");

    const loadedFromDisk = await loadCuration(root, ROUTE_KEY, {
      anchorResolverFingerprint: RESOLVER_FINGERPRINT,
    });
    const loadedFromInventory = await loadCuration(root, ROUTE_KEY, {
      anchorResolverFingerprint: RESOLVER_FINGERPRINT,
      reader,
    });

    // 对照组证明磁盘确实变了（不是测试没生效）。
    expect(loadedFromDisk.collection.name).toBe("Tampered After Capture");
    // 通过 reader 加载的结果必须仍是捕获时刻的字节。
    expect(loadedFromInventory.collection.name).toBe("Curation Test Collection");
    expect(loadedFromInventory.curationFingerprint).not.toBe(loadedFromDisk.curationFingerprint);
  });

  it("throws the same missing-lock error via an inventory reader as it does reading the live filesystem", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root, { skipBookBLock: true });
    const inventory = await captureAuthorityInventory(root, [ROUTE_KEY], {
      getAnchorResolverFingerprint: async () => RESOLVER_FINGERPRINT,
    });
    const reader = createInventoryReader(inventory);

    await expect(
      loadCuration(root, ROUTE_KEY, { anchorResolverFingerprint: RESOLVER_FINGERPRINT, reader }),
    ).rejects.toThrow(/book-b.*anchors\.lock\.json|lock-book/);
  });

  it("never touches the filesystem when bound to an inventory reader", async () => {
    const root = await freshRoot();
    await writeFormalWorkspace(root);
    const inventory = await captureAuthorityInventory(root, [ROUTE_KEY], {
      getAnchorResolverFingerprint: async () => RESOLVER_FINGERPRINT,
    });
    const reader = createInventoryReader(inventory);
    await rm(root, { recursive: true, force: true }); // 整个工作区从磁盘消失

    const loaded = await loadCuration(root, ROUTE_KEY, {
      anchorResolverFingerprint: RESOLVER_FINGERPRINT,
      reader,
    });

    expect(loaded.collection.name).toBe("Curation Test Collection");
  });
});
