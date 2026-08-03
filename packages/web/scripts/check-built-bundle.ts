import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkForbiddenMarkers,
  checkHeavyRenderersOutsideInitialChunk,
  type BundleChunk,
} from "../src/build/bundle-policy.js";

type ManifestChunk = {
  readonly file: string;
  readonly isEntry?: boolean;
  readonly imports?: readonly string[];
};

type Manifest = Readonly<Record<string, ManifestChunk>>;

// 规格 §6.4：浏览器 bundle 不得包含 ELK（只属于 Compiler 的编译期布局引擎）。
const FORBIDDEN_MARKERS = ["elkjs", "elk.bundled"];

// 真实 marker，不是包名字面量——@xyflow/react 的包名在压缩产物里不会原样保留，但它渲染
// 到 DOM 上的 CSS 类前缀（react-flow__pane、react-flow__node...）在运行时必须保持字面量，
// 压缩器不可能把它改写掉。react-markdown 的 marker 来自它自带、同样必须原样保留的
// changelog 提示链接。两者都已经用 `npm run build` 的真实产物核实过，不是猜测。
const HEAVY_RENDERER_MARKERS = ["react-flow__", "react-markdown"];

/** Vite manifest 的 `imports`（静态导入）传递闭包——首屏真正会同步加载的 chunk 集合。`dynamicImports`（`import()`）不算，那些按路由才取。 */
function initialManifestKeys(manifest: Manifest): ReadonlySet<string> {
  const initial = new Set<string>();
  function visit(key: string): void {
    if (initial.has(key)) return;
    initial.add(key);
    for (const importKey of manifest[key]?.imports ?? []) visit(importKey);
  }
  for (const [key, entry] of Object.entries(manifest)) {
    if (entry.isEntry) visit(key);
  }
  return initial;
}

async function loadChunks(distRoot: string, manifest: Manifest): Promise<readonly BundleChunk[]> {
  const initialKeys = initialManifestKeys(manifest);
  const seenFiles = new Set<string>();
  const chunks: BundleChunk[] = [];
  for (const [key, entry] of Object.entries(manifest)) {
    if (!entry.file.endsWith(".js") || seenFiles.has(entry.file)) continue;
    seenFiles.add(entry.file);
    const content = await readFile(join(distRoot, entry.file), "utf8");
    chunks.push({ fileName: entry.file, content, isInitial: initialKeys.has(key) });
  }
  return chunks;
}

/**
 * `npm run build` 之后跑（规格 Task14）：读真实 Vite manifest 和 chunk 内容，套用
 * bundle-policy.ts 的两条纯规则。找不到 manifest 说明还没 build，直接报错退出，不静默跳过。
 */
async function main(): Promise<void> {
  const distRoot = fileURLToPath(new URL("../dist/", import.meta.url));
  const manifestPath = join(distRoot, ".vite", "manifest.json");

  let manifestRaw: string;
  try {
    manifestRaw = await readFile(manifestPath, "utf8");
  } catch {
    console.error(`找不到 ${manifestPath}——请先运行 "npm run build --workspace @bkg/web"。`);
    process.exitCode = 1;
    return;
  }

  const manifest = JSON.parse(manifestRaw) as Manifest;
  const chunks = await loadChunks(distRoot, manifest);

  const violations = [
    ...checkForbiddenMarkers(chunks, FORBIDDEN_MARKERS),
    ...checkHeavyRenderersOutsideInitialChunk(chunks, HEAVY_RENDERER_MARKERS),
  ];

  if (violations.length > 0) {
    console.error(`Bundle policy 校验失败，共 ${violations.length} 条：`);
    for (const violation of violations) console.error(`  [${violation.rule}] ${violation.detail}`);
    process.exitCode = 1;
    return;
  }

  console.log(`Bundle policy 校验通过——检查了 ${chunks.length} 个 chunk。`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
