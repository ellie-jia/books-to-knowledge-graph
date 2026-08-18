import { lstat, readdir, readFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { parse, type DefaultTreeAdapterTypes, type ParserError } from "parse5";
import { hashCanonical } from "../fingerprint.js";

export class WebAssetInventoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebAssetInventoryError";
  }
}

export type WebAsset = {
  readonly path: string;
  readonly contents: string;
  readonly sha256: string;
};

export type WebAssetInventory = {
  readonly assets: readonly WebAsset[];
  readonly inventoryHash: string;
};

const ALLOWED_EXTENSIONS = new Set([".html", ".js", ".css"]);
/** These prefixes are reserved for the Compiler's own dist/ partitions (Decision 4). */
const RESERVED_PATH_PREFIXES = ["data/", "skills/"];

type ManifestChunk = { readonly file?: unknown; readonly css?: unknown; readonly isEntry?: unknown };

type HtmlEntryReferences = {
  readonly js: readonly string[];
  readonly css: readonly string[];
};

type ManifestEntryAssetPaths = {
  readonly js: readonly string[];
  readonly css: readonly string[];
};

type HtmlElement = DefaultTreeAdapterTypes.Element;
type HtmlNode = DefaultTreeAdapterTypes.Node;

const RESOURCE_ATTRIBUTE_NAMES = new Set([
  "src",
  "href",
  "data",
  "srcset",
  "poster",
  "background",
  "action",
  "formaction",
  "ping",
  "cite",
  "manifest",
  "xlink:href",
]);
const ACTIVE_HTML_TAGS = new Set(["iframe", "frame", "object", "embed", "applet", "style"]);
const SAFE_STATIC_HTML_TAGS = new Set(["html", "head", "meta", "title", "body", "div"]);
const SAFE_STATIC_ATTRIBUTES: Readonly<Record<string, ReadonlySet<string>>> = {
  html: new Set(["lang"]),
  meta: new Set(["charset", "name", "content"]),
  div: new Set(["id"]),
};

async function assertRegularNonSymlink(root: string, relativePath: string): Promise<void> {
  let rootInfo;
  try {
    rootInfo = await lstat(root);
  } catch {
    throw new WebAssetInventoryError(`Web build 缺少必需文件：${relativePath}`);
  }
  if (rootInfo.isSymbolicLink()) {
    throw new WebAssetInventoryError("Web build 产物不得是 symbolic link：.");
  }
  if (!rootInfo.isDirectory()) {
    throw new WebAssetInventoryError("Web build 根路径不是目录：.");
  }

  const segments = relativePath.split("/");
  let currentPath = root;
  for (const [index, segment] of segments.entries()) {
    currentPath = join(currentPath, segment);
    let info;
    try {
      info = await lstat(currentPath);
    } catch {
      throw new WebAssetInventoryError(`Web build 缺少必需文件：${relativePath}`);
    }
    const inspectedPath = segments.slice(0, index + 1).join("/");
    if (info.isSymbolicLink()) {
      throw new WebAssetInventoryError(`Web build 产物不得是 symbolic link：${inspectedPath}`);
    }
    if (index < segments.length - 1 && !info.isDirectory()) {
      throw new WebAssetInventoryError(`Web build 产物祖先不是目录：${inspectedPath}`);
    }
    if (index === segments.length - 1 && !info.isFile()) {
      throw new WebAssetInventoryError(`Web build 产物不是常规文件：${relativePath}`);
    }
  }
}

async function readUtf8File(root: string, relativePath: string): Promise<string> {
  await assertRegularNonSymlink(root, relativePath);
  const bytes = await readFile(join(root, ...relativePath.split("/")));
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) {
    throw new WebAssetInventoryError(`不是合法 UTF-8：${relativePath}`);
  }
  return text;
}

function assertPortableAssetPath(relativePath: string): void {
  const segments = relativePath.split("/");
  if (relativePath.includes("\\") || relativePath.startsWith("/") || segments.includes("..") || segments.includes(".")) {
    throw new WebAssetInventoryError(`manifest 引用了非法相对路径：${relativePath}`);
  }
  for (const prefix of RESERVED_PATH_PREFIXES) {
    if (relativePath === prefix.slice(0, -1) || relativePath.startsWith(prefix)) {
      throw new WebAssetInventoryError(`Web build 产物路径与发布分区冲突（${prefix}）：${relativePath}`);
    }
  }
  if (!ALLOWED_EXTENSIONS.has(extname(relativePath))) {
    throw new WebAssetInventoryError(`manifest 引用了不支持的资源扩展名：${relativePath}`);
  }
}

function parseManifest(text: string): Record<string, ManifestChunk> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new WebAssetInventoryError("不是合法 JSON：.vite/manifest.json");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new WebAssetInventoryError(".vite/manifest.json 不是一个对象");
  }
  return parsed as Record<string, ManifestChunk>;
}

/** 收集 manifest 里每个 chunk 引用的 JS/CSS 输出路径，不追随 imports 图——每个真实产物 chunk 本身都是 manifest 的顶层 key。 */
function collectManifestAssetPaths(manifest: Record<string, ManifestChunk>): string[] {
  const paths = new Set<string>();
  for (const chunk of Object.values(manifest)) {
    if (typeof chunk.file === "string") paths.add(chunk.file);
    if (Array.isArray(chunk.css)) {
      for (const cssPath of chunk.css) {
        if (typeof cssPath === "string") paths.add(cssPath);
      }
    }
  }
  return [...paths];
}

function collectManifestEntryAssetPaths(manifest: Record<string, ManifestChunk>): ManifestEntryAssetPaths {
  let entry: ManifestChunk | undefined;
  for (const chunk of Object.values(manifest)) {
    if (chunk.isEntry !== true) continue;
    if (entry) throw new WebAssetInventoryError("manifest 必须恰好一个 entry JavaScript");
    entry = chunk;
  }
  if (!entry || typeof entry.file !== "string" || extname(entry.file) !== ".js") {
    throw new WebAssetInventoryError("manifest 必须恰好一个 entry JavaScript");
  }
  if (entry.css === undefined) return { js: [entry.file], css: [] };
  if (!Array.isArray(entry.css) || entry.css.some((path) => typeof path !== "string" || extname(path) !== ".css")) {
    throw new WebAssetInventoryError("manifest entry 的 css 必须是 CSS 路径数组");
  }
  return { js: [entry.file], css: [...entry.css] };
}

function collectHtmlElements(node: HtmlNode, elements: HtmlElement[] = []): HtmlElement[] {
  if ("tagName" in node) elements.push(node);
  if ("childNodes" in node) {
    for (const child of node.childNodes) collectHtmlElements(child, elements);
  }
  if ("content" in node) collectHtmlElements(node.content, elements);
  return elements;
}

function attributesOf(element: HtmlElement): ReadonlyMap<string, string> {
  return new Map(element.attrs.map((attribute) => [attribute.name.toLowerCase(), attribute.value]));
}

function assertExactAttributes(element: HtmlElement, expected: ReadonlyMap<string, string | undefined>): void {
  const actual = attributesOf(element);
  if (actual.size !== expected.size) throw new WebAssetInventoryError(`index.html 的 ${element.tagName} 标签属性不符合 Vite 合同`);
  for (const [name, value] of expected) {
    if (!actual.has(name) || actual.get(name) !== value) {
      throw new WebAssetInventoryError(`index.html 的 ${element.tagName} 标签属性不符合 Vite 合同`);
    }
  }
}

/** 按浏览器相同的 HTML5 规则构造 DOM，再只接受单页 Vite shell 所需的节点和属性。 */
function extractViteHtmlEntryReferences(indexHtml: string): HtmlEntryReferences {
  const errors: ParserError[] = [];
  const document = parse(indexHtml, { onParseError: (error) => errors.push(error) });
  if (errors.length > 0) throw new WebAssetInventoryError("index.html 不是可接受的 HTML5 文档");

  const js: string[] = [];
  const css: string[] = [];
  for (const element of collectHtmlElements(document)) {
    const name = element.tagName.toLowerCase();
    const attributes = attributesOf(element);
    if (name === "script") {
      const src = attributes.get("src");
      if (typeof src !== "string") throw new WebAssetInventoryError("index.html 的 script 必须声明 src");
      assertExactAttributes(element, new Map([["type", "module"], ["crossorigin", ""], ["src", src]]));
      js.push(src);
      continue;
    }
    if (name === "link") {
      if (attributes.get("rel") !== "stylesheet") {
        throw new WebAssetInventoryError(`index.html 禁止非 stylesheet link：${attributes.get("rel") ?? "missing rel"}`);
      }
      const href = attributes.get("href");
      if (typeof href !== "string") throw new WebAssetInventoryError("index.html 的 stylesheet 必须声明 href");
      const expected = new Map<string, string | undefined>([["rel", "stylesheet"], ["href", href]]);
      if (attributes.has("crossorigin")) expected.set("crossorigin", "");
      assertExactAttributes(element, expected);
      css.push(href);
      continue;
    }
    if (ACTIVE_HTML_TAGS.has(name) || !SAFE_STATIC_HTML_TAGS.has(name)) {
      throw new WebAssetInventoryError(`index.html 不允许当前 Vite 合同外的标签：${name}`);
    }
    if (attributes.has("http-equiv")) throw new WebAssetInventoryError("index.html 禁止 meta http-equiv");
    for (const attribute of attributes.keys()) {
      if (attribute.startsWith("on")) throw new WebAssetInventoryError(`index.html 禁止内联事件处理器：${name}`);
      if (RESOURCE_ATTRIBUTE_NAMES.has(attribute)) {
        throw new WebAssetInventoryError(`index.html 禁止未声明的资源属性 ${attribute}：${name}`);
      }
      if (!SAFE_STATIC_ATTRIBUTES[name]?.has(attribute)) {
        throw new WebAssetInventoryError(`index.html 的 ${name} 标签属性不符合 Vite 合同：${attribute}`);
      }
    }
  }
  return { js, css };
}

function htmlReferenceToAssetPath(reference: string, kind: "JS" | "CSS"): string {
  if (!reference.startsWith("/assets/")) {
    throw new WebAssetInventoryError(`index.html 的 ${kind} 资源必须是根相对 /assets/... 路径：${reference}`);
  }
  const path = reference.slice(1);
  assertPortableAssetPath(path);
  if (extname(path) !== (kind === "JS" ? ".js" : ".css")) {
    throw new WebAssetInventoryError(`index.html 的 ${kind} 资源扩展名不符合 Vite 输出合同：${reference}`);
  }
  return path;
}

function assertNoDuplicateReferences(paths: readonly string[], kind: "JS" | "CSS"): void {
  if (new Set(paths).size !== paths.length) {
    throw new WebAssetInventoryError(`index.html 重复引用了 entry ${kind} 资源`);
  }
}

function assertEntryReferencesMatchManifest(
  htmlReferences: HtmlEntryReferences,
  entryAssets: ManifestEntryAssetPaths,
  manifestAssetPaths: readonly string[],
): HtmlEntryReferences {
  const allManifestAssets = new Set(manifestAssetPaths);
  const validateKind = (references: readonly string[], expected: readonly string[], kind: "JS" | "CSS"): string[] => {
    const paths = references.map((reference) => htmlReferenceToAssetPath(reference, kind));
    assertNoDuplicateReferences(paths, kind);
    const expectedPaths = new Set(expected);
    for (const path of paths) {
      if (!allManifestAssets.has(path)) {
        throw new WebAssetInventoryError(`index.html 引用了 manifest 外的 ${kind} 资源：${path}`);
      }
      if (!expectedPaths.has(path)) {
        throw new WebAssetInventoryError(`index.html 引用了非 entry 的 manifest ${kind} 资源：${path}`);
      }
    }
    for (const path of expectedPaths) {
      if (!paths.includes(path)) {
        throw new WebAssetInventoryError(`index.html 未引用 entry ${kind} 资源：${path}`);
      }
    }
    return paths;
  };

  return {
    js: validateKind(htmlReferences.js, entryAssets.js, "JS"),
    css: validateKind(htmlReferences.css, entryAssets.css, "CSS"),
  };
}

async function assertHtmlReferencedAssetsExist(root: string, paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    try {
      await assertRegularNonSymlink(root, path);
    } catch (error) {
      if (error instanceof WebAssetInventoryError && error.message.startsWith("Web build 缺少必需文件")) {
        throw new WebAssetInventoryError(`index.html 引用了不存在的资源：${path}`);
      }
      throw error;
    }
  }
}

async function listAssetFileNames(assetsDir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(assetsDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const names: string[] = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      throw new WebAssetInventoryError(`Web build 产物不得是 symbolic link：assets/${entry.name}`);
    }
    if (!entry.isFile()) {
      throw new WebAssetInventoryError(`assets/ 下存在非常规文件：assets/${entry.name}`);
    }
    names.push(entry.name);
  }
  return names;
}

/**
 * 只读取 UTF-8 的 `index.html`、`.vite/manifest.json` 和 manifest 引用的 `assets/*.{js,css}`；
 * 拒绝 symlink、路径穿越、未知扩展（含 source map）、未被 manifest 引用的 stale asset，以及
 * 与 `dist/data`、`dist/skills` 冲突的相对路径。产出按路径排序的不可变 inventory 和整体
 * `inventoryHash`，供 `buildPublicationCandidate` 原样写入 `candidate/dist/`，
 * 以及 `finishPublish` 在 commit 前重新捕获比较（规格 §8.7 原子组装）。
 */
export async function captureWebAssetInventory(webDistRoot: string): Promise<WebAssetInventory> {
  const root = resolve(webDistRoot);

  const indexHtmlContents = await readUtf8File(root, "index.html");
  const manifestText = await readUtf8File(root, ".vite/manifest.json");
  const manifest = parseManifest(manifestText);
  const referencedPaths = collectManifestAssetPaths(manifest).sort();

  for (const path of referencedPaths) assertPortableAssetPath(path);
  const entryAssets = collectManifestEntryAssetPaths(manifest);
  const htmlReferences = assertEntryReferencesMatchManifest(
    extractViteHtmlEntryReferences(indexHtmlContents),
    entryAssets,
    referencedPaths,
  );
  await assertHtmlReferencedAssetsExist(root, [...htmlReferences.js, ...htmlReferences.css]);

  const actualAssetFileNames = await listAssetFileNames(join(root, "assets"));
  const referencedAssetBasenames = new Set(
    referencedPaths.filter((path) => path.startsWith("assets/")).map((path) => path.slice("assets/".length)),
  );
  const staleFileNames = actualAssetFileNames.filter((name) => !referencedAssetBasenames.has(name)).sort();
  if (staleFileNames.length > 0) {
    throw new WebAssetInventoryError(`assets/ 下存在未被 manifest 引用的 stale 文件：${staleFileNames.join(", ")}`);
  }

  const assets: WebAsset[] = [
    { path: ".vite/manifest.json", contents: manifestText, sha256: hashCanonical(manifestText) },
    { path: "index.html", contents: indexHtmlContents, sha256: hashCanonical(indexHtmlContents) },
  ];
  for (const path of referencedPaths) {
    const contents = await readUtf8File(root, path);
    assets.push({ path, contents, sha256: hashCanonical(contents) });
  }
  assets.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));

  const inventoryHash = hashCanonical(assets.map((asset) => ({ path: asset.path, sha256: asset.sha256 })));
  return { assets, inventoryHash };
}
