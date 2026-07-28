import { createHash } from "node:crypto";

const SHORT_ID_LENGTH = 6;

function shortHash(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex").slice(0, SHORT_ID_LENGTH);
}

/**
 * 节点 ID 只由作用域与语义 item key 决定。
 * scope 为书内节点的 bookKey，或 Collection 层综合节点的 collectionId。见规格 §7.2。
 */
export function deriveNodeId(scope: string, itemKey: string): string {
  return `n_${shortHash(`node:${scope}:${itemKey}`)}`;
}

/** 边 ID 只由作用域与语义 relation key 决定。 */
export function deriveEdgeId(scope: string, relationKey: string): string {
  return `e_${shortHash(`edge:${scope}:${relationKey}`)}`;
}

export type IdentifiedEntry = { readonly id: string; readonly source: string };

/** 短 hash 有碰撞可能，编译时必须显式检查而不是假设不会发生。 */
export function assertNoIdCollisions(entries: readonly IdentifiedEntry[]): void {
  const seen = new Map<string, string>();
  for (const entry of entries) {
    const previous = seen.get(entry.id);
    if (previous !== undefined) {
      throw new Error(
        `ID 碰撞：${entry.id}\n  已占用：${previous}\n  冲突来源：${entry.source}\n` +
          `请重命名其中一个语义 key。`,
      );
    }
    seen.set(entry.id, entry.source);
  }
}
