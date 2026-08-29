import { DEFAULT_PORTABLE_EXCERPT_POLICY } from "@bkg/schema";
import { assertPartitions } from "./assert-partitions.js";
import { canonicalJsonFile } from "./canonical-json.js";
import { fixtureToCompileInput } from "./compile-input.js";
import { buildBookRuntimes } from "./emit-book-runtime.js";
import { buildChapterDigestOutputs } from "./emit-chapter-digests.js";
import { buildDistData } from "./emit-dist-data.js";
import { buildDistIndex } from "./emit-dist-index.js";
import { buildLocalSources } from "./emit-local-sources.js";
import { buildCollectionSkill } from "./emit-dist-skills.js";
import { buildOverview } from "./emit-overview.js";
import { buildIdentityCandidates } from "./identity-ledger.js";
import { loadFixture } from "./load-fixture.js";
import {
  assertPortablePublication,
  registerSkillExcerptUsage,
} from "./publication/portable-budget.js";
import { DIST_DATA_DIR, DIST_SKILLS_DIR, IDENTITY_NEXT_DIR, LOCAL_SOURCES_DIR } from "./paths.js";
import { validateOutputs } from "./validate-outputs.js";
import { buildCanvas } from "./views/emit-canvas.js";
import { buildMethodChains } from "./views/emit-method-chain.js";
import { buildViewIndex, presentationKeys } from "./views/emit-view-index.js";
import { writeAll, type OutputFile } from "./write-outputs.js";

export type CompileOptions = {
  readonly fixtureRoot?: string;
  readonly outRoot?: string;
  /** 正式发布构建。为 true 时拒绝 synthetic fixture。见规格 §7.5。 */
  readonly release?: boolean;
};

export async function compile(options: CompileOptions = {}): Promise<void> {
  const fixtureRoot = options.fixtureRoot ?? "fixtures/ui/minimal";
  const outRoot = options.outRoot ?? ".";

  const fixture = await loadFixture(fixtureRoot);
  if (options.release && fixture.dataOrigin === "synthetic_fixture") {
    throw new Error(
      "正式构建拒绝 dataOrigin=synthetic_fixture 的输入；fixture 只能用于 UI 与组件开发。",
    );
  }

  const input = fixtureToCompileInput(fixture);
  const localSources = buildLocalSources(input);
  const fingerprints = Object.fromEntries(
    localSources.books.map((book) => [book.bookKey, book.fingerprint]),
  );
  const initialData = buildDistData(input, {
    localSourceFingerprints: fingerprints,
  });
  const bookRuntimes = await buildBookRuntimes(input, initialData);
  const canvas = await buildCanvas(input, initialData);
  const methodChains = buildMethodChains(input, initialData);
  const viewIndex = buildViewIndex(initialData, canvas, methodChains);
  const keys = presentationKeys(canvas, methodChains);
  const overview = buildOverview(input, initialData, viewIndex);
  // fixture 路径没有真实的权威账本可读（那是 curation/<bookKey>/identity.lock.json，
  // 只在正式 curation 工作区存在），首次构建按规格 §7.2 全部记为首发。
  const skill = buildCollectionSkill({
    input,
    data: initialData,
    books: bookRuntimes,
    canvas,
    methodChains,
    viewIndex,
    chapterDigests: input.books.flatMap((book) =>
      buildChapterDigestOutputs(book).map((entry) => ({
        bookKey: book.manifest.bookKey,
        digest: entry.runtime,
      })),
    ),
  });
  const data = {
    ...initialData,
    excerptRegistry: registerSkillExcerptUsage(
      initialData.excerptRegistry,
      skill,
      input.collection.id,
      input.routeKey,
    ),
  };
  assertPortablePublication(
    [{
      collectionId: input.collection.id,
      routeKey: input.routeKey,
      registry: data.excerptRegistry,
      sources: data.sources,
      skill,
    }],
    DEFAULT_PORTABLE_EXCERPT_POLICY,
  );
  const distIndex = buildDistIndex([{
    input,
    data,
    presentationCount: canvas.presets.length + methodChains.length,
  }]);
  const identityCandidates = buildIdentityCandidates(input, data, {}, keys);

  validateOutputs(
    data,
    localSources,
    bookRuntimes,
    overview,
    distIndex,
    identityCandidates,
    canvas,
    methodChains,
    viewIndex,
    {
      skill,
      chapterDigests: input.books.flatMap((book) =>
        buildChapterDigestOutputs(book).map((entry) => ({ bookKey: book.manifest.bookKey, digest: entry.runtime })),
      ),
      chapterCoverageReports: input.books
        .map((book) => book.chapterDigests?.report)
        .filter((report): report is NonNullable<typeof report> => report !== undefined),
    },
  );

  const collectionDir = `${DIST_DATA_DIR}/collections/${fixture.routeKey}`;

  const files: OutputFile[] = [
    { path: `${DIST_DATA_DIR}/index.json`, contents: canonicalJsonFile(distIndex) },
    { path: `${collectionDir}/collection.json`, contents: canonicalJsonFile(data.collection) },
    { path: `${collectionDir}/nodes.json`, contents: canonicalJsonFile(data.nodes) },
    { path: `${collectionDir}/edges.json`, contents: canonicalJsonFile(data.edges) },
    { path: `${collectionDir}/sources.json`, contents: canonicalJsonFile(data.sources) },
    {
      path: `${collectionDir}/excerpt-registry.json`,
      contents: canonicalJsonFile(data.excerptRegistry),
    },
    { path: `${collectionDir}/views/overview.json`, contents: canonicalJsonFile(overview) },
    { path: `${collectionDir}/knowledge-canvas.json`, contents: canonicalJsonFile(canvas) },
    { path: `${collectionDir}/views/index.json`, contents: canonicalJsonFile(viewIndex) },
    {
      path: `${collectionDir}/skill.json`,
      contents: canonicalJsonFile(skill.collectionSkillManifest),
    },
    ...methodChains.map((chain) => ({
      path: `${collectionDir}/views/${chain.key}.json`,
      contents: canonicalJsonFile(chain),
    })),
    ...bookRuntimes.map((book) => ({
      path: `${collectionDir}/books/${book.key}.json`,
      contents: canonicalJsonFile(book),
    })),
    ...input.books.flatMap((book) =>
      [
        ...(book.chapterDigests
          ? [{
              path: `${collectionDir}/books/${book.manifest.bookKey}/chapter-coverage.json`,
              contents: canonicalJsonFile(book.chapterDigests.report),
            }]
          : []),
        ...buildChapterDigestOutputs(book).map((digest) => ({
          path: `${collectionDir}/books/${book.manifest.bookKey}/chapter-digests/${digest.chapterKey}.json`,
          contents: canonicalJsonFile(digest.runtime),
        })),
      ],
    ),
    ...skill.files.map((file) => ({
      path: `${DIST_SKILLS_DIR}/${fixture.routeKey}/${file.path}`,
      contents: file.contents,
    })),
    {
      path: `${LOCAL_SOURCES_DIR}/index.json`,
      contents: canonicalJsonFile(localSources.rootIndex),
    },
    {
      path: `${LOCAL_SOURCES_DIR}/collections/${fixture.routeKey}/index.json`,
      contents: canonicalJsonFile(localSources.rootIndex),
    },
    ...localSources.books.flatMap((book) => [
      {
        path: `${LOCAL_SOURCES_DIR}/collections/${fixture.routeKey}/books/${book.bookKey}/index.json`,
        contents: canonicalJsonFile(book.index),
      },
      {
        path: `${LOCAL_SOURCES_DIR}/books/${book.bookKey}/index.json`,
        contents: canonicalJsonFile(book.index),
      },
      ...book.chapters.map((chapter) => ({
        path: `${LOCAL_SOURCES_DIR}/collections/${fixture.routeKey}/books/${book.bookKey}/${chapter.path}`,
        contents: chapter.contents,
      })),
      ...book.chapters.map((chapter) => ({
        path: `${LOCAL_SOURCES_DIR}/books/${book.bookKey}/${chapter.path}`,
        contents: chapter.contents,
      })),
    ]),
    ...Object.entries(identityCandidates.books).map(([bookKey, ledger]) => ({
      path: `${IDENTITY_NEXT_DIR}/books/${bookKey}/identity.lock.next.json`,
      contents: canonicalJsonFile(ledger),
    })),
    {
      path: `${IDENTITY_NEXT_DIR}/collections/${fixture.routeKey}/identity.lock.next.json`,
      contents: canonicalJsonFile(identityCandidates.collection),
    },
  ];

  assertPartitions(files);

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
