import type { DistIndex } from "@bkg/schema";
import type { CompileInput } from "./compile-input.js";
import type { DistData } from "./emit-dist-data.js";

export type DistIndexEntry = {
  readonly input: CompileInput;
  readonly data: DistData;
  readonly presentationCount?: number;
};

/**
 * D1 不编译 Canvas 预设、不生成 Skill 内容，所以 presentationCount 恒为 0、hasSkill 恒为
 * false——这是阶段性事实，不是漏算。D2 编译预设后 presentationCount 才会非零，D3 生成真实
 * Skill 后 hasSkill 才会变 true。
 */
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
