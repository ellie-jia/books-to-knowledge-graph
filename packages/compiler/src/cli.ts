import {
  bookSchema,
  collectionSchema,
  knowledgeEdgeSchema,
  knowledgeNodeSchema,
  localSourceBookIndexSchema,
  localSourceChapterSchema,
  portableExcerptRegistrySchema,
  sourceSpanSchema,
} from "@bkg/schema";
import { canonicalJsonFile } from "./canonical-json.js";
import { buildDistData, type DistData } from "./emit-dist-data.js";
import { buildLocalSources, type LocalSources } from "./emit-local-sources.js";
import { buildSkillFiles } from "./emit-dist-skills.js";
import { loadFixture } from "./load-fixture.js";
import { DIST_DATA_DIR, DIST_SKILLS_DIR, LOCAL_SOURCES_DIR } from "./paths.js";
import { writeAll, type OutputFile } from "./write-outputs.js";

export type CompileOptions = {
  readonly fixtureRoot?: string;
  readonly outRoot?: string;
  /** 正式发布构建。为 true 时拒绝 synthetic fixture。见规格 §7.5。 */
  readonly release?: boolean;
};

/**
 * 写盘前用运行时 Schema 复校一次。
 * 构造函数的类型标注不能替代它——TypeScript 不校验 refine 规则，
 * 也拦不住 Omit/展开写法漏字段。这是"产物不符合自己 Schema"那类 bug 的唯一防线。
 */
function validateOutputs(data: DistData, localSources: LocalSources): void {
  collectionSchema.parse(data.collection);
  for (const book of data.books) bookSchema.parse(book);
  for (const node of data.nodes) knowledgeNodeSchema.parse(node);
  for (const edge of data.edges) knowledgeEdgeSchema.parse(edge);
  for (const span of data.sources) sourceSpanSchema.parse(span);
  portableExcerptRegistrySchema.parse(data.excerptRegistry);
  for (const book of localSources.books) {
    localSourceBookIndexSchema.parse(book.index);
    for (const chapter of book.chapters) localSourceChapterSchema.parse(chapter.shard);
  }
}

export async function compile(options: CompileOptions = {}): Promise<void> {
  const fixtureRoot = options.fixtureRoot ?? "fixtures/ui/minimal";
  const outRoot = options.outRoot ?? ".";

  const fixture = await loadFixture(fixtureRoot);
  if (options.release && fixture.dataOrigin === "synthetic_fixture") {
    throw new Error(
      "正式构建拒绝 dataOrigin=synthetic_fixture 的输入；fixture 只能用于 UI 与组件开发。",
    );
  }

  const localSources = buildLocalSources(fixture);
  const fingerprints = Object.fromEntries(
    localSources.books.map((book) => [book.bookKey, book.fingerprint]),
  );
  const data = buildDistData(fixture, {
    localSourceFingerprints: fingerprints,
  });

  validateOutputs(data, localSources);

  const collectionDir = `${DIST_DATA_DIR}/collections/${fixture.routeKey}`;

  const files: OutputFile[] = [
    {
      path: `${DIST_DATA_DIR}/index.json`,
      contents: canonicalJsonFile({
        schemaVersion: 1,
        collections: [
          {
            routeKey: fixture.routeKey,
            name: data.collection.name,
            bookCount: data.books.length,
            presentationCount: 0,
            crossBookEdgeCount: data.edges.filter((edge) => edge.crossBook).length,
            hasSkill: true,
          },
        ],
      }),
    },
    { path: `${collectionDir}/collection.json`, contents: canonicalJsonFile(data.collection) },
    { path: `${collectionDir}/nodes.json`, contents: canonicalJsonFile(data.nodes) },
    { path: `${collectionDir}/edges.json`, contents: canonicalJsonFile(data.edges) },
    { path: `${collectionDir}/sources.json`, contents: canonicalJsonFile(data.sources) },
    {
      path: `${collectionDir}/excerpt-registry.json`,
      contents: canonicalJsonFile(data.excerptRegistry),
    },
    ...data.books.map((book) => ({
      path: `${DIST_DATA_DIR}/books/${book.key}.json`,
      contents: canonicalJsonFile(book),
    })),
    ...buildSkillFiles(fixture, data).map((file) => ({
      path: `${DIST_SKILLS_DIR}/${fixture.routeKey}/${file.path}`,
      contents: file.contents,
    })),
    {
      path: `${LOCAL_SOURCES_DIR}/index.json`,
      contents: canonicalJsonFile(localSources.rootIndex),
    },
    ...localSources.books.flatMap((book) => [
      {
        path: `${LOCAL_SOURCES_DIR}/books/${book.bookKey}/index.json`,
        contents: canonicalJsonFile(book.index),
      },
      ...book.chapters.map((chapter) => ({
        path: `${LOCAL_SOURCES_DIR}/books/${book.bookKey}/${chapter.path}`,
        contents: chapter.contents,
      })),
    ]),
  ];

  await writeAll(outRoot, files);
}

const isEntrypoint = process.argv[1]?.endsWith("cli.ts") || process.argv[1]?.endsWith("cli.js");
if (isEntrypoint) {
  const args = process.argv.slice(2);
  const readFlag = (name: string): string | undefined => {
    const index = args.indexOf(`--${name}`);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const fixtureRoot = readFlag("fixture");
  const outRoot = readFlag("out");
  await compile({
    // exactOptionalPropertyTypes 下，可选属性一旦出现就不能是 undefined；
    // 未提供对应 flag 时必须整个省略这个 key，而不是赋值为 undefined。
    ...(fixtureRoot !== undefined ? { fixtureRoot } : {}),
    ...(outRoot !== undefined ? { outRoot } : {}),
    release: args.includes("--release"),
  });
  console.log("compile: done");
}
