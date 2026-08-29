import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  bookRuntimeSchema,
  collectionOverviewSchema,
  collectionSchema,
  collectionSkillManifestSchema,
  distIndexSchema,
  knowledgeEdgeSchema,
  knowledgeNodeSchema,
  knowledgePresentationSchema,
  localSourceBookIndexSchema,
  localSourceChapterSchema,
  localSourceRootIndexSchema,
  openCollectionPath,
  openCollectionViewSchema,
  sourceSpanSchema,
  viewIndexSchema,
  type OpenCollectionView,
} from "@bkg/schema";
import { buildOpenCollectionAction } from "../packages/compiler/src/actions/open-collection.js";
import { readCurrent } from "../packages/compiler/src/activation/transaction.js";
import { verifyActiveBuild } from "../packages/compiler/src/collection-storage/active-build.js";
import { canonicalJsonFile } from "../packages/compiler/src/canonical-json.js";
import { hashCanonical } from "../packages/compiler/src/fingerprint.js";
import {
  createSnapshotClosure,
  loadVerifiedSnapshot,
  removeOwnedSnapshot,
  SnapshotClosureError,
  type SnapshotClosureOptions,
  type SnapshotManifest,
} from "../packages/compiler/src/activation/snapshot-closure.js";
import { serveActiveSnapshot } from "../packages/compiler/src/activation/serve-snapshot.js";
import { withWorkspaceReadLock } from "../packages/compiler/src/activation/workspace-lock.js";
import { captureWebAssetInventory } from "../packages/compiler/src/activation/web-assets.js";

type LauncherArgs = { readonly workspaceRoot: string; readonly runId: string; readonly view: OpenCollectionView };

function parseArgs(args: readonly string[]): LauncherArgs {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag !== "--workspace" && flag !== "--run" && flag !== "--view") throw new Error(`未知参数：${flag ?? "(空)"}`);
    if (values.has(flag)) throw new Error(`${flag} 不得重复`);
    const value = args[++index];
    if (!value || value.startsWith("--")) throw new Error(`${flag} 缺少参数值`);
    values.set(flag, value);
  }
  const workspaceRoot = values.get("--workspace");
  const runId = values.get("--run");
  const view = values.get("--view");
  if (!workspaceRoot || !runId || !view) throw new Error("必须提供 --workspace、--run、--view");
  if (!isAbsolute(workspaceRoot)) throw new Error("--workspace 必须是绝对路径");
  return { workspaceRoot: resolve(workspaceRoot), runId, view: openCollectionViewSchema.parse(view) };
}

async function collectFiles(root: string, relativeRoot: string): Promise<string[]> {
  const absoluteRoot = join(root, relativeRoot);
  const info = await lstat(absoluteRoot);
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`激活快照闭包目录不安全：${relativeRoot}`);
  const output: string[] = [];
  for (const entry of await readdir(absoluteRoot, { withFileTypes: true })) {
    const relativePath = join(relativeRoot, entry.name).replaceAll("\\", "/");
    if (entry.isSymbolicLink()) throw new Error(`激活快照闭包包含 symlink：${relativePath}`);
    if (entry.isDirectory()) output.push(...await collectFiles(root, relativePath));
    else if (entry.isFile()) output.push(relativePath);
    else throw new Error(`激活快照闭包包含非常规文件：${relativePath}`);
  }
  return output.sort();
}

async function collectOptionalFiles(root: string, relativeRoot: string): Promise<string[]> {
  try {
    await lstat(join(root, relativeRoot));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return collectFiles(root, relativeRoot);
}

export async function collectActiveBookFiles(root: string, bookKey: string): Promise<string[]> {
  const bookRoot = `data/books/${bookKey}`;
  return [`${bookRoot}.json`, ...await collectOptionalFiles(root, bookRoot)];
}

function bytesHash(bytes: Uint8Array): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

function parseJsonBytes(path: string, bytes: Uint8Array): unknown {
  try {
    return JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch (error) {
    throw new Error(`JSON 无法解析：${path}`, { cause: error });
  }
}

type PreparedClosure = {
  readonly options: SnapshotClosureOptions;
  readonly actionPath: string;
  readonly assetPaths: readonly string[];
  readonly sourceHashes: Readonly<Record<string, string>>;
};

async function buildClosureOptions(args: LauncherArgs): Promise<PreparedClosure> {
  const root = args.workspaceRoot;
  const action = await buildOpenCollectionAction({ workspaceRoot: root, runId: args.runId, view: args.view });
  const current = await readCurrent(root, action.routeKey);
  if (!current || current.buildId !== action.buildId) throw new Error("launcher run is not the active Collection build");
  await verifyActiveBuild(root, { collectionId: current.collectionId, routeKey: current.routeKey });
  const assetInventory = await captureWebAssetInventory(join(root, "dist"));
  const collectionRoot = `data/collections/${action.routeKey}`;
  const collectionBytes = await readFile(join(root, "dist", `${collectionRoot}/collection.json`));
  const collection = collectionSchema.parse(parseJsonBytes(`${collectionRoot}/collection.json`, collectionBytes));
  if (collection.routeKey !== action.routeKey || collection.skillBrowsePath !== `dist/skills/${action.routeKey}`) {
    throw new Error("collection skillBrowsePath 或 routeKey 不符合 exact activation contract");
  }
  const originalDistIndexBytes = await readFile(join(root, "dist", "data/index.json"));
  const distIndex = distIndexSchema.parse(parseJsonBytes("dist/data/index.json", originalDistIndexBytes));
  const targetIndex = distIndex.collections.find((entry) => entry.routeKey === action.routeKey);
  if (!targetIndex || JSON.stringify(targetIndex.books.map((book) => book.bookKey)) !== JSON.stringify(collection.bookKeys)) {
    throw new Error("dist index 缺少目标 route 或 bookKeys 不匹配");
  }
  const originalLocalIndexBytes = await readFile(join(root, "local-sources/index.json"));
  const localIndex = localSourceRootIndexSchema.parse(parseJsonBytes("local-sources/index.json", originalLocalIndexBytes));
  const localByBookKey = new Map(localIndex.books.map((book) => [book.bookKey, book]));
  if (collection.bookKeys.some((bookKey) => localByBookKey.get(bookKey)?.path !== `books/${bookKey}/index.json`)) {
    throw new Error("local-sources index 缺少目标 collectionBookKeys");
  }

  const projectedDistIndexBytes = Buffer.from(canonicalJsonFile({ schemaVersion: distIndex.schemaVersion, collections: [targetIndex] }));
  const projectedLocalIndexBytes = Buffer.from(canonicalJsonFile({
    books: collection.bookKeys.map((bookKey) => localByBookKey.get(bookKey)!),
  }));
  const virtualFiles = {
    "dist/data/index.json": { bytes: projectedDistIndexBytes, sourceSha256: bytesHash(originalDistIndexBytes) },
    "local-sources/index.json": { bytes: projectedLocalIndexBytes, sourceSha256: bytesHash(originalLocalIndexBytes) },
  } as const;
  const distFiles = [
    "index.html",
    ".vite/manifest.json",
    "data/index.json",
    ...assetInventory.assets.map((asset) => asset.path),
    ...await collectFiles(join(root, "dist"), collectionRoot),
  ];
  for (const bookKey of collection.bookKeys) distFiles.push(...await collectActiveBookFiles(join(root, "dist"), bookKey));
  distFiles.push(...await collectFiles(join(root, "dist"), `skills/${action.routeKey}`));
  const localSourceFiles = ["index.json"];
  for (const bookKey of collection.bookKeys) localSourceFiles.push(...await collectFiles(join(root, "local-sources"), `books/${bookKey}`));
  const sourceHashes: Record<string, string> = {
    "dist/data/index.json": bytesHash(originalDistIndexBytes),
    "local-sources/index.json": bytesHash(originalLocalIndexBytes),
  };
  return {
    options: {
      workspaceRoot: root,
      runId: args.runId,
      routeKey: action.routeKey,
      buildId: action.buildId,
      actionHash: hashCanonical(action),
      manifestHash: current.manifestHash,
      collectionBookKeys: collection.bookKeys,
      distFiles: [...new Set(distFiles)].sort(),
      localSourceFiles: [...new Set(localSourceFiles)].sort(),
      virtualFiles,
    },
    actionPath: openCollectionPath(action.routeKey, args.view),
    assetPaths: assetInventory.assets.map((asset) => asset.path),
    sourceHashes,
  };
}

function snapshotBytes(snapshot: Awaited<ReturnType<typeof loadVerifiedSnapshot>>, path: string): Buffer {
  const bytes = snapshot.files.get(path);
  if (!bytes) throw new Error(`snapshot 缺少文件：${path}`);
  return bytes;
}

function expectedViewPaths(routeKey: string, view: OpenCollectionView, bookKeys: readonly string[]): string[] {
  const base = `/data/collections/${routeKey}`;
  const common = [`${base}/collection.json`, ...bookKeys.map((bookKey) => `/data/books/${bookKey}.json`), `${base}/sources.json`];
  switch (view) {
    case "overview": return [...common, `${base}/views/overview.json`, `${base}/nodes.json`, `${base}/edges.json`];
    case "full_graph": return [...common, `${base}/nodes.json`, `${base}/edges.json`, `${base}/knowledge-canvas.json`, `${base}/views/index.json`];
    case "sources": return common;
    case "skill": return [`${base}/skill.json`];
  }
}

async function assertReady(origin: string, snapshotPath: string, args: LauncherArgs, prepared: PreparedClosure): Promise<SnapshotManifest> {
  const snapshot = await loadVerifiedSnapshot(snapshotPath);
  const manifest = snapshot.manifest;
  if (manifest.runId !== args.runId || manifest.routeKey !== prepared.options.routeKey || manifest.actionHash !== prepared.options.actionHash || manifest.manifestHash !== prepared.options.manifestHash || manifest.buildId !== prepared.options.buildId) {
    throw new Error("snapshot manifest 未绑定当前 run/view/hash");
  }
  for (const entry of manifest.files) {
    const bytes = snapshotBytes(snapshot, `${entry.root}/${entry.path}`);
    if (bytesHash(bytes) !== entry.sha256 || !/^sha256:[0-9a-f]{64}$/.test(entry.sourceSha256)) throw new Error(`snapshot hash 校验失败：${entry.root}/${entry.path}`);
    const expectedSourceHash = prepared.sourceHashes[`${entry.root}/${entry.path}`];
    if (expectedSourceHash && entry.sourceSha256 !== expectedSourceHash) throw new Error(`snapshot source hash 校验失败：${entry.root}/${entry.path}`);
  }
  const shell = snapshotBytes(snapshot, "dist/index.html").toString("utf8");
  if (!shell.includes('<div id="root"></div>')) throw new Error("dist/index.html 缺少 shell marker");
  const viteManifest = parseJsonBytes("dist/.vite/manifest.json", snapshotBytes(snapshot, "dist/.vite/manifest.json"));
  if (typeof viteManifest !== "object" || viteManifest === null || Array.isArray(viteManifest)) throw new Error("Vite manifest schema 无效");
  const distIndex = distIndexSchema.parse(parseJsonBytes("dist/data/index.json", snapshotBytes(snapshot, "dist/data/index.json")));
  if (distIndex.collections.length !== 1 || distIndex.collections[0]?.routeKey !== prepared.options.routeKey) throw new Error("projected dist index 不是单 route");
  const collection = collectionSchema.parse(parseJsonBytes("collection.json", snapshotBytes(snapshot, `dist/data/collections/${prepared.options.routeKey}/collection.json`)));
  if (collection.skillBrowsePath !== `dist/skills/${prepared.options.routeKey}` || JSON.stringify(collection.bookKeys) !== JSON.stringify(prepared.options.collectionBookKeys)) throw new Error("collection projection binding 失败");
  const localIndex = localSourceRootIndexSchema.parse(parseJsonBytes("local-sources/index.json", snapshotBytes(snapshot, "local-sources/index.json")));
  if (JSON.stringify(localIndex.books.map((book) => book.bookKey)) !== JSON.stringify(prepared.options.collectionBookKeys)) throw new Error("projected local-source index 不是 exact collectionBookKeys");
  for (const bookKey of prepared.options.collectionBookKeys) {
    const runtime = bookRuntimeSchema.parse(parseJsonBytes(`books/${bookKey}.json`, snapshotBytes(snapshot, `dist/data/books/${bookKey}.json`)));
    const localBook = localSourceBookIndexSchema.parse(parseJsonBytes(`local-sources/books/${bookKey}/index.json`, snapshotBytes(snapshot, `local-sources/books/${bookKey}/index.json`)));
    if (localBook.bookKey !== bookKey || localBook.localSourceFingerprint !== runtime.localSourceFingerprint) throw new Error(`source fingerprint 不匹配：${bookKey}`);
    for (const chapter of localBook.chapters) localSourceChapterSchema.parse(parseJsonBytes(chapter.path, snapshotBytes(snapshot, `local-sources/books/${bookKey}/${chapter.path}`)));
  }
  const viewPaths = expectedViewPaths(prepared.options.routeKey, args.view, prepared.options.collectionBookKeys);
  for (const path of viewPaths) {
    const response = await fetch(`${origin}${path}`);
    if (!response.ok) throw new Error(`snapshot HTTP readiness 失败：${path} (${response.status})`);
  }
  if (args.view === "overview") collectionOverviewSchema.parse(parseJsonBytes("overview.json", snapshotBytes(snapshot, `dist/data/collections/${prepared.options.routeKey}/views/overview.json`)));
  if (args.view === "overview" || args.view === "full_graph" || args.view === "sources") {
    const values = parseJsonBytes("sources.json", snapshotBytes(snapshot, `dist/data/collections/${prepared.options.routeKey}/sources.json`));
    sourceSpanSchema.array().parse(values);
  }
  if (args.view === "overview" || args.view === "full_graph") {
    knowledgeNodeSchema.array().parse(parseJsonBytes("nodes.json", snapshotBytes(snapshot, `dist/data/collections/${prepared.options.routeKey}/nodes.json`)));
    knowledgeEdgeSchema.array().parse(parseJsonBytes("edges.json", snapshotBytes(snapshot, `dist/data/collections/${prepared.options.routeKey}/edges.json`)));
  }
  if (args.view === "full_graph") {
    knowledgePresentationSchema.parse(parseJsonBytes("knowledge-canvas.json", snapshotBytes(snapshot, `dist/data/collections/${prepared.options.routeKey}/knowledge-canvas.json`)));
    viewIndexSchema.parse(parseJsonBytes("views/index.json", snapshotBytes(snapshot, `dist/data/collections/${prepared.options.routeKey}/views/index.json`)));
  }
  if (args.view === "skill") {
    const skill = collectionSkillManifestSchema.parse(parseJsonBytes("skill.json", snapshotBytes(snapshot, `dist/data/collections/${prepared.options.routeKey}/skill.json`)));
    const entry = snapshotBytes(snapshot, `dist/skills/${prepared.options.routeKey}/${skill.entryFile}`);
    if (entry.length === 0) throw new Error("Skill entry file 为空");
  }
  const sourcePath = `/local-sources/books/${encodeURIComponent(prepared.options.collectionBookKeys[0]!)}/index.json`;
  if (!(await fetch(`${origin}/local-sources/index.json`)).ok || !(await fetch(`${origin}${sourcePath}`)).ok) throw new Error("source URL 未 ready");
  for (const assetPath of prepared.assetPaths.filter((path) => /\.(js|css)$/i.test(path))) {
    if (!/^assets\/[^/]+-[A-Za-z0-9_-]{6,}\.(?:js|css)$/i.test(assetPath)) throw new Error(`资源不是 hashed JS/CSS：${assetPath}`);
    const response = await fetch(`${origin}/${assetPath}`);
    if (!response.ok) throw new Error(`hashed JS/CSS 未返回 200：${assetPath}`);
    const servedBytes = Buffer.from(await response.arrayBuffer());
    if (!servedBytes.equals(snapshotBytes(snapshot, `dist/${assetPath}`))) throw new Error(`HTTP 资源 bytes 不匹配：${assetPath}`);
  }
  return manifest;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  let snapshotPath: string | undefined;
  let served: Awaited<ReturnType<typeof serveActiveSnapshot>> | undefined;
  try {
    const { result, prepared } = await withWorkspaceReadLock(args.workspaceRoot, async () => {
      const prepared = await buildClosureOptions(args);
      const result = await createSnapshotClosure(prepared.options);
      return { result, prepared };
    });
    snapshotPath = result.snapshotPath;
    served = await serveActiveSnapshot(snapshotPath);
    const manifest = await assertReady(served.origin, snapshotPath, args, prepared);
    const ready = {
      status: "ready" as const,
      runId: args.runId,
      routeKey: prepared.options.routeKey,
      buildId: prepared.options.buildId,
      origin: served.origin,
      url: new URL(prepared.actionPath, served.origin).toString(),
      snapshotPath,
      snapshotId: manifest.sessionId,
    };
    console.log(JSON.stringify(ready));
    let closing: Promise<void> | undefined;
    const close = (): Promise<void> => closing ?? (closing = (async () => {
      await new Promise<void>((resolveClose) => served?.server.close(() => resolveClose()));
      if (snapshotPath) await removeOwnedSnapshot(snapshotPath, args.workspaceRoot);
    })());
    process.once("SIGINT", () => void close());
    process.once("SIGTERM", () => void close());
  } catch (error) {
    if (served) await new Promise<void>((resolveClose) => served?.server.close(() => resolveClose()));
    if (snapshotPath) {
      try {
        await removeOwnedSnapshot(snapshotPath, args.workspaceRoot);
      } catch (cleanupError) {
        throw new SnapshotClosureError("ready failure 后 snapshot cleanup failed", {
          cause: cleanupError,
          code: "snapshot_cleanup_failed",
          phase: "cleanup",
          details: { snapshotPath },
        });
      }
    }
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
