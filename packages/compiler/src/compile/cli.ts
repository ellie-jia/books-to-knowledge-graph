import { DEFAULT_PORTABLE_EXCERPT_POLICY } from "@bkg/schema";
import { readdir, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertPartitions } from "../assert-partitions.js";
import { canonicalJsonFile } from "../canonical-json.js";
import { curationToCompileInput, fixtureToCompileInput, type CompileInput } from "../compile-input.js";
import { loadCuration } from "../curation/load-curation.js";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import { buildBookRuntimes } from "../emit-book-runtime.js";
import { buildDistData } from "../emit-dist-data.js";
import { buildDistIndex } from "../emit-dist-index.js";
import { buildLocalSources } from "../emit-local-sources.js";
import { buildCollectionSkill } from "../emit-dist-skills.js";
import { buildOverview } from "../emit-overview.js";
import {
  buildIdentityCandidates,
  loadAuthoritativeIdentity,
} from "../identity-ledger.js";
import { loadFixture } from "../load-fixture.js";
import { DIST_DATA_DIR, DIST_SKILLS_DIR, IDENTITY_NEXT_DIR, LOCAL_SOURCES_DIR } from "../paths.js";
import { withPublicationReadLock } from "../publication/publication-lock.js";
import {
  assertPortablePublication,
  registerSkillExcerptUsage,
} from "../publication/portable-budget.js";
import { validateOutputs } from "../validate-outputs.js";
import { buildCanvas } from "../views/emit-canvas.js";
import { buildMethodChains } from "../views/emit-method-chain.js";
import { buildViewIndex, presentationKeys } from "../views/emit-view-index.js";
import { writeAll, type OutputFile } from "../write-outputs.js";
import { assertCurrentGate1Passed } from "./gate-1-binding.js";
import type { LoadedCuration } from "../curation/load-curation.js";

export type CompileStagingDeps = {
  readonly workspaceRoot: string;
  readonly getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>;
  readonly assertGate1Passed: (
    workspaceRoot: string,
    loaded: LoadedCuration,
  ) => Promise<void>;
};

function readFlag(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

function readFlags(args: readonly string[], name: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === `--${name}`) {
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`--${name} 缺少参数值`);
      }
      values.push(value);
    }
  }
  return values;
}

function requireFlag(args: readonly string[], name: string): string {
  const value = readFlag(args, name);
  if (value === undefined) throw new Error(`缺少必需参数 --${name}`);
  return value;
}

function addOutputFile(files: Map<string, string>, file: OutputFile): void {
  const existing = files.get(file.path);
  if (existing !== undefined && existing !== file.contents) {
    throw new Error(`多个 Collection 为共享路径生成了不同内容：${file.path}`);
  }
  files.set(file.path, file.contents);
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * 加载编译输入：workspaceRoot 下存在 `fixture.json` 时是 synthetic fixture，
 * 需要显式 `--allow-fixture` 才允许继续——`compile staging` 面向正式策展，
 * 误把占位数据编译进本地 staging 会让 E1/E2 开发对着假数据调试。
 * dataOrigin 的判断依据与既有 `--release` 规则一致（规格 §7.5），只是提前到加载阶段。
 */
async function loadInput(
  workspaceRoot: string,
  routeKey: string,
  allowFixture: boolean,
  getAnchorResolverFingerprint: (workspaceRoot: string) => Promise<string>,
): Promise<{ readonly input: CompileInput; readonly formalCuration?: LoadedCuration }> {
  const isFixtureWorkspace = await pathExists(join(workspaceRoot, "fixture.json"));
  if (isFixtureWorkspace && !allowFixture) {
    throw new Error(
      `${workspaceRoot} 是 synthetic fixture（存在 fixture.json）。compile staging 面向正式策展，` +
        `需要显式传入 --allow-fixture 才能编译 fixture 数据。`,
    );
  }

  if (isFixtureWorkspace) {
    const fixture = await loadFixture(workspaceRoot);
    if (fixture.routeKey !== routeKey) {
      throw new Error(`--route ${routeKey} 与 fixture.json 记录的 routeKey（${fixture.routeKey}）不一致`);
    }
    return { input: fixtureToCompileInput(fixture) };
  }

  const anchorResolverFingerprint = await getAnchorResolverFingerprint(workspaceRoot);
  const loaded = await loadCuration(workspaceRoot, routeKey, { anchorResolverFingerprint });
  return { input: curationToCompileInput(loaded), formalCuration: loaded };
}

/**
 * 内部编译命令：编译到 staging 供本地 E1/E2 开发读取，不是发布。
 * 同步生成 Skill 浏览镜像并执行 workspace 引文预算；权威 identity.lock.json 一个字节都不碰，
 * 只写 .next 候选（决定四）。Agent Skill 的真实发布仍由后续原子发布任务负责。
 */
async function runStaging(args: readonly string[], deps: CompileStagingDeps): Promise<void> {
  const routeKeys = readFlags(args, "route");
  if (routeKeys.length === 0) throw new Error("缺少必需参数 --route");
  if (new Set(routeKeys).size !== routeKeys.length) throw new Error("--route 不得重复");
  const stagingFlag = requireFlag(args, "staging");
  const allowFixture = args.includes("--allow-fixture");
  const workspaceRoot = resolve(deps.workspaceRoot);
  const stagingRoot = resolve(workspaceRoot, stagingFlag);
  await withPublicationReadLock(workspaceRoot, async () => {
    const isFixtureWorkspace = await pathExists(join(workspaceRoot, "fixture.json"));
    if (!isFixtureWorkspace) {
      const declaredRoutes = (
        await readdir(join(workspaceRoot, "curation", "collections"), { withFileTypes: true })
      )
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      const requestedRoutes = [...routeKeys].sort();
      if (JSON.stringify(declaredRoutes) !== JSON.stringify(requestedRoutes)) {
        throw new Error(
          "正式 staging 编译必须在一次原子输出中包含全部 Collection。" +
            `当前声明：${declaredRoutes.join(", ")}；本次请求：${requestedRoutes.join(", ")}`,
        );
      }
    }

    const builds = [];
    for (const routeKey of routeKeys) {
      const loadedInput = await loadInput(
        workspaceRoot,
        routeKey,
        allowFixture,
        deps.getAnchorResolverFingerprint,
      );
      const { input } = loadedInput;
      if (loadedInput.formalCuration) {
        await deps.assertGate1Passed(workspaceRoot, loadedInput.formalCuration);
      }

      const localSources = buildLocalSources(input);
      const localSourceFingerprints = Object.fromEntries(
        localSources.books.map((book) => [book.bookKey, book.fingerprint]),
      );
      const initialData = buildDistData(input, { localSourceFingerprints });
      const bookRuntimes = await buildBookRuntimes(input, initialData);
      const canvas = await buildCanvas(input, initialData);
      const methodChains = buildMethodChains(input, initialData);
      const viewIndex = buildViewIndex(input, canvas, methodChains);
      const keys = presentationKeys(canvas, methodChains);
      const overview = buildOverview(input, initialData, keys);
      const skill = buildCollectionSkill({
        input,
        data: initialData,
        books: bookRuntimes,
        canvas,
        methodChains,
        viewIndex,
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
      const authoritativeIdentity = await loadAuthoritativeIdentity(workspaceRoot, input);
      const identityCandidates = buildIdentityCandidates(input, data, authoritativeIdentity, keys);
      builds.push({
        input,
        localSources,
        data,
        bookRuntimes,
        canvas,
        methodChains,
        viewIndex,
        overview,
        skill,
        identityCandidates,
      });
    }

    assertPortablePublication(
      builds.map(({ input, data, skill }) => ({
        collectionId: input.collection.id,
        routeKey: input.routeKey,
        registry: data.excerptRegistry,
        sources: data.sources,
        skill,
      })),
      DEFAULT_PORTABLE_EXCERPT_POLICY,
    );

    const distIndex = buildDistIndex(
      builds.map(({ input, data, canvas, methodChains }) => ({
        input,
        data,
        presentationCount: canvas.presets.length + methodChains.length,
      })),
    );
    for (const build of builds) {
      validateOutputs(
        build.data,
        build.localSources,
        build.bookRuntimes,
        build.overview,
        distIndex,
        build.identityCandidates,
        build.canvas,
        build.methodChains,
        build.viewIndex,
      );
    }

    const localBooks = new Map<
      string,
      (typeof builds)[number]["localSources"]["books"][number]
    >();
    for (const build of builds) {
      for (const book of build.localSources.books) {
        const existing = localBooks.get(book.bookKey);
        if (existing && existing.fingerprint !== book.fingerprint) {
          throw new Error(`多个 Collection 使用了内容不同的同名书籍：${book.bookKey}`);
        }
        localBooks.set(book.bookKey, book);
      }
    }

    const filesByPath = new Map<string, string>();
    addOutputFile(filesByPath, {
      path: `${DIST_DATA_DIR}/index.json`,
      contents: canonicalJsonFile(distIndex),
    });
    addOutputFile(filesByPath, {
      path: `${LOCAL_SOURCES_DIR}/index.json`,
      contents: canonicalJsonFile({
        books: [...localBooks.values()]
          .sort((left, right) => left.bookKey.localeCompare(right.bookKey))
          .map((book) => ({ bookKey: book.bookKey, path: `books/${book.bookKey}/index.json` })),
      }),
    });

    for (const build of builds) {
      const {
        input,
        data,
        bookRuntimes,
        canvas,
        methodChains,
        viewIndex,
        overview,
        skill,
        identityCandidates,
      } = build;
      const collectionDir = `${DIST_DATA_DIR}/collections/${input.routeKey}`;
      for (const file of [
        { path: `${collectionDir}/collection.json`, contents: canonicalJsonFile(data.collection) },
        { path: `${collectionDir}/nodes.json`, contents: canonicalJsonFile(data.nodes) },
        { path: `${collectionDir}/edges.json`, contents: canonicalJsonFile(data.edges) },
        { path: `${collectionDir}/sources.json`, contents: canonicalJsonFile(data.sources) },
        {
          path: `${collectionDir}/excerpt-registry.json`,
          contents: canonicalJsonFile(data.excerptRegistry),
        },
        { path: `${collectionDir}/views/overview.json`, contents: canonicalJsonFile(overview) },
        {
          path: `${collectionDir}/knowledge-canvas.json`,
          contents: canonicalJsonFile(canvas),
        },
        {
          path: `${collectionDir}/views/index.json`,
          contents: canonicalJsonFile(viewIndex),
        },
        {
          path: `${collectionDir}/skill.json`,
          contents: canonicalJsonFile(skill.collectionSkillManifest),
        },
        ...methodChains.map((chain) => ({
          path: `${collectionDir}/views/${chain.key}.json`,
          contents: canonicalJsonFile(chain),
        })),
        ...bookRuntimes.map((book) => ({
          path: `${DIST_DATA_DIR}/books/${book.key}.json`,
          contents: canonicalJsonFile(book),
        })),
        ...skill.files.map((file) => ({
          path: `${DIST_SKILLS_DIR}/${input.routeKey}/${file.path}`,
          contents: file.contents,
        })),
        ...Object.entries(identityCandidates.books).map(([bookKey, ledger]) => ({
          path: `${IDENTITY_NEXT_DIR}/books/${bookKey}/identity.lock.next.json`,
          contents: canonicalJsonFile(ledger),
        })),
        {
          path: `${IDENTITY_NEXT_DIR}/collections/${input.routeKey}/identity.lock.next.json`,
          contents: canonicalJsonFile(identityCandidates.collection),
        },
      ]) {
        addOutputFile(filesByPath, file);
      }
    }
    for (const book of localBooks.values()) {
      addOutputFile(filesByPath, {
        path: `${LOCAL_SOURCES_DIR}/books/${book.bookKey}/index.json`,
        contents: canonicalJsonFile(book.index),
      });
      for (const chapter of book.chapters) {
        addOutputFile(filesByPath, {
          path: `${LOCAL_SOURCES_DIR}/books/${book.bookKey}/${chapter.path}`,
          contents: chapter.contents,
        });
      }
    }
    const files: OutputFile[] = [...filesByPath]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([path, contents]) => ({ path, contents }));

    assertPartitions(files);

    await writeAll(stagingRoot, files);

    console.log(
      `compile staging: 已将 ${routeKeys.join(", ")} 写入 staging 目录（${stagingRoot}）。` +
        `这只是本地 staging 输出，供 E1/E2 开发读取，不是发布——原子替换与权威账本推进属于 P0-D3。`,
    );
  });
}

async function refuse(command: string): Promise<never> {
  throw new Error(
    `${command} 尚未实现（P0-F 才接线）。当前只提供内部编译命令 staging（写 staging，不发布）。`,
  );
}

export async function main(argv: readonly string[], deps: CompileStagingDeps): Promise<number> {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case "staging":
        await runStaging(rest, deps);
        return 0;
      case "build":
        await refuse("build");
        break;
      case "update":
        await refuse("update");
        break;
      default:
        throw new Error(`未知命令：${command ?? "(空)"}。可用命令：staging, build, update`);
    }
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

// packages/compiler/src/compile/ → 仓库根目录，向上 4 层。默认工作区用它而不是
// process.cwd()：`npm run compile -w @bkg/compiler` 会把 cwd 切到 packages/compiler/，
// 这里必须仍然找到仓库根目录的 curation/，而不是 packages/compiler/curation/。
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

const isEntrypoint =
  process.argv[1]?.endsWith("compile/cli.ts") || process.argv[1]?.endsWith("compile/cli.js");
if (isEntrypoint) {
  const argv = process.argv.slice(2);
  const workspaceFlagIndex = argv.indexOf("--workspace");
  const workspaceRoot = workspaceFlagIndex >= 0 ? argv[workspaceFlagIndex + 1]! : REPO_ROOT;
  main(argv, {
    workspaceRoot,
    getAnchorResolverFingerprint: getCurrentAnchorResolverFingerprint,
    assertGate1Passed: assertCurrentGate1Passed,
  }).then((code) => {
    process.exitCode = code;
  });
}
