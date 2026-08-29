import { readFile, rm, symlink, writeFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";

const withPublicationReadLock = vi.hoisted(() => vi.fn(
  async <T>(_workspaceRoot: string, fn: () => Promise<T>) => fn(),
));
vi.mock("../publication/publication-lock.js", () => ({
  withPublicationReadLock,
}));

import { hashCanonical } from "../fingerprint.js";
import { resolveSource } from "./resolve-source.js";
import {
  createSourceResolutionTestWorkspace,
  TEST_BOOK_KEY,
  TEST_COLLECTION_ID,
  TEST_FINGERPRINT,
  TEST_ROUTE_KEY,
  TEST_SOURCE_KEY,
  writeJson,
} from "./test-support.js";

async function withWorkspace<T>(fn: (workspace: Awaited<ReturnType<typeof createSourceResolutionTestWorkspace>>) => Promise<T>): Promise<T> {
  const workspace = await createSourceResolutionTestWorkspace();
  try {
    return await fn(workspace);
  } finally {
    await workspace.cleanup();
  }
}

describe("resolveSource", () => {
  it("resolves a real published span in source order", async () => {
    await withWorkspace(async ({ root }) => {
      const result = await resolveSource({
        workspaceRoot: root,
        collectionId: TEST_COLLECTION_ID,
        sourceKey: TEST_SOURCE_KEY,
        context: "span",
      });
      expect(result.status).toBe("ready");
      if (result.status !== "ready") return;
      expect(result.context).toBe("span");
      expect(result.paragraphs.map((paragraph) => paragraph.order)).toEqual([1, 2]);
      expect(result.paragraphs.every((paragraph) => paragraph.evidence)).toBe(true);
      expect(withPublicationReadLock).toHaveBeenCalledWith(root, expect.any(Function));
    });
  });

  it("returns an unavailable result when local sources are absent", async () => {
    await withWorkspace(async ({ root }) => {
      await rm(`${root}/local-sources/collections/${TEST_ROUTE_KEY}/index.json`);
      await expect(resolveSource({ workspaceRoot: root, collectionId: TEST_COLLECTION_ID, sourceKey: TEST_SOURCE_KEY, context: "span" }))
        .resolves.toMatchObject({ status: "unavailable", reasonCode: "local_sources_missing" });
    });
  });

  it("rejects an unknown source instead of treating it as an unavailable local source", async () => {
    await withWorkspace(async ({ root }) => {
      await expect(resolveSource({ workspaceRoot: root, collectionId: TEST_COLLECTION_ID, sourceKey: "book-a/unknown", context: "span" })).rejects.toThrow("unknown source");
    });
  });

  it("rejects a collection runtime whose route identity differs from the dist index", async () => {
    await withWorkspace(async ({ root }) => {
      const collectionPath = `${root}/dist/data/collections/${TEST_ROUTE_KEY}/collection.json`;
      const collection = JSON.parse(await readFile(collectionPath, "utf8")) as Record<string, unknown>;
      await writeJson(collectionPath, { ...collection, routeKey: "other-test--b12345" });
      await expect(resolveSource({ workspaceRoot: root, collectionId: TEST_COLLECTION_ID, sourceKey: TEST_SOURCE_KEY, context: "span" }))
        .rejects.toThrow(/collection identity mismatch/);
    });
  });

  it("rejects a book runtime whose identity differs from the source route", async () => {
    await withWorkspace(async ({ root }) => {
      const bookPath = `${root}/dist/data/collections/${TEST_ROUTE_KEY}/books/${TEST_BOOK_KEY}.json`;
      const book = JSON.parse(await readFile(bookPath, "utf8")) as Record<string, unknown>;
      await writeJson(bookPath, { ...book, key: "book-b" });
      await expect(resolveSource({ workspaceRoot: root, collectionId: TEST_COLLECTION_ID, sourceKey: TEST_SOURCE_KEY, context: "span" }))
        .rejects.toThrow(/book runtime identity mismatch/);
    });
  });

  it("rejects a local book index whose book identity differs from its routed path", async () => {
    await withWorkspace(async ({ root, bookIndexPath }) => {
      const bookIndex = JSON.parse(await readFile(bookIndexPath, "utf8")) as { chapters: Array<Record<string, unknown>> };
      await writeJson(bookIndexPath, {
        ...bookIndex,
        bookKey: "book-b",
        localSourceFingerprint: TEST_FINGERPRINT,
      });
      await expect(resolveSource({ workspaceRoot: root, collectionId: TEST_COLLECTION_ID, sourceKey: TEST_SOURCE_KEY, context: "span" }))
        .rejects.toThrow(/book identity|bookKey/);
    });
  });

  it("rejects chapter shard identity drift even when the book index carries its matching hash", async () => {
    await withWorkspace(async ({ root, bookIndexPath, shardPath }) => {
      const shard = JSON.parse(await readFile(shardPath, "utf8")) as Record<string, unknown>;
      const wrongShard = { ...shard, bookKey: "book-b", chapterKey: "ch02", title: "Wrong Chapter" };
      await writeJson(shardPath, wrongShard);
      const bookIndex = JSON.parse(await readFile(bookIndexPath, "utf8")) as { chapters: Array<Record<string, unknown>> };
      await writeJson(bookIndexPath, {
        ...bookIndex,
        chapters: bookIndex.chapters.map((chapter) => ({ ...chapter, sha256: hashCanonical(wrongShard) })),
      });
      await expect(resolveSource({ workspaceRoot: root, collectionId: TEST_COLLECTION_ID, sourceKey: TEST_SOURCE_KEY, context: "span" }))
        .rejects.toThrow(/chapter identity/);
    });
  });

  it("rejects duplicate paragraph identities in an otherwise hash-valid shard", async () => {
    await withWorkspace(async ({ root, bookIndexPath, shardPath }) => {
      const shard = JSON.parse(await readFile(shardPath, "utf8")) as { paragraphs: Array<Record<string, unknown>> };
      const duplicateShard = {
        ...shard,
        paragraphs: shard.paragraphs.map((paragraph) => ({ ...paragraph, order: 1 })),
      };
      await writeJson(shardPath, duplicateShard);
      const bookIndex = JSON.parse(await readFile(bookIndexPath, "utf8")) as { chapters: Array<Record<string, unknown>> };
      await writeJson(bookIndexPath, {
        ...bookIndex,
        chapters: bookIndex.chapters.map((chapter) => ({ ...chapter, sha256: hashCanonical(duplicateShard) })),
      });
      await expect(resolveSource({ workspaceRoot: root, collectionId: TEST_COLLECTION_ID, sourceKey: TEST_SOURCE_KEY, context: "span" }))
        .rejects.toThrow(/duplicate paragraph identity/);
    });
  });

  it("rejects an oversized shard before attempting to parse it", async () => {
    await withWorkspace(async ({ root, shardPath }) => {
      await writeFile(shardPath, Buffer.alloc(16_777_217, 0x20));
      await expect(resolveSource({ workspaceRoot: root, collectionId: TEST_COLLECTION_ID, sourceKey: TEST_SOURCE_KEY, context: "chapter" }))
        .rejects.toThrow(/exceeds 16777216 bytes/);
    });
  });

  it("rejects a symlinked chapter shard", async () => {
    await withWorkspace(async ({ root, shardPath }) => {
      const target = `${root}/outside.json`;
      await writeFile(target, "{}\n", "utf8");
      await rm(shardPath);
      await symlink(target, shardPath);
      await expect(resolveSource({ workspaceRoot: root, collectionId: TEST_COLLECTION_ID, sourceKey: TEST_SOURCE_KEY, context: "chapter" }))
        .rejects.toThrow(/symlink|unsafe/);
    });
  });
});
