import { isKnowledgePanoramaPreset } from "../explore/explore-routing.js";

export type CollectionBreadcrumbItem = {
  readonly label: string;
  readonly to: string | null;
};

type BreadcrumbInput = {
  readonly routeKey: string;
  readonly singleBookKey: string | null;
  readonly isMultiBook: boolean;
  readonly pathname: string;
  readonly bookTitle: string | null;
  readonly exploreDetailTitle: string | null;
  readonly collectionName: string;
  readonly collectionListLabel: string;
  readonly bookFallbackLabel: string;
};

/**
 * 每一级都是「地点」，不是「区段」——区段由顶栏那排 tab 用 aria-current 表达，
 * 面包屑重复一遍只会两处打架。所以这里没有「概览／探索」这类页面名：
 *
 *   书单 › 谈判策略                    顶层四页（书单名指向概览）
 *   书单 › 谈判策略 › 优势谈判          单书地图
 *   书单 › 谈判策略 › 完整全景          探索详情
 *
 * 书单名从顶栏移到这一行，是因为它是可变内容：放在导航前面会随长度推着 tab 左右移，
 * 而这一行整行可用，长名字也不和任何东西抢宽度。
 */
export function buildCollectionBreadcrumbItems(input: BreadcrumbInput): readonly CollectionBreadcrumbItem[] {
  const base = `/collections/${encodeURIComponent(input.routeKey)}`;
  const pathname = input.pathname.replace(/\/$/, "");
  const canonicalSingleBookPath = input.singleBookKey === null
    ? null
    : `${base}/books/${encodeURIComponent(input.singleBookKey)}`;
  const root: CollectionBreadcrumbItem = { label: input.collectionListLabel, to: "/collections" };

  // 单书 Collection 的主页就是那唯一一本书的地图——它本身是这个 Collection 的位置，
  // 不再往下分一级。
  if (!input.isMultiBook && pathname === canonicalSingleBookPath) {
    return [root, { label: input.collectionName, to: null }];
  }

  if (input.isMultiBook && pathname.startsWith(`${base}/books/`)) {
    return [
      root,
      { label: input.collectionName, to: base },
      { label: input.bookTitle ?? input.bookFallbackLabel, to: null },
    ];
  }

  if (input.exploreDetailTitle !== null) {
    return [
      root,
      { label: input.collectionName, to: base },
      { label: input.exploreDetailTitle, to: null },
    ];
  }

  // 顶层四页：末级是书单本身。概览上它就是当前位置；其余三页由 tab 标出区段，
  // 这一行只回答"在哪个书单"，所以书单名保持可点（回概览）。
  const onOverview = pathname === base;
  return [root, { label: input.collectionName, to: onOverview ? null : base }];
}

type ExploreDataset = {
  readonly kind: "dataset";
  readonly collection: { readonly defaultCanvasPresetKey: string };
  readonly knowledgePresentation: {
    readonly presets: readonly { readonly key: string; readonly title: string }[];
  };
  readonly viewIndex: {
    readonly entries: readonly { readonly type: string; readonly presetKey: string | null }[];
  };
  readonly chain: { readonly title: string } | null;
};

export type ExploreMatchData = ExploreDataset | { readonly kind: "redirect"; readonly targetPath: string };

export type ExploreShellState = {
  readonly isNested: boolean;
  readonly detailTitle: string | null;
};

const TOP_LEVEL_EXPLORE_STATE: ExploreShellState = { isNested: false, detailTitle: null };

export function resolveExploreShellState(
  data: ExploreMatchData | undefined,
  viewKey: string | undefined,
  search: string,
): ExploreShellState {
  if (data?.kind !== "dataset") return TOP_LEVEL_EXPLORE_STATE;
  if (data.chain !== null) return { isNested: true, detailTitle: data.chain.title };
  if (viewKey !== "knowledge-canvas") return TOP_LEVEL_EXPLORE_STATE;

  const requestedPresetKey = new URLSearchParams(search).get("preset");
  const requestedPresetExists = requestedPresetKey !== null
    && data.viewIndex.entries.some(
      (entry) => entry.type === "canvas" && entry.presetKey === requestedPresetKey,
    );
  const effectivePresetKey = requestedPresetExists
    ? requestedPresetKey
    : data.collection.defaultCanvasPresetKey;
  if (isKnowledgePanoramaPreset(effectivePresetKey)) return { isNested: true, detailTitle: null };

  const detailTitle = data.knowledgePresentation.presets.find(
    (preset) => preset.key === effectivePresetKey,
  )?.title ?? null;
  return detailTitle === null ? TOP_LEVEL_EXPLORE_STATE : { isNested: true, detailTitle };
}
