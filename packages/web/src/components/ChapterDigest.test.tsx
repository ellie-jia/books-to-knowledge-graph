import type { BookRuntime } from "@bkg/schema";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { i18nReady } from "../i18n/index.js";
import { ChapterDigest } from "./ChapterDigest.js";

type FakeResponse = { readonly ok: boolean; readonly status: number; readonly json: () => Promise<unknown> };

const CHAPTER: BookRuntime["outline"][number] = {
  chapterKey: "ch01",
  title: "第一章",
  order: 1,
  digestPath: "books/advantage/chapter-digests/ch01.json",
  digestState: "ready",
};

const DIGEST = {
  schemaVersion: 1,
  bookKey: "advantage",
  chapterKey: "ch01",
  summary: { text: "先建立判断框架。", sourceKeys: ["advantage/ch01/p1"] },
  concepts: [],
  methods: [
    {
      key: "method-opening",
      title: "先定锚",
      whenToUse: "需要控制谈判起点时。",
      how: ["先提出有空间的目标。"],
      whyItWorks: "它会影响后续讨论范围。",
      sourceKeys: ["advantage/ch01/p1"],
      limitations: [],
      promotedNodeIds: ["node-anchor"],
    },
  ],
  mechanisms: [],
  conditions: [],
  limitations: [],
};

function okResponse(body: unknown): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

afterEach(() => vi.unstubAllGlobals());

describe("ChapterDigest", () => {
  beforeAll(async () => {
    await i18nReady;
  });

  it("loads the published digest lazily and exposes promoted nodes", async () => {
    const onOpenNode = vi.fn();
    const fetchSpy = vi.fn(async (path: string) => {
      expect(path).toBe("/data/collections/route-a/books/advantage/chapter-digests/ch01.json");
      return okResponse(DIGEST);
    });
    vi.stubGlobal("fetch", fetchSpy);

    render(<MemoryRouter><ChapterDigest
      bookKey="advantage"
      chapter={CHAPTER}
      routeKey="route-a"
      availableSourceKeys={new Set(["advantage/ch01/p1"])}
      sourceLabels={new Map([["advantage/ch01/p1", { chapterLabel: "第一章", paragraphStart: 1, paragraphEnd: 1 }]])}
      nodeLabels={new Map([["node-anchor", "锚定目标"]])}
      onOpenNode={onOpenNode}
    /></MemoryRouter>);

    expect(screen.getByTestId("chapter-digest-loading")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("chapter-digest")).toBeTruthy());
    expect(screen.getByTestId("chapter-digest-summary")).toHaveTextContent("先建立判断框架。");
    expect(screen.getAllByRole("link", { name: "第一章 · 第 1–1 段" })[0]).toHaveAttribute(
      "href",
      "/collections/route-a/sources?book=advantage&chapter=ch01&source=advantage%2Fch01%2Fp1",
    );

    expect(screen.queryByText("advantage/ch01/p1")).toBeNull();
    expect(screen.queryByText("node-anchor")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "锚定目标" }));
    expect(onOpenNode).toHaveBeenCalledWith("node-anchor");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("keeps unavailable chapters honest", () => {
    render(<MemoryRouter>
      <ChapterDigest
        bookKey="advantage"
        chapter={{ ...CHAPTER, digestPath: null, digestState: "unavailable" }}
        routeKey="route-a"
        availableSourceKeys={new Set()}
      />
    </MemoryRouter>);

    expect(screen.getByTestId("chapter-digest-unavailable")).toHaveTextContent("暂无可发布的知识摘要");
    expect(screen.getByRole("link", { name: "查看完整章节" })).toHaveAttribute(
      "href",
      "/collections/route-a/sources?book=advantage&chapter=ch01",
    );
  });

  it("keeps the retry action after a transient loading failure", async () => {
    const fetchSpy = vi.fn()
      .mockRejectedValueOnce(new Error("temporary failure"))
      .mockResolvedValueOnce(okResponse(DIGEST));
    vi.stubGlobal("fetch", fetchSpy);

    render(<MemoryRouter><ChapterDigest bookKey="advantage" chapter={CHAPTER} routeKey="route-a" availableSourceKeys={new Set(["advantage/ch01/p1"])} /></MemoryRouter>);

    await waitFor(() => expect(screen.getByTestId("chapter-digest-error")).toBeTruthy());
    await userEvent.click(screen.getByRole("button", { name: "重试" }));
    await waitFor(() => expect(screen.getByTestId("chapter-digest")).toBeTruthy());
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("uses localized neutral labels when display inventory is absent", async () => {
    const onOpenNode = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async () => okResponse(DIGEST)));

    render(<MemoryRouter><ChapterDigest
      bookKey="advantage"
      chapter={CHAPTER}
      routeKey="route-a"
      availableSourceKeys={new Set(["advantage/ch01/p1"])}
      onOpenNode={onOpenNode}
    /></MemoryRouter>);

    await waitFor(() => expect(screen.getByTestId("chapter-digest")).toBeTruthy());
    expect(screen.queryByText("advantage/ch01/p1")).toBeNull();
    expect(screen.queryByText("node-anchor")).toBeNull();
    expect(screen.getAllByRole("link", { name: "来源位置" })).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "知识点" }));
    expect(onOpenNode).toHaveBeenCalledWith("node-anchor");
  });
});
