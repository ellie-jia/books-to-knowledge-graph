import type { BookMapTheme } from "@bkg/schema";
import { RESERVED_COLLECTION_SCOPE, parseScopedRef } from "@bkg/schema";
import type { CompileInput } from "../compile-input.js";
import { buildNodeIdIndex, deriveEdgeId, deriveNodeId } from "../ids.js";

export type GroupRefTarget = { readonly bookKey: string; readonly theme: BookMapTheme };

/**
 * 本阶段所有视图引用解析的唯一入口。四种 scoped ref（node/edge/source/group）语法相同，
 * 只有这里知道一个具体字符串在当前 Collection 里到底指向哪一类对象（§7.2）。
 */
export type RefIndex = {
  readonly nodeIdByRef: ReadonlyMap<string, string>;
  readonly edgeIdByRef: ReadonlyMap<string, string>;
  readonly sourceKeyByRef: ReadonlyMap<string, string>;
  readonly groupByRef: ReadonlyMap<string, GroupRefTarget>;
  readonly knownScopes: ReadonlySet<string>;
};

/**
 * 综合节点用 `collection/<key>` 并入同一份节点索引（§7.2「collection/<nodeKey> 只指向
 * Collection 综合节点」）；`buildNodeIdIndex` 本身只收录书内节点，两者合并后才是视图作者
 * 可以引用的完整节点空间。
 */
export function buildRefIndex(input: CompileInput): RefIndex {
  const nodeIdByRef = new Map(buildNodeIdIndex(input.books));
  for (const item of input.synthesis.items) {
    nodeIdByRef.set(`${RESERVED_COLLECTION_SCOPE}/${item.key}`, deriveNodeId(input.collection.id, item.key));
  }

  const edgeIdByRef = new Map<string, string>();
  const sourceKeyByRef = new Map<string, string>();
  for (const book of input.books) {
    const bookKey = book.manifest.bookKey;
    for (const label of Object.keys(book.bookMap.sources)) {
      sourceKeyByRef.set(`${bookKey}/${label}`, `${bookKey}/${label}`);
    }
    for (const relation of book.bookMap.relations) {
      edgeIdByRef.set(`${bookKey}/${relation.key}`, deriveEdgeId(bookKey, relation.key));
    }
  }
  for (const connection of input.connections.connections) {
    edgeIdByRef.set(
      `${RESERVED_COLLECTION_SCOPE}/${connection.key}`,
      deriveEdgeId(input.collection.id, connection.key),
    );
  }
  // 决定三：supportedBy 是布局投影，不是 KnowledgeEdge，因此绝不写入 edgeIdByRef——
  // 一条指向综合节点支持链接的 highlightEdgeKeys 引用必须解析失败，而不是被静默接受。

  const groupByRef = new Map<string, GroupRefTarget>();
  for (const book of input.books) {
    const bookKey = book.manifest.bookKey;
    for (const theme of book.bookMap.themes) {
      groupByRef.set(`${bookKey}/${theme.key}`, { bookKey, theme });
    }
  }

  const knownScopes = new Set<string>([
    RESERVED_COLLECTION_SCOPE,
    ...input.books.map((book) => book.manifest.bookKey),
  ]);

  return { nodeIdByRef, edgeIdByRef, sourceKeyByRef, groupByRef, knownScopes };
}

function assertKnownScope(index: RefIndex, ref: string, context: string): void {
  const { scope } = parseScopedRef(ref);
  if (!index.knownScopes.has(scope)) {
    throw new Error(`${context} 引用了未知的 scope：${scope}`);
  }
}

/**
 * 不用非空断言：断言错了会静默产出 undefined，然后被写盘前的 Schema 拦下，
 * 但错误信息会指向 Schema 而不是指向那条引用错的视图字段。
 */
export function resolveNodeRef(index: RefIndex, ref: string, context: string): string {
  const id = index.nodeIdByRef.get(ref);
  if (id) return id;
  assertKnownScope(index, ref, context);
  if (index.edgeIdByRef.has(ref)) {
    throw new Error(`${context} 引用的 ${ref} 不是节点`);
  }
  throw new Error(`${context} 引用的节点不存在：${ref}`);
}

export function resolveEdgeRef(index: RefIndex, ref: string, context: string): string {
  const id = index.edgeIdByRef.get(ref);
  if (id) return id;
  assertKnownScope(index, ref, context);
  if (index.nodeIdByRef.has(ref)) {
    throw new Error(`${context} 引用的 ${ref} 不是 KnowledgeEdge`);
  }
  throw new Error(`${context} 引用的边不存在：${ref}`);
}

export function resolveGroupRef(index: RefIndex, ref: string, context: string): GroupRefTarget {
  const { scope } = parseScopedRef(ref);
  if (scope === RESERVED_COLLECTION_SCOPE) {
    throw new Error(`${context} 引用必须使用书籍 scope，不能使用 collection：${ref}`);
  }
  const group = index.groupByRef.get(ref);
  if (group) return group;
  assertKnownScope(index, ref, context);
  throw new Error(`${context} 引用的分组不存在：${ref}`);
}

export function resolveNodeRefs(
  index: RefIndex,
  refs: readonly string[],
  context: string,
): string[] {
  return refs.map((ref) => resolveNodeRef(index, ref, context));
}

export function resolveEdgeRefs(
  index: RefIndex,
  refs: readonly string[],
  context: string,
): string[] {
  return refs.map((ref) => resolveEdgeRef(index, ref, context));
}

export function resolveSourceRef(index: RefIndex, ref: string, context: string): string {
  const sourceKey = index.sourceKeyByRef.get(ref);
  if (sourceKey) return sourceKey;
  assertKnownScope(index, ref, context);
  if (index.nodeIdByRef.has(ref)) throw new Error(`${context} 引用的 ${ref} 不是 SourceSpan`);
  if (index.edgeIdByRef.has(ref)) throw new Error(`${context} 引用的 ${ref} 不是 SourceSpan`);
  if (parseScopedRef(ref).scope === RESERVED_COLLECTION_SCOPE) {
    throw new Error(`${context} 引用的 ${ref} 不是 SourceSpan`);
  }
  throw new Error(`${context} 引用的来源不存在：${ref}`);
}

export function resolveGroupRefs(
  index: RefIndex,
  refs: readonly string[],
  context: string,
): GroupRefTarget[] {
  return refs.map((ref) => resolveGroupRef(index, ref, context));
}
