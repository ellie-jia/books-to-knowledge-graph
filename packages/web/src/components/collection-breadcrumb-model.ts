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
  readonly overviewLabel: string;
  readonly exploreLabel: string;
  readonly bookFallbackLabel: string;
};

export function buildCollectionBreadcrumbItems(input: BreadcrumbInput): readonly CollectionBreadcrumbItem[] {
  const base = `/collections/${encodeURIComponent(input.routeKey)}`;
  const pathname = input.pathname.replace(/\/$/, "");
  const canonicalSingleBookPath = input.singleBookKey === null
    ? null
    : `${base}/books/${encodeURIComponent(input.singleBookKey)}`;

  if (!input.isMultiBook && pathname === canonicalSingleBookPath) return [];

  if (input.isMultiBook && pathname.startsWith(`${base}/books/`)) {
    return [
      { label: input.overviewLabel, to: base },
      { label: input.bookTitle ?? input.bookFallbackLabel, to: null },
    ];
  }

  if (input.exploreDetailTitle !== null) {
    return [
      { label: input.exploreLabel, to: `${base}/explore` },
      { label: input.exploreDetailTitle, to: null },
    ];
  }

  return [];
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
