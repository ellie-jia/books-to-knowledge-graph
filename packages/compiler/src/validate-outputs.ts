import {
  bookRuntimeSchema,
  bookSchema,
  collectionOverviewSchema,
  collectionSchema,
  distIndexSchema,
  identityLockSchema,
  knowledgeEdgeSchema,
  knowledgePresentationSchema,
  knowledgeNodeSchema,
  localSourceBookIndexSchema,
  localSourceChapterSchema,
  localSourceRootIndexSchema,
  portableExcerptRegistrySchema,
  sourceSpanSchema,
  methodChainRuntimeSchema,
  viewIndexSchema,
  type BookRuntime,
  type KnowledgePresentation,
  type MethodChainRuntime,
  type ViewIndex,
} from "@bkg/schema";
import type { DistData } from "./emit-dist-data.js";
import type { LocalSources } from "./emit-local-sources.js";
import type { IdentityCandidates } from "./identity-ledger.js";

/**
 * 写盘前用运行时 Schema 复校一次。
 * 构造函数的类型标注不能替代它——TypeScript 不校验 refine 规则，
 * 也拦不住 Omit/展开写法漏字段。这是"产物不符合自己 Schema"那类 bug 的唯一防线。
 *
 * fixture（cli.ts）与正式（compile/cli.ts 的 `staging`）两条编译路径共用同一份校验。
 * 单独成一个模块、不放在 cli.ts 里：cli.ts 顶层有 `isEntrypoint` 副作用代码，
 * 依据的是 `process.argv[1]?.endsWith("cli.ts")`——而 compile/cli.ts 自己的文件名
 * 恰好也以 "cli.ts" 结尾。如果 compile/cli.ts 直接 `import { validateOutputs } from
 * "./cli.js"`，运行 `compile staging` 时会把 cli.ts 当模块加载一遍，其 isEntrypoint 判断
 * 对同一个 process.argv[1] 也会判真，静默触发 fixture 编译的副作用。
 */
export function validateOutputs(
  data: DistData,
  localSources: LocalSources,
  bookRuntimes: readonly BookRuntime[],
  overview: unknown,
  distIndex: unknown,
  identityCandidates: IdentityCandidates,
  canvas?: KnowledgePresentation,
  methodChains: readonly MethodChainRuntime[] = [],
  viewIndex?: ViewIndex,
): void {
  collectionSchema.parse(data.collection);
  for (const book of data.books) bookSchema.parse(book);
  for (const book of bookRuntimes) bookRuntimeSchema.parse(book);
  for (const node of data.nodes) knowledgeNodeSchema.parse(node);
  for (const edge of data.edges) knowledgeEdgeSchema.parse(edge);
  for (const span of data.sources) sourceSpanSchema.parse(span);
  portableExcerptRegistrySchema.parse(data.excerptRegistry);
  collectionOverviewSchema.parse(overview);
  distIndexSchema.parse(distIndex);
  for (const ledger of Object.values(identityCandidates.books)) identityLockSchema.parse(ledger);
  identityLockSchema.parse(identityCandidates.collection);
  if (canvas) knowledgePresentationSchema.parse(canvas);
  for (const chain of methodChains) methodChainRuntimeSchema.parse(chain);
  if (viewIndex) viewIndexSchema.parse(viewIndex);
  localSourceRootIndexSchema.parse(localSources.rootIndex);
  for (const book of localSources.books) {
    localSourceBookIndexSchema.parse(book.index);
    for (const chapter of book.chapters) localSourceChapterSchema.parse(chapter.shard);
  }
}
