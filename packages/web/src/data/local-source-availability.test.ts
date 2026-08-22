import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DataLoadError } from "./fetch-json.js";
import {
  getLocalSourceAvailability,
  loadLocalChapter,
  resetLocalSourceCache,
  type LocalSourceAvailability,
} from "./local-source-availability.js";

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

const ROOT_PATH = "/local-sources/index.json";
const BOOK_KEY = "advantage";
const BOOK_INDEX_PATH = `/local-sources/books/${BOOK_KEY}/index.json`;
const CHAPTER_PATH = `/local-sources/books/${BOOK_KEY}/chapters/ch01.json`;
const READY_FINGERPRINT = "lsrc_aaa111";

const VALID_ROOT_INDEX = { books: [{ bookKey: BOOK_KEY, path: `books/${BOOK_KEY}/index.json` }] };
const VALID_BOOK_INDEX = {
  bookKey: BOOK_KEY,
  localSourceFingerprint: READY_FINGERPRINT,
  chapters: [{ chapterKey: "ch01", title: "开局定价策略", path: "chapters/ch01.json", sha256: `sha256:${"a".repeat(64)}` }],
};
const VALID_CHAPTER = {
  bookKey: BOOK_KEY,
  chapterKey: "ch01",
  title: "开局定价策略",
  paragraphs: [{ anchorId: "pa_advantage01", order: 1, text: "先报出高于预期的价格。", sourcePosition: { kind: "epub", href: "local-fixture.xhtml", fragment: null } }],
};

function stubFetch(router: (path: string) => FakeResponse | Promise<FakeResponse>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => router(path)),
  );
}

/** Builds a router that answers `only` for its listed paths and fails the test on anything else. */
function only(paths: Record<string, FakeResponse>): (path: string) => FakeResponse {
  return (path) => {
    const response = paths[path];
    if (!response) throw new Error(`unexpected fetch: ${path}`);
    return response;
  };
}

function readyRouter(path: string): FakeResponse {
  return only({ [ROOT_PATH]: okResponse(VALID_ROOT_INDEX), [BOOK_INDEX_PATH]: okResponse(VALID_BOOK_INDEX) })(path);
}

beforeEach(() => {
  resetLocalSourceCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getLocalSourceAvailability — status matrix", () => {
  it("resolves unavailable when the root index 404s", async () => {
    stubFetch(only({ [ROOT_PATH]: notFoundResponse() }));
    await expect(getLocalSourceAvailability(BOOK_KEY, READY_FINGERPRINT)).resolves.toEqual({ state: "unavailable" });
  });

  it("resolves unavailable when the root index request fails at the network level", async () => {
    stubFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    await expect(getLocalSourceAvailability(BOOK_KEY, READY_FINGERPRINT)).resolves.toEqual({ state: "unavailable" });
  });

  it("resolves unavailable when the root index doesn't declare this book", async () => {
    stubFetch(only({ [ROOT_PATH]: okResponse({ books: [] }) }));
    await expect(getLocalSourceAvailability(BOOK_KEY, READY_FINGERPRINT)).resolves.toEqual({ state: "unavailable" });
  });

  it("resolves unavailable when the per-book index 404s", async () => {
    stubFetch(only({ [ROOT_PATH]: okResponse(VALID_ROOT_INDEX), [BOOK_INDEX_PATH]: notFoundResponse() }));
    await expect(getLocalSourceAvailability(BOOK_KEY, READY_FINGERPRINT)).resolves.toEqual({ state: "unavailable" });
  });

  it("resolves mismatch, with no index attached, when fingerprints differ", async () => {
    stubFetch(readyRouter);
    const result = await getLocalSourceAvailability(BOOK_KEY, "lsrc_bbb222");
    expect(result).toEqual({ state: "mismatch" });
    expect("index" in result).toBe(false);
  });

  it("resolves ready with the book index when fingerprints match", async () => {
    stubFetch(readyRouter);
    const result = await getLocalSourceAvailability(BOOK_KEY, READY_FINGERPRINT);
    expect(result).toEqual({ state: "ready", index: VALID_BOOK_INDEX });
  });

  it("throws DataLoadError(kind='invalid-json') for a corrupted root index instead of folding into the three-state union", async () => {
    stubFetch(only({ [ROOT_PATH]: invalidJsonResponse() }));
    const error = await getLocalSourceAvailability(BOOK_KEY, READY_FINGERPRINT).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DataLoadError);
    expect((error as DataLoadError).kind).toBe("invalid-json");
  });

  it("throws DataLoadError(kind='schema') for a corrupted per-book index instead of reporting unavailable", async () => {
    const chapterPathMismatch = {
      ...VALID_BOOK_INDEX,
      chapters: [{ ...VALID_BOOK_INDEX.chapters[0]!, path: "chapters/ch02.json" }],
    };
    stubFetch(
      only({ [ROOT_PATH]: okResponse(VALID_ROOT_INDEX), [BOOK_INDEX_PATH]: okResponse(chapterPathMismatch) }),
    );
    const error = await getLocalSourceAvailability(BOOK_KEY, READY_FINGERPRINT).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DataLoadError);
    expect((error as DataLoadError).kind).toBe("schema");
  });
});

describe("getLocalSourceAvailability — module-level Promise cache", () => {
  it("only fetches the root and per-book index once across repeated calls for the same book", async () => {
    const fetchSpy = vi.fn(async (path: string) => readyRouter(path));
    vi.stubGlobal("fetch", fetchSpy);

    await Promise.all([
      getLocalSourceAvailability(BOOK_KEY, READY_FINGERPRINT),
      getLocalSourceAvailability(BOOK_KEY, READY_FINGERPRINT),
    ]);
    await getLocalSourceAvailability(BOOK_KEY, READY_FINGERPRINT);

    expect(fetchSpy.mock.calls.filter((call) => call[0] === ROOT_PATH)).toHaveLength(1);
    expect(fetchSpy.mock.calls.filter((call) => call[0] === BOOK_INDEX_PATH)).toHaveLength(1);
  });

  it("reuses the cached root probe across different books, fetching only the new book's index", async () => {
    const otherBookIndexPath = "/local-sources/books/other/index.json";
    const fetchSpy = vi.fn(async (path: string) =>
      only({
        [ROOT_PATH]: okResponse({ books: [...VALID_ROOT_INDEX.books, { bookKey: "other", path: "books/other/index.json" }] }),
        [BOOK_INDEX_PATH]: okResponse(VALID_BOOK_INDEX),
        [otherBookIndexPath]: okResponse({ ...VALID_BOOK_INDEX, bookKey: "other" }),
      })(path),
    );
    vi.stubGlobal("fetch", fetchSpy);

    await getLocalSourceAvailability(BOOK_KEY, READY_FINGERPRINT);
    await getLocalSourceAvailability("other", READY_FINGERPRINT);

    expect(fetchSpy.mock.calls.filter((call) => call[0] === ROOT_PATH)).toHaveLength(1);
  });

  it("caches a failed probe too, so a known-unavailable root isn't re-fetched", async () => {
    const fetchSpy = vi.fn(async () => notFoundResponse());
    vi.stubGlobal("fetch", fetchSpy);

    await getLocalSourceAvailability(BOOK_KEY, READY_FINGERPRINT);
    await getLocalSourceAvailability(BOOK_KEY, READY_FINGERPRINT);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("resetLocalSourceCache() clears cached results so the next call re-fetches", async () => {
    const fetchSpy = vi.fn(async (path: string) => readyRouter(path));
    vi.stubGlobal("fetch", fetchSpy);

    await getLocalSourceAvailability(BOOK_KEY, READY_FINGERPRINT);
    resetLocalSourceCache();
    await getLocalSourceAvailability(BOOK_KEY, READY_FINGERPRINT);

    expect(fetchSpy.mock.calls.filter((call) => call[0] === ROOT_PATH)).toHaveLength(2);
    expect(fetchSpy.mock.calls.filter((call) => call[0] === BOOK_INDEX_PATH)).toHaveLength(2);
  });
});

describe("getLocalSourceAvailability — no persisted storage", () => {
  it("never reads or writes localStorage, sessionStorage, or IndexedDB", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    stubFetch(readyRouter);

    await getLocalSourceAvailability(BOOK_KEY, READY_FINGERPRINT);
    resetLocalSourceCache();
    await getLocalSourceAvailability(BOOK_KEY, "lsrc_bbb222");

    expect(setItem).not.toHaveBeenCalled();
    expect(getItem).not.toHaveBeenCalled();
    expect(typeof indexedDB === "undefined" || indexedDB === null).toBe(true);
  });
});

describe("loadLocalChapter", () => {
  function readyState(): Extract<LocalSourceAvailability, { state: "ready" }> {
    return { state: "ready", index: VALID_BOOK_INDEX };
  }

  it("fetches the chapter at the controlled path from the ready index", async () => {
    const fetchSpy = vi.fn(async (path: string) => only({ [CHAPTER_PATH]: okResponse(VALID_CHAPTER) })(path));
    vi.stubGlobal("fetch", fetchSpy);

    await expect(loadLocalChapter(readyState(), "ch01")).resolves.toEqual(VALID_CHAPTER);
    expect(fetchSpy).toHaveBeenCalledWith(CHAPTER_PATH, expect.anything());
  });

  it("forwards the AbortSignal to fetch unmodified", async () => {
    const fetchSpy = vi.fn(async () => okResponse(VALID_CHAPTER));
    vi.stubGlobal("fetch", fetchSpy);
    const controller = new AbortController();

    await loadLocalChapter(readyState(), "ch01", controller.signal);

    expect(fetchSpy).toHaveBeenCalledWith(CHAPTER_PATH, { signal: controller.signal });
  });

  it("rejects without fetching when chapterKey isn't in the ready index", async () => {
    const fetchSpy = vi.fn(async () => okResponse(VALID_CHAPTER));
    vi.stubGlobal("fetch", fetchSpy);

    await expect(loadLocalChapter(readyState(), "ch99")).rejects.toThrow(/ch99/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects when the fetched shard's bookKey/chapterKey doesn't match the request", async () => {
    stubFetch(only({ [CHAPTER_PATH]: okResponse({ ...VALID_CHAPTER, chapterKey: "ch02" }) }));

    await expect(loadLocalChapter(readyState(), "ch01")).rejects.toThrow(/不一致/);
  });

  it("aborting chapter A while switching to chapter B leaves A rejected with AbortError and B resolved, with no cross-contamination", async () => {
    const bChapter = { ...VALID_CHAPTER, chapterKey: "ch02" };
    const bPath = `/local-sources/books/${BOOK_KEY}/chapters/ch02.json`;
    const bookIndexTwoChapters = {
      ...VALID_BOOK_INDEX,
      chapters: [...VALID_BOOK_INDEX.chapters, { chapterKey: "ch02", title: "第二章", path: "chapters/ch02.json", sha256: `sha256:${"b".repeat(64)}` }],
    };
    const ready: Extract<LocalSourceAvailability, { state: "ready" }> = { state: "ready", index: bookIndexTwoChapters };

    const controllerA = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string, init?: { signal?: AbortSignal }) => {
        if (path === CHAPTER_PATH) {
          return new Promise<FakeResponse>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
          });
        }
        if (path === bPath) return okResponse(bChapter);
        throw new Error(`unexpected fetch: ${path}`);
      }),
    );

    const chapterAPromise = loadLocalChapter(ready, "ch01", controllerA.signal);
    controllerA.abort();
    const chapterBPromise = loadLocalChapter(ready, "ch02");

    await expect(chapterAPromise).rejects.toMatchObject({ name: "AbortError" });
    await expect(chapterBPromise).resolves.toEqual(bChapter);
  });
});
