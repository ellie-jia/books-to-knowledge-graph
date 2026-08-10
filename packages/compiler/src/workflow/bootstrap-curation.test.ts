import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { CollectionCuration } from "@bkg/schema";
import { buildCurationDescriptor } from "../agent-curation/descriptor.js";
import { bootstrapFreshCuration } from "./bootstrap-curation.js";

const SHA = "sha256:" + "a".repeat(64);
const collection: CollectionCuration = { id: "0190abcd-1234-7abc-8def-0123456789ab", name: "Books", description: "A collection", skill_name: "garden-systems", slug: "garden-systems", contentLocale: "zh-CN", bookKeys: ["book-a"], sourceInputs: ["input"], skillOutputPath: ".agents/skills/garden-systems", purpose: "knowledge-graph", depth: "study", curationProfile: "standard", defaultCanvasPresetKey: "full-graph", releasePolicy: { minNodeCount: 1, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 1 } };

describe("bootstrapFreshCuration", () => {
  it("writes only collection lock and private text-free inventories, replaying byte-identically", async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-bootstrap-"));
    const routeKey = "garden-systems--a1b2c3";
    const descriptor = buildCurationDescriptor({ workspaceRoot: "/Users/yijing/projects/books-to-knowledge-graph", collection, routeKey });
    const options = { workspaceRoot, runId: "run_0123456789abcdef0123456789abcdef", candidateCurationRoot: join(workspaceRoot, ".work", "candidate"), routeKey, collection, descriptor, books: [{ schemaVersion: 1 as const, bookKey: "book-a", bookPackageHash: SHA, anchors: [{ anchorId: "pa_000001", chapterKey: "ch01", paragraphOrder: 1, textHash: SHA, previousHash: null, nextHash: null }] }] };
    const first = await bootstrapFreshCuration(options);
    const collectionBytes = await readFile(first.collectionPath, "utf8");
    const lockBytes = await readFile(first.curationLockPath, "utf8");
    await bootstrapFreshCuration(options);
    expect(await readFile(first.collectionPath, "utf8")).toBe(collectionBytes);
    expect(await readFile(first.curationLockPath, "utf8")).toBe(lockBytes);
    expect(await readdir(join(options.candidateCurationRoot, "collections", routeKey))).toEqual(["collection.yaml", "curation.lock.json"]);
    expect(first.inventoryPaths).toHaveLength(1);
    expect(await readFile(first.inventoryPaths[0]!, "utf8")).not.toContain('"text":');
  });
});
