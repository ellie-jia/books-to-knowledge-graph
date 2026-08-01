import { assertSafeRelativePath } from "./skill/manifest.js";
import { DIST_DATA_DIR, DIST_DIR, LOCAL_SOURCES_DIR } from "./paths.js";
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

/**
 * D3 发布候选的分区边界比 assertPartitions 更严格：候选根不是 MANAGED_ROOTS 那三个固定目录，
 * 而是 dist/、local-sources/ 和多个逻辑 Skill/identity/source-manifest 目标并存。这里只负责
 * "候选内容是否安全可携带"，事务落盘边界（journal、目标 allowlist）由 Task 11 单独校验。
 */
const FORBIDDEN_DIST_FILENAME_PATTERNS = [
  /(?:^|\/)full-text\.md$/,
  /(?:^|\/)paragraphs\.jsonl$/,
  /\.epub$/i,
  /search-index/i,
];

/** 比 FORBIDDEN_DIST_SUBSTRINGS 多一个 .work/；curation/ 继续保留，两处判断刻意保持独立。 */
const FORBIDDEN_PORTABLE_SUBSTRINGS = ["compiled/", "curation/", "data/books/", ".work/", "local-sources/"];
const ABSOLUTE_LOCAL_PATH_PATTERN = /(?:^|[\s("'`])(\/(?:Users|home|etc|var|tmp)\/|[A-Za-z]:\\)/;

function assertNoLocalPathField(path: string, value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) assertNoLocalPathField(path, item);
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (key === "localPath") {
        throw new Error(`${path} 包含禁止的本机路径字段 localPath`);
      }
      assertNoLocalPathField(path, nested);
    }
  }
}

/**
 * git-preflight.ts 把 `compiled/` 与 `local-sources/` 划进同一个 LOCAL_ONLY_DIRECTORIES 层级
 * （两者都不进版本控制、都不随 Skill 分发）；SourceManifest（compiled/collections/[id]/
 * source-manifest.json）依产品定义必须记录 sourceInputs/files[].relativePath 这些本机相对
 * 路径本身，因此与 local-sources/ 一样，是内容检查的豁免分区，而不是"portable"内容的一部分。
 */
const LOCAL_ONLY_CONTENT_PREFIXES = [LOCAL_SOURCES_DIR, "compiled"] as const;

function isLocalOnlyContentPath(path: string): boolean {
  return LOCAL_ONLY_CONTENT_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/**
 * 发布候选（Task 12 的 build-candidate）写盘前的最后一道校验：
 * - 每个 OutputFile.path 必须是安全相对路径（拒绝绝对路径、空路径、`.`/`..` segment、NUL、反斜杠）；
 * - dist/ 不含全文产物（原始 EPUB、完整段落 shard、全文搜索索引）；
 * - local-sources/、compiled/ 之外的所有文本（"portable" 内容：dist、Skill 出口、identity）
 *   不含本机绝对路径或指向 compiled/curation/.work/local-sources 的路径引用；
 * - portable JSON 不含 localPath 字段（Skill references 一律通过 Resolver 命令定位，不携带路径）；
 * - local-sources 逐书 localSourceFingerprint 与 dist book runtime 完全相等。
 */
export function assertPortableTree(files: readonly OutputFile[]): void {
  for (const file of files) assertSafeRelativePath(file.path, "产物路径");

  for (const file of files) {
    if (file.path !== DIST_DIR && !file.path.startsWith(`${DIST_DIR}/`)) continue;
    if (FORBIDDEN_DIST_FILENAME_PATTERNS.some((pattern) => pattern.test(file.path))) {
      throw new Error(`dist/ 不得包含全文产物：${file.path}`);
    }
  }

  const byPath = new Map(files.map((file) => [file.path, file.contents] as const));

  for (const file of files) {
    if (isLocalOnlyContentPath(file.path)) continue;

    for (const forbidden of FORBIDDEN_PORTABLE_SUBSTRINGS) {
      if (file.contents.includes(forbidden)) {
        throw new Error(`${file.path} 中出现了不应出现的路径引用：${forbidden}`);
      }
    }
    if (ABSOLUTE_LOCAL_PATH_PATTERN.test(file.contents)) {
      throw new Error(`${file.path} 中出现了本机绝对路径`);
    }
    if (file.path.endsWith(".json")) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(file.contents);
      } catch {
        continue; // 非 JSON 的 .json 扩展名不应发生；上面的子串检查已覆盖纯文本风险
      }
      assertNoLocalPathField(file.path, parsed);
    }
  }

  for (const file of files) {
    const match = /^local-sources\/books\/([^/]+)\/index\.json$/.exec(file.path);
    if (!match) continue;
    const bookKey = match[1]!;
    const localIndex = JSON.parse(file.contents) as { readonly localSourceFingerprint?: unknown };
    const distBookContents = byPath.get(`${DIST_DATA_DIR}/books/${bookKey}.json`);
    if (distBookContents === undefined) continue; // 本次候选未包含该 Collection 的书页 runtime
    const distBook = JSON.parse(distBookContents) as { readonly localSourceFingerprint?: unknown };
    if (
      localIndex.localSourceFingerprint === undefined ||
      localIndex.localSourceFingerprint !== distBook.localSourceFingerprint
    ) {
      throw new Error(`local-sources 与 dist book runtime 的 localSourceFingerprint 不一致：${bookKey}`);
    }
  }
}
