import { execFile } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// packages/compiler/src/curation/ → 仓库根目录，向上 4 层。用 import.meta.url 而不是
// process.cwd() 计算，`--directory` 才能不依赖调用方从哪个目录发起：无论是
// workflow 或 compiler CLI 从不同 cwd 调用时
// （cwd 会被 npm 切到 packages/compiler/），"parser" 目录都要解析到同一个地方。
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const PARSER_DIR = resolve(REPO_ROOT, "parser");

/**
 * 调用 Python 侧确定性命令获取当前 Resolver fingerprint。以参数数组方式调用，不经过
 * shell，避免任何形式的命令注入；`loadCuration`/`loadBookForCuration` 本身从不自行
 * 拉起子进程，全部由 CLI 层显式获取后传入。
 *
 * 独立成无副作用模块，供 build/update workflow 与 legacy seed importer 复用。
 *
 * `_workspaceRoot` 特意不用于定位 parser/：它是 `--workspace` 指向的 curation/compiled
 * 根目录，与"这份源码自己装在哪里"是两个独立概念——保留这个参数只是为了匹配
 * `(workspaceRoot: string) => Promise<string>` 这个跨命令共用的注入点签名。
 */
export async function getCurrentAnchorResolverFingerprint(_workspaceRoot: string): Promise<string> {
  const { stdout } = await execFileAsync("uv", [
    "run",
    "--directory",
    PARSER_DIR,
    "books-to-knowledge-graph",
    "resolver-fingerprint",
  ]);
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error(`resolver-fingerprint 输出不是合法 JSON：${stdout}`);
  }
  const fingerprint =
    typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)["anchorResolverFingerprint"]
      : undefined;
  if (typeof fingerprint !== "string" || !/^resolver_[0-9a-f]{12}$/.test(fingerprint)) {
    throw new Error(`resolver-fingerprint 输出的 anchorResolverFingerprint 格式无效：${stdout}`);
  }
  return fingerprint;
}
