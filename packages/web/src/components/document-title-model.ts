/**
 * 每一页的 <title>。改之前全站七类页面的标签页标题都是 "Books to Knowledge Graph"——
 * 多开标签、翻历史、存书签都无法区分，而这个产品本来就鼓励同时打开多个知识入口。
 *
 * 顺序是"最具体的在前"：浏览器标签从尾部截断，把 Collection 名和页面名放在前面，
 * 窄标签下仍然分得清。概览页不加页面名——那一页的主体就是这个 Collection 本身。
 */

export type DocumentTitleInput = {
  readonly pathname: string;
  /** 无 workspace 时（书单目录、未匹配路径）为 null。 */
  readonly collection: {
    readonly routeKey: string;
    readonly name: string;
    readonly isMultiBook: boolean;
    readonly singleBookKey: string | null;
  } | null;
  readonly bookTitle: string | null;
  readonly exploreDetailTitle: string | null;
  readonly labels: {
    readonly appName: string;
    readonly collectionList: string;
    readonly explore: string;
    readonly skill: string;
    readonly sources: string;
  };
};

function pageLabel(input: DocumentTitleInput): string | null {
  const { collection, pathname, labels } = input;
  if (collection === null) return null;

  const base = `/collections/${encodeURIComponent(collection.routeKey)}`;
  const rest = pathname.replace(/\/+$/, "").slice(base.length);

  // 单书 Collection 的主页就是那唯一一本书的地图，不额外加一层页面名。
  if (!collection.isMultiBook && collection.singleBookKey !== null
    && rest === `/books/${encodeURIComponent(collection.singleBookKey)}`) return null;

  if (rest.startsWith("/books/")) return input.bookTitle;
  if (rest.startsWith("/explore")) return input.exploreDetailTitle ?? labels.explore;
  if (rest === "/graph") return labels.explore;
  if (rest === "/skill") return labels.skill;
  if (rest === "/sources") return labels.sources;
  return null; // 概览
}

export function buildDocumentTitle(input: DocumentTitleInput): string {
  const { appName } = input.labels;
  const parts: string[] = [];

  const page = pageLabel(input);
  if (page !== null && page !== "") parts.push(page);

  if (input.collection !== null) {
    parts.push(input.collection.name);
  } else if (input.pathname.replace(/\/+$/, "") === "/collections") {
    parts.push(input.labels.collectionList);
  }

  return parts.length === 0 ? appName : `${parts.join(" · ")} — ${appName}`;
}
