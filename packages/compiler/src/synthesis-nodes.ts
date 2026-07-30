import type { KnowledgeNode } from "@bkg/schema";
import type { CompileInput } from "./compile-input.js";
import { buildNodeIdIndex, deriveNodeId } from "./ids.js";

function bookKeyOfRef(ref: string): string {
  return ref.slice(0, ref.indexOf("/"));
}

/**
 * Collection 综合节点。Schema 只检查 `supportedBy.length >= 2`；这里补上它检查不到的两条：
 * 每一项都要解析到真实的书内节点，并且横跨至少两本不同的书——三个 ref 全来自同一本书
 * 能过 Schema，但那不是跨来源综合（决定三）。"不指向另一个综合节点"不需要单独检查：
 * `buildNodeIdIndex` 只收录书内节点，综合节点从不出现在这份索引里，所以任何合法引用
 * 都不可能解析到综合节点本身。
 */
export function buildSynthesisNodes(input: CompileInput): KnowledgeNode[] {
  const nodeIdByRef = buildNodeIdIndex(input.books);

  return input.synthesis.items.map((item) => {
    const context = `综合节点 ${item.key}`;
    const supportedBy = item.supportedBy.map((ref) => {
      const nodeId = nodeIdByRef.get(ref);
      if (!nodeId) {
        throw new Error(`${context} 的 supportedBy 引用的节点不存在：${ref}`);
      }
      return nodeId;
    });

    const supportingBooks = new Set(item.supportedBy.map(bookKeyOfRef));
    if (supportingBooks.size < 2) {
      throw new Error(
        `${context} 的 supportedBy 必须横跨两本不同书，当前只来自：${[...supportingBooks].join(", ")}`,
      );
    }

    return {
      id: deriveNodeId(input.collection.id, item.key),
      type: item.type,
      title: item.title,
      summary: item.summary,
      bookKey: null,
      sourceKeys: [],
      provenance: "ai_synthesis",
      titleSource: item.titleSource,
      supportedBy,
    };
  });
}

export type SupportLink = { readonly fromNodeId: string; readonly toSynthesisNodeId: string };

/**
 * `supportedBy` 的 Canvas 汇聚投影。只服务 common-question 的布局与连线渲染（决定三）：
 * 不是 KnowledgeEdge，调用方不得把它写进 `edges.json`、关系聚焦或 identity ledger。
 */
export function buildSupportLinks(nodes: readonly KnowledgeNode[]): SupportLink[] {
  return nodes
    .filter((node) => node.provenance === "ai_synthesis")
    .flatMap((node) =>
      (node.supportedBy ?? []).map((fromNodeId) => ({ fromNodeId, toSynthesisNodeId: node.id })),
    );
}
