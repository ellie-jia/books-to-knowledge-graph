import { lstat, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

export type OutputFile = { readonly path: string; readonly contents: string };

/**
 * Validates that `stagingRoot` is exactly `<workspaceRoot>/.work/staging/<semantic-name>`:
 * rejects an absolute-looking staging root not under `workspaceRoot`, a `.`/`..` component, a
 * name of `dist` (reserved for the real publish target, never a staging label), and an existing
 * symlink anywhere in the ancestor chain. `writeAll()` itself stays root-agnostic (fixture and
 * test callers pass arbitrary temp directories); this guard is for the real `compile staging`
 * CLI path specifically to call before resolving its `--staging` flag, so a hostile or malformed
 * flag value can never be handed to `writeAll()`'s destructive `rm(published, { recursive: true
 * })` step (see the MANAGED_ROOTS note below) against an unintended directory.
 */
export async function assertValidStagingRoot(workspaceRoot: string, stagingRoot: string): Promise<void> {
  const root = resolve(workspaceRoot);
  const candidate = resolve(stagingRoot);
  if (candidate !== root && !candidate.startsWith(root + sep)) {
    throw new Error(`staging 根目录必须在工作区之内：${candidate}`);
  }
  const relative = candidate === root ? "" : candidate.slice(root.length + 1);
  const segments = relative.split(sep).filter((segment) => segment.length > 0);
  if (segments.length !== 3 || segments[0] !== ".work" || segments[1] !== "staging") {
    throw new Error(`staging 根目录必须是 <workspaceRoot>/.work/staging/<name>：${candidate}`);
  }
  const name = segments[2]!;
  if (name === "." || name === ".." || name === "dist") {
    throw new Error(`staging 名称不合法：${name}`);
  }

  let current = root;
  for (const segment of segments) {
    current = join(current, segment);
    const info = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (info?.isSymbolicLink()) {
      throw new Error(`staging 根目录的祖先不得是 symbolic link：${current}`);
    }
  }
}

/**
 * 顶层产物目录。整棵树替换，避免上次构建的文件残留成为幽灵产物。
 *
 * 绝对不要把 "curation" 加进来：writeAll 对每个 managed root 先 `rm(published,
 * { recursive: true, force: true })` 再 rename 整棵树——加进去就会删掉真实的
 * curation/（两本书的 Book Map、anchor lock、collection.yaml、connections.yaml
 * 全在里面，都是版本控制中的策展真源），只留下 identity-next 那两个 .next 文件。
 * identity-next/ 是自己的根，整树替换正是想要的语义，且下面没有任何不可重建的东西。
 */
export const MANAGED_ROOTS = ["dist", "identity-next", "local-sources"] as const;

/**
 * 把 file.path 解析到 staging 内的绝对路径，并校验结果确实还在 staging 之下。
 * `file.path` 目前只由 Compiler 自身按 bookKey/chapterKey 等语义 key 拼出，
 * 但这些 key 的 Schema 只保证非空——不能假设它们永远不含 `..` 或是绝对路径。
 * 一旦真实 Parser/Agent 数据把畸形 key 带进来，join() 不做校验会把文件写到
 * staging 甚至 outRoot 之外，见 §7.1 版权边界对本地专属目录的隔离要求。
 */
function resolveWithinStaging(staging: string, filePath: string): string {
  const stagingRoot = resolve(staging);
  const target = resolve(staging, filePath);
  if (target !== stagingRoot && !target.startsWith(stagingRoot + sep)) {
    throw new Error(
      `产物路径越界（escape）：${filePath} 解析后落在 staging 目录之外（${target}）`,
    );
  }
  return target;
}

/**
 * 写入 staging 目录后整棵替换，而不是就地覆盖：
 * - 就地覆盖只会写新文件，删掉的产物会残留，导致"确定性"实际不成立；
 * - staging 保证构建数据全部准备完成后才开始替换托管目录。
 * P0-A 只保证无陈旧文件和正常完成时的整树替换，不宣称两个顶层目录具备跨进程崩溃原子性；
 * 带备份、回滚和发布指针切换的最终原子发布由 P0-D3 实现。
 */
export async function writeAll(outRoot: string, files: readonly OutputFile[]): Promise<void> {
  const staging = join(outRoot, ".bkg-staging");
  await rm(staging, { recursive: true, force: true });

  // 先校验全部路径再写盘：任何一个越界都必须让整次构建失败，
  // 不能出现"前面几个文件已经落地，只有第一个越界的文件被拒绝"这种半成品状态。
  const targets = files.map((file) => ({
    target: resolveWithinStaging(staging, file.path),
    contents: file.contents,
  }));

  for (const { target, contents } of targets) {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, contents, "utf8");
  }

  for (const root of MANAGED_ROOTS) {
    const staged = join(staging, root);
    const published = join(outRoot, root);
    await rm(published, { recursive: true, force: true });
    await mkdir(dirname(published), { recursive: true });
    await rename(staged, published).catch(async (error: NodeJS.ErrnoException) => {
      // staging 中没有该 root（本次构建未产出）时跳过，其余错误上抛
      if (error.code !== "ENOENT") throw error;
    });
  }

  await rm(staging, { recursive: true, force: true });
}
