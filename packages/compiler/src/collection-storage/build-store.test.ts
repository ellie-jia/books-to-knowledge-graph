import { lstat, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createCollectionCandidate } from "./build-store.js";

const ROUTE = "negotiation-strategy--a13f2c";
const OPERATION_ID = "op_0123456789abcdef";
const BOOK_MAP = "book: advantage\nitems: []\n";

let workspaceRoot = "";

afterEach(async () => {
  if (workspaceRoot) await rm(workspaceRoot, { recursive: true, force: true });
  workspaceRoot = "";
});

async function tempWorkspace(): Promise<string> {
  workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-build-store-"));
  return workspaceRoot;
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

describe("createCollectionCandidate", () => {
  it("writes every semantic candidate below one collection operation", async () => {
    const root = await tempWorkspace();
    const candidate = await createCollectionCandidate(root, ROUTE, OPERATION_ID);
    await candidate.writeBookFile("advantage", "book-map.yaml", BOOK_MAP);

    expect(candidate.absolutePath).toContain(`.work/collection-builds/${OPERATION_ID}/candidate`);
    expect(await exists(join(root, "curation/books/advantage/book-map.yaml"))).toBe(false);
    expect(
      await readFile(join(candidate.absolutePath, "authority/books/advantage/book-map.yaml"), "utf8"),
    ).toBe(BOOK_MAP);
  });

  it("writes collection-level files under the candidate's own authority/collections/<routeKey>", async () => {
    const root = await tempWorkspace();
    const candidate = await createCollectionCandidate(root, ROUTE, OPERATION_ID);
    await candidate.writeCollectionFile("connections.yaml", "connections: []\n");

    expect(await exists(join(root, "curation/collections", ROUTE, "connections.yaml"))).toBe(false);
    expect(
      await readFile(join(candidate.absolutePath, "authority/collections", ROUTE, "connections.yaml"), "utf8"),
    ).toBe("connections: []\n");
  });

  it("keeps two operations' candidates isolated from each other", async () => {
    const root = await tempWorkspace();
    const first = await createCollectionCandidate(root, ROUTE, "op_first0000000000");
    const second = await createCollectionCandidate(root, ROUTE, "op_second00000000000");
    await first.writeBookFile("advantage", "book-map.yaml", "first\n");

    expect(first.absolutePath).not.toBe(second.absolutePath);
    expect(await exists(join(second.absolutePath, "authority/books/advantage/book-map.yaml"))).toBe(false);
  });

  it("rejects a bookKey that tries to escape the candidate root", async () => {
    const root = await tempWorkspace();
    const candidate = await createCollectionCandidate(root, ROUTE, OPERATION_ID);

    await expect(candidate.writeBookFile("../escaped", "book-map.yaml", BOOK_MAP)).rejects.toThrow();
    expect(await exists(join(root, "escaped"))).toBe(false);
  });
});
