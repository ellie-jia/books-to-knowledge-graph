import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertAuthorityInventoryUnchanged,
  authorityInventoriesMatch,
  captureAuthorityInventory,
  createFilesystemReader,
  createInventoryReader,
  type AuthorityFile,
  type AuthorityInventory,
} from "./authority-inventory.js";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshRoot(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-authority-inventory-"));
  return tempRoot;
}

async function write(root: string, relativePath: string, contents: string): Promise<void> {
  const target = join(root, ...relativePath.split("/"));
  await mkdir(join(target, ".."), { recursive: true });
  await writeFile(target, contents, "utf8");
}

const ROUTE_KEY = "publication-fixture--f00001";
const BOOK_KEY = "book-alpha";
const COLLECTION_ID = "019d02d4-8a10-7a68-bc37-12825b7b3caa";
const FAKE_RESOLVER_FINGERPRINT = "resolver_aaaaaaaaaaaa";

async function scaffoldMinimalWorkspace(root: string): Promise<void> {
  await write(
    root,
    `curation/collections/${ROUTE_KEY}/collection.yaml`,
    [
      `id: ${COLLECTION_ID}`,
      "name: Fixture",
      "description: 用于 authority inventory 测试的合成 fixture Collection。",
      "skill_name: fixture",
      "slug: fixture",
      "contentLocale: zh-CN",
      `bookKeys: [${BOOK_KEY}]`,
      "sourceInputs: [data/books/alpha.epub]",
      "skillOutputPath: .agents/skills/fixture/",
      "purpose: synthesis",
      "depth: study",
      "curationProfile: standard",
      "defaultCanvasPresetKey: full-graph",
      "releasePolicy: { minNodeCount: 0, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 }",
      "",
    ].join("\n"),
  );
  await write(root, `curation/collections/${ROUTE_KEY}/connections.yaml`, "connections: []\n");
  await write(root, `curation/books/${BOOK_KEY}/book-map.yaml`, "book: book-alpha\nsources: {}\nitems: []\nrelations: []\nthemes: []\n");
  await write(root, `curation/books/${BOOK_KEY}/anchors.lock.json`, "{}");
  await write(root, `compiled/books/${BOOK_KEY}/manifest.json`, JSON.stringify({ bookKey: BOOK_KEY }));
  await write(root, `compiled/books/${BOOK_KEY}/chapters.json`, JSON.stringify({ chapters: [] }));
  await write(root, `compiled/books/${BOOK_KEY}/anchors.json`, JSON.stringify({ anchors: [] }));
  await write(root, `compiled/books/${BOOK_KEY}/paragraphs.jsonl`, "");
  await write(root, "data/books/alpha.epub", "PK\x03\x04 fake epub bytes for hashing");
}

async function capture(root: string, routeKeys: readonly string[] = [ROUTE_KEY]): Promise<AuthorityInventory> {
  return captureAuthorityInventory(root, routeKeys, {
    getAnchorResolverFingerprint: async () => FAKE_RESOLVER_FINGERPRINT,
  });
}

function findFile(inventory: AuthorityInventory, path: string): AuthorityFile {
  const file = inventory.files.find((candidate) => candidate.path === path);
  if (!file) throw new Error(`test setup: expected ${path} to be captured`);
  return file;
}

/** Rewrites the fixture route's `sourceInputs:` line in place, replacing the scaffold's default. */
async function setSourceInputs(root: string, sourceInputs: readonly string[]): Promise<void> {
  const collectionYamlPath = join(root, `curation/collections/${ROUTE_KEY}/collection.yaml`);
  const original = await readFile(collectionYamlPath, "utf8");
  const updated = original.replace(
    /^sourceInputs: \[.*\]$/m,
    `sourceInputs: [${sourceInputs.join(", ")}]`,
  );
  if (updated === original) throw new Error("test setup: sourceInputs line not found to replace");
  await writeFile(collectionYamlPath, updated, "utf8");
}

describe("captureAuthorityInventory", () => {
  it("fails closed when a regular file is swapped to a symlink after stat but before open", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    const relativePath = `curation/collections/${ROUTE_KEY}/collection.yaml`;
    const absolutePath = join(root, relativePath);
    let swapped = false;
    await expect(captureAuthorityInventory(root, [ROUTE_KEY], {
      getAnchorResolverFingerprint: async () => FAKE_RESOLVER_FINGERPRINT,
      onCaptureStat: async (kind, path) => {
        if (swapped || kind !== "file" || path !== relativePath) return;
        swapped = true;
        await rename(absolutePath, `${absolutePath}.original`);
        await symlink(`${absolutePath}.original`, absolutePath);
      },
    })).rejects.toThrow(/symbolic|symlink|ELOOP|替换/i);
    expect(swapped).toBe(true);
  });

  it("fails closed when a listed authority directory is swapped after its identity snapshot", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    const relativePath = "curation/collections";
    const absolutePath = join(root, relativePath);
    let swapped = false;
    await expect(captureAuthorityInventory(root, [ROUTE_KEY], {
      getAnchorResolverFingerprint: async () => FAKE_RESOLVER_FINGERPRINT,
      onCaptureStat: async (kind, path) => {
        if (swapped || kind !== "directory" || path !== relativePath) return;
        swapped = true;
        await rename(absolutePath, `${absolutePath}.original`);
        await symlink(`${absolutePath}.original`, absolutePath);
      },
    })).rejects.toThrow(/symbolic|symlink|替换|变化/i);
    expect(swapped).toBe(true);
  });

  it("captures every file Decision 7 lists, faithfully recording missing optional files", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);

    const inventory = await capture(root);

    expect(findFile(inventory, `curation/collections/${ROUTE_KEY}/collection.yaml`).state).toBe("buffered");
    expect(findFile(inventory, `curation/collections/${ROUTE_KEY}/connections.yaml`).state).toBe("buffered");
    expect(findFile(inventory, `curation/collections/${ROUTE_KEY}/connection-closure.lock.json`).state).toBe("missing");
    expect(findFile(inventory, `curation/collections/${ROUTE_KEY}/synthesis.yaml`).state).toBe("missing");
    expect(findFile(inventory, `curation/collections/${ROUTE_KEY}/identity.lock.json`).state).toBe("missing");
    expect(findFile(inventory, `curation/books/${BOOK_KEY}/book-map.yaml`).state).toBe("buffered");
    expect(findFile(inventory, `curation/books/${BOOK_KEY}/anchors.lock.json`).state).toBe("buffered");
    expect(findFile(inventory, `curation/books/${BOOK_KEY}/identity.lock.json`).state).toBe("missing");
    expect(findFile(inventory, `compiled/books/${BOOK_KEY}/manifest.json`).state).toBe("buffered");
    expect(findFile(inventory, `compiled/books/${BOOK_KEY}/chapters.json`).state).toBe("buffered");
    expect(findFile(inventory, `compiled/books/${BOOK_KEY}/anchors.json`).state).toBe("buffered");
    expect(findFile(inventory, `compiled/books/${BOOK_KEY}/paragraphs.jsonl`).state).toBe("buffered");
    expect(findFile(inventory, `.work/collections/${COLLECTION_ID}/gate-1-assessment.yaml`).state).toBe("missing");
    expect(findFile(inventory, `.work/collections/${COLLECTION_ID}/gate-1-report.json`).state).toBe("missing");
    expect(inventory.resolverFingerprint).toBe(FAKE_RESOLVER_FINGERPRINT);
  });

  it("captures raw sourceInputs as stream-hashed, never buffering their bytes", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);

    const inventory = await capture(root);
    const sourceFile = findFile(inventory, "data/books/alpha.epub");

    expect(sourceFile.state).toBe("streamHashed");
    expect("bytes" in sourceFile).toBe(false);
    if (sourceFile.state === "streamHashed") {
      const expectedSha256 = `sha256:${createHash("sha256").update("PK\x03\x04 fake epub bytes for hashing", "utf8").digest("hex")}`;
      expect(sourceFile.sha256).toBe(expectedSha256);
      expect(sourceFile.size).toBe(Buffer.byteLength("PK\x03\x04 fake epub bytes for hashing", "utf8"));
    }
  });

  it("captures the views/ directory membership and buffers each .yaml file, but does not buffer non-yaml siblings", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    await write(root, `curation/collections/${ROUTE_KEY}/views/preset-a.yaml`, "type: canvas-preset\n");
    await write(root, `curation/collections/${ROUTE_KEY}/views/preset-b.yaml`, "type: canvas-preset\n");
    await write(root, `curation/collections/${ROUTE_KEY}/views/README.md`, "not a view\n");

    const inventory = await capture(root);
    const viewsDir = inventory.directories.find((dir) => dir.path === `curation/collections/${ROUTE_KEY}/views`);

    expect(viewsDir?.state).toBe("listed");
    expect(viewsDir && viewsDir.state === "listed" ? viewsDir.entries : []).toEqual([
      "README.md",
      "preset-a.yaml",
      "preset-b.yaml",
    ]);
    expect(findFile(inventory, `curation/collections/${ROUTE_KEY}/views/preset-a.yaml`).state).toBe("buffered");
    expect(findFile(inventory, `curation/collections/${ROUTE_KEY}/views/preset-b.yaml`).state).toBe("buffered");
    expect(inventory.files.some((file) => file.path.endsWith("views/README.md"))).toBe(false);
  });

  it("records a missing views/ directory as missing, not as an error", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);

    const inventory = await capture(root);
    const viewsDir = inventory.directories.find((dir) => dir.path === `curation/collections/${ROUTE_KEY}/views`);

    expect(viewsDir).toEqual({ state: "missing", path: `curation/collections/${ROUTE_KEY}/views` });
  });

  it("rejects a symlinked curation input", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    const outside = join(tempRoot, "outside.yaml");
    await writeFile(outside, "book: elsewhere\n", "utf8");
    const linkPath = join(root, `curation/books/${BOOK_KEY}/book-map.yaml`);
    await rm(linkPath);
    const linked = await symlink(outside, linkPath).then(
      () => true,
      () => false,
    );
    if (!linked) return; // platform without symlink permission: nothing to assert

    await expect(capture(root)).rejects.toThrow(/symbolic link/);
  });

  it("expands a directory sourceInput to every matching file underneath it", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    await rm(join(root, "data/books/alpha.epub"));
    await write(root, "data/books/negotiation/advantage.epub", "advantage bytes");
    await write(root, "data/books/negotiation/harvard.epub", "harvard bytes");
    await setSourceInputs(root, ["data/books/negotiation"]);

    const inventory = await capture(root);

    expect(findFile(inventory, "data/books/negotiation/advantage.epub").state).toBe("streamHashed");
    expect(findFile(inventory, "data/books/negotiation/harvard.epub").state).toBe("streamHashed");
    const expanded = inventory.expandedSourceInputs.find((entry) => entry.expression === "data/books/negotiation");
    expect(expanded?.matchedRelativePaths).toEqual([
      "data/books/negotiation/advantage.epub",
      "data/books/negotiation/harvard.epub",
    ]);
  });

  it("records a directory/glob sourceInput matching nothing without throwing", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    await rm(join(root, "data/books/alpha.epub"));
    await mkdir(join(root, "data/books/empty-dir"), { recursive: true });
    await setSourceInputs(root, ["data/books/empty-dir"]);

    const inventory = await capture(root);
    const expanded = inventory.expandedSourceInputs.find((entry) => entry.expression === "data/books/empty-dir");
    expect(expanded?.matchedRelativePaths).toEqual([]);
    expect(inventory.files.some((file) => file.path.startsWith("data/books/empty-dir"))).toBe(false);
  });

  it("records a sourceInput expression that resolves entirely outside the workspace as an empty match, not an error", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    await rm(join(root, "data/books/alpha.epub"));
    const outsideDir = await mkdtemp(join(tmpdir(), "bkg-authority-inventory-outside-"));
    try {
      await write(outsideDir, "escaped.epub", "escaped bytes");
      await setSourceInputs(root, [outsideDir]);

      const inventory = await capture(root);
      const expanded = inventory.expandedSourceInputs.find((entry) => entry.expression === outsideDir);
      expect(expanded?.matchedRelativePaths).toEqual([]);
    } finally {
      await rm(outsideDir, { recursive: true, force: true });
    }
  });
});

describe("inventory identity and drift detection", () => {
  it("is deterministic: capturing the same unchanged tree twice yields the same inventoryHash", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);

    const first = await capture(root);
    const second = await capture(root);

    expect(second.inventoryHash).toBe(first.inventoryHash);
    expect(authorityInventoriesMatch(first, second)).toBe(true);
    expect(() => assertAuthorityInventoryUnchanged(first, second)).not.toThrow();
  });

  it("does not treat a stat-only mtime change as drift, but still records the newer stat", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    const path = `curation/books/${BOOK_KEY}/book-map.yaml`;
    const before = await capture(root);
    const beforeFile = findFile(before, path);
    if (beforeFile.state !== "buffered") throw new Error("test setup: expected a buffered file");

    const future = new Date(Date.now() + 60_000);
    await utimes(join(root, ...path.split("/")), future, future);
    const after = await capture(root);
    const afterFile = findFile(after, path);
    if (afterFile.state !== "buffered") throw new Error("test setup: expected a buffered file");

    expect(after.inventoryHash).toBe(before.inventoryHash);
    expect(() => assertAuthorityInventoryUnchanged(before, after)).not.toThrow();
    expect(afterFile.modifiedAt).not.toBe(beforeFile.modifiedAt);
    expect(afterFile.sha256).toBe(beforeFile.sha256);
  });

  it.each([
    ["book-map.yaml content", `curation/books/${BOOK_KEY}/book-map.yaml`, "book: book-alpha\nsources: {}\nitems: []\nrelations: []\nthemes: []\nchanged: true\n"],
    ["paragraphs.jsonl content", `compiled/books/${BOOK_KEY}/paragraphs.jsonl`, '{"anchorId":"pa_1","text":"changed"}\n'],
    ["connection closure lock appears", `curation/collections/${ROUTE_KEY}/connection-closure.lock.json`, '{}\n'],
    ["source input bytes", "data/books/alpha.epub", "PK\x03\x04 a completely different epub"],
  ])("flags drift when %s changes between before and after capture", async (_label, path, mutatedContents) => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    const before = await capture(root);

    await write(root, path, mutatedContents);
    const after = await capture(root);

    expect(authorityInventoriesMatch(before, after)).toBe(false);
    expect(() => assertAuthorityInventoryUnchanged(before, after)).toThrow(path);
  });

  it("flags drift when a Gate 1 report appears between before and after capture", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    const before = await capture(root);

    await write(root, `.work/collections/${COLLECTION_ID}/gate-1-report.json`, JSON.stringify({ passed: true }));
    const after = await capture(root);

    expect(authorityInventoriesMatch(before, after)).toBe(false);
    expect(() => assertAuthorityInventoryUnchanged(before, after)).toThrow("gate-1-report.json");
  });

  it("flags drift when a new view file is added between before and after capture", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    await write(root, `curation/collections/${ROUTE_KEY}/views/preset-a.yaml`, "type: canvas-preset\n");
    const before = await capture(root);

    await write(root, `curation/collections/${ROUTE_KEY}/views/preset-b.yaml`, "type: canvas-preset\n");
    const after = await capture(root);

    expect(authorityInventoriesMatch(before, after)).toBe(false);
    expect(() => assertAuthorityInventoryUnchanged(before, after)).toThrow(/views/);
  });

  it("flags drift when a file is added to a directory sourceInput's membership after confirmation", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    await rm(join(root, "data/books/alpha.epub"));
    await write(root, "data/books/negotiation/advantage.epub", "advantage bytes");
    await setSourceInputs(root, ["data/books/negotiation"]);
    const before = await capture(root);

    // 目录本身的既有文件字节完全没变——只是多了一个新匹配文件，drift 仍然必须被发现。
    await write(root, "data/books/negotiation/harvard.epub", "harvard bytes");
    const after = await capture(root);

    expect(authorityInventoriesMatch(before, after)).toBe(false);
    expect(() => assertAuthorityInventoryUnchanged(before, after)).toThrow();
  });

  it("flags drift when a file is removed from a directory sourceInput's membership after confirmation", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    await rm(join(root, "data/books/alpha.epub"));
    await write(root, "data/books/negotiation/advantage.epub", "advantage bytes");
    await write(root, "data/books/negotiation/harvard.epub", "harvard bytes");
    await setSourceInputs(root, ["data/books/negotiation"]);
    const before = await capture(root);

    await rm(join(root, "data/books/negotiation/harvard.epub"));
    const after = await capture(root);

    expect(authorityInventoriesMatch(before, after)).toBe(false);
    expect(() => assertAuthorityInventoryUnchanged(before, after)).toThrow();
  });

  it("flags drift when the resolver fingerprint changes", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    const before = await captureAuthorityInventory(root, [ROUTE_KEY], {
      getAnchorResolverFingerprint: async () => "resolver_aaaaaaaaaaaa",
    });
    const after = await captureAuthorityInventory(root, [ROUTE_KEY], {
      getAnchorResolverFingerprint: async () => "resolver_bbbbbbbbbbbb",
    });

    expect(authorityInventoriesMatch(before, after)).toBe(false);
  });
});

describe("createFilesystemReader and createInventoryReader", () => {
  it("serve identical readText/list results for the same content", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    await write(root, `curation/collections/${ROUTE_KEY}/views/preset-a.yaml`, "type: canvas-preset\n");

    const inventory = await capture(root);
    const filesystemReader = createFilesystemReader(root);
    const inventoryReader = createInventoryReader(inventory);

    const bookMapPath = `curation/books/${BOOK_KEY}/book-map.yaml`;
    expect(await inventoryReader.readText(bookMapPath)).toBe(await filesystemReader.readText(bookMapPath));

    const viewsPath = `curation/collections/${ROUTE_KEY}/views`;
    expect(await inventoryReader.list(viewsPath)).toEqual(await filesystemReader.list(viewsPath));
  });

  it("both readers reject a missing file with an ENOENT-coded error", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    const inventory = await capture(root);
    const filesystemReader = createFilesystemReader(root);
    const inventoryReader = createInventoryReader(inventory);
    const missingPath = `curation/collections/${ROUTE_KEY}/synthesis.yaml`;

    await expect(inventoryReader.readText(missingPath)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(filesystemReader.readText(missingPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("both readers reject a missing directory with an ENOENT-coded error", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    const inventory = await capture(root);
    const filesystemReader = createFilesystemReader(root);
    const inventoryReader = createInventoryReader(inventory);
    const missingDir = `curation/collections/${ROUTE_KEY}/views`;

    await expect(inventoryReader.list(missingDir)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(filesystemReader.list(missingDir)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("the inventory reader refuses to hand back a stream-hashed raw source input as text", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    const inventory = await capture(root);
    const inventoryReader = createInventoryReader(inventory);

    await expect(inventoryReader.readText("data/books/alpha.epub")).rejects.toThrow(/流式 hash/);
  });

  it("the filesystem reader still reflects live disk changes made after it was created (it is not a snapshot)", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    const reader = createFilesystemReader(root);
    const path = `curation/books/${BOOK_KEY}/book-map.yaml`;

    const before = await reader.readText(path);
    await write(root, path, "book: book-alpha\nsources: {}\nitems: []\nrelations: []\nthemes: []\nchanged: true\n");
    const after = await reader.readText(path);

    expect(after).not.toBe(before);
  });

  it("the inventory reader stays frozen even if the underlying disk changes afterward", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    const inventory = await capture(root);
    const reader = createInventoryReader(inventory);
    const path = `curation/books/${BOOK_KEY}/book-map.yaml`;

    const before = await reader.readText(path);
    await write(root, path, "book: book-alpha\nsources: {}\nitems: []\nrelations: []\nthemes: []\nchanged: true\n");
    const after = await reader.readText(path);

    expect(after).toBe(before);
  });
});

describe("captureAuthorityInventory: extraBookKeys (active orphan books)", () => {
  const ORPHAN_BOOK_KEY = "book-orphan";

  async function scaffoldOrphanBook(root: string): Promise<void> {
    await write(
      root,
      `curation/books/${ORPHAN_BOOK_KEY}/book-map.yaml`,
      "book: book-orphan\nsources: {}\nitems: []\nrelations: []\nthemes: []\n",
    );
    await write(root, `curation/books/${ORPHAN_BOOK_KEY}/anchors.lock.json`, "{}");
    await write(root, `curation/books/${ORPHAN_BOOK_KEY}/identity.lock.json`, '{"schemaVersion":1}');
    await write(root, `compiled/books/${ORPHAN_BOOK_KEY}/manifest.json`, JSON.stringify({ bookKey: ORPHAN_BOOK_KEY }));
    await write(root, `compiled/books/${ORPHAN_BOOK_KEY}/chapters.json`, JSON.stringify({ chapters: [] }));
    await write(root, `compiled/books/${ORPHAN_BOOK_KEY}/anchors.json`, JSON.stringify({ anchors: [] }));
    await write(root, `compiled/books/${ORPHAN_BOOK_KEY}/paragraphs.jsonl`, "");
  }

  it("captures an orphan book's full curation/identity/package even though no routeKey declares it", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    await scaffoldOrphanBook(root);

    const inventory = await captureAuthorityInventory(root, [ROUTE_KEY], {
      getAnchorResolverFingerprint: async () => FAKE_RESOLVER_FINGERPRINT,
      extraBookKeys: [ORPHAN_BOOK_KEY],
    });

    expect(findFile(inventory, `curation/books/${ORPHAN_BOOK_KEY}/book-map.yaml`).state).toBe("buffered");
    expect(findFile(inventory, `curation/books/${ORPHAN_BOOK_KEY}/anchors.lock.json`).state).toBe("buffered");
    expect(findFile(inventory, `curation/books/${ORPHAN_BOOK_KEY}/identity.lock.json`).state).toBe("buffered");
    expect(findFile(inventory, `compiled/books/${ORPHAN_BOOK_KEY}/manifest.json`).state).toBe("buffered");
    expect(findFile(inventory, `compiled/books/${ORPHAN_BOOK_KEY}/chapters.json`).state).toBe("buffered");
    expect(findFile(inventory, `compiled/books/${ORPHAN_BOOK_KEY}/anchors.json`).state).toBe("buffered");
    expect(findFile(inventory, `compiled/books/${ORPHAN_BOOK_KEY}/paragraphs.jsonl`).state).toBe("buffered");
  });

  it("leaves an orphan book out of the inventory entirely when extraBookKeys is not passed (not an error)", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);
    await scaffoldOrphanBook(root);

    const inventory = await capture(root);

    expect(inventory.files.some((file) => file.path.includes(ORPHAN_BOOK_KEY))).toBe(false);
  });

  it("faithfully records a nonexistent extraBookKeys entry as missing, never as an error", async () => {
    const root = await freshRoot();
    await scaffoldMinimalWorkspace(root);

    const inventory = await captureAuthorityInventory(root, [ROUTE_KEY], {
      getAnchorResolverFingerprint: async () => FAKE_RESOLVER_FINGERPRINT,
      extraBookKeys: ["book-never-existed"],
    });

    expect(findFile(inventory, "curation/books/book-never-existed/book-map.yaml").state).toBe("missing");
  });
});
