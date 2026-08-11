import { describe, expect, it } from "vitest";
import type { BookMapTheme, KnowledgeNode } from "@bkg/schema";
import { normalizeGrouping, type GroupingContext, type NormalizableGrouping } from "./grouping.js";
import type { RefIndex } from "./resolve-refs.js";

function node(
  id: string,
  bookKey: string | null,
  provenance: KnowledgeNode["provenance"] = "author_explicit",
): KnowledgeNode {
  return {
    id,
    type: "claim",
    title: id,
    summary: "占位摘要。",
    bookKey,
    sourceKeys: bookKey ? [`${bookKey}/src`] : [],
    provenance,
    titleSource: "curated_label",
    ...(provenance === "ai_synthesis" ? { supportedBy: ["n_a", "n_b"] } : {}),
  };
}

function theme(key: string, title: string, itemRefs: string[]): BookMapTheme {
  return { key, title, summary: "这个主题把测试节点组织成一个稳定的阅读分组。它用于验证画布分组不携带主题摘要内容。", sourceRefs: ["src"], itemRefs };
}

function makeRefIndex(options: {
  nodeIdByRef: Record<string, string>;
  groupByRef?: Record<string, { bookKey: string; theme: BookMapTheme }>;
  knownScopes: readonly string[];
}): RefIndex {
  return {
    nodeIdByRef: new Map(Object.entries(options.nodeIdByRef)),
    edgeIdByRef: new Map(),
    sourceKeyByRef: new Map(),
    groupByRef: new Map(Object.entries(options.groupByRef ?? {})),
    knownScopes: new Set(options.knownScopes),
  };
}

describe("normalizeGrouping", () => {
  it("puts every runtime node in exactly one group", () => {
    /** 决定八 + §6.4：Compiler 必须保证每个节点最终有一个语义分组或系统上下文分组。 */
    const nodes = [node("n_a", "b1"), node("n_b", "b1"), node("n_c", null, "ai_synthesis")];
    const preset: NormalizableGrouping = {
      key: "custom-preset",
      kind: "local-bridge",
      grouping: {
        type: "custom",
        groups: [{ key: "core", title: "核心", order: 1, nodeKeys: ["b1/item-a"] }],
      },
    };
    const context: GroupingContext = {
      nodes,
      bookKeys: ["b1"],
      bookTitles: new Map([["b1", "Book One"]]),
      refIndex: makeRefIndex({ nodeIdByRef: { "b1/item-a": "n_a" }, knownScopes: ["b1", "collection"] }),
    };

    const groups = normalizeGrouping(preset, context);
    const placed = groups.flatMap((group) => group.nodeIds);
    expect(placed.slice().sort()).toEqual(nodes.map((n) => n.id).sort());
    expect(new Set(placed).size).toBe(placed.length);
  });

  it("takes book-structure group titles from the book map, never from the preset", () => {
    /** §6.4：book-structure 不能在预设中复制或覆盖标题、概要和节点列表。 */
    const nodes = [node("n_a", "b1")];
    const bookMapTheme = theme("preparation", "真实的主题标题（来自 book-map）", ["item-a"]);
    const preset: NormalizableGrouping = {
      key: "bridge-preset",
      kind: "local-bridge",
      grouping: { type: "book-structure", groupRefs: ["b1/preparation"] },
    };
    const context: GroupingContext = {
      nodes,
      bookKeys: ["b1"],
      bookTitles: new Map([["b1", "Book One"]]),
      refIndex: makeRefIndex({
        nodeIdByRef: { "b1/item-a": "n_a" },
        groupByRef: { "b1/preparation": { bookKey: "b1", theme: bookMapTheme } },
        knownScopes: ["b1", "collection"],
      }),
    };

    const groups = normalizeGrouping(preset, context);
    expect(groups[0]!.title).toBe(bookMapTheme.title);
    expect(groups[0]!.kind).toBe("semantic");
    expect(groups[0]!.parentGroupId).toBeNull();
  });

  it("keeps same-named themes from different books distinct and nested under book containers", () => {
    const nodes = [node("n_a", "advantage"), node("n_b", "harvard")];
    const advantageTheme = theme("preparation", "准备阶段（优势谈判）", ["item-a"]);
    const harvardTheme = theme("preparation", "准备阶段（哈佛谈判课）", ["item-b"]);
    const preset: NormalizableGrouping = {
      key: "full-graph",
      kind: "full-graph",
      grouping: { type: "book-structure", groupRefs: ["advantage/preparation", "harvard/preparation"] },
    };
    const context: GroupingContext = {
      nodes,
      bookKeys: ["advantage", "harvard"],
      bookTitles: new Map([
        ["advantage", "优势谈判"],
        ["harvard", "哈佛商学院谈判课"],
      ]),
      refIndex: makeRefIndex({
        nodeIdByRef: { "advantage/item-a": "n_a", "harvard/item-b": "n_b" },
        groupByRef: {
          "advantage/preparation": { bookKey: "advantage", theme: advantageTheme },
          "harvard/preparation": { bookKey: "harvard", theme: harvardTheme },
        },
        knownScopes: ["advantage", "harvard", "collection"],
      }),
    };

    const groups = normalizeGrouping(preset, context);
    const themes = groups.filter((group) => group.key === "preparation");
    expect(themes.map((group) => group.id).sort()).toEqual(["advantage/preparation", "harvard/preparation"]);
    expect(themes.every((group) => group.parentGroupId !== null)).toBe(true);
    expect(new Set(groups.map((group) => group.id)).size).toBe(groups.length);
    // 书籍容器本身是纯结构容器：没有节点，也不是任何东西的子节点。
    const containers = groups.filter((group) => group.kind === "book");
    expect(containers.map((group) => group.id).sort()).toEqual(["advantage", "harvard"]);
    for (const container of containers) {
      expect(container.nodeIds).toEqual([]);
      expect(container.parentGroupId).toBeNull();
    }
  });

  it("sends ungrouped nodes to the placement that matches the preset kind", () => {
    const nodes = [node("n_a", "b1"), node("n_unassigned", "b1")];
    const customGrouping = {
      type: "custom" as const,
      groups: [{ key: "core", title: "核心", order: 1, nodeKeys: ["b1/item-a"] }],
    };
    const context: GroupingContext = {
      nodes,
      bookKeys: ["b1"],
      bookTitles: new Map([["b1", "Book One"]]),
      refIndex: makeRefIndex({ nodeIdByRef: { "b1/item-a": "n_a" }, knownScopes: ["b1", "collection"] }),
    };

    const layeredGroups = normalizeGrouping(
      { key: "layered-preset", kind: "layered", grouping: customGrouping },
      context,
    );
    const contextGroup = layeredGroups.find((group) => group.kind === "context")!;
    expect(contextGroup.placement).toBe("trailing-band");

    const bridgeGroups = normalizeGrouping(
      { key: "bridge-preset", kind: "local-bridge", grouping: customGrouping },
      context,
    );
    expect(bridgeGroups.find((group) => group.kind === "context")!.placement).toBe("context-periphery");
  });

  it("sends ai_synthesis nodes to the convergence area under the book answers", () => {
    /** §6.4：common-question 中 bookKey=null 的综合节点固定进入 below-convergence。 */
    const synthesisNode = node("n_synth", null, "ai_synthesis");
    const nodes = [node("n_a", "b1"), node("n_b", "b2"), synthesisNode];
    const preset: NormalizableGrouping = {
      key: "common-question-preset",
      kind: "common-question",
      grouping: { type: "book-columns", bookKeys: ["b1", "b2"] },
    };
    const context: GroupingContext = {
      nodes,
      bookKeys: ["b1", "b2"],
      bookTitles: new Map([
        ["b1", "Book One"],
        ["b2", "Book Two"],
      ]),
      refIndex: makeRefIndex({ nodeIdByRef: {}, knownScopes: ["b1", "b2", "collection"] }),
    };

    const groups = normalizeGrouping(preset, context);
    const convergence = groups.find((group) => group.kind === "convergence")!;
    expect(convergence.nodeIds).toEqual([synthesisNode.id]);
    expect(convergence.placement).toBe("below-convergence");
  });

  it("honors an explicit ai-synthesis placement override outside common-question", () => {
    const synthesisNode = node("n_synth", null, "ai_synthesis");
    const context: GroupingContext = {
      nodes: [node("n_a", "b1"), synthesisNode],
      bookKeys: ["b1"],
      bookTitles: new Map([["b1", "Book One"]]),
      refIndex: makeRefIndex({
        nodeIdByRef: { "b1/item-a": "n_a" },
        knownScopes: ["b1", "collection"],
      }),
    };
    const groups = normalizeGrouping(
      {
        key: "layered-with-synthesis",
        kind: "layered",
        grouping: {
          type: "custom",
          groups: [{ key: "core", title: "核心", order: 1, nodeKeys: ["b1/item-a"] }],
          ungrouped: {
            placement: "trailing-band",
            overrides: [{ match: "ai-synthesis", placement: "below-convergence" }],
          },
        },
      },
      context,
    );

    expect(groups.find((group) => group.kind === "convergence")).toMatchObject({
      nodeIds: [synthesisNode.id],
      placement: "below-convergence",
    });
  });

  it("rejects a node listed in two custom groups", () => {
    const nodes = [node("n_a", "b1")];
    const preset: NormalizableGrouping = {
      key: "custom-preset",
      kind: "multi-perspective",
      grouping: {
        type: "custom",
        groups: [
          { key: "first", title: "第一视角", order: 1, nodeKeys: ["b1/item-a"] },
          { key: "second", title: "第二视角", order: 2, nodeKeys: ["b1/item-a"] },
        ],
      },
    };
    const context: GroupingContext = {
      nodes,
      bookKeys: ["b1"],
      bookTitles: new Map([["b1", "Book One"]]),
      refIndex: makeRefIndex({ nodeIdByRef: { "b1/item-a": "n_a" }, knownScopes: ["b1", "collection"] }),
    };

    expect(() => normalizeGrouping(preset, context)).toThrow(/重复归组/);
  });

  it("rejects book-columns naming a book that is not in the collection", () => {
    const nodes = [node("n_a", "b1")];
    const preset: NormalizableGrouping = {
      key: "columns-preset",
      kind: "common-question",
      grouping: { type: "book-columns", bookKeys: ["b1", "not-a-real-book"] },
    };
    const context: GroupingContext = {
      nodes,
      bookKeys: ["b1"],
      bookTitles: new Map([["b1", "Book One"]]),
      refIndex: makeRefIndex({ nodeIdByRef: {}, knownScopes: ["b1", "collection"] }),
    };

    expect(() => normalizeGrouping(preset, context)).toThrow(/bookKeys/);
  });
});
