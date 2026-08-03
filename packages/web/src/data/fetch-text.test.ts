import { afterEach, describe, expect, it, vi } from "vitest";
import { DataLoadError } from "./fetch-json.js";
import { fetchText } from "./fetch-text.js";

type FakeResponse = { readonly ok: boolean; readonly status: number; readonly text: () => Promise<string> };

function okResponse(body: string): FakeResponse {
  return { ok: true, status: 200, text: () => Promise.resolve(body) };
}

function notFoundResponse(): FakeResponse {
  return { ok: false, status: 404, text: () => Promise.reject(new Error("should not be called")) };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchText", () => {
  it("resolves the raw response body without parsing it as JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse("# SKILL.md\n\nplain markdown, not JSON {not valid}")),
    );
    await expect(fetchText("/skills/negotiation-strategy--a13f2c/SKILL.md")).resolves.toBe(
      "# SKILL.md\n\nplain markdown, not JSON {not valid}",
    );
  });

  it("rejects with a DataLoadError(kind='http') on a non-2xx response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => notFoundResponse()),
    );
    await expect(fetchText("/skills/missing.md")).rejects.toMatchObject({
      kind: "http",
      status: 404,
      path: "/skills/missing.md",
    });
  });

  it("passes an AbortSignal through to fetch unmodified", async () => {
    const fetchSpy = vi.fn(async () => okResponse("ok"));
    vi.stubGlobal("fetch", fetchSpy);
    const controller = new AbortController();

    await fetchText("/skills/SKILL.md", controller.signal);

    expect(fetchSpy).toHaveBeenCalledWith("/skills/SKILL.md", { signal: controller.signal });
  });

  it("never wraps an AbortError into a DataLoadError", async () => {
    const abortError = new DOMException("aborted", "AbortError");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw abortError;
      }),
    );

    const error = await fetchText("/skills/SKILL.md").catch((caught: unknown) => caught);
    expect(error).toBe(abortError);
    expect(error).not.toBeInstanceOf(DataLoadError);
  });
});
