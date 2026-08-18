import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { BookRuntime } from "@bkg/schema/src/book-runtime.js";
import type { CanvasRuntimeGroup, CanvasRuntimePreset } from "@bkg/schema/src/canvas-runtime.js";
import type { KnowledgeEdge, KnowledgeNode } from "@bkg/schema/src/knowledge.js";
import { i18nReady } from "../i18n/index.js";
import { MobileKnowledgeCanvas } from "./MobileKnowledgeCanvas.js";

beforeAll(async () => {
  await i18nReady;
});

function node(id: string, bookKey: string | null, title: string): KnowledgeNode {
  return {
    id,
    type: "method",
    title,
    summary: `概要-${id}`,
    bookKey,
    sourceKeys: bookKey === null ? [] : [`${bookKey}/s`],
    provenance: bookKey === null ? "ai_synthesis" : "author_explicit",
    titleSource: "curated_label",
    ...(bookKey === null ? { supportedBy: ["n_a", "n_b"] } : {}),
  };
}

function edge(id: string, from: string, to: string, crossBook: boolean): KnowledgeEdge {
  return {
    id,
    from,
    to,
    type: crossBook ? "supports" : "followed_by",
    explanation: "占位说明。",
    evidenceSourceKeys: ["alpha/s"],
    provenance: crossBook ? "agent_curated" : "author_explicit",
    crossBook,
  };
}

function group(overrides: Partial<CanvasRuntimeGroup> & Pick<CanvasRuntimeGroup, "id" | "nodeIds">): CanvasRuntimeGroup {
  return { key: overrides.id, bookKey: null, parentGroupId: null, title: overrides.id, order: 1, kind: "semantic", placement: null, ...overrides };
}

function book(key: string, displayIndex: number, title: string, colorToken: `book-${number}`): BookRuntime {
  return {
    schemaVersion: 3,
    key,
    displayIndex,
    title,
    fullTitle: `${title}完整书名`,
    author: "作者",
    language: "zh-CN",
    focusSummary: "占位。",
    colorToken,
    localSourceFingerprint: "lsrc_aaaaaa",
    outline: [{ chapterKey: "ch01", title: "第一章", order: 1, digestPath: null, digestState: "unavailable" }],
    themes: [],
    nodeIds: [],
    internalEdgeIds: [],
    canvas: { layout: "containers", groups: [group({ id: `book-${key}`, kind: "book", bookKey: key, nodeIds: [] })], positions: {}, edgeIds: [] },
  };
}

const BOOKS = [book("alpha", 1, "优势谈判", "book-1"), book("beta", 2, "哈佛谈判课", "book-2")];
const NODES = [node("n_a", "alpha", "识别谈判僵局"), node("n_b", "beta", "区分立场与利益"), node("n_c", null, "综合建议")];
const EDGES = [edge("e_ab", "n_a", "n_b", true)];

const FULL_GRAPH_PRESET: CanvasRuntimePreset = {
  key: "full-graph",
  kind: "full-graph",
  title: "完整全景",
  reason: "占位。",
  priority: 0,
  requiredForRelease: true,
  groups: [
    group({ id: "book-alpha", kind: "book", bookKey: "alpha", nodeIds: [], order: 1, title: "优势谈判" }),
    group({ id: "alpha-theme", kind: "semantic", bookKey: "alpha", parentGroupId: "book-alpha", nodeIds: ["n_a"], order: 1 }),
    group({ id: "book-beta", kind: "book", bookKey: "beta", nodeIds: [], order: 2, title: "哈佛谈判课" }),
    group({ id: "beta-theme", kind: "semantic", bookKey: "beta", parentGroupId: "book-beta", nodeIds: ["n_b"], order: 1 }),
  ],
  focusNodeIds: [],
  highlightEdgeIds: [],
  layoutEdgeIds: ["e_ab"],
  supportLinks: [],
  positions: { n_a: { x: 0, y: 0 }, n_b: { x: 400, y: 0 } },
  fitNodeIds: ["n_a", "n_b"],
  fitPadding: 48,
  dimNonFocus: false,
  quickAccess: true,
  guide: null,
};

const COMMON_QUESTION_PRESET: CanvasRuntimePreset = {
  ...FULL_GRAPH_PRESET,
  key: "common-question",
  kind: "common-question",
  groups: [...FULL_GRAPH_PRESET.groups, group({ id: "convergence", kind: "convergence", nodeIds: ["n_c"], order: 3, title: "综合建议" })],
  positions: { ...FULL_GRAPH_PRESET.positions, n_c: { x: 200, y: 300 } },
  fitNodeIds: ["n_a", "n_b", "n_c"],
  supportLinks: [
    { fromNodeId: "n_a", toSynthesisNodeId: "n_c" },
    { fromNodeId: "n_b", toSynthesisNodeId: "n_c" },
  ],
};

function renderMobile(preset: CanvasRuntimePreset) {
  const onOpenNode = vi.fn();
  const view = render(
    <MobileKnowledgeCanvas preset={preset} nodes={NODES} edges={EDGES} books={BOOKS} onOpenNode={onOpenNode} />,
  );
  return { onOpenNode, rerender: view.rerender };
}

async function chooseRelation(name: string): Promise<void> {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /聚焦关系：/ }));
  const dialog = screen.getByRole("dialog", { name: "选择聚焦关系" });
  // Selecting a relation radio applies immediately and closes its own dialog.
  await user.click(within(dialog).getByRole("radio", { name }));
}

describe("MobileKnowledgeCanvas", () => {
  it("never mounts a .react-flow canvas", () => {
    renderMobile(FULL_GRAPH_PRESET);
    expect(document.querySelector(".react-flow")).toBeNull();
  });

  it("renders one track per top-level group, ordered by groups.order, each listing its full node set", () => {
    renderMobile(FULL_GRAPH_PRESET);
    const tracks = screen.getAllByTestId("mobile-knowledge-track");
    expect(tracks).toHaveLength(2);
    expect(within(tracks[0]!).getByText("优势谈判")).toBeTruthy();
    expect(within(tracks[0]!).getByText("识别谈判僵局")).toBeTruthy();
    expect(within(tracks[1]!).getByText("哈佛谈判课")).toBeTruthy();
    expect(within(tracks[1]!).getByText("区分立场与利益")).toBeTruthy();
  });

  it("keeps each track's theme sub-group as its own heading instead of flattening straight to the book", () => {
    renderMobile(FULL_GRAPH_PRESET);
    const track = screen.getAllByTestId("mobile-knowledge-track")[0]!;

    expect(within(track).getByRole("heading", { name: "优势谈判" })).toBeTruthy();
    expect(within(track).getByRole("heading", { name: "alpha-theme" })).toBeTruthy();
  });

  it("falls back to a single unlabeled section (no duplicated heading) when a track has no theme sub-group", () => {
    const NO_THEME_PRESET: CanvasRuntimePreset = {
      ...FULL_GRAPH_PRESET,
      groups: [
        group({ id: "book-alpha", kind: "book", bookKey: "alpha", nodeIds: ["n_a"], order: 1, title: "优势谈判" }),
        group({ id: "book-beta", kind: "book", bookKey: "beta", nodeIds: ["n_b"], order: 2, title: "哈佛谈判课" }),
      ],
    };
    renderMobile(NO_THEME_PRESET);
    const track = screen.getAllByTestId("mobile-knowledge-track")[0]!;

    expect(within(track).getAllByRole("heading", { name: "优势谈判" })).toHaveLength(1);
  });

  it("renders every layoutEdgeIds entry as an explicit relation card", () => {
    renderMobile(FULL_GRAPH_PRESET);
    const relations = screen.getByTestId("mobile-knowledge-relations");
    expect(relations).toHaveTextContent("识别谈判僵局");
    expect(relations).toHaveTextContent("区分立场与利益");
    expect(relations).toHaveTextContent("占位说明。");
  });

  it("renders the preset reason and visually dims non-matching relation cards", async () => {
    renderMobile(FULL_GRAPH_PRESET);
    expect(screen.getByText("占位。")).toBeTruthy();

    await chooseRelation("书内关系");
    const relation = screen.getByTestId("mobile-knowledge-relations").querySelector("li")!;
    expect(relation).toHaveClass("mobile-knowledge-relation--dimmed");
    expect(relation).toHaveAttribute("data-dimmed", "true");
  });

  it("resets stale focus when routing reuses the component for another preset", async () => {
    const { onOpenNode, rerender } = renderMobile(FULL_GRAPH_PRESET);

    await chooseRelation("提供佐证");
    expect(screen.getByRole("button", { name: "聚焦关系：提供佐证" })).toBeTruthy();

    rerender(
      <MobileKnowledgeCanvas
        preset={COMMON_QUESTION_PRESET}
        nodes={NODES}
        edges={EDGES}
        books={BOOKS}
        onOpenNode={onOpenNode}
      />,
    );

    await waitFor(() => expect(screen.getByRole("button", { name: "聚焦关系：全部" })).toBeTruthy());
  });

  it("shows an honest empty relations state when the preset has no layoutEdgeIds, never inferring one", () => {
    const noEdgesPreset: CanvasRuntimePreset = { ...FULL_GRAPH_PRESET, layoutEdgeIds: [], highlightEdgeIds: [] };
    renderMobile(noEdgesPreset);
    expect(screen.getByTestId("mobile-relations-empty")).toBeTruthy();
  });

  it("renders a distinct support-synthesis card section for common-question, not a relation type", () => {
    renderMobile(COMMON_QUESTION_PRESET);
    const support = screen.getByTestId("mobile-knowledge-support");
    expect(support).toHaveTextContent("综合建议");
    expect(support).not.toHaveTextContent("提供佐证"); // not mislabeled as a semantic relation
  });

  it("does not render a support section for a preset with no supportLinks", () => {
    renderMobile(FULL_GRAPH_PRESET);
    expect(screen.queryByTestId("mobile-knowledge-support")).toBeNull();
  });

  it("reorders non-matching nodes after matching ones within a track on focus, without removing them", async () => {
    const impliedNode = {
      ...node("n_a2", "alpha", "先呈现的原文推断"),
      provenance: "author_implied" as const,
    };
    const sameTrackPreset: CanvasRuntimePreset = {
      ...FULL_GRAPH_PRESET,
      groups: FULL_GRAPH_PRESET.groups.map((entry) =>
        entry.id === "alpha-theme" ? { ...entry, nodeIds: ["n_a2", "n_a"] } : entry,
      ),
      positions: { ...FULL_GRAPH_PRESET.positions, n_a2: { x: 0, y: 120 } },
      fitNodeIds: ["n_a2", ...FULL_GRAPH_PRESET.fitNodeIds],
    };
    const onOpenNode = vi.fn();
    render(
      <MobileKnowledgeCanvas
        preset={sameTrackPreset}
        nodes={[NODES[0]!, impliedNode, ...NODES.slice(1)]}
        edges={EDGES}
        books={BOOKS}
        onOpenNode={onOpenNode}
      />,
    );
    const user = userEvent.setup();
    const alphaTrack = screen.getAllByTestId("mobile-knowledge-track")[0]!;
    const cardTitles = () => within(alphaTrack).getAllByRole("button").map((button) => button.textContent ?? "");
    expect(cardTitles().findIndex((title) => title.includes("先呈现的原文推断"))).toBeLessThan(
      cardTitles().findIndex((title) => title.includes("识别谈判僵局")),
    );

    await user.click(screen.getByRole("button", { name: /聚焦立场来源：/ }));
    const dialog = screen.getByRole("dialog", { name: "选择聚焦立场来源" });
    await user.click(within(dialog).getByRole("radio", { name: "作者观点" }));

    expect(cardTitles().findIndex((title) => title.includes("识别谈判僵局"))).toBeLessThan(
      cardTitles().findIndex((title) => title.includes("先呈现的原文推断")),
    );
    expect(screen.getByText("先呈现的原文推断")).toBeTruthy();

    // Still fully clickable/openable even though it doesn't match the active focus.
    const otherCard = screen.getByRole("button", { name: /先呈现的原文推断/ });
    otherCard.click();
    expect(onOpenNode).toHaveBeenCalledWith("n_a2", { sequence: ["n_a2", "n_a", "n_b"] });
  });
});
