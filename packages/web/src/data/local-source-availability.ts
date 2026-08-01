import type { LocalSourceBookIndex, LocalSourceChapter } from "@bkg/schema";
import { localSourceChapterSchema } from "@bkg/schema/src/local-source.js";
import { LOCAL_SOURCES_BASE } from "../data-paths.js";
import { DataLoadError, fetchJson } from "./fetch-json.js";
import { loadLocalSourceBookIndex, loadLocalSourceRootIndex } from "./runtime-data.js";

/**
 * 规格 §8.7：三态刻意不含编译期布尔值——浏览器必须以实际探测结果判断当前环境是否可用。
 * mismatch 不携带 index，调用方无法绕过状态直接拼章节路径。
 */
export type LocalSourceAvailability =
  | { readonly state: "ready"; readonly index: LocalSourceBookIndex }
  | { readonly state: "unavailable" }
  | { readonly state: "mismatch" };

const UNAVAILABLE: LocalSourceAvailability = { state: "unavailable" };
const MISMATCH: LocalSourceAvailability = { state: "mismatch" };

// http（含 404）与探测请求本身的网络失败都只代表"当前环境拿不到本地来源"，归一为
// unavailable；invalid-json/schema 代表已发布数据本身损坏，必须原样抛出，不能连同
// 真正的"没有本地来源"混进同一个状态，否则损坏会被误报成用户可以理解的正常缺失。
function isAvailabilityFailure(error: unknown): boolean {
  if (error instanceof DataLoadError) return error.kind === "http";
  return true;
}

let rootBookKeysPromise: Promise<ReadonlySet<string> | "unavailable"> | null = null;
const bookIndexCache = new Map<string, Promise<LocalSourceBookIndex | "unavailable">>();

function probeRootBookKeys(): Promise<ReadonlySet<string> | "unavailable"> {
  if (!rootBookKeysPromise) {
    rootBookKeysPromise = loadLocalSourceRootIndex()
      .then((rootIndex) => new Set(rootIndex.books.map((book) => book.bookKey)) as ReadonlySet<string>)
      .catch((error: unknown) => {
        if (isAvailabilityFailure(error)) return "unavailable";
        throw error;
      });
  }
  return rootBookKeysPromise;
}

function probeBookIndex(bookKey: string): Promise<LocalSourceBookIndex | "unavailable"> {
  let cached = bookIndexCache.get(bookKey);
  if (!cached) {
    cached = loadLocalSourceBookIndex(bookKey).catch((error: unknown) => {
      if (isAvailabilityFailure(error)) return "unavailable";
      throw error;
    });
    bookIndexCache.set(bookKey, cached);
  }
  return cached;
}

/**
 * 探测结果按 bookKey 缓存在模块级 Map（含失败），避免 StrictMode 双调用和多个 Drawer
 * 对同一本书重复请求；只保存在当前页面进程内存，不写 localStorage/sessionStorage/IndexedDB。
 * 不接受 AbortSignal——一旦发起就应该跑完并写入共享缓存，不能被某一个调用方的卸载打断
 * 而让其余调用方拿到一个被提前中止的探测结果。
 */
export async function getLocalSourceAvailability(
  bookKey: string,
  expectedFingerprint: string,
): Promise<LocalSourceAvailability> {
  const rootBookKeys = await probeRootBookKeys();
  if (rootBookKeys === "unavailable" || !rootBookKeys.has(bookKey)) return UNAVAILABLE;

  const bookIndex = await probeBookIndex(bookKey);
  if (bookIndex === "unavailable") return UNAVAILABLE;
  if (bookIndex.localSourceFingerprint !== expectedFingerprint) return MISMATCH;
  return { state: "ready", index: bookIndex };
}

/** 仅供测试重置模块级缓存；生产组件不得调用。 */
export function resetLocalSourceCache(): void {
  rootBookKeysPromise = null;
  bookIndexCache.clear();
}

/**
 * 只接受 ready 状态：调用方必须先拿到 index 才能知道受控 path，不能自行拼 chapterKey。
 * 不缓存——每次都是新请求，signal 原样转发给 fetchJson，方便调用方在切章节时 abort 上一个。
 */
export async function loadLocalChapter(
  ready: Extract<LocalSourceAvailability, { state: "ready" }>,
  chapterKey: string,
  signal?: AbortSignal,
): Promise<LocalSourceChapter> {
  const chapterEntry = ready.index.chapters.find((chapter) => chapter.chapterKey === chapterKey);
  if (!chapterEntry) {
    throw new Error(`章节 ${chapterKey} 不在书籍 ${ready.index.bookKey} 的本地来源索引中`);
  }

  const path = `${LOCAL_SOURCES_BASE}/books/${encodeURIComponent(ready.index.bookKey)}/${chapterEntry.path}`;
  const shard = await fetchJson(path, localSourceChapterSchema, signal);

  if (shard.bookKey !== ready.index.bookKey || shard.chapterKey !== chapterKey) {
    throw new Error(
      `章节数据与请求不一致：期望 ${ready.index.bookKey}/${chapterKey}，实际 ${shard.bookKey}/${shard.chapterKey}`,
    );
  }
  return shard;
}
