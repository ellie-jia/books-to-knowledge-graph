import type { SourceSpan } from "@bkg/schema";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetLocalSourceCache } from "../data/local-source-availability.js";
import { stubMatchMedia } from "../hooks/match-media.test-support.js";
import { i18nReady } from "../i18n/index.js";
import { SourceQuoteItem } from "./SourceQuoteItem.js";

type FakeResponse = { readonly ok: boolean; readonly status: number; readonly json: () => Promise<unknown> };

function okResponse(body: unknown): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

const ROUTE_KEY = "quote-route--f00001";
const BOOK_KEY = "book-with-space";
const FINGERPRINT = "lsrc_quote0001";
const SOURCE: SourceSpan = {
  key: "book-with-space/source one",
  bookKey: BOOK_KEY,
  chapterKey: "ch01",
  anchorIds: ["pa_quote01", "pa_quote02"],
  quote: "这是一个可携带的来源片段。",
  display: { chapterLabel: "第一章", paragraphStart: 2, paragraphEnd: 3, physicalLocation: null },
  referencedByNodeIds: ["node-1"],
};

const BOOK_INDEX = {
  bookKey: BOOK_KEY,
  localSourceFingerprint: FINGERPRINT,
  chapters: [{ chapterKey: "ch01", title: "第一章", path: "chapters/ch01.json", sha256: `sha256:${"a".repeat(64)}` }],
};

function renderQuote(localSourceFingerprint: string | null = FINGERPRINT, source: SourceSpan = SOURCE) {
  return render(
    <MemoryRouter>
      <ul>
        <SourceQuoteItem
          source={source}
          localSourceFingerprint={localSourceFingerprint}
          routeKey={ROUTE_KEY}
        />
      </ul>
    </MemoryRouter>,
  );
}

function stubFetch(router: (url: string) => FakeResponse): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (url: string) => router(url));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function readyRouter(url: string): FakeResponse {
  if (url === `/local-sources/collections/${ROUTE_KEY}/index.json`) return okResponse({ books: [{ bookKey: BOOK_KEY, path: `books/${BOOK_KEY}/index.json` }] });
  if (url === `/local-sources/collections/${ROUTE_KEY}/books/${encodeURIComponent(BOOK_KEY)}/index.json`) return okResponse(BOOK_INDEX);
  throw new Error(`unexpected fetch: ${url}`);
}

beforeAll(async () => {
  await i18nReady;
});

beforeEach(() => {
  resetLocalSourceCache();
  stubMatchMedia(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SourceQuoteItem", () => {
  it("keeps quote metadata and links to the complete highlighted chapter", async () => {
    const fetchMock = stubFetch(readyRouter);
    renderQuote();

    expect(screen.getByTestId("source-quote-item").querySelector(".source-quote")).toBeTruthy();
    expect(screen.getByTestId("source-quote-item").querySelector(".source-quote-meta")).toBeTruthy();
    expect(screen.getByTestId("source-quote-item").querySelector(".source-quote-actions")).toBeTruthy();
    expect(await screen.findByRole("link", { name: "查看本章" })).toHaveAttribute(
      "href",
      `/collections/${ROUTE_KEY}/sources?book=${encodeURIComponent(BOOK_KEY)}&chapter=${encodeURIComponent(SOURCE.chapterKey)}&source=${encodeURIComponent(SOURCE.key)}`,
    );
    expect(screen.queryByRole("button", { name: "展开前后文" })).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("chapters/"))).toBe(false);
  });

  it("shows the PDF page number instead of a paragraph range when physicalLocation is set", async () => {
    stubFetch(readyRouter);
    const pdfSource: SourceSpan = {
      ...SOURCE,
      display: { ...SOURCE.display, physicalLocation: { kind: "page", pageStart: 18, pageEnd: 19 } },
    };
    renderQuote(FINGERPRINT, pdfSource);

    expect(screen.getByTestId("source-quote-item").querySelector(".source-quote-meta")).toHaveTextContent(
      "第一章 · 第 18–19 页",
    );
  });

  it("shows unavailable state and never fetches a chapter", async () => {
    const fetchMock = stubFetch((url) => {
      if (url === `/local-sources/collections/${ROUTE_KEY}/index.json`) return okResponse({ books: [] });
      throw new Error(`unexpected fetch: ${url}`);
    });
    renderQuote();

    await screen.findByText("完整原文仅在本地可用。");
    expect(screen.getByTestId("source-quote-disabled-reason")).toBeTruthy();
    expect(screen.getByRole("button", { name: "查看本章" })).toBeDisabled();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("chapters/"))).toBe(false);
  });

  it("shows mismatch state and never fetches a chapter", async () => {
    const fetchMock = stubFetch((url) => {
      if (url === `/local-sources/collections/${ROUTE_KEY}/index.json`) {
        return okResponse({ books: [{ bookKey: BOOK_KEY, path: `books/${BOOK_KEY}/index.json` }] });
      }
      if (url === `/local-sources/collections/${ROUTE_KEY}/books/${encodeURIComponent(BOOK_KEY)}/index.json`) {
        return okResponse({ ...BOOK_INDEX, localSourceFingerprint: "lsrc_stale00" });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    renderQuote();

    await screen.findByText("本地原文版本不匹配，请重新生成。");
    expect(screen.getByRole("button", { name: "查看本章" })).toBeDisabled();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("chapters/"))).toBe(false);
  });
});
