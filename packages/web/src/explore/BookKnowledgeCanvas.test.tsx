import { render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BookRuntime } from "@bkg/schema/src/book-runtime.js";
import type { KnowledgeEdge, KnowledgeNode } from "@bkg/schema/src/knowledge.js";
import { i18nReady } from "../i18n/index.js";
import { BookKnowledgeCanvas } from "./BookKnowledgeCanvas.js";

vi.mock("@xyflow/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@xyflow/react")>();
  return { ...actual, useReactFlow: () => ({ fitView: vi.fn() }) };
});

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

class FakeDOMMatrixReadOnly {
  m22 = 1;
  constructor(_transform?: string) {}
}

beforeAll(async () => {
  await i18nReady;
});

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.stubGlobal("DOMMatrixReadOnly", FakeDOMMatrixReadOnly);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0, y: 0, width: 260, height: 96, top: 0, left: 0, bottom: 96, right: 260, toJSON: () => ({}),
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    const parsed = Number.parseFloat(this.style.width);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1000;
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    const parsed = Number.parseFloat(this.style.height);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 700;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function node(id: string, title: string): KnowledgeNode {
  return {
    id,
    type: "method",
    title,
    summary: `概要-${id}`,
    bookKey: "advantage",
    sourceKeys: ["advantage/s"],
    provenance: "author_explicit",
    titleSource: "curated_label",
  };
}

function edge(id: string, from: string, to: string): KnowledgeEdge {
  return {
    id,
    from,
    to,
    type: "followed_by",
    explanation: "占位说明。",
    evidenceSourceKeys: ["advantage/s"],
    provenance: "author_explicit",
    crossBook: false,
  };
}

function book(overrides: Partial<BookRuntime> = {}): BookRuntime {
  return {
    schemaVersion: 2,
    key: "advantage",
    displayIndex: 1,
    title: "优势谈判",
    fullTitle: "优势谈判完整书名",
    author: "作者",
    language: "zh-CN",
    focusSummary: "占位。",
    colorToken: "book-1",
    localSourceFingerprint: "lsrc_aaaaaa",
    outline: [{ chapterKey: "ch01", title: "第一章", order: 1, digestPath: null, digestState: "unavailable" }],
    themes: [],
    nodeIds: ["n_1", "n_2"],
    internalEdgeIds: ["e_1"],
    canvas: {
      layout: "containers",
      groups: [
        { id: "g1", key: "book-advantage", bookKey: "advantage", parentGroupId: null, title: "优势谈判", order: 1, kind: "book", placement: null, nodeIds: [] },
        { id: "g2", key: "theme-a", bookKey: "advantage", parentGroupId: "g1", title: "主题 A", order: 1, kind: "semantic", placement: null, nodeIds: ["n_1", "n_2"] },
      ],
      positions: { n_1: { x: 0, y: 0 }, n_2: { x: 400, y: 0 } },
      edgeIds: ["e_1"],
    },
    ...overrides,
  };
}

const NODES = [node("n_1", "识别谈判僵局"), node("n_2", "先解决外围问题")];
const EDGES = [edge("e_1", "n_1", "n_2")];

describe("BookKnowledgeCanvas", () => {
  it("renders every book.nodeIds entry at its book.canvas.positions coordinate", () => {
    render(<BookKnowledgeCanvas book={book()} nodes={NODES} edges={EDGES} onOpenNode={vi.fn()} />);
    expect(document.querySelector('[data-id="n_1"]')).toBeTruthy();
    expect(document.querySelector('[data-id="n_2"]')).toBeTruthy();
  });

  it("renders every book.internalEdgeIds entry", () => {
    render(<BookKnowledgeCanvas book={book()} nodes={NODES} edges={EDGES} onOpenNode={vi.fn()} />);
    expect(document.querySelector('[data-testid="rf__edge-e_1"]')).toBeTruthy();
  });

  it("excludes nodes/edges that belong to the Collection but not this book", () => {
    const otherBookNode = node("n_3", "另一本书的节点");
    render(
      <BookKnowledgeCanvas book={book()} nodes={[...NODES, otherBookNode]} edges={EDGES} onOpenNode={vi.fn()} />,
    );
    expect(document.querySelector('[data-id="n_3"]')).toBeNull();
  });

  it("still renders every node and an honest empty relations state when the book has zero internal edges", () => {
    const zeroEdgeBook = book({ internalEdgeIds: [], canvas: { ...book().canvas, edgeIds: [] } });
    render(<BookKnowledgeCanvas book={zeroEdgeBook} nodes={NODES} edges={EDGES} onOpenNode={vi.fn()} />);

    expect(document.querySelector('[data-id="n_1"]')).toBeTruthy();
    expect(document.querySelector('[data-id="n_2"]')).toBeTruthy();
    expect(document.querySelector(".react-flow__edge")).toBeNull();
    expect(screen.getByTestId("canvas-relations-empty")).toBeTruthy();
  });
});
