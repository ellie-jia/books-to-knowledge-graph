import { stat } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublishedDistServer } from "../src/build/published-dist-server.js";

const DEFAULT_PORT = 4173;

function resolvePort(): number {
  const raw = process.env.PORT;
  if (raw === undefined) return DEFAULT_PORT;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid PORT env var: "${raw}"`);
  }
  return parsed;
}

async function assertIsDirectory(root: string, label: string): Promise<void> {
  const stats = await stat(root).catch(() => null);
  if (!stats?.isDirectory()) {
    throw new Error(
      `${label} 不存在或不是目录：${root}\n请先运行 "npm run build" 和 "npm run compile -- publish --route <routeKey>"。`,
    );
  }
}

/**
 * 只用于验收的生产型静态服务器入口（规格 Task14）：仓库根 `dist/` 与 `local-sources/`——
 * 不是 `packages/web/dist/`，后者只是 Vite 自己的构建产物，真正发布出去的是 D3
 * publication transaction 写入仓库根的那一份。playwright.published.config.ts 用这个脚本
 * 起服务器，针对它跑 published-shell.spec.ts。
 *
 * `sirv` 在构造时就同步扫描目录树，目录不存在会抛出裸 ENOENT——发布之前启动这个脚本是
 * 完全预期会发生的操作顺序错误（Task 14 早于 Task 15），必须在这里给出可操作的报错，而不是
 * 让调用方看一段 sirv 内部的 stack trace。
 */
async function main(): Promise<void> {
  const projectRoot = fileURLToPath(new URL("../../../", import.meta.url));
  const workspaceOverride = process.env.BKG_PUBLISHED_WORKSPACE;
  if (workspaceOverride !== undefined && !isAbsolute(workspaceOverride)) {
    throw new Error(`BKG_PUBLISHED_WORKSPACE 必须是绝对路径：${workspaceOverride}`);
  }
  const publishedWorkspace = workspaceOverride === undefined ? projectRoot : resolve(workspaceOverride);
  const distRoot = join(publishedWorkspace, "dist");
  const localSourcesRoot = join(publishedWorkspace, "local-sources");
  const port = resolvePort();

  await assertIsDirectory(distRoot, "distRoot");
  await assertIsDirectory(localSourcesRoot, "localSourcesRoot");

  const server = createPublishedDistServer({ distRoot, localSourcesRoot });
  server.listen(port, "127.0.0.1", () => {
    console.log(`Published dist server listening on http://127.0.0.1:${port}`);
    console.log(`  workspace:        ${publishedWorkspace}`);
    console.log(`  distRoot:         ${distRoot}`);
    console.log(`  localSourcesRoot: ${localSourcesRoot}`);
  });
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
