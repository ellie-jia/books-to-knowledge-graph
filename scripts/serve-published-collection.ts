import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { openCollectionPath, openCollectionViewSchema, type OpenCollectionView } from "@bkg/schema";
import { buildOpenCollectionAction } from "../packages/compiler/src/actions/open-collection.js";
import { hashCanonical } from "../packages/compiler/src/fingerprint.js";
import { loadVerifiedSnapshot, type SnapshotClosureOptions } from "../packages/compiler/src/publication/snapshot-closure.js";
import { createVerifiedPublishedSnapshot, servePublishedSnapshot } from "../packages/compiler/src/publication/serve-snapshot.js";
import { captureWebAssetInventory } from "../packages/compiler/src/publication/web-assets.js";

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
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`发布闭包目录不安全：${relativeRoot}`);
  const output: string[] = [];
  for (const entry of await readdir(absoluteRoot, { withFileTypes: true })) {
    const relativePath = relative(relativeRoot, join(relativeRoot, entry.name)).replaceAll("\\", "/");
    if (entry.isSymbolicLink()) throw new Error(`发布闭包包含 symlink：${relativePath}`);
    if (entry.isDirectory()) output.push(...await collectFiles(root, relativePath));
    else if (entry.isFile()) output.push(relativePath);
    else throw new Error(`发布闭包包含非常规文件：${relativePath}`);
  }
  return output.sort();
}

function bytesHash(bytes: Uint8Array): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

async function buildClosureOptions(args: LauncherArgs): Promise<SnapshotClosureOptions> {
  const root = args.workspaceRoot;
  const action = await buildOpenCollectionAction({ workspaceRoot: root, runId: args.runId, view: args.view });
  const report = JSON.parse(await readFile(join(root, "build-report.json"), "utf8")) as { readonly outputManifestHash?: unknown };
  if (typeof report.outputManifestHash !== "string") throw new Error("build-report 缺少 outputManifestHash");
  const assetInventory = await captureWebAssetInventory(join(root, "dist"));
  const collectionRoot = `data/collections/${action.routeKey}`;
  const collectionBytes = JSON.parse(await readFile(join(root, "dist", `${collectionRoot}/collection.json`), "utf8")) as { readonly bookKeys?: unknown };
  const bookKeys = Array.isArray(collectionBytes.bookKeys) && collectionBytes.bookKeys.every((key) => typeof key === "string") ? [...collectionBytes.bookKeys] : [];
  if (bookKeys.length === 0) throw new Error("published Collection 缺少 bookKeys");
  const distFiles = ["index.html", "data/index.json", ...assetInventory.assets.map((asset) => asset.path), ...await collectFiles(join(root, "dist"), collectionRoot)];
  for (const bookKey of bookKeys) {
    const bookRoot = `data/books/${bookKey}`;
    distFiles.push(...await collectFiles(join(root, "dist"), bookRoot));
  }
  const skillRoot = `skills/${action.routeKey}`;
  distFiles.push(...await collectFiles(join(root, "dist"), skillRoot));
  const localSourceFiles = ["index.json"];
  for (const bookKey of bookKeys) localSourceFiles.push(...await collectFiles(join(root, "local-sources"), `books/${bookKey}`));
  return {
    workspaceRoot: root,
    sessionId: undefined,
    runId: args.runId,
    routeKey: action.routeKey,
    publicationFingerprint: action.publicationFingerprint,
    actionHash: hashCanonical(action),
    outputManifestHash: report.outputManifestHash,
    collectionBookKeys: bookKeys,
    distFiles: [...new Set(distFiles)].sort(),
    localSourceFiles: [...new Set(localSourceFiles)].sort(),
  };
}

async function assertReady(origin: string, snapshotPath: string, args: LauncherArgs, options: SnapshotClosureOptions): Promise<void> {
  const snapshot = await loadVerifiedSnapshot(snapshotPath);
  if (snapshot.manifest.runId !== args.runId || snapshot.manifest.routeKey !== options.routeKey || snapshot.manifest.actionHash !== options.actionHash || snapshot.manifest.outputManifestHash !== options.outputManifestHash) throw new Error("snapshot manifest 未绑定当前 run/view/hash");
  if (!snapshot.files.has("dist/index.html") || !snapshot.files.has("dist/data/index.json") || !snapshot.files.has("local-sources/index.json")) throw new Error("snapshot 缺少 shell/index/source");
  for (const entry of snapshot.manifest.files) {
    const bytes = snapshot.files.get(`${entry.root}/${entry.path}`);
    if (!bytes || bytesHash(bytes) !== entry.sha256 || !/^sha256:[0-9a-f]{64}$/.test(entry.sourceSha256)) throw new Error(`snapshot hash 校验失败：${entry.root}/${entry.path}`);
  }
  const actionPath = openCollectionPath(options.routeKey, args.view);
  for (const path of ["/", "/data/index.json", "/local-sources/index.json", actionPath]) {
    const response = await fetch(`${origin}${path}`);
    if (!response.ok) throw new Error(`snapshot HTTP readiness 失败：${path} (${response.status})`);
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const options = await buildClosureOptions(args);
  const result = await createVerifiedPublishedSnapshot(options);
  const served = await servePublishedSnapshot(result.snapshotPath);
  try {
    await assertReady(served.origin, result.snapshotPath, args, options);
  } catch (error) {
    await new Promise<void>((resolveClose) => served.server.close(() => resolveClose()));
    throw error;
  }
  console.log(JSON.stringify({ status: "ready", origin: served.origin, runId: args.runId, view: args.view, snapshotPath: result.snapshotPath, manifest: served.manifest }));
  const close = async () => {
    await new Promise<void>((resolveClose) => served.server.close(() => resolveClose()));
  };
  process.once("SIGINT", () => void close());
  process.once("SIGTERM", () => void close());
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
