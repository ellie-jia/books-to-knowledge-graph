import { z } from "zod";

/** `collection` 是保留 scope，不能作为 bookKey。见规格「Collection scoped ref」。 */
export const RESERVED_COLLECTION_SCOPE = "collection";

const LOCAL_KEY = "[a-z][a-z0-9]*(?:-[a-z0-9]+)*";

const scopedRefPattern = new RegExp(`^(?:${RESERVED_COLLECTION_SCOPE}|${LOCAL_KEY})/${LOCAL_KEY}$`);
/** 分组的书籍 scope 段必须明确排除保留字 `collection`，否则会被当成一本真实的书。 */
const bookScopedRefPattern = new RegExp(`^(?!${RESERVED_COLLECTION_SCOPE}/)${LOCAL_KEY}/${LOCAL_KEY}$`);

const message = "引用必须是 <scope>/<localKey>；不提供隐式解析，无限定引用一律失败";

/**
 * 四个 schema 共享语法但语义不同，分开导出以便字段级校验：
 * 语法合法的 edge ref 不得填入 nodeKeys。类型区分由 Compiler 的引用解析强制。
 */
export const scopedNodeRefSchema = z.string().regex(scopedRefPattern, message);
export const scopedEdgeRefSchema = z.string().regex(scopedRefPattern, message);
export const scopedSourceRefSchema = z.string().regex(scopedRefPattern, message);

/** 分组只能使用书籍 scope。 */
export const scopedGroupRefSchema = z
  .string()
  .regex(bookScopedRefPattern, "分组引用只能使用书籍 scope，不能使用 collection");

/** 综合节点的 supportedBy 只能引用书内节点，不能指向另一个综合节点（决定三）。 */
export const bookScopedNodeRefSchema = z
  .string()
  .regex(bookScopedRefPattern, "引用只能使用书籍 scope，不能使用 collection");

export type ScopedRefParts = { readonly scope: string; readonly localKey: string };

export function parseScopedRef(ref: string): ScopedRefParts {
  const separator = ref.indexOf("/");
  if (separator <= 0) throw new Error(`不是合法的 scoped ref：${ref}`);
  return { scope: ref.slice(0, separator), localKey: ref.slice(separator + 1) };
}
