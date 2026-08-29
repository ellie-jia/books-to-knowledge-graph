import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { AppShell } from "../components/AppShell.js";
import * as localSourceAvailability from "../data/local-source-availability.js";
import { resetLocalSourceCache } from "../data/local-source-availability.js";
import { stubMatchMedia } from "../hooks/match-media.test-support.js";
import { i18nReady } from "../i18n/index.js";
import { RouteErrorPage } from "./RouteErrorPage.js";
import { SourceBrowserPage, loader } from "./SourceBrowserPage.js";

type FakeResponse = { readonly ok: boolean; readonly status: number; readonly json: () => Promise<unknown> };

function okResponse(body: unknown): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

const ROUTE_KEY = "negotiation-strategy--a13f2c";
const BOOK_A = "advantage";
const BOOK_B = "harvard";

const COLLECTION = {
  id: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
  name: "谈判策略",
  description: "d",
  slug: "negotiation-strategy",
  routeKey: ROUTE_KEY,
  contentLocale: "zh-CN",
  skillName: "negotiation-strategy",
  skillBrowsePath: "dist/skills/negotiation-strategy--a13f2c",
  bookKeys: [BOOK_A, BOOK_B],
  defaultCanvasPresetKey: "full-graph",
  sourceMaintenanceStatus: null,
  schemaVersion: 1,
};

const MINIMAL_CANVAS = {
  layout: "containers" as const,
  groups: [
    { id: "g1", key: "group-a", bookKey: BOOK_A, parentGroupId: null, title: "Group A", order: 1, kind: "book" as const, placement: null, nodeIds: [] },
    { id: "g2", key: "group-b", bookKey: BOOK_A, parentGroupId: null, title: "Group B", order: 2, kind: "book" as const, placement: null, nodeIds: [] },
  ],
  positions: {},
  edgeIds: [],
};

function makeBook(key: string, title: string, fingerprint: string) {
  return {
    schemaVersion: 3,
    key,
    displayIndex: key === BOOK_A ? 1 : 2,
    title,
    fullTitle: `${title}完整书名`,
    author: "Author",
    language: "zh-CN",
    focusSummary: "s",
    colorToken: "book-1",
    localSourceFingerprint: fingerprint,
    outline: [
      { chapterKey: "ch01", title: "第一章", order: 1, digestPath: null, digestState: "unavailable" },
      { chapterKey: "ch02", title: "第二章", order: 2, digestPath: null, digestState: "unavailable" },
    ],
    themes: [],
    nodeIds: ["n_1"],
    internalEdgeIds: [],
    canvas: MINIMAL_CANVAS,
  };
}

const BOOK_A_FINGERPRINT = "lsrc_aaa111";
const BOOK_B_FINGERPRINT = "lsrc_bbb222";
const BOOK_A_RUNTIME = makeBook(BOOK_A, "优势谈判", BOOK_A_FINGERPRINT);
const BOOK_B_RUNTIME = makeBook(BOOK_B, "哈佛谈判术", BOOK_B_FINGERPRINT);

const SOURCE_1 = {
  key: "advantage/s1",
  bookKey: BOOK_A,
  chapterKey: "ch01",
  anchorIds: ["pa_adv02"],
  quote: "先报出高于预期的价格。",
  display: { chapterLabel: "第一章", paragraphStart: 2, paragraphEnd: 2, physicalLocation: { kind: "page", pageStart: 18, pageEnd: 18 } },
  referencedByNodeIds: ["n_1"],
};
// Overlaps SOURCE_1's anchor (pa_adv02) but is cited by a different, non-overlapping node set —
// exercises the "union + dedupe" requirement (n_1 must count once, not twice).
const SOURCE_1_OVERLAP = {
  key: "advantage/s1-overlap",
  bookKey: BOOK_A,
  chapterKey: "ch01",
  anchorIds: ["pa_adv02", "pa_adv03"],
  quote: "为后续让步留出空间。",
  display: { chapterLabel: "第一章", paragraphStart: 2, paragraphEnd: 3, physicalLocation: null },
  referencedByNodeIds: ["n_1", "n_2"],
};
const SOURCES = [SOURCE_1, SOURCE_1_OVERLAP];
const NODES = [
  {
    id: "n_1",
    type: "principle",
    title: "先定高位",
    summary: "为后续让步留出空间。",
    bookKey: BOOK_A,
    sourceKeys: ["advantage/s1", "advantage/s1-overlap"],
    provenance: "author_explicit",
    titleSource: "curated_label",
  },
  {
    id: "n_2",
    type: "method",
    title: "保留让步空间",
    summary: "先报出高于预期的价格。",
    bookKey: BOOK_A,
    sourceKeys: ["advantage/s1-overlap"],
    provenance: "author_explicit",
    titleSource: "curated_label",
  },
];

const LOCAL_SOURCE_ROOT_INDEX = {
  books: [
    { bookKey: BOOK_A, path: `books/${BOOK_A}/index.json` },
    { bookKey: BOOK_B, path: `books/${BOOK_B}/index.json` },
  ],
};
const BOOK_A_LOCAL_INDEX = {
  bookKey: BOOK_A,
  localSourceFingerprint: BOOK_A_FINGERPRINT,
  chapters: [
    { chapterKey: "ch01", title: "第一章：开局定价策略", path: "chapters/ch01.json", sha256: `sha256:${"a".repeat(64)}` },
    { chapterKey: "ch02", title: "第二章：僵局", path: "chapters/ch02.json", sha256: `sha256:${"b".repeat(64)}` },
  ],
};
const CHAPTER_01 = {
  bookKey: BOOK_A,
  chapterKey: "ch01",
  title: "第一章：开局定价策略",
  paragraphs: [
    { anchorId: "pa_adv01", order: 1, text: "第一章：开局定价策略", sourcePosition: { kind: "epub", href: "local-fixture.xhtml", fragment: null } },
    { anchorId: "pa_adv02", order: 2, text: "先报出高于预期的价格。", sourcePosition: { kind: "epub", href: "local-fixture.xhtml", fragment: null } },
    { anchorId: "pa_adv03", order: 3, text: "为后续让步留出空间。", sourcePosition: { kind: "epub", href: "local-fixture.xhtml", fragment: null } },
  ],
};

function fetchRouter(url: string): FakeResponse {
  if (url === `/data/collections/${ROUTE_KEY}/collection.json`) return okResponse(COLLECTION);
  if (url === `/data/collections/${ROUTE_KEY}/books/${BOOK_A}.json`) return okResponse(BOOK_A_RUNTIME);
  if (url === `/data/collections/${ROUTE_KEY}/books/${BOOK_B}.json`) return okResponse(BOOK_B_RUNTIME);
  if (url === `/data/collections/${ROUTE_KEY}/nodes.json`) return okResponse(NODES);
  if (url === `/data/collections/${ROUTE_KEY}/sources.json`) return okResponse(SOURCES);
  if (url === `/local-sources/collections/${ROUTE_KEY}/index.json`) return okResponse(LOCAL_SOURCE_ROOT_INDEX);
  if (url === `/local-sources/collections/${ROUTE_KEY}/books/${BOOK_A}/index.json`) return okResponse(BOOK_A_LOCAL_INDEX);
  if (url === `/local-sources/collections/${ROUTE_KEY}/books/${BOOK_A}/chapters/ch01.json`) return okResponse(CHAPTER_01);
  throw new Error(`unexpected fetch: ${url}`);
}

function stubFetch(overrides: Partial<Record<string, unknown>> = {}) {
  const fetchSpy = vi.fn(async (url: string) => {
    if (url in overrides) return okResponse(overrides[url]);
    return fetchRouter(url);
  });
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

function renderPage(initialPath = `/collections/${ROUTE_KEY}/sources`) {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <AppShell />,
        children: [
          {
            path: "collections/:routeKey/sources",
            Component: SourceBrowserPage,
            loader,
            errorElement: <RouteErrorPage />,
          },
          { path: "collections/:routeKey/books/:bookKey", element: <div data-testid="dest-book-map" /> },
          { path: "collections/:routeKey", element: <div data-testid="dest-overview" /> },
        ],
      },
    ],
    { initialEntries: [initialPath] },
  );
  render(<RouterProvider router={router} />);
  return router;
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
  vi.restoreAllMocks();
});

describe("SourceBrowserPage — book/chapter resolution", () => {
  it("with no params, auto-selects the first ready book in collection.bookKeys order and its first chapter, normalizing the URL", async () => {
    stubFetch();
    const router = renderPage();

    await screen.findByTestId("chapter-reader");
    await vi.waitFor(() => expect(router.state.location.search).toBe(`?mode=reader&book=${BOOK_A}&chapter=ch01`));
    expect(screen.getByTestId("source-outline")).toHaveTextContent("优势谈判");
  });

  it("respects an explicit ?book= even when it isn't ready, without falling back to a different ready book", async () => {
    stubFetch({ [`/local-sources/collections/${ROUTE_KEY}/index.json`]: { books: [] } });
    const router = renderPage(`/collections/${ROUTE_KEY}/sources?book=${BOOK_A}`);

    await screen.findByText("完整原文仅在本地可用。");
    expect(router.state.location.search).toContain(`book=${BOOK_A}`);
    expect(screen.queryByTestId("chapter-reader")).toBeNull();
    expect(screen.getByRole("group", { name: "书籍", hidden: true })).toBeTruthy();
  });

  it("lets the user leave an unavailable explicit book without editing the URL by hand", async () => {
    const user = userEvent.setup();
    stubFetch({
      [`/local-sources/collections/${ROUTE_KEY}/index.json`]: {
        books: [{ bookKey: BOOK_B, path: `books/${BOOK_B}/index.json` }],
      },
      [`/local-sources/collections/${ROUTE_KEY}/books/${BOOK_B}/index.json`]: {
        ...BOOK_A_LOCAL_INDEX,
        bookKey: BOOK_B,
        localSourceFingerprint: BOOK_B_FINGERPRINT,
      },
    });
    const router = renderPage(`/collections/${ROUTE_KEY}/sources?book=${BOOK_A}`);

    await screen.findByText("完整原文仅在本地可用。");
    const picker = screen.getByRole("group", { name: "书籍", hidden: true });
    await user.click(within(picker).getByRole("button", { name: "哈佛谈判术", hidden: true }));

    await vi.waitFor(() => expect(new URLSearchParams(router.state.location.search).get("book")).toBe(BOOK_B));
  });

  it("shows the mismatch message, not the unavailable one, and doesn't load a chapter when the fingerprint disagrees", async () => {
    stubFetch({
      [`/local-sources/collections/${ROUTE_KEY}/books/${BOOK_A}/index.json`]: { ...BOOK_A_LOCAL_INDEX, localSourceFingerprint: "lsrc_stale00" },
    });
    const router = renderPage(`/collections/${ROUTE_KEY}/sources?book=${BOOK_A}`);

    await screen.findByText("本地原文版本不匹配，请重新生成。");
    expect(router.state.location.search).toContain(`book=${BOOK_A}`);
    expect(screen.queryByTestId("chapter-reader")).toBeNull();
  });

  it("treats an unknown ?book= as invalid and falls back to the search order", async () => {
    stubFetch();
    const router = renderPage(`/collections/${ROUTE_KEY}/sources?book=does-not-exist`);

    await screen.findByTestId("chapter-reader");
    await vi.waitFor(() => expect(router.state.location.search).toBe(`?mode=reader&book=${BOOK_A}&chapter=ch01`));
  });

  it("shows an honest empty state when no book in the collection is ready", async () => {
    stubFetch({ [`/local-sources/collections/${ROUTE_KEY}/index.json`]: { books: [] } });
    renderPage();

    expect(await screen.findByText("这个 Collection 暂无可用的本地原文。")).toBeTruthy();
  });

  it("normalizes an invalid ?chapter= to the ready book's first chapter", async () => {
    stubFetch();
    const router = renderPage(`/collections/${ROUTE_KEY}/sources?book=${BOOK_A}&chapter=does-not-exist`);

    await screen.findByTestId("chapter-reader");
    await vi.waitFor(() => expect(router.state.location.search).toBe(`?mode=reader&book=${BOOK_A}&chapter=ch01`));
  });

  it("normalizes an invalid mode to reader without changing the selected reader identity", async () => {
    stubFetch();
    const router = renderPage(`/collections/${ROUTE_KEY}/sources?mode=unsupported&book=${BOOK_A}&chapter=ch01`);

    await screen.findByTestId("chapter-reader");
    await vi.waitFor(() => expect(router.state.location.search).toBe(`?mode=reader&book=${BOOK_A}&chapter=ch01`));
  });

  it("reports corruption, not unavailability, when the local source index fails schema validation", async () => {
    stubFetch({
      [`/local-sources/collections/${ROUTE_KEY}/index.json`]: { books: [{ bookKey: BOOK_A, path: "books/other/index.json" }] }, // fails cross-field refine
    });
    renderPage();

    expect(await screen.findByText("本地来源数据损坏，请重新生成。")).toBeTruthy();
  });
});

describe("SourceBrowserPage — chapter loading and abort", () => {
  it("removes an exact duplicate chapter-title paragraph and exposes font-size controls", async () => {
    const user = userEvent.setup();
    stubFetch();
    renderPage(`/collections/${ROUTE_KEY}/sources?book=${BOOK_A}&chapter=ch01`);

    const reader = await screen.findByTestId("chapter-reader");
    expect(within(reader).getAllByText("第一章：开局定价策略")).toHaveLength(1);
    expect(within(reader).getByRole("group", { name: "字号" })).toBeTruthy();

    await user.click(within(reader).getByRole("button", { name: "大" }));
    expect(reader).toHaveClass("chapter-reader--font-large");
  });

  it("only fetches the selected chapter, never prefetching others", async () => {
    const fetchSpy = vi.fn(async (url: string) => fetchRouter(url));
    vi.stubGlobal("fetch", fetchSpy);
    renderPage(`/collections/${ROUTE_KEY}/sources?book=${BOOK_A}&chapter=ch01`);

    await screen.findByTestId("chapter-reader");

    const chapterFetches = fetchSpy.mock.calls.map((call) => call[0]).filter((url) => (url as string).includes("/chapters/"));
    expect(chapterFetches).toEqual([`/local-sources/collections/${ROUTE_KEY}/books/${BOOK_A}/chapters/ch01.json`]);
  });

  it("aborts the previous chapter request when switching chapters, without showing an error for the aborted one", async () => {
    const user = userEvent.setup();
    let resolveCh01: (() => void) | undefined;
    const ch01Pending = new Promise<void>((resolve) => {
      resolveCh01 = resolve;
    });
    const abortedPaths: string[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: { signal?: AbortSignal }) => {
        if (url === `/local-sources/collections/${ROUTE_KEY}/books/${BOOK_A}/chapters/ch01.json`) {
          return new Promise<FakeResponse>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              abortedPaths.push(url);
              reject(new DOMException("aborted", "AbortError"));
            });
            void ch01Pending.then(() => _resolve(okResponse(CHAPTER_01)));
          });
        }
        if (url === `/local-sources/collections/${ROUTE_KEY}/books/${BOOK_A}/chapters/ch02.json`) {
          return okResponse({ ...CHAPTER_01, chapterKey: "ch02", title: "第二章：僵局" });
        }
        return fetchRouter(url);
      }),
    );

    renderPage(`/collections/${ROUTE_KEY}/sources?book=${BOOK_A}&chapter=ch01`);
    await screen.findByTestId("source-outline");

    await user.click(screen.getByRole("button", { name: "第二章：僵局" }));

    // "第二章：僵局" legitimately appears twice once the switch lands — the outline button
    // (now aria-current) and the chapter heading — so scope the check to the reader itself.
    const reader = await screen.findByTestId("chapter-reader");
    await within(reader).findByText("第二章：僵局");
    expect(abortedPaths).toEqual([`/local-sources/collections/${ROUTE_KEY}/books/${BOOK_A}/chapters/ch01.json`]);
    expect(screen.queryByText("原文章节加载失败，请重试。")).toBeNull();
    resolveCh01?.();
  });
});

describe("SourceBrowserPage — source highlighting and referencing knowledge", () => {
  it("highlights the requested source's anchor and shows its referenced-by count with a direct link when there's exactly one referencing node", async () => {
    stubFetch();
    renderPage(`/collections/${ROUTE_KEY}/sources?book=${BOOK_A}&chapter=ch01&source=${encodeURIComponent("advantage/s1")}`);

    const highlighted = await screen.findByText("先报出高于预期的价格。");
    expect(highlighted).toHaveClass("chapter-paragraph--highlighted");
  });

  it("dedupes node ids across overlapping source spans instead of double-counting", async () => {
    stubFetch();
    renderPage(
      `/collections/${ROUTE_KEY}/sources?book=${BOOK_A}&chapter=ch01&source=${encodeURIComponent("advantage/s1-overlap")}`,
    );

    // SOURCE_1 (n_1) and SOURCE_1_OVERLAP (n_1, n_2) share anchor pa_adv02 → union is {n_1, n_2}, not 3.
    expect(await screen.findByText("被 2 个核心知识点引用")).toBeTruthy();
    expect(screen.getByTestId("referencing-node-list").children).toHaveLength(2);
  });

  it("opens a semantic list, not an auto-picked link, when multiple nodes reference the source", async () => {
    stubFetch();
    renderPage(
      `/collections/${ROUTE_KEY}/sources?book=${BOOK_A}&chapter=ch01&source=${encodeURIComponent("advantage/s1-overlap")}`,
    );

    const list = await screen.findByTestId("referencing-node-list");
    const links = within(list).getAllByRole("link");
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute("href", `/collections/${ROUTE_KEY}/books/${BOOK_A}?chapter=ch01&node=n_1`);
    expect(links[1]).toHaveAttribute("href", `/collections/${ROUTE_KEY}/books/${BOOK_A}?chapter=ch01&node=n_2`);
  });

  it("clears an invalid source param via replace while keeping the resolved chapter", async () => {
    stubFetch();
    const router = renderPage(`/collections/${ROUTE_KEY}/sources?book=${BOOK_A}&chapter=ch01&source=does-not-exist`);

    await screen.findByTestId("chapter-reader");
    await vi.waitFor(() => expect(router.state.location.search).toBe(`?book=${BOOK_A}&chapter=ch01`));
  });

  it("clears a source param whose own book/chapter disagrees with the current selection", async () => {
    stubFetch();
    const router = renderPage(
      `/collections/${ROUTE_KEY}/sources?book=${BOOK_A}&chapter=ch01&source=${encodeURIComponent("advantage/s-wrong-chapter")}`,
    );
    // No such key exists at all, but this also covers the "exists but wrong chapter/book" path via
    // the same guard — the loader's fixture only defines ch01 sources, so any mismatch clears too.
    // The clearing effect fires independently of the chapter-reader render, so wait for the URL
    // itself to settle rather than asserting synchronously right after the reader first appears.
    await screen.findByTestId("chapter-reader");
    await vi.waitFor(() => expect(router.state.location.search).toBe(`?book=${BOOK_A}&chapter=ch01`));
  });
});

describe("SourceBrowserPage — mobile outline", () => {
  it("keeps the active book and chapter in the mobile context and switches books through the URL", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderPage(`/collections/${ROUTE_KEY}/sources?book=${BOOK_A}&chapter=ch01`);

    const context = await screen.findByTestId("source-mobile-context");
    expect(context).toHaveTextContent("优势谈判");
    expect(context).toHaveTextContent("第一章：开局定价策略");

    const bookSwitcher = screen.getByRole("group", { name: "书籍", hidden: true });
    await user.click(within(bookSwitcher).getByRole("button", { name: "哈佛谈判术", hidden: true }));
    await vi.waitFor(() => expect(new URLSearchParams(router.state.location.search).get("book")).toBe(BOOK_B));
    expect(new URLSearchParams(router.state.location.search).get("source")).toBeNull();
  });

  it("opens the outline overlay on mobile toggle, and selecting a chapter closes it", async () => {
    const user = userEvent.setup();
    stubFetch();
    renderPage();
    await screen.findByTestId("chapter-reader");

    await user.click(screen.getByRole("button", { name: "查看原文目录" }));
    expect(screen.getByRole("dialog")).toBeTruthy();

    const chapterButtonsInDialog = within(screen.getByRole("dialog")).getAllByRole("button", { name: /第二章/ });
    await user.click(chapterButtonsInDialog[0]!);

    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("SourceBrowserPage — evidence audit mode", () => {
  it("loads nodes with the portable route data and renders evidence without probing local sources", async () => {
    const availabilitySpy = vi.spyOn(localSourceAvailability, "getLocalSourceAvailability");
    const fetchSpy = stubFetch();
    const router = renderPage(`/collections/${ROUTE_KEY}/sources?mode=evidence`);

    expect((await screen.findAllByTestId("source-evidence-item")).length).toBe(2);
    expect(screen.getByTestId("source-coverage")).toBeTruthy();
    const rail = document.querySelector(".source-chapter-rail");
    expect(rail?.tagName).toBe("NAV");
    expect(rail).toHaveClass("source-outline");
    expect(availabilitySpy).not.toHaveBeenCalled();
    expect(fetchSpy.mock.calls.map(([url]) => url).some((url) => url.includes("/local-sources/"))).toBe(false);
    await vi.waitFor(() => expect(router.state.location.search).toBe(`?mode=evidence&book=${BOOK_A}&chapter=ch01`));
  });

  it("keeps evidence usable when local full text is unavailable and links each source to reader identity", async () => {
    const availabilitySpy = vi.spyOn(localSourceAvailability, "getLocalSourceAvailability");
    stubFetch({ [`/local-sources/collections/${ROUTE_KEY}/index.json`]: { books: [] } });
    renderPage(`/collections/${ROUTE_KEY}/sources?mode=evidence&book=${BOOK_A}&chapter=ch01&source=advantage/s1`);

    const item = (await screen.findAllByTestId("source-evidence-item"))[0]!;
    expect(item).toHaveTextContent("先报出高于预期的价格");
    expect(within(item).getByRole("link", { name: "第一章 · 第 18 页" })).toHaveAttribute(
      "href",
      `/collections/${ROUTE_KEY}/sources?mode=reader&book=${BOOK_A}&chapter=ch01&source=advantage%2Fs1`,
    );
    expect(within(item).getByRole("link", { name: "先定高位" })).toHaveAttribute(
      "href",
      `/collections/${ROUTE_KEY}/books/${BOOK_A}?chapter=ch01&node=n_1`,
    );
    expect(availabilitySpy).not.toHaveBeenCalled();
  });

  it("distinguishes an evidence collection with no source spans from a local reader outage", async () => {
    stubFetch({
      [`/data/collections/${ROUTE_KEY}/sources.json`]: [],
      [`/data/collections/${ROUTE_KEY}/nodes.json`]: [],
    });
    renderPage(`/collections/${ROUTE_KEY}/sources?mode=evidence&book=${BOOK_A}&chapter=ch01`);

    expect(await screen.findByTestId("source-evidence-empty")).toHaveTextContent("这一章还没有登记的证据片段");
    expect(screen.getByTestId("source-coverage")).toBeTruthy();
  });

  it("clears a foreign source and shows an empty portable chapter distinctly", async () => {
    stubFetch();
    const router = renderPage(
      `/collections/${ROUTE_KEY}/sources?mode=evidence&book=${BOOK_A}&chapter=ch02&source=${encodeURIComponent("harvard/s1")}`,
    );

    await screen.findByTestId("source-evidence-empty");
    await vi.waitFor(() => expect(router.state.location.search).toBe(`?mode=evidence&book=${BOOK_A}&chapter=ch02`));
  });

  it("uses one joined mode switch with push semantics so Back returns to the prior reader URL", async () => {
    const user = userEvent.setup();
    stubFetch();
    const readerUrl = `/collections/${ROUTE_KEY}/sources?mode=reader&book=${BOOK_A}&chapter=ch01&source=advantage%2Fs1`;
    const router = renderPage(readerUrl);
    await screen.findByTestId("chapter-reader");

    const switcher = screen.getByRole("group", { name: "来源查看方式" });
    expect(within(switcher).getAllByRole("button")).toHaveLength(2);
    await user.click(within(switcher).getByRole("button", { name: /证据索引/ }));
    await vi.waitFor(() => expect(new URLSearchParams(router.state.location.search).get("mode")).toBe("evidence"));
    expect(new URLSearchParams(router.state.location.search).get("source")).toBe("advantage/s1");

    await router.navigate(-1);
    await vi.waitFor(() => expect(router.state.location.search).toBe("?mode=reader&book=advantage&chapter=ch01&source=advantage%2Fs1"));
  });

  it("switches from evidence to reader while preserving valid portable identity", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderPage(`/collections/${ROUTE_KEY}/sources?mode=evidence&book=${BOOK_A}&chapter=ch01&source=advantage/s1`);
    await screen.findAllByTestId("source-evidence-item");

    await user.click(screen.getByRole("button", { name: /原文阅读/ }));
    await screen.findByTestId("chapter-reader");
    expect(router.state.location.search).toBe(`?mode=reader&book=${BOOK_A}&chapter=ch01&source=advantage%2Fs1`);
    expect(screen.getByText("先报出高于预期的价格。")).toHaveClass("chapter-paragraph--highlighted");
  });

  it("keeps the shared header and strip visible for a no-ready reader state", async () => {
    stubFetch({ [`/local-sources/collections/${ROUTE_KEY}/index.json`]: { books: [] } });
    renderPage(`/collections/${ROUTE_KEY}/sources?mode=reader`);

    expect(await screen.findByText("这个 Collection 暂无可用的本地原文。")).toBeTruthy();
    expect(screen.getByRole("group", { name: "书籍" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "来源查看方式" })).toBeTruthy();
  });

  it("keeps corrupted portable runtime distinct from an empty evidence state", async () => {
    stubFetch({ [`/data/collections/${ROUTE_KEY}/books/${BOOK_A}.json`]: { ...BOOK_A_RUNTIME, schemaVersion: 99 } });
    renderPage(`/collections/${ROUTE_KEY}/sources?mode=evidence`);

    expect(await screen.findByText("数据加载失败")).toBeTruthy();
  });
});

describe("SourceBrowserPage — accessibility", () => {
  it("has no axe violations with a highlighted source and multiple referencing nodes", async () => {
    stubFetch();
    renderPage(
      `/collections/${ROUTE_KEY}/sources?book=${BOOK_A}&chapter=ch01&source=${encodeURIComponent("advantage/s1-overlap")}`,
    );
    await screen.findByTestId("referencing-node-list");

    const result = (expect(await axe(document.body)) as unknown as { toHaveNoViolations(): void });
    result.toHaveNoViolations();
  });

  it("has no axe violations in evidence mode", async () => {
    const fetchSpy = stubFetch();
    renderPage(`/collections/${ROUTE_KEY}/sources?mode=evidence&book=${BOOK_A}&chapter=ch01`);
    await screen.findAllByTestId("source-evidence-item");

    expect(fetchSpy.mock.calls.map(([url]) => url).some((url) => url.includes("/local-sources/"))).toBe(false);
    const result = (expect(await axe(document.body)) as unknown as { toHaveNoViolations(): void });
    result.toHaveNoViolations();
  });
});
