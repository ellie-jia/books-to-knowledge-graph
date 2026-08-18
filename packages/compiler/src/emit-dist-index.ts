import type { DistIndex } from "@bkg/schema";
import type { CompileInput } from "./compile-input.js";
import type { DistData } from "./emit-dist-data.js";

export type DistIndexEntry = {
  readonly input: CompileInput;
  readonly data: DistData;
  readonly presentationCount?: number;
  /** True only once a Skill candidate has passed every publication check (Decision 2). */
  readonly hasSkill?: boolean;
};

/** D2 传入展示数量；未传时兼容没有视图的最小 fixture。 */
export function buildDistIndex(entries: readonly DistIndexEntry[]): DistIndex {
  const collections = entries
    .map(({ input, data, presentationCount = 0, hasSkill = false }) => ({
      collectionId: input.collection.id,
      routeKey: input.routeKey,
      name: data.collection.name,
      description: data.collection.description,
      // data.books 已经是 buildDistData() 按 Collection bookKeys/displayIndex 顺序排好的结果；
      // 这里只投影最小 portable 字段（含 displayIndex/colorToken），不重新读取策展 YAML。
      books: data.books.map((book) => ({
        bookKey: book.key,
        title: book.title,
        displayIndex: book.displayIndex,
        colorToken: book.colorToken,
      })),
      bookCount: data.books.length,
      presentationCount,
      crossBookEdgeCount: data.edges.filter((edge) => edge.crossBook).length,
      hasSkill,
    }))
    .sort((left, right) =>
      left.routeKey < right.routeKey ? -1 : left.routeKey > right.routeKey ? 1 : 0,
    );

  return { schemaVersion: 1, collections };
}
