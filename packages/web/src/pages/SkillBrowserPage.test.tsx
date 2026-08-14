import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { stubMatchMedia } from "../hooks/match-media.test-support.js";
import { i18nReady } from "../i18n/index.js";
import { RouteErrorPage } from "./RouteErrorPage.js";
import { SkillBrowserPage, loader } from "./SkillBrowserPage.js";

beforeAll(async () => {
  await i18nReady;
});

beforeEach(() => {
  stubMatchMedia(true); // desktop by default; the mobile-specific tests override this themselves.
});

afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
  vi.unstubAllGlobals();
});

type FakeResponse = { readonly ok: boolean; readonly status: number; readonly json?: () => Promise<unknown>; readonly text?: () => Promise<string> };

function okJson(body: unknown): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

function okText(body: string): FakeResponse {
  return { ok: true, status: 200, text: () => Promise.resolve(body) };
}

function notFoundResponse(): FakeResponse {
  return { ok: false, status: 404, json: () => Promise.reject(new Error("nope")), text: () => Promise.reject(new Error("nope")) };
}

const ROUTE_KEY = "negotiation-strategy--a13f2c";

const MANIFEST = {
  schemaVersion: 4 as const,
  key: "negotiation-strategy",
  name: "谈判策略",
  collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
  sourceBookKeys: ["advantage", "harvard"],
  skillBrowsePath: "dist/skills/negotiation-strategy--a13f2c",
  entryFile: "SKILL.md",
  files: [
    { path: "SKILL.md", mediaType: "text/markdown" as const },
    { path: "agents/openai.yaml", mediaType: "application/yaml" as const },
    { path: "books/index.md", mediaType: "text/markdown" as const },
    { path: "catalog.md", mediaType: "text/markdown" as const },
    { path: "catalog/index.json", mediaType: "application/json" as const },
    { path: "glossary/index.md", mediaType: "text/markdown" as const },
    { path: "modules/breaking-deadlock.md", mediaType: "text/markdown" as const },
    { path: "modules/cross-book-synthesis.md", mediaType: "text/markdown" as const },
    { path: "modules/index.md", mediaType: "text/markdown" as const },
    { path: "modules/method-chain.md", mediaType: "text/markdown" as const },
    { path: "playbooks/index.md", mediaType: "text/markdown" as const },
    { path: "reference.json", mediaType: "application/json" as const },
    { path: "references/index.json", mediaType: "application/json" as const },
  ],
  moduleKeys: ["breaking-deadlock", "cross-book-synthesis", "method-chain"],
  modules: [
    {
      moduleKey: "breaking-deadlock",
      title: "打破僵局",
      category: "question",
      conclusion: "先识别僵局，再恢复谈判动力。",
      webPath: "/collections/negotiation-strategy--a13f2c/explore/knowledge-canvas?preset=breaking-deadlock",
    },
    {
      moduleKey: "cross-book-synthesis",
      title: "跨书综合",
      category: "cross_book",
      conclusion: "把不同书中的证据放进同一条可追溯的推理链。",
      webPath: "/collections/negotiation-strategy--a13f2c/explore/knowledge-canvas?preset=cross-book-synthesis",
    },
    {
      moduleKey: "method-chain",
      title: "方法链",
      category: "method",
      conclusion: "先诊断，再按顺序推进可执行的谈判动作。",
      webPath: "/collections/negotiation-strategy--a13f2c/explore/method-chain",
    },
  ],
  mode: "multi_book" as const,
  capabilities: { fullChapterKnowledge: false, authoredReasoningModules: true, portableSourceQuotes: true, localSourceResolution: true, groundedQuestionAnswering: true, evidenceInsufficiency: true, crossBookRelations: true, crossBookComparison: true },
  catalogPath: "catalog/index.json" as const, moduleIndexPath: "modules/index.md" as const, bookIndexPath: "books/index.md" as const,
  glossaryIndexPath: "glossary/index.md" as const, playbookIndexPath: "playbooks/index.md" as const, sourceIndexPath: "references/index.json" as const,
};

const SKILL_MD = "# Negotiation Collection Skill\n\n[打破僵局](modules/breaking-deadlock.md)\n\n[外部链接](https://example.com)";
const MODULE_MD = "# 打破僵局\n\n内容。";
const REFERENCE_JSON = '{"a":1}';

const SINGLE_BOOK_MANIFEST = {
  ...MANIFEST,
  name: "单书谈判策略",
  sourceBookKeys: ["advantage"],
  mode: "single_book" as const,
  capabilities: { ...MANIFEST.capabilities, crossBookRelations: false, crossBookComparison: false },
  modules: MANIFEST.modules.map((module) => ({ ...module, category: "method" as const, webPath: null })),
};

function fetchRouter(url: string): FakeResponse {
  if (url === `/data/collections/${ROUTE_KEY}/skill.json`) return okJson(MANIFEST);
  if (url === `/skills/${ROUTE_KEY}/SKILL.md`) return okText(SKILL_MD);
  if (url === `/skills/${ROUTE_KEY}/modules/breaking-deadlock.md`) return okText(MODULE_MD);
  if (url === `/skills/${ROUTE_KEY}/modules/cross-book-synthesis.md`) return okText("# 跨书综合\n\n内容。");
  if (url === `/skills/${ROUTE_KEY}/modules/method-chain.md`) return okText("# 方法链\n\n内容。");
  if (url === `/skills/${ROUTE_KEY}/reference.json`) return okText(REFERENCE_JSON);
  return notFoundResponse();
}

function stubFetch(overrides: Record<string, unknown> = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url in overrides) {
        const value = overrides[url];
        return value === undefined ? notFoundResponse() : typeof value === "string" ? okText(value) : okJson(value);
      }
      return fetchRouter(url);
    }),
  );
}

function renderAt(initialPath: string) {
  const router = createMemoryRouter(
    [
      {
        path: "/collections/:routeKey/skill",
        Component: SkillBrowserPage,
        loader,
        errorElement: <RouteErrorPage />,
      },
    ],
    { initialEntries: [initialPath] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

describe("SkillBrowserPage — desktop", () => {
  it("renders the delivery-first editorial composition with one invocation panel", async () => {
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/skill`);

    const page = await screen.findByTestId("page-skill");
    expect(page.querySelector(":scope > .skill-delivery-header + .skill-usage + .skill-capabilities + .skill-modules + .skill-technical")).not.toBeNull();
    expect(page.querySelectorAll(":scope > .skill-usage")).toHaveLength(1);
    expect(page.querySelector(".skill-module-card, .skill-dashboard-grid")).toBeNull();
    expect(screen.getByText("请使用 negotiation-strategy Skill 回答：<你的问题>")).toBeTruthy();
  });

  it("shows the collection name in the heading and loads entryFile by default", async () => {
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/skill`);

    expect(await screen.findByRole("heading", { name: /谈判策略/, level: 1 })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Negotiation Collection Skill" })).toBeTruthy();
  });

  it("offers the entry document honestly without presenting a broken folder install command", async () => {
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/skill`);

    const download = await screen.findByRole("link", { name: "下载 SKILL.md" });
    expect(download).toHaveAttribute("href", `/skills/${ROUTE_KEY}/SKILL.md`);
    expect(download).toHaveAttribute("download", "negotiation-strategy.SKILL.md");
    expect(screen.getByRole("button", { name: "复制调用方式" })).toBeTruthy();
    expect(screen.queryByText(/\.claude\/skills/)).toBeNull();
  });

  it("keeps source files collapsed until the user asks to inspect them", async () => {
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/skill`);

    const sourceFiles = await screen.findByText("完整 Skill 文件与索引");
    expect(sourceFiles.closest("details")).not.toHaveAttribute("open");
  });

  it("renders all v4 authored module fields and only truthful web targets", async () => {
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/skill`);

    expect(await screen.findByText("打破僵局")).toBeTruthy();
    expect(screen.getByText("先识别僵局，再恢复谈判动力。")).toBeTruthy();
    expect(screen.getByText("问题")).toBeTruthy();
    expect(screen.getByText("跨书")).toBeTruthy();
    expect(screen.getByText("方法")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "打开网页导读" })[0]).toHaveAttribute(
      "href",
      "/collections/negotiation-strategy--a13f2c/explore/knowledge-canvas?preset=breaking-deadlock",
    );
  });

  it("shows single-book authored modules as file-only without a made-up web guide", async () => {
    stubFetch({ [`/data/collections/${ROUTE_KEY}/skill.json`]: SINGLE_BOOK_MANIFEST });
    renderAt(`/collections/${ROUTE_KEY}/skill`);

    expect(await screen.findAllByText("仅提供模块文件")).toHaveLength(3);
    expect(screen.queryByRole("link", { name: "打开网页导读" })).toBeNull();
  });

  it("copies the manifest-key invocation and reports clipboard failure without hiding it", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/skill`);

    await screen.findByText("请使用 negotiation-strategy Skill 回答：<你的问题>");
    await user.click(screen.getByRole("button", { name: "复制调用方式" }));

    expect(await screen.findByText("复制失败，请直接选择并复制上面的调用方式。")).toBeTruthy();
    expect(screen.getByText("请使用 negotiation-strategy Skill 回答：<你的问题>")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith("请使用 negotiation-strategy Skill 回答：<你的问题>");
  });

  it("reports clipboard success and keeps keyboard order delivery-first", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/skill`);

    await screen.findByText("请使用 negotiation-strategy Skill 回答：<你的问题>");
    await user.click(screen.getByRole("button", { name: "复制调用方式" }));
    expect(await screen.findByText("调用方式已复制。")).toBeTruthy();

    expect(document.activeElement).toHaveAccessibleName("复制调用方式");
    await user.tab();
    expect(document.activeElement).toHaveAccessibleName("下载 SKILL.md");
  });

  it("opens a module file with its separate action and rejects unsafe links", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/skill`);

    await screen.findByText("打破僵局");
    await user.click(screen.getByText("完整 Skill 文件与索引"));
    expect(screen.getByTestId("skill-link-unavailable")).toHaveTextContent("外部链接");
    await user.click(screen.getAllByRole("button", { name: "查看模块文件" })[0]!);

    await vi.waitFor(() => {
      expect(router.state.location.search).toBe("?file=modules%2Fbreaking-deadlock.md");
    });
    expect(await screen.findByRole("heading", { name: "打破僵局" })).toBeTruthy();
  });

  it("has no axe violations in the default delivery state", async () => {
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/skill`);
    await screen.findByText("请使用 negotiation-strategy Skill 回答：<你的问题>");

    (expect(await axe(document.body)) as unknown as { toHaveNoViolations(): void }).toHaveNoViolations();
  });

  it("shows the file tree and the content side by side, without an overlay dialog", async () => {
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/skill`);
    await screen.findByRole("heading", { name: "Negotiation Collection Skill" });

    expect(screen.getByTestId("skill-file-tree")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("switches file via the tree using push, updating ?file=", async () => {
    const user = userEvent.setup();
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/skill`);
    await screen.findByRole("heading", { name: "Negotiation Collection Skill" });

    await user.click(screen.getByRole("button", { name: "breaking-deadlock.md" }));

    await vi.waitFor(() => {
      expect(screen.getByRole("heading", { name: "打破僵局" })).toBeTruthy();
      expect(router.state.location.search).toBe("?file=modules%2Fbreaking-deadlock.md");
    });

    router.navigate(-1);
    await vi.waitFor(() => expect(screen.getByRole("heading", { name: "Negotiation Collection Skill" })).toBeTruthy());
  });

  it("follows an internal markdown link to switch the current file", async () => {
    const user = userEvent.setup();
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/skill`);
    await screen.findByRole("heading", { name: "Negotiation Collection Skill" });

    await user.click(screen.getByRole("link", { name: "打破僵局" }));

    expect(await screen.findByRole("heading", { name: "打破僵局" })).toBeTruthy();
  });

  it("renders a JSON file as formatted, read-only content", async () => {
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/skill?file=reference.json`);
    await vi.waitFor(() => expect(router.state.location.search).toBe("?file=reference.json"));

    expect(await screen.findByTestId("skill-json-content")).toBeTruthy();
  });

  it("normalizes an unrecognized ?file= value to entryFile via replace", async () => {
    stubFetch();
    const router = renderAt(`/collections/${ROUTE_KEY}/skill?file=not-in-manifest.md`);

    await screen.findByRole("heading", { name: "Negotiation Collection Skill" });
    await vi.waitFor(() => expect(router.state.location.search).toBe(""));
  });

  it("shows a load-failure state — not a crash — when a manifest-listed file 404s (manifest drift)", async () => {
    stubFetch({ [`/skills/${ROUTE_KEY}/modules/breaking-deadlock.md`]: undefined });
    renderAt(`/collections/${ROUTE_KEY}/skill?file=modules/breaking-deadlock.md`);

    expect(await screen.findByTestId("skill-file-error")).toBeTruthy();
  });

  it("fails closed when the manifest itself is malformed", async () => {
    stubFetch({ [`/data/collections/${ROUTE_KEY}/skill.json`]: { ...MANIFEST, entryFile: "NOT-SKILL.md" } });
    renderAt(`/collections/${ROUTE_KEY}/skill`);

    expect(await screen.findByText("数据加载失败")).toBeTruthy();
  });
});

describe("SkillBrowserPage — mobile", () => {
  beforeEach(() => {
    stubMatchMedia(false);
  });

  it("hides the tree behind a closable overlay, opened by a toggle button", async () => {
    const user = userEvent.setup();
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/skill`);
    await screen.findByRole("heading", { name: "Negotiation Collection Skill" });

    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByText("完整 Skill 文件与索引"));
    await user.click(screen.getByRole("button", { name: "目录" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByTestId("skill-file-tree")).toBeTruthy();
  });

  it("closes the overlay automatically when a file is selected from the tree", async () => {
    const user = userEvent.setup();
    stubFetch();
    renderAt(`/collections/${ROUTE_KEY}/skill`);
    await screen.findByRole("heading", { name: "Negotiation Collection Skill" });

    await user.click(screen.getByText("完整 Skill 文件与索引"));
    await user.click(screen.getByRole("button", { name: "目录" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "breaking-deadlock.md" }));

    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByRole("heading", { name: "打破僵局" })).toBeTruthy();
    });
  });
});
