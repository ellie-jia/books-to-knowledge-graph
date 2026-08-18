import {
  artifactManifestSchema,
  artifactScanReportSchema,
  bookRuntimeSchema,
  chapterCoverageReportSchema,
  chapterDigestRuntimeSchema,
  bookSchema,
  buildReportSchema,
  collectionOverviewSchema,
  collectionSchema,
  collectionSkillManifestSchema,
  distIndexSchema,
  identityLockSchema,
  knowledgeEdgeSchema,
  knowledgePresentationSchema,
  knowledgeNodeSchema,
  localSourceBookIndexSchema,
  localSourceChapterSchema,
  localSourceRootIndexSchema,
  portableExcerptRegistrySchema,
  publicationSourceManifestSchema,
  skillReferenceIndexSchema,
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
import type { SkillBuild } from "./skill/build-skill.js";
import { validateSkillStructure } from "./skill/validate-skill-structure.js";
import { buildViewIndex } from "./views/emit-view-index.js";

/**
 * Optional publish-only payload: `compile staging` never has these (no Skill scan, no build
 * report yet), so they stay a separate bag rather than widening the required parameter list every
 * existing caller must pass.
 */
export type PublicationValidationExtras = {
  readonly skill?: SkillBuild;
  readonly scanReport?: unknown;
  readonly buildReport?: unknown;
  readonly sourceManifest?: unknown;
  readonly chapterDigests?: readonly { readonly bookKey: string; readonly digest: unknown }[];
  readonly chapterCoverageReports?: readonly unknown[];
};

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
  canvas: KnowledgePresentation,
  methodChains: readonly MethodChainRuntime[],
  viewIndex: ViewIndex,
  publicationExtras?: PublicationValidationExtras,
): void {
  collectionSchema.parse(data.collection);
  for (const book of data.books) bookSchema.parse(book);
  for (const book of bookRuntimes) bookRuntimeSchema.parse(book);
  for (const node of data.nodes) knowledgeNodeSchema.parse(node);
  for (const edge of data.edges) knowledgeEdgeSchema.parse(edge);
  for (const span of data.sources) sourceSpanSchema.parse(span);
  portableExcerptRegistrySchema.parse(data.excerptRegistry);
  const parsedOverview = collectionOverviewSchema.parse(overview);
  const runtimeThemes = new Map(
    bookRuntimes.flatMap((book) =>
      book.themes.map((theme) => [`${book.key}/${theme.key}`, { bookKey: book.key, ...theme }] as const),
    ),
  );
  const overviewThemes = new Map(parsedOverview.themeCoverage.map((theme) => [`${theme.bookKey}/${theme.key}`, theme] as const));
  if (runtimeThemes.size !== overviewThemes.size || [...runtimeThemes.keys()].some((key) => !overviewThemes.has(key))) {
    throw new Error("CollectionOverview theme inventory must exactly match BookRuntime themes");
  }
  for (const [key, runtimeTheme] of runtimeThemes) {
    const overviewTheme = overviewThemes.get(key)!;
    if (
      runtimeTheme.title !== overviewTheme.title
      || runtimeTheme.summary !== overviewTheme.summary
      || runtimeTheme.nodeIds.length !== overviewTheme.nodeCount
      || JSON.stringify(runtimeTheme.nodeIds) !== JSON.stringify(overviewTheme.nodeIds)
    ) {
      throw new Error(`CollectionOverview theme projection mismatch: ${key}`);
    }
  }
  distIndexSchema.parse(distIndex);
  for (const ledger of Object.values(identityCandidates.books)) identityLockSchema.parse(ledger);
  identityLockSchema.parse(identityCandidates.collection);
  knowledgePresentationSchema.parse(canvas);
  for (const chain of methodChains) methodChainRuntimeSchema.parse(chain);
  viewIndexSchema.parse(viewIndex);
  const canonicalViewIndex = buildViewIndex(data, canvas, methodChains);
  if (JSON.stringify(canonicalViewIndex) !== JSON.stringify(viewIndex)) {
    throw new Error("views/index.json：ViewIndex 与 Canvas、MethodChain、nodes.json、edges.json 的规范重建结果不一致");
  }
  const digestEntries = publicationExtras?.chapterDigests ?? [];
  const digestKeys = new Set<string>();
  const parsedDigestEntries: Array<{ readonly bookKey: string; readonly digest: import("@bkg/schema").ChapterDigestRuntime }> = [];
  for (const entry of digestEntries) {
    const digest = chapterDigestRuntimeSchema.parse(entry.digest);
    if (digest.bookKey !== entry.bookKey) throw new Error(`chapter Digest bookKey mismatch: ${entry.bookKey}/${digest.chapterKey}`);
    const key = `${digest.bookKey}/${digest.chapterKey}`;
    if (digestKeys.has(key)) throw new Error(`duplicate chapter Digest runtime: ${key}`);
    digestKeys.add(key);
    parsedDigestEntries.push({ bookKey: entry.bookKey, digest });
  }
  const reports = (publicationExtras?.chapterCoverageReports ?? []).map((report) => chapterCoverageReportSchema.parse(report));
  if (new Set(reports.map((report) => report.bookKey)).size !== reports.length) {
    throw new Error("duplicate chapter coverage report");
  }
  for (const book of bookRuntimes) {
    const report = reports.find((candidate) => candidate.bookKey === book.key);
    for (const outline of book.outline) {
      const digestKey = `${book.key}/${outline.chapterKey}`;
      const ready = outline.digestState === "ready";
      if (ready !== digestKeys.has(digestKey)) {
        throw new Error(`BookRuntime outline 与 Digest runtime 不一致：${digestKey}`);
      }
      if (ready && outline.digestPath !== `books/${book.key}/chapter-digests/${outline.chapterKey}.json`) {
        throw new Error(`BookRuntime digestPath 不规范：${digestKey}`);
      }
      if (!ready && outline.digestPath !== null) throw new Error(`unavailable chapter 不得有 digestPath：${digestKey}`);
      if (report && report.chapters.find((chapter) => chapter.chapterKey === outline.chapterKey)?.state !== (ready ? "ready" : "unavailable")) {
        throw new Error(`BookRuntime outline 与 coverage report 不一致：${digestKey}`);
      }
    }
  }
  localSourceRootIndexSchema.parse(localSources.rootIndex);
  for (const book of localSources.books) {
    localSourceBookIndexSchema.parse(book.index);
    for (const chapter of book.chapters) localSourceChapterSchema.parse(chapter.shard);
  }

  if (publicationExtras?.skill) {
    const skill = publicationExtras.skill;
    artifactManifestSchema.parse(skill.manifest);
    collectionSkillManifestSchema.parse(skill.collectionSkillManifest);
    skillReferenceIndexSchema.parse(skill.referenceIndex);
    validateSkillStructure(skill.files, skill.collectionSkillManifest, {
      collectionId: data.collection.id,
      books: bookRuntimes,
      chapterDigests: parsedDigestEntries,
      nodes: data.nodes,
      viewIndex,
      portableQuoteTexts: data.sources.map((source) => source.quote),
      portableQuoteOverlap: data.collection.contentLocale === "zh-CN"
        ? "［此处摘要与可携带引用重合，请按 source key 核验］"
        : "[Summary overlaps a portable quote; verify it by source key]",
    });
    // moduleKeys must exactly match the module files the renderer actually produced — a stale
    // manifest key (or a missing one) would silently break the Skill's own module index.
    const moduleFileKeys = skill.files
      .filter((file) => file.path.startsWith("modules/") && file.path.endsWith(".md"))
      .filter((file) => file.path !== "modules/index.md")
      .map((file) => file.path.slice("modules/".length, -".md".length))
      .sort();
    const manifestModuleKeys = [...skill.collectionSkillManifest.moduleKeys].sort();
    if (JSON.stringify(moduleFileKeys) !== JSON.stringify(manifestModuleKeys)) {
      throw new Error(
        `CollectionSkillManifest.moduleKeys 与实际 module 文件不一致：manifest=[${manifestModuleKeys.join(",")}] files=[${moduleFileKeys.join(",")}]`,
      );
    }

    // CollectionSkillManifest.files 是 Web 浏览器的唯一白名单：多一个、少一个或改名都会让
    // 浏览页与实际产物脱节，必须与真实输出逐路径、逐 mediaType 精确相等。
    const actualFiles = skill.files
      .map((file) => ({ path: file.path, mediaType: file.path.endsWith(".md") ? "text/markdown" : file.path.endsWith(".yaml") ? "application/yaml" : "application/json" }))
      .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
    const manifestFiles = [...skill.collectionSkillManifest.files].sort((left, right) =>
      left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
    );
    if (JSON.stringify(manifestFiles) !== JSON.stringify(actualFiles)) {
      throw new Error(
        `CollectionSkillManifest.files 与实际输出文件不一致：manifest=[${manifestFiles.map((f) => f.path).join(",")}] actual=[${actualFiles.map((f) => f.path).join(",")}]`,
      );
    }
  }
  if (publicationExtras?.scanReport) artifactScanReportSchema.parse(publicationExtras.scanReport);
  if (publicationExtras?.buildReport) buildReportSchema.parse(publicationExtras.buildReport);
  if (publicationExtras?.sourceManifest) publicationSourceManifestSchema.parse(publicationExtras.sourceManifest);
}
