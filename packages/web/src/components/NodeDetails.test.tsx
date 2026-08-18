import type { KnowledgeNode, SourceSpan } from "@bkg/schema";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { MemoryRouter } from "react-router-dom";
import { resetLocalSourceCache } from "../data/local-source-availability.js";
import { stubMatchMedia } from "../hooks/match-media.test-support.js";
import { i18nReady } from "../i18n/index.js";
import { CollectionWorkspaceRailProvider } from "./collection-workspace-rail-context.js";
import { NodeDetails, type RelationView } from "./NodeDetails.js";

type FakeResponse = { readonly ok: boolean; readonly status: number; readonly json: () => Promise<unknown> };

function okResponse(body: unknown): FakeResponse {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

function notFoundResponse(): FakeResponse {
  return { ok: false, status: 404, json: () => Promise.reject(new Error("should not be called")) };
}

const ROUTE_KEY = "negotiation-strategy--a13f2c";
const BOOK_KEY = "advantage";
const FINGERPRINT = "lsrc_7f21a9";

const NODE: KnowledgeNode = {
  id: "n_1",
  type: "method",
  title: "开局定价",
  summary: "先报出高于预期的价格。",
  bookKey: BOOK_KEY,
  sourceKeys: ["advantage/s1", "advantage/s2"],
  provenance: "author_explicit",
  titleSource: "author_term",
};

const SYNTHESIS_NODE: KnowledgeNode = { ...NODE, titleSource: "curated_label" };

const SOURCE_1: SourceSpan = {
  key: "advantage/s1",
  bookKey: BOOK_KEY,
  chapterKey: "ch01",
  anchorIds: ["pa_1"],
  quote: "先报出高于预期的价格，为后续让步留出空间。",
  display: { chapterLabel: "第一章", paragraphStart: 3, paragraphEnd: 3 },
  referencedByNodeIds: ["n_1"],
};
const SOURCE_2: SourceSpan = {
  key: "advantage/s2",
  bookKey: BOOK_KEY,
  chapterKey: "ch02",
  anchorIds: ["pa_9"],
  quote: "永远不要接受第一次报价。",
  display: { chapterLabel: "第二章", paragraphStart: 1, paragraphEnd: 1 },
  referencedByNodeIds: ["n_1"],
};

const LOCAL_SOURCE_ROOT_INDEX = { books: [{ bookKey: BOOK_KEY, path: `books/${BOOK_KEY}/index.json` }] };
const CHAPTER_01_PARAGRAPHS = Array.from({ length: 6 }, (_, index) => ({
  anchorId: `pa_ch01${index + 1}`, // anchorIdSchema is /^pa_[a-z0-9]+$/ — no underscores after the prefix.
  order: index + 1,
  text: `第一章第 ${index + 1} 段。`,
}));
const CHAPTER_01 = { bookKey: BOOK_KEY, chapterKey: "ch01", title: "第一章", paragraphs: CHAPTER_01_PARAGRAPHS };
const LOCAL_SOURCE_BOOK_INDEX = {
  bookKey: BOOK_KEY,
  localSourceFingerprint: FINGERPRINT,
  chapters: [
    { chapterKey: "ch01", title: "第一章", path: "chapters/ch01.json", sha256: `sha256:${"a".repeat(64)}` },
    { chapterKey: "ch02", title: "第二章", path: "chapters/ch02.json", sha256: `sha256:${"b".repeat(64)}` },
  ],
};

const SEMANTIC_RELATION: RelationView = {
  edgeId: "e_1",
  type: "supports",
  direction: "outgoing",
  explanation: "两者共同支持同一个开局策略。",
  otherNode: { id: "n_2", title: "拒绝首次报价", bookKey: BOOK_KEY },
  linkTarget: { kind: "same-page" },
};
const STRUCTURAL_RELATION: RelationView = {
  edgeId: "e_2",
  type: "followed_by",
  direction: "incoming",
  explanation: "开场问候之后进入定价环节。",
  otherNode: { id: "n_0", title: "开场问候", bookKey: BOOK_KEY },
  linkTarget: { kind: "same-page" },
};
const CROSS_BOOK_RELATION: RelationView = {
  edgeId: "e_3",
  type: "contradicts",
  direction: "outgoing",
  explanation: "另一本书主张相反的开局策略。",
  otherNode: { id: "n_9", title: "先报低价", bookKey: "harvard" },
  linkTarget: { kind: "book-page", bookKey: "harvard" },
};
const SYNTHESIS_OTHER_RELATION: RelationView = {
  edgeId: "e_4",
  type: "common_question",
  direction: "incoming",
  explanation: "多本书共同回答了同一个问题。",
  otherNode: { id: "n_syn", title: "如何开局", bookKey: null },
  linkTarget: { kind: "text-only" },
};

function stubFetch(router: (path: string) => FakeResponse) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => router(path)),
  );
}

function readyRouter(path: string): FakeResponse {
  if (path === "/local-sources/index.json") return okResponse(LOCAL_SOURCE_ROOT_INDEX);
  if (path === `/local-sources/books/${BOOK_KEY}/index.json`) return okResponse(LOCAL_SOURCE_BOOK_INDEX);
  if (path === `/local-sources/books/${BOOK_KEY}/chapters/ch01.json`) return okResponse(CHAPTER_01);
  throw new Error(`unexpected fetch: ${path}`);
}

function renderNodeDetails(overrides: Partial<React.ComponentProps<typeof NodeDetails>> = {}) {
  const onClose = vi.fn();
  const onOpenNode = vi.fn();
  const view = render(
    <CollectionWorkspaceRailProvider>
      <MemoryRouter>
        <NodeDetails
          node={NODE}
          bookTitle="优势谈判"
          relations={[SEMANTIC_RELATION]}
          sources={[SOURCE_1, SOURCE_2]}
          localSourceFingerprint={FINGERPRINT}
          routeKey={ROUTE_KEY}
          onClose={onClose}
          onOpenNode={onOpenNode}
          {...overrides}
        />
      </MemoryRouter>
    </CollectionWorkspaceRailProvider>,
  );
  return { onClose, onOpenNode, ...view };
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

describe("NodeDetails — header", () => {
  it("shows type, provenance, book, and the author-term titleSource explanation", () => {
    stubFetch(readyRouter);
    renderNodeDetails();

    expect(screen.getByTestId("node-details-title")).toHaveTextContent("开局定价");
    expect(screen.getByTestId("node-details-summary")).toHaveTextContent("先报出高于预期的价格。");
    expect(screen.getByText("方法")).toBeTruthy();
    expect(screen.getByText("作者观点")).toBeTruthy();
    expect(screen.getByText("优势谈判")).toBeTruthy();
    expect(screen.getByText("使用原书自己的表述。")).toBeTruthy();
    expect(screen.getByText("概要为 AI 生成，不是原文引用。")).toBeTruthy();
  });

  it("shows the AI-named explanation instead when titleSource is curated_label", () => {
    stubFetch(readyRouter);
    renderNodeDetails({ node: SYNTHESIS_NODE });

    expect(screen.getByText("AI 命名，本书未直接使用此名称。")).toBeTruthy();
    expect(screen.queryByText("使用原书自己的表述。")).toBeNull();
  });
});

describe("NodeDetails — relations", () => {
  it("shows an honest empty state for zero relations", () => {
    stubFetch(readyRouter);
    renderNodeDetails({ relations: [] });

    expect(screen.getByTestId("node-details-no-relations")).toHaveTextContent("暂无关联知识点");
    expect(screen.queryByTestId("node-details-relations")).toBeNull();
  });

  it("shows direction and semantic relation label, and jumps via onOpenNode for a same-book relation", async () => {
    const user = userEvent.setup();
    stubFetch(readyRouter);
    const { onOpenNode } = renderNodeDetails({ relations: [SEMANTIC_RELATION] });

    expect(screen.getByText("指向")).toBeTruthy();
    expect(screen.getByText("提供佐证")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "拒绝首次报价" }));

    expect(onOpenNode).toHaveBeenCalledWith("n_2");
  });

  it("uses structural copy, not a semantic label, for followed_by/branches_to", () => {
    stubFetch(readyRouter);
    renderNodeDetails({ relations: [STRUCTURAL_RELATION] });

    expect(screen.getByText("来自")).toBeTruthy();
    expect(screen.getByText("书内顺序：接续")).toBeTruthy();
    expect(screen.queryByText("互补搭配")).toBeNull();
  });

  it("shows a cross-book note and a real link carrying ?node= for a cross-book relation", () => {
    stubFetch(readyRouter);
    renderNodeDetails({ relations: [CROSS_BOOK_RELATION] });

    expect(screen.getByText("跨书")).toBeTruthy();
    const link = screen.getByRole("link", { name: "先报低价" });
    expect(link).toHaveAttribute("href", `/collections/${ROUTE_KEY}/books/harvard?node=n_9`);
  });

  it("shows the other node as plain text, not a link, when it's an ai_synthesis node with no book", () => {
    stubFetch(readyRouter);
    renderNodeDetails({ relations: [SYNTHESIS_OTHER_RELATION] });

    expect(screen.getByText("如何开局")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "如何开局" })).toBeNull();
    expect(screen.queryByRole("button", { name: "如何开局" })).toBeNull();
  });
});

describe("NodeDetails — sources", () => {
  it("shows every source's portable quote immediately, in sourceKeys order", () => {
    stubFetch(readyRouter);
    renderNodeDetails({ sources: [SOURCE_1, SOURCE_2] });

    const items = screen.getAllByTestId("source-quote-item");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("先报出高于预期的价格，为后续让步留出空间。");
    expect(items[1]).toHaveTextContent("永远不要接受第一次报价。");
  });

  it("enables both entry points once the probe resolves ready", async () => {
    stubFetch(readyRouter);
    renderNodeDetails({ sources: [SOURCE_1] });

    await vi.waitFor(() => expect(screen.getByRole("button", { name: "展开前后文" })).toBeEnabled());
    expect(screen.getByRole("link", { name: "查看本章" })).toHaveAttribute(
      "href",
      `/collections/${ROUTE_KEY}/sources?book=${BOOK_KEY}&chapter=ch01&source=advantage%2Fs1`,
    );
  });

  it("disables both entry points and explains unavailability when the root has no local sources", async () => {
    stubFetch((path) => (path === "/local-sources/index.json" ? okResponse({ books: [] }) : notFoundResponse()));
    renderNodeDetails({ sources: [SOURCE_1] });

    await screen.findByText("完整原文仅在本地可用。");
    expect(screen.getByRole("button", { name: "展开前后文" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "查看本章" })).toBeDisabled();
  });

  it("disables both entry points and explains a fingerprint mismatch", async () => {
    stubFetch((path) => {
      if (path === "/local-sources/index.json") return okResponse(LOCAL_SOURCE_ROOT_INDEX);
      if (path === `/local-sources/books/${BOOK_KEY}/index.json`) {
        return okResponse({ ...LOCAL_SOURCE_BOOK_INDEX, localSourceFingerprint: "lsrc_stale00" });
      }
      return notFoundResponse();
    });
    renderNodeDetails({ sources: [SOURCE_1] });

    await screen.findByText("本地原文版本不匹配，请重新生成。");
    expect(screen.getByRole("button", { name: "展开前后文" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "查看本章" })).toBeDisabled();
  });

  it("disables both entry points and reports corruption (not unavailability) for a malformed index", async () => {
    stubFetch((path) => {
      if (path === "/local-sources/index.json") return okResponse(LOCAL_SOURCE_ROOT_INDEX);
      if (path === `/local-sources/books/${BOOK_KEY}/index.json`) {
        return okResponse({
          ...LOCAL_SOURCE_BOOK_INDEX,
          chapters: [{ ...LOCAL_SOURCE_BOOK_INDEX.chapters[0], path: "chapters/wrong.json" }],
        });
      }
      return notFoundResponse();
    });
    renderNodeDetails({ sources: [SOURCE_1] });

    await screen.findByText("本地来源数据损坏，请重新生成。");
    expect(screen.getByRole("button", { name: "展开前后文" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "查看本章" })).toBeDisabled();
  });

  it("expands ±2 paragraphs of context around the anchor span, then collapses again", async () => {
    const user = userEvent.setup();
    stubFetch(readyRouter);
    // SOURCE_1's own anchorIds ("pa_1") aren't in CHAPTER_01's fixture paragraphs, so anchor its
    // quote to a real ch01 paragraph instead, to exercise the actual ±2 windowing logic.
    const anchoredSource: SourceSpan = { ...SOURCE_1, anchorIds: ["pa_ch013"] };
    renderNodeDetails({ sources: [anchoredSource] });

    const expandButton = await screen.findByRole("button", { name: "展开前后文" });
    await vi.waitFor(() => expect(expandButton).toBeEnabled());
    await user.click(expandButton);

    const context = await screen.findByTestId("source-quote-context");
    // ±2 around order=3 → orders 1..5, not order 6.
    expect(within(context).getByText("第一章第 1 段。")).toBeTruthy();
    expect(within(context).getByText("第一章第 5 段。")).toBeTruthy();
    expect(within(context).queryByText("第一章第 6 段。")).toBeNull();

    await user.click(screen.getByRole("button", { name: "收起前后文" }));
    expect(screen.queryByTestId("source-quote-context")).toBeNull();
  });

  it("still shows the portable quote but renders no chapter entry points when localSourceFingerprint is null", () => {
    stubFetch(readyRouter);
    renderNodeDetails({ sources: [SOURCE_1], localSourceFingerprint: null });

    expect(screen.getByTestId("source-quote-item")).toHaveTextContent("先报出高于预期的价格，为后续让步留出空间。");
    expect(screen.queryByRole("button", { name: "展开前后文" })).toBeNull();
    expect(screen.queryByRole("link", { name: "查看本章" })).toBeNull();
    expect(screen.queryByRole("button", { name: "查看本章" })).toBeNull();
  });
});

describe("NodeDetails — topic-view backlinks", () => {
  it("renders topic links with translated categories when provided", () => {
    stubFetch(readyRouter);
    renderNodeDetails({
      viewReferences: [
        { key: "canvas:common-question", title: "如何推进？", category: "question", href: "/collections/fixture/explore/knowledge-canvas?preset=common-question" },
      ],
    });

    expect(screen.getByTestId("node-details-view-references")).toHaveTextContent("所在专题视图");
    expect(screen.getByRole("link", { name: "如何推进？" })).toHaveAttribute("href", "/collections/fixture/explore/knowledge-canvas?preset=common-question");
    expect(screen.getByText("问题")).toBeTruthy();
  });

  it("shows an explicit empty state, while omitted references stay absent", () => {
    stubFetch(readyRouter);
    const { unmount } = renderNodeDetails({ viewReferences: [] });
    expect(screen.getByTestId("node-details-no-view-references")).toHaveTextContent("尚无专题视图使用这个知识点");
    unmount();
    renderNodeDetails();
    expect(screen.queryByTestId("node-details-view-references")).toBeNull();
  });
});

describe("NodeDetails — approved detail composition", () => {
  it("keeps every section open — the panel has no accordion at all", async () => {
    stubFetch(readyRouter);
    renderNodeDetails({
      initialDisclosure: "sources",
      viewReferences: [{ key: "canvas:q", title: "如何推进？", category: "question", href: "/collections/fixture/explore/knowledge-canvas?preset=q" }],
    });

    // 曾经是三个互斥的 <details>：想同时看"关系"和"来源"做不到，而且打开 B 会让
    // A 被程序性关闭、A 的 onToggle 再把状态清掉，表现为"必须点两次"。
    // 设计样张 g-knowledge-panorama.html 里根本没有折叠——各节常开。
    for (const section of ["relations", "sources", "views"]) {
      const el = screen.getByTestId(`node-details-disclosure-${section}`);
      expect(el.tagName).toBe("SECTION");
      expect(el).not.toHaveAttribute("open");
      expect(el.querySelector("summary")).toBeNull();
    }
    expect(screen.getByTestId("node-details-relations")).toBeVisible();
    expect(screen.getByTestId("node-details-sources")).toBeVisible();
  });

  it("renders every section and keeps sequence optional", async () => {
    stubFetch(readyRouter);
    renderNodeDetails({
      initialDisclosure: "relations",
      sequence: {
        previous: [{ ...NODE, id: "n_0", title: "开场问候" }],
        current: NODE,
        next: [{ ...NODE, id: "n_2", title: "拒绝首次报价" }],
      },
      viewReferences: [{ key: "canvas:q", title: "如何推进？", category: "question", href: "/collections/fixture/explore/knowledge-canvas?preset=q" }],
    });

    // initialDisclosure 不再决定谁开谁关（各节常开），只把那一节滚进视野。
    expect(screen.getByTestId("node-details-disclosure-relations")).toBeVisible();
    expect(screen.getByTestId("node-details-disclosure-sources")).toBeVisible();
    expect(screen.getByTestId("node-details-disclosure-views")).toBeVisible();
    expect(screen.getByRole("heading", { name: "在书里的位置" })).toBeVisible();
    expect(screen.getByRole("button", { name: "上一步：开场问候" })).toBeVisible();
    expect(screen.getByRole("button", { name: "下一步：拒绝首次报价" })).toBeVisible();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "查看完整主题说明" }));
    expect(screen.getByTestId("relation-explanation-e_1")).toHaveAttribute("data-expanded", "true");
  });

  it("shows only the immediately adjacent nodes as an up/here/down flow, not the whole theme", () => {
    stubFetch(readyRouter);
    renderNodeDetails({
      sequence: {
        previous: [
          { ...NODE, id: "n_a", title: "第一个" },
          { ...NODE, id: "n_b", title: "紧邻的前一个" },
        ],
        current: NODE,
        next: [
          { ...NODE, id: "n_c", title: "紧邻的后一个" },
          { ...NODE, id: "n_d", title: "更远的后一个" },
        ],
      },
    });

    // 主题脉络已经在左栏列出了整个主题，rail 里再抄一遍 9 个节点只是噪声：
    // 这一节回答的是「在书里的位置」，相邻各一个就够。
    expect(screen.getByRole("button", { name: "上一步：紧邻的前一个" })).toBeVisible();
    expect(screen.getByRole("button", { name: "下一步：紧邻的后一个" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "上一步：第一个" })).toBeNull();
    expect(screen.queryByRole("button", { name: "下一步：更远的后一个" })).toBeNull();
    // 位置计数「本主题第 3 / 5 个」按设计样张去掉了：↑ / ● / ↓ 三行本身就表达了位置，
    // 当前节点标题排在中间那行。
    expect(screen.queryByText(/本主题第/)).toBeNull();
    expect(screen.getByText(NODE.title, { selector: ".node-details-flow-here" })).toBeVisible();
  });

  it("omits the structural position when the caller has no authored sequence", () => {
    stubFetch(readyRouter);
    renderNodeDetails();

    expect(screen.queryByRole("heading", { name: "在书里的位置" })).toBeNull();
  });
});

describe("NodeDetails — placement", () => {
  it("uses non-modal rail placement on desktop widths", () => {
    stubMatchMedia(true);
    stubFetch(readyRouter);
    renderNodeDetails();

    expect(screen.getByRole("complementary")).toHaveAttribute("data-placement", "rail");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("uses bottom-sheet placement on mobile widths", () => {
    stubMatchMedia(false);
    stubFetch(readyRouter);
    renderNodeDetails();

    expect(screen.getByRole("dialog")).toHaveAttribute("data-placement", "bottom-sheet");
  });
});

describe("NodeDetails — interaction and accessibility", () => {
  it("calls onClose on Escape", async () => {
    const user = userEvent.setup();
    stubFetch(readyRouter);
    const { onClose } = renderNodeDetails();

    await user.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("has no axe violations with a disabled source and multiple relations", async () => {
    stubFetch((path) => (path === "/local-sources/index.json" ? okResponse({ books: [] }) : notFoundResponse()));
    renderNodeDetails({ relations: [SEMANTIC_RELATION, STRUCTURAL_RELATION, CROSS_BOOK_RELATION], sources: [SOURCE_1] });

    await screen.findAllByText("完整原文仅在本地可用。");
    const result = (expect(await axe(document.body)) as unknown as { toHaveNoViolations(): void });
    result.toHaveNoViolations();
  });
});
