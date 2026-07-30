import { DIST_DIR } from "./paths.js";
import { MANAGED_ROOTS, type OutputFile } from "./write-outputs.js";

/**
 * dist/ 是唯一可发布目录（规格 §8.7、§10.1）：本机路径、compiled/curation 的存在、
 * local-sources 的存在，都不得从 dist/ 内部可读。`local-sources/` 单独列出是因为
 * `dist/skills/...` 这类合法自指路径经常出现在 dist 文件内容里，必须精确匹配到
 * "别的分区"的路径前缀，而不是笼统禁止 "dist" 这个词本身。
 */
const FORBIDDEN_DIST_SUBSTRINGS = ["compiled/", "curation/", "data/books/", "local-sources/"];

/**
 * 写盘前的最后一道分区边界检查：
 * - 每个产物路径都必须落在某个受管理分区（MANAGED_ROOTS）之内，否则 writeAll 只会把它
 *   写进 `.bkg-staging`、随后连同整个 staging 目录一起被删掉——不是报错，是静默丢弃；
 * - dist/ 的内容不得包含指向其它分区的路径引用，那类引用要么泄露本机文件结构，
 *   要么在 Skill 被复制到别处后立刻失效。
 */
export function assertPartitions(files: readonly OutputFile[]): void {
  for (const file of files) {
    const root = file.path.split("/")[0];
    if (!root || !(MANAGED_ROOTS as readonly string[]).includes(root)) {
      throw new Error(
        `产物路径不属于任何受管理分区（${MANAGED_ROOTS.join(" / ")}）：${file.path}`,
      );
    }
  }

  const distText = files
    .filter((file) => file.path === DIST_DIR || file.path.startsWith(`${DIST_DIR}/`))
    .map((file) => file.contents)
    .join("\n");
  for (const forbidden of FORBIDDEN_DIST_SUBSTRINGS) {
    if (distText.includes(forbidden)) {
      throw new Error(`dist/ 中出现了不应出现的路径引用：${forbidden}`);
    }
  }
}
