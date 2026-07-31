import type { DistIndex } from "@bkg/schema";
import type { CompileInput } from "./compile-input.js";
import type { DistData } from "./emit-dist-data.js";

export type DistIndexEntry = {
  readonly input: CompileInput;
  readonly data: DistData;
  readonly presentationCount?: number;
};

/** D2 传入展示数量；未传时兼容没有视图的最小 fixture。D3 生成真实 Skill 后再更新 hasSkill。 */
export function buildDistIndex(entries: readonly DistIndexEntry[]): DistIndex {
  const collections = entries
    .map(({ input, data, presentationCount = 0 }) => ({
      collectionId: input.collection.id,
      routeKey: input.routeKey,
      name: data.collection.name,
      bookCount: data.books.length,
      presentationCount,
      crossBookEdgeCount: data.edges.filter((edge) => edge.crossBook).length,
      hasSkill: false,
    }))
    .sort((left, right) =>
      left.routeKey < right.routeKey ? -1 : left.routeKey > right.routeKey ? 1 : 0,
    );

  return { schemaVersion: 1, collections };
}
