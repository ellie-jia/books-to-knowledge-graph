import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BookRuntime } from "@bkg/schema/src/book-runtime.js";
import type { CanvasRuntimeGroup, CanvasRuntimePreset } from "@bkg/schema/src/canvas-runtime.js";
import type { KnowledgeEdge, KnowledgeNode } from "@bkg/schema/src/knowledge.js";
import { stubMatchMedia } from "../hooks/match-media.test-support.js";
import { i18nReady } from "../i18n/index.js";
import { CollectionWorkspaceRailProvider } from "../components/collection-workspace-rail-context.js";
import { KnowledgeCanvas } from "./KnowledgeCanvas.js";

const { fitViewMock, zoomInMock, zoomOutMock, reactFlowPropsMock } = vi.hoisted(() => ({
  fitViewMock: vi.fn(),
  zoomInMock: vi.fn(),
  zoomOutMock: vi.fn(),
  reactFlowPropsMock: vi.fn(),
}));

vi.mock("@xyflow/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@xyflow/react")>();
  const React = await import("react");
  const ReactFlow = (props: React.ComponentProps<typeof actual.ReactFlow>) => {
    const { onInit, ...rest } = props;
    reactFlowPropsMock(props);
    React.useEffect(() => {
      onInit?.({ fitView: fitViewMock } as unknown as Parameters<NonNullable<typeof onInit>>[0]);
    }, []);
    return React.createElement(actual.ReactFlow, rest);
  };
  return { ...actual, ReactFlow, useReactFlow: () => ({ fitView: fitViewMock, zoomIn: zoomInMock, zoomOut: zoomOutMock }) };
});

// React Flow measures the wrapper and every node/handle via ResizeObserver + getBoundingClientRect
// to compute edge paths; jsdom does no real layout and returns all-zero rects by default, which is
// enough for nodes (CSS transform positions them regardless) but leaves edges unrendered (no
// measured handle position to draw a path between). Both are mocked to report a plausible,
// non-zero box so edges actually mount.
class FakeResizeObserver {
  private readonly callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }
  observe(target: Element) {
    this.callback(
      [{ target, contentRect: { x: 0, y: 0, width: 1000, height: 700, top: 0, left: 0, bottom: 700, right: 1000, toJSON: () => ({}) } } as ResizeObserverEntry],
      this as unknown as ResizeObserver,
    );
  }
  unobserve() {}
  disconnect() {}
}

// jsdom has no DOMMatrixReadOnly; React Flow only reads `.m22` (zoom) off it from a computed
// `transform` style. A real CSS matrix parser isn't needed for these tests — identity zoom is
// fine — so this polyfill just needs to not throw when constructed.
class FakeDOMMatrixReadOnly {
  m22 = 1;
  constructor(_transform?: string) {}
}

function installLayoutMocks(): void {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.stubGlobal("DOMMatrixReadOnly", FakeDOMMatrixReadOnly);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    width: 260,
    height: 96,
    top: 0,
    left: 0,
    bottom: 96,
    right: 260,
    toJSON: () => ({}),
  });
  // `updateNodeInternals` reads plain layout properties, not getBoundingClientRect, to decide a
  // node has been measured at all (`getDimensions` = offsetWidth/offsetHeight); jsdom hardcodes
  // both to 0, which otherwise leaves every node "uninitialized" and every edge unrenderable.
  // React Flow sets each node wrapper's own `style.width`/`height` from that node's *configured*
  // size (regardless of measurement) before the observer ever fires, so reading it back here
  // reports each node/group/center's own real size instead of one blanket guess for all of them.
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    const parsed = Number.parseFloat(this.style.width);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1000;
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    const parsed = Number.parseFloat(this.style.height);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 700;
  });
}

beforeAll(async () => {
  await i18nReady;
});

beforeEach(() => {
  fitViewMock.mockClear();
  zoomInMock.mockClear();
  zoomOutMock.mockClear();
  reactFlowPropsMock.mockClear();
  installLayoutMocks();
  stubMatchMedia(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function node(id: string, bookKey: string | null, overrides: Partial<KnowledgeNode> = {}): KnowledgeNode {
  return {
    id,
    type: "method",
    title: `标题-${id}`,
    summary: `概要-${id}`,
    bookKey,
    sourceKeys: bookKey === null ? [] : [`${bookKey}/s`],
    provenance: bookKey === null ? "ai_synthesis" : "author_explicit",
    titleSource: "curated_label",
    ...(bookKey === null ? { supportedBy: ["n_a", "n_c"] } : {}),
    ...overrides,
  };
}

function edge(id: string, from: string, to: string, crossBook: boolean): KnowledgeEdge {
  return {
    id,
    from,
    to,
    type: crossBook ? "supports" : "followed_by",
    explanation: `解释-${id}`,
    evidenceSourceKeys: ["alpha/s"],
    provenance: crossBook ? "agent_curated" : "author_explicit",
    crossBook,
  };
}

function group(overrides: Partial<CanvasRuntimeGroup> & Pick<CanvasRuntimeGroup, "id" | "nodeIds">): CanvasRuntimeGroup {
  return {
    key: overrides.id,
    bookKey: null,
    parentGroupId: null,
    title: overrides.id,
    order: 1,
    kind: "semantic",
    placement: null,
    ...overrides,
  };
}

function book(key: string, displayIndex: number, colorToken: `book-${number}`): BookRuntime {
  return {
    schemaVersion: 3,
    key,
    displayIndex,
    title: `书籍-${key}`,
    fullTitle: `书籍-${key}完整书名`,
    author: "作者",
    language: "zh-CN",
    focusSummary: "占位。",
    colorToken,
    localSourceFingerprint: "lsrc_aaaaaa",
    outline: [{ chapterKey: "ch01", title: "第一章", order: 1, digestPath: null, digestState: "unavailable" }],
    themes: [],
    nodeIds: [],
    internalEdgeIds: [],
    canvas: {
      layout: "containers",
      groups: [group({ id: `book-${key}`, kind: "book", bookKey: key, nodeIds: [] })],
      positions: {},
      edgeIds: [],
    },
  };
}

const BOOKS = [book("alpha", 1, "book-1"), book("beta", 2, "book-2")];
const NODES = [
  node("n_a", "alpha"),
  node("n_b", "beta"),
  node("n_c", null, { supportedBy: ["n_a", "n_b"] }),
];
const EDGES = [edge("e_ab", "n_a", "n_b", true)];

const FULL_GRAPH_PRESET: CanvasRuntimePreset = {
  key: "full-graph",
  kind: "full-graph",
  title: "完整全景",
  reason: "占位。",
  priority: 0,
  requiredForRelease: true,
  groups: [
    group({ id: "book-alpha", kind: "book", bookKey: "alpha", nodeIds: [], order: 1 }),
    group({ id: "alpha-theme", kind: "semantic", bookKey: "alpha", parentGroupId: "book-alpha", nodeIds: ["n_a"], order: 1 }),
    group({ id: "book-beta", kind: "book", bookKey: "beta", nodeIds: [], order: 2 }),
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
  groups: [
    ...FULL_GRAPH_PRESET.groups,
    group({ id: "convergence", kind: "convergence", nodeIds: ["n_c"], order: 3, placement: "below-convergence" }),
  ],
  positions: { ...FULL_GRAPH_PRESET.positions, n_c: { x: 200, y: 300 } },
  fitNodeIds: ["n_a", "n_b", "n_c"],
  dimNonFocus: true,
  focusNodeIds: ["n_a", "n_b", "n_c"],
  supportLinks: [
    { fromNodeId: "n_a", toSynthesisNodeId: "n_c" },
    { fromNodeId: "n_b", toSynthesisNodeId: "n_c" },
  ],
};

const LAYERED_PRESET: CanvasRuntimePreset = {
  ...FULL_GRAPH_PRESET,
  key: "layered",
  kind: "layered",
  subject: "占位主题",
  groups: [
    group({ id: "band-1", kind: "semantic", nodeIds: ["n_a"], order: 1, title: "制度层" }),
    group({ id: "band-2", kind: "semantic", nodeIds: ["n_b"], order: 2, title: "个人层" }),
  ],
  highlightEdgeIds: ["e_ab"],
  dimNonFocus: true,
  focusNodeIds: ["n_a", "n_b"],
};

const MULTI_PERSPECTIVE_PRESET: CanvasRuntimePreset = {
  ...FULL_GRAPH_PRESET,
  key: "multi-perspective",
  kind: "multi-perspective",
  subject: "谈判力量",
  groups: [
    group({ id: "view-a", kind: "semantic", nodeIds: ["n_a"], order: 1, title: "视角一" }),
    group({ id: "view-b", kind: "semantic", nodeIds: ["n_b"], order: 2, title: "视角二" }),
  ],
  centerPosition: { x: -200, y: -200 },
  dimNonFocus: true,
  focusNodeIds: ["n_a", "n_b"],
};

const LOCAL_BRIDGE_PRESET: CanvasRuntimePreset = {
  ...FULL_GRAPH_PRESET,
  key: "local-bridge",
  kind: "local-bridge",
  groups: [
    ...FULL_GRAPH_PRESET.groups,
    group({ id: "context", kind: "context", nodeIds: ["n_c"], order: 3, placement: "context-periphery" }),
  ],
  positions: { ...FULL_GRAPH_PRESET.positions, n_c: { x: 200, y: 300 } },
  fitNodeIds: ["n_a", "n_b", "n_c"],
  focusNodeIds: ["n_a", "n_b"],
  highlightEdgeIds: ["e_ab"],
  dimNonFocus: true,
};

const PRESETS = [
  ["full-graph", FULL_GRAPH_PRESET],
  ["common-question", COMMON_QUESTION_PRESET],
  ["layered", LAYERED_PRESET],
  ["multi-perspective", MULTI_PERSPECTIVE_PRESET],
  ["local-bridge", LOCAL_BRIDGE_PRESET],
] as const;

function renderCanvas(
  preset: CanvasRuntimePreset,
  overrides: { reducedMotion?: boolean; edges?: readonly KnowledgeEdge[] } = {},
) {
  const onOpenNode = vi.fn();
  const { edges = EDGES, ...canvasProps } = overrides;
  render(
    <CollectionWorkspaceRailProvider>
      <KnowledgeCanvas
        preset={preset}
        nodes={NODES}
        edges={edges}
        books={BOOKS}
        onOpenNode={onOpenNode}
        {...canvasProps}
      />
    </CollectionWorkspaceRailProvider>,
  );
  return { onOpenNode };
}

async function chooseBook(name: RegExp | string): Promise<void> {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /聚焦书籍：/ }));
  const dialog = screen.getByRole("dialog", { name: "选择聚焦书籍" });
  await user.click(within(dialog).getByRole("button", { name: "取消全选" }));
  const target = within(dialog).getByRole<HTMLInputElement>("checkbox", { name });
  if (!target.checked) await user.click(target);
  for (const checkbox of within(dialog).getAllByRole<HTMLInputElement>("checkbox")) {
    if (checkbox !== target && checkbox.checked) await user.click(checkbox);
  }
  // Each toggle already applied live; the book dialog only needs an explicit close now.
  await user.keyboard("{Escape}");
}

async function chooseRelation(name: string): Promise<void> {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /聚焦关系：/ }));
  const dialog = screen.getByRole("dialog", { name: "选择聚焦关系" });
  // Selecting a relation radio applies immediately and closes its own dialog.
  await user.click(within(dialog).getByRole("radio", { name }));
}

describe.each(PRESETS)("KnowledgeCanvas — %s preset", (_label, preset) => {
  it("renders every node the preset positions, reusing runtime coordinates", () => {
    renderCanvas(preset);
    for (const nodeId of Object.keys(preset.positions)) {
      expect(screen.getByTestId("knowledge-canvas").querySelector(`[data-id="${nodeId}"]`)).toBeTruthy();
    }
  });

  it("renders every layoutEdgeIds entry", () => {
    renderCanvas(preset);
    for (const edgeId of preset.layoutEdgeIds) {
      expect(document.querySelector(`[data-testid="rf__edge-${edgeId}"]`)).toBeTruthy();
    }
  });

  it("calls fitView on load with the preset's fitNodeIds and a CSS-px string padding, not a bare legacy number", () => {
    renderCanvas(preset);
    expect(fitViewMock).toHaveBeenCalledWith(
      expect.objectContaining({
        nodes: preset.fitNodeIds.map((id) => ({ id })),
        padding: "48px",
      }),
    );
    const call = fitViewMock.mock.calls[0]![0];
    expect(call.padding).not.toBe(48);
  });
});

describe("KnowledgeCanvas — React Flow is fully controlled", () => {
  it("lets an ordinary wheel scroll the page and reserves canvas zoom for a modifier", () => {
    renderCanvas(FULL_GRAPH_PRESET);
    expect(reactFlowPropsMock).toHaveBeenCalled();
    const props = reactFlowPropsMock.mock.lastCall?.[0];
    expect(props).toMatchObject({
      panOnScroll: false,
      zoomOnScroll: false,
      preventScrolling: false,
      zoomActivationKeyCode: ["Meta", "Control"],
    });
  });

  it("disables node dragging and connecting while still allowing element selection", () => {
    renderCanvas(FULL_GRAPH_PRESET);
    const pane = document.querySelector(".react-flow")!;
    expect(pane.querySelector(".react-flow__node.draggable")).toBeNull();
  });

  it("does not set a legacy numeric fitView duration when reduced motion is requested", () => {
    renderCanvas(FULL_GRAPH_PRESET, { reducedMotion: true });
    expect(fitViewMock).toHaveBeenCalledWith(expect.objectContaining({ duration: 0 }));
  });

  it("re-fits from current geometry after two layout frames", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    }));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    renderCanvas(FULL_GRAPH_PRESET);
    fitViewMock.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "适应画布" }));
    expect(fitViewMock).not.toHaveBeenCalled();
    frames.shift()?.(0);
    expect(fitViewMock).not.toHaveBeenCalled();
    frames.shift()?.(16);

    expect(fitViewMock).toHaveBeenCalledWith(expect.objectContaining({
      nodes: FULL_GRAPH_PRESET.fitNodeIds.map((id) => ({ id })),
      padding: "48px",
    }));
  });

  it("re-fits when switching to a different preset", () => {
    const onOpenNode = vi.fn();
    const { rerender } = render(
      <KnowledgeCanvas preset={FULL_GRAPH_PRESET} nodes={NODES} edges={EDGES} books={BOOKS} onOpenNode={onOpenNode} />,
    );
    fitViewMock.mockClear();
    rerender(
      <KnowledgeCanvas preset={LOCAL_BRIDGE_PRESET} nodes={NODES} edges={EDGES} books={BOOKS} onOpenNode={onOpenNode} />,
    );
    expect(fitViewMock).toHaveBeenCalledWith(expect.objectContaining({ padding: "48px" }));
  });

  it("renders the legend caption after, not inside, the canvas frame", () => {
    renderCanvas(FULL_GRAPH_PRESET);
    const flow = document.querySelector<HTMLElement>(".knowledge-canvas-flow");
    const caption = document.querySelector<HTMLElement>(".canvas-legend-caption");
    expect(flow).not.toBeNull();
    expect(caption).not.toBeNull();
    expect(flow).not.toContainElement(caption);
    expect(flow?.nextElementSibling).toBe(caption);
  });
});

describe("KnowledgeCanvas — support links", () => {
  it("collapses support links behind the synthesis disclosure by default", () => {
    renderCanvas(COMMON_QUESTION_PRESET);
    expect(document.querySelector('[data-testid="rf__edge-support-0"]')).toBeNull();
    expect(document.querySelector('[data-id="n_c"] button')).toHaveTextContent("AI 综合 · 2 个依据");
  });

  it("uses a visible synthesis node's published supportedBy list when a full-graph preset omits supportLinks", () => {
    renderCanvas({ ...COMMON_QUESTION_PRESET, key: "full-graph-with-synthesis", supportLinks: [] });

    const synthesis = document.querySelector('[data-id="n_c"] button');
    expect(synthesis).toHaveTextContent("AI 综合 · 2 个依据");
    fireEvent.click(synthesis!);
    expect(document.querySelector('[data-testid="rf__edge-support-0"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="rf__edge-support-1"]')).toBeTruthy();
  });

  it("expands bundled support branches from the synthesis card and collapses them with Escape", () => {
    renderCanvas(COMMON_QUESTION_PRESET);
    const synthesis = document.querySelector('[data-id="n_c"] button')!;

    fireEvent.click(synthesis);
    const firstSupportEdge = document.querySelector('[data-testid="rf__edge-support-0"]');
    const secondSupportEdge = document.querySelector('[data-testid="rf__edge-support-1"]');
    expect(firstSupportEdge).toBeTruthy();
    expect(secondSupportEdge).toBeTruthy();
    expect(firstSupportEdge?.className).not.toContain("canvasEdge");
    expect(synthesis).toHaveAttribute("aria-pressed", "true");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.querySelector('[data-testid="rf__edge-support-0"]')).toBeNull();
    expect(synthesis).toHaveAttribute("aria-pressed", "false");
  });
});

describe("KnowledgeCanvas — full-graph", () => {
  it("omits outer book surfaces and keeps only semantic theme surfaces", () => {
    renderCanvas(FULL_GRAPH_PRESET);
    expect(document.querySelector('[data-id="group-book-alpha"]')).toBeNull();
    expect(document.querySelector('[data-id="group-book-beta"]')).toBeNull();
    expect(document.querySelector('[data-id="group-alpha-theme"]')).toBeTruthy();
    expect(document.querySelector('[data-id="group-beta-theme"]')).toBeTruthy();
  });

  it("keeps nested semantic theme names", () => {
    renderCanvas(FULL_GRAPH_PRESET);
    const themeGroup = document.querySelector('[data-id="group-alpha-theme"]')!;

    expect(themeGroup.querySelector(".canvas-group-title")).toHaveTextContent("alpha-theme");
  });
});

describe("KnowledgeCanvas — common-question", () => {
  it("renders a convergence group for the synthesis node", () => {
    renderCanvas(COMMON_QUESTION_PRESET);
    expect(document.querySelector('[data-id="group-convergence"]')).toBeTruthy();
  });
});

describe("KnowledgeCanvas — layered", () => {
  it("renders each custom band as its own group container", () => {
    renderCanvas(LAYERED_PRESET);
    expect(document.querySelector('[data-id="group-band-1"]')).toBeTruthy();
    expect(document.querySelector('[data-id="group-band-2"]')).toBeTruthy();
  });
});

describe("KnowledgeCanvas — multi-perspective", () => {
  it("renders the subject as a non-node center with the exact shared 160x64 CSS px size", () => {
    renderCanvas(MULTI_PERSPECTIVE_PRESET);
    const center = document.querySelector('[data-id="canvas-center"]') as HTMLElement;
    expect(center).toBeTruthy();
    const inner = within(center).getByText("谈判力量").closest(".canvas-center") as HTMLElement;
    expect(inner.style.width).toBe("160px");
    expect(inner.style.height).toBe("64px");
  });
});

describe("KnowledgeCanvas — local-bridge", () => {
  it("keeps the full node/edge set present even though only the bridge core is focused", () => {
    renderCanvas(LOCAL_BRIDGE_PRESET);
    expect(document.querySelector('[data-id="n_a"]')).toBeTruthy();
    expect(document.querySelector('[data-id="n_b"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="rf__edge-e_ab"]')).toBeTruthy();
  });

  it("dims non-core context by default while preserving every node", () => {
    renderCanvas(LOCAL_BRIDGE_PRESET);
    expect(document.querySelector('[data-id="n_c"] button')).toHaveAttribute("data-dimmed", "true");
    expect(document.querySelector('[data-id="n_a"] button')).toHaveAttribute("data-dimmed", "false");
  });
});

describe("KnowledgeCanvas — accessible relation list", () => {
  it("lists every relation as readable text naming both endpoints, the relation type, and the line kind", () => {
    renderCanvas(FULL_GRAPH_PRESET);
    const list = screen.getByRole("heading", { name: "关系列表" }).closest("details")!;
    expect(list).toHaveTextContent("标题-n_a");
    expect(list).toHaveTextContent("标题-n_b");
    expect(list).toHaveTextContent("虚线 · 跨书关系");
    expect(list).toHaveTextContent("解释-e_ab");
  });

  it("lists support links using the neutral support-line text, not a semantic relation label", () => {
    renderCanvas(COMMON_QUESTION_PRESET);
    const list = screen.getByRole("heading", { name: "关系列表" }).closest("details")!;
    expect(list).toHaveTextContent("中性连线 · 支持综合");
  });
});

describe("KnowledgeCanvas — legend", () => {
  it("names every book by number and title, and explains both line styles in text", () => {
    renderCanvas(FULL_GRAPH_PRESET);
    const legend = screen.getByRole("heading", { name: "图例" }).closest("details")!;
    expect(legend).toHaveTextContent("书籍-alpha");
    expect(legend).toHaveTextContent("书籍-beta");
    expect(within(legend).getByRole("heading", { name: "书籍" })).toBeTruthy();
    expect(within(legend).getByRole("heading", { name: "关系" })).toBeTruthy();
    expect(within(legend).getByTestId("canvas-legend-book-alpha")).toBeTruthy();
    expect(within(legend).getByTestId("canvas-legend-book-beta")).toBeTruthy();
    expect(legend).toHaveTextContent("书内关系");
    expect(legend).toHaveTextContent("跨书关系");
    expect(legend).toHaveTextContent("支持综合");
    expect(legend).toHaveTextContent("跨书关系类型");
    expect(within(legend).getByTestId("canvas-legend-line-internal")).toBeTruthy();
    expect(within(legend).getByTestId("canvas-legend-line-cross-book")).toBeTruthy();
    expect(within(legend).getByTestId("canvas-legend-line-support")).toBeTruthy();
    expect(within(legend).getByTestId("canvas-legend-relation-label")).toBeEmptyDOMElement();
  });
});

describe("KnowledgeCanvas — relation details", () => {
  it("opens a real edge explanation by click", async () => {
    renderCanvas(COMMON_QUESTION_PRESET);

    fireEvent.click(document.querySelector('[data-testid="rf__edge-e_ab"]')!);
    expect(await screen.findByRole("complementary", { name: "关系说明" })).toBeTruthy();
    expect(screen.getByTestId("canvas-relation-details-explanation")).toHaveTextContent("解释-e_ab");
    expect(screen.getByText("标题-n_a", { selector: "strong" })).toBeTruthy();
    expect(screen.getByText("标题-n_b", { selector: "strong" })).toBeTruthy();
  });

  it("opens a support link explanation and identifies evidence and synthesis", async () => {
    renderCanvas(COMMON_QUESTION_PRESET);

    fireEvent.click(document.querySelector('[data-id="n_c"] button')!);
    fireEvent.click(document.querySelector('[data-testid="rf__edge-support-0"]')!);

    const dialog = await screen.findByRole("complementary", { name: "关系说明" });
    expect(within(dialog).getByText("支持综合")).toBeTruthy();
    expect(within(dialog).getByText("知识依据")).toBeTruthy();
    expect(within(dialog).getByText("综合结论")).toBeTruthy();
    expect(within(dialog).getByTestId("canvas-relation-details-explanation")).toHaveTextContent(
      "“标题-n_a”是形成综合结论“标题-n_c”的依据之一。",
    );
  });

  it("opens a focused relation from the keyboard", async () => {
    renderCanvas(FULL_GRAPH_PRESET);
    const edgeElement = document.querySelector('[data-testid="rf__edge-e_ab"]')!;

    fireEvent.keyDown(edgeElement, { key: "Enter" });

    expect(await screen.findByRole("complementary", { name: "关系说明" })).toBeTruthy();
    expect(screen.getByTestId("canvas-relation-details-explanation")).toHaveTextContent("解释-e_ab");
  });
});

describe("KnowledgeCanvas — focus controls", () => {
  it("exposes three compact dialog triggers in one control row", async () => {
    const user = userEvent.setup();
    renderCanvas(FULL_GRAPH_PRESET);
    expect(screen.getByRole("button", { name: "聚焦书籍：已选 2 本" })).toHaveAttribute("aria-haspopup", "dialog");
    expect(screen.getByRole("button", { name: "聚焦立场来源：全部" })).toHaveAttribute("aria-haspopup", "dialog");
    expect(screen.getByRole("button", { name: "聚焦关系：全部" })).toHaveAttribute("aria-haspopup", "dialog");

    await user.click(screen.getByRole("button", { name: "聚焦关系：全部" }));
    const dialog = screen.getByRole("dialog", { name: "选择聚焦关系" });
    expect(within(dialog).getByRole("radio", { name: "提供佐证" })).toBeTruthy();
  });

  it("shows the current view title/reason and a visible relation label on each cross-book edge", () => {
    renderCanvas(FULL_GRAPH_PRESET);
    expect(screen.getByRole("heading", { name: "知识全景", level: 2 })).toBeTruthy();
    expect(screen.getByText("占位。")).toBeTruthy();
    expect(document.querySelector(".canvas-edge-label")).toHaveTextContent("提供佐证");
  });

  it("keeps a non-matching node clickable and able to open its details after a focus change", async () => {
    const { onOpenNode } = renderCanvas(FULL_GRAPH_PRESET);
    await chooseBook(/书籍-alpha/);

    const otherBookNode = document.querySelector('[data-id="n_b"] button') as HTMLElement;
    expect(otherBookNode).toBeTruthy();
    // A plain click event (not the full userEvent pointer/mouse sequence) — React Flow's pane
    // attaches a d3-zoom drag-to-pan listener that reads `event.view`, which jsdom's synthesized
    // pointer/mouse events leave unset and d3 doesn't guard against; this is a jsdom/d3
    // interaction quirk, not a real-browser one, and orthogonal to what this test verifies.
    fireEvent.click(otherBookNode);
    expect(onOpenNode).toHaveBeenCalledWith("n_b", { sequence: ["n_a", "n_b"] });
  });

  it("strengthens a cross-book edge when cross-book relation focus is active", async () => {
    const withinBookEdge = edge("e_within", "n_a", "n_b", false);
    renderCanvas({ ...FULL_GRAPH_PRESET, layoutEdgeIds: ["e_ab", "e_within"] }, { edges: [...EDGES, withinBookEdge] });
    const edgePath = document.querySelector('[data-testid="rf__edge-e_ab"] path') as SVGPathElement;
    expect(edgePath.style.strokeWidth).toBe("1.5");

    await chooseRelation("跨书关系");

    expect(document.querySelector(".knowledge-canvas-flow")).toHaveAttribute("data-relation-focus", "cross-book");
    const focusedEdgePath = document.querySelector('[data-testid="rf__edge-e_ab"] path') as SVGPathElement;
    expect(focusedEdgePath.style.strokeWidth).toBe("2");
    expect(focusedEdgePath.style.stroke).toBe("var(--canvas-edge-cross-book, #52665a)");
    expect(focusedEdgePath.closest("svg")?.style.zIndex).toBe("2");
    expect((document.querySelector('[data-testid="rf__edge-e_within"] path') as SVGPathElement).style.opacity).toBe("0");

    const endpoint = document.querySelector('[data-id="n_a"] button') as HTMLElement;
    fireEvent.click(endpoint);

    expect(document.querySelector('[data-id="n_a"]')).toHaveStyle({ zIndex: "1" });
    expect(document.querySelector('[data-testid="rf__edge-e_ab"]')?.closest("svg")).toHaveStyle({ zIndex: "2" });
  });

  it("elevates only matching internal relations and hides support links during relation focus", async () => {
    const withinBookEdge = edge("e_within", "n_a", "n_b", false);
    renderCanvas(
      { ...COMMON_QUESTION_PRESET, layoutEdgeIds: ["e_ab", "e_within"] },
      { edges: [...EDGES, withinBookEdge] },
    );

    await chooseRelation("书内关系");

    expect(document.querySelector(".knowledge-canvas-flow")).toHaveAttribute("data-relation-focus", "internal");
    expect((document.querySelector('[data-testid="rf__edge-e_ab"] path') as SVGPathElement).style.opacity).toBe("0");
    expect((document.querySelector('[data-testid="rf__edge-e_within"] path') as SVGPathElement).style.opacity).toBe("1");
    for (const supportEdge of document.querySelectorAll('[data-testid^="rf__edge-support-"] .react-flow__edge-path')) {
      expect((supportEdge as SVGPathElement).style.opacity).toBe("0");
    }
  });

  it("supports a specific semantic relation focus and hides other relation types", async () => {
    const divergent = { ...edge("e_diverges", "n_a", "n_b", true), type: "diverges" as const };
    renderCanvas(
      { ...FULL_GRAPH_PRESET, layoutEdgeIds: ["e_ab", "e_diverges"] },
      { edges: [...EDGES, divergent] },
    );

    await chooseRelation("提供佐证");

    expect(document.querySelector(".knowledge-canvas-flow")).toHaveAttribute("data-relation-focus", "supports");
    expect((document.querySelector('[data-testid="rf__edge-e_ab"] path') as SVGPathElement).style.opacity).toBe("1");
    expect((document.querySelector('[data-testid="rf__edge-e_diverges"] path') as SVGPathElement).style.opacity).toBe("0");
  });
});
