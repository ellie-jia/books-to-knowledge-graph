import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createSemanticLibraryStore } from "./store.js";

const REQUEST_KEY = "bkreq_test0000000000000000000000000000000000000000000000000000000000";
const RESULT_A = { title: "result a", nodes: [1, 2, 3] };
const RESULT_B = { title: "result b", nodes: [4, 5] };

const dirs: string[] = [];
function workspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "semantic-library-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function testStore(workspaceRoot: string) {
  return createSemanticLibraryStore<typeof RESULT_A | typeof RESULT_B>({
    workspaceRoot,
    libraryRoot: "library/test-kind",
    idPrefix: "tk",
  });
}

describe("semantic library store", () => {
  it("seals a result and names it by its content id", async () => {
    const store = testStore(workspace());
    const sealed = await store.seal(REQUEST_KEY, RESULT_A);
    expect(sealed.contentId).toMatch(/^tk_[a-f0-9]{64}$/);
    expect(sealed.content).toEqual(RESULT_A);
  });

  it("reuses the sealed result for an existing request", async () => {
    const store = testStore(workspace());
    const first = await store.seal(REQUEST_KEY, RESULT_A);
    const second = await store.seal(REQUEST_KEY, RESULT_A);
    expect(second).toEqual(first);
  });

  it("refuses different bytes for an existing request mapping", async () => {
    const store = testStore(workspace());
    await store.seal(REQUEST_KEY, RESULT_A);
    await expect(store.seal(REQUEST_KEY, RESULT_B)).rejects.toThrow("request_result_conflict");
  });

  it("looks up a sealed request without resealing", async () => {
    const store = testStore(workspace());
    const sealed = await store.seal(REQUEST_KEY, RESULT_A);
    expect(await store.lookup(REQUEST_KEY)).toEqual(sealed);
  });

  it("returns null for a request that was never sealed", async () => {
    const store = testStore(workspace());
    expect(await store.lookup(REQUEST_KEY)).toBeNull();
  });

  it("two different requests for equal content share one content-addressed object", async () => {
    const store = testStore(workspace());
    const first = await store.seal(REQUEST_KEY, RESULT_A);
    const second = await store.seal("bkreq_other00000000000000000000000000000000000000000000000000000000", RESULT_A);
    expect(second.contentId).toBe(first.contentId);
  });

  it("leaves no request mapping or object behind when canonicalization fails", async () => {
    const root = workspace();
    const store = testStore(root);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const uncanonicalizable = { broken: undefined } as any;
    await expect(store.seal(REQUEST_KEY, uncanonicalizable)).rejects.toThrow();
    expect(await store.lookup(REQUEST_KEY)).toBeNull();
    expect(() => readdirSync(join(root, "library"))).toThrow();
  });

  it("resolves concurrent identical seals to one shared object with no leftover temp files", async () => {
    const root = workspace();
    const store = testStore(root);
    const [first, second] = await Promise.all([store.seal(REQUEST_KEY, RESULT_A), store.seal(REQUEST_KEY, RESULT_A)]);
    expect(second).toEqual(first);
    const objectsDir = join(root, "library/test-kind/objects", first.contentId);
    expect(readdirSync(objectsDir)).toEqual(["content.json"]);
    const requestsDir = join(root, "library/test-kind/requests");
    expect(readdirSync(requestsDir).filter((name) => !name.startsWith("."))).toEqual([`${REQUEST_KEY}.json`]);
  });

  it("resolves a concurrent race between different results to exactly one winner", async () => {
    const store = testStore(workspace());
    const results = await Promise.allSettled([store.seal(REQUEST_KEY, RESULT_A), store.seal(REQUEST_KEY, RESULT_B)]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason.message).toContain("request_result_conflict");

    const winner = (fulfilled[0] as PromiseFulfilledResult<Awaited<ReturnType<ReturnType<typeof testStore>["seal"]>>>).value;
    expect([RESULT_A, RESULT_B]).toContainEqual(winner.content);
  });

  it("detects a corrupted object whose stored bytes no longer match its content id", async () => {
    const root = workspace();
    const store = testStore(root);
    const sealed = await store.seal(REQUEST_KEY, RESULT_A);
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(root, "library/test-kind/objects", sealed.contentId, "content.json"), `${JSON.stringify(RESULT_B)}\n`);
    await expect(store.readObject(sealed.contentId)).rejects.toThrow();
  });
});
