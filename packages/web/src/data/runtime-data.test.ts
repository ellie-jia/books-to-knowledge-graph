import { afterEach, describe, expect, it, vi } from "vitest";
import { DataLoadError } from "./fetch-json.js";
import {
  loadBook,
  loadCollection,
  loadDistIndex,
  loadEdges,
  loadKnowledgePresentation,
  loadMethodChain,
  loadNodes,
  loadOverview,
  loadSources,
  loadViewIndex,
} from "./runtime-data.js";

type FakeResponse = { readonly ok: boolean; readonly status: number; readonly json: () => Promise<unknown> };

function okResponse(body: unknown): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

function notFoundResponse(): FakeResponse {
  return { ok: false, status: 404, json: () => Promise.reject(new Error("should not be called")) };
}

function invalidJsonResponse(): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.reject(new SyntaxError("Unexpected token")) };
}

const VALID_DIST_INDEX = { schemaVersion: 1, collections: [] };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("loadDistIndex", () => {
  it("resolves a well-formed index.json", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse(VALID_DIST_INDEX)),
    );
    await expect(loadDistIndex()).resolves.toEqual(VALID_DIST_INDEX);
  });

  it("rejects with a DataLoadError(kind='http') on a non-2xx response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => notFoundResponse()),
    );
    await expect(loadDistIndex()).rejects.toMatchObject({
      kind: "http",
      status: 404,
      path: "/data/index.json",
    });
  });

  it("rejects with a DataLoadError(kind='invalid-json') when the body is not parseable JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => invalidJsonResponse()),
    );
    await expect(loadDistIndex()).rejects.toMatchObject({ kind: "invalid-json", path: "/data/index.json" });
  });

  it("rejects with a DataLoadError(kind='schema') when the body does not satisfy the schema", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse({ schemaVersion: "not-a-number" })),
    );
    const error = await loadDistIndex().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DataLoadError);
    expect((error as DataLoadError).kind).toBe("schema");
  });

  it("includes the request path in the error message for every failure kind", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => notFoundResponse()),
    );
    const error = await loadDistIndex().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("/data/index.json");
  });

  it("passes an AbortSignal through to fetch unmodified", async () => {
    const fetchSpy = vi.fn(async () => okResponse(VALID_DIST_INDEX));
    vi.stubGlobal("fetch", fetchSpy);
    const controller = new AbortController();

    await loadDistIndex(controller.signal);

    expect(fetchSpy).toHaveBeenCalledWith("/data/index.json", { signal: controller.signal });
  });

  it("never wraps an AbortError into a DataLoadError", async () => {
    const abortError = new DOMException("aborted", "AbortError");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw abortError;
      }),
    );

    const error = await loadDistIndex().catch((caught: unknown) => caught);
    expect(error).toBe(abortError);
    expect(error).not.toBeInstanceOf(DataLoadError);
  });
});

describe("typed loader paths", () => {
  it("builds collection.json/nodes.json/edges.json/sources.json/overview.json under the collection directory", async () => {
    const fetchSpy = vi.fn(async (_path: string) => okResponse({}));
    vi.stubGlobal("fetch", fetchSpy);

    await loadCollection("negotiation-strategy--a13f2c").catch(() => {});
    await loadNodes("negotiation-strategy--a13f2c").catch(() => {});
    await loadEdges("negotiation-strategy--a13f2c").catch(() => {});
    await loadSources("negotiation-strategy--a13f2c").catch(() => {});
    await loadOverview("negotiation-strategy--a13f2c").catch(() => {});

    const calledPaths = fetchSpy.mock.calls.map((call) => call[0]);
    expect(calledPaths).toEqual([
      "/data/collections/negotiation-strategy--a13f2c/collection.json",
      "/data/collections/negotiation-strategy--a13f2c/nodes.json",
      "/data/collections/negotiation-strategy--a13f2c/edges.json",
      "/data/collections/negotiation-strategy--a13f2c/sources.json",
      "/data/collections/negotiation-strategy--a13f2c/views/overview.json",
    ]);
  });

  it("builds books/<bookKey>.json for loadBook", async () => {
    const fetchSpy = vi.fn(async (_path: string) => okResponse({}));
    vi.stubGlobal("fetch", fetchSpy);

    await loadBook("advantage").catch(() => {});

    expect(fetchSpy).toHaveBeenCalledWith("/data/books/advantage.json", expect.anything());
  });

  it("encodeURIComponent-escapes routeKey and bookKey before building the path", async () => {
    const fetchSpy = vi.fn(async (_path: string) => okResponse({}));
    vi.stubGlobal("fetch", fetchSpy);

    // Real routeKey/bookKey values are constrained by Schema regex, but the loader itself must
    // not assume that — it always encodes, so a value that *would* need escaping still produces
    // a safe URL instead of a broken or injectable one.
    await loadCollection("route/with space").catch(() => {});
    await loadBook("book key").catch(() => {});

    const calledPaths = fetchSpy.mock.calls.map((call) => call[0]);
    expect(calledPaths).toEqual([
      "/data/collections/route%2Fwith%20space/collection.json",
      "/data/books/book%20key.json",
    ]);
  });

  it("builds knowledge-canvas.json/views/index.json/views/<viewKey>.json under the collection directory", async () => {
    const fetchSpy = vi.fn(async (_path: string) => okResponse({}));
    vi.stubGlobal("fetch", fetchSpy);

    await loadKnowledgePresentation("negotiation-strategy--a13f2c").catch(() => {});
    await loadViewIndex("negotiation-strategy--a13f2c").catch(() => {});
    await loadMethodChain("negotiation-strategy--a13f2c", "stalemate-to-audience").catch(() => {});

    const calledPaths = fetchSpy.mock.calls.map((call) => call[0]);
    expect(calledPaths).toEqual([
      "/data/collections/negotiation-strategy--a13f2c/knowledge-canvas.json",
      "/data/collections/negotiation-strategy--a13f2c/views/index.json",
      "/data/collections/negotiation-strategy--a13f2c/views/stalemate-to-audience.json",
    ]);
  });

  it("encodeURIComponent-escapes routeKey and viewKey for loadMethodChain independently, not as one joined path", async () => {
    const fetchSpy = vi.fn(async (_path: string) => okResponse({}));
    vi.stubGlobal("fetch", fetchSpy);

    await loadMethodChain("route/with space", "chain/with space").catch(() => {});

    expect(fetchSpy).toHaveBeenCalledWith(
      "/data/collections/route%2Fwith%20space/views/chain%2Fwith%20space.json",
      expect.anything(),
    );
  });
});
