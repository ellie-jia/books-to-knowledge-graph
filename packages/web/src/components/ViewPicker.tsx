import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ViewIndex } from "@bkg/schema/src/view-index.js";

type ViewIndexEntry = ViewIndex["entries"][number];

export type ViewPickerProps = {
  readonly entries: ViewIndex["entries"];
  /** `params.viewKey`: `"knowledge-canvas"` for every Canvas preset, or a MethodChain's own key. */
  readonly activeViewKey: string;
  /** The resolved `?preset=` value; meaningless (and ignored) while a MethodChain is active. */
  readonly activePresetKey: string | null;
  /** Canvas presets' `reason` text, keyed by `presetKey` — already loaded for the whole
   * collection, so a card preview costs nothing extra to fetch. Method-chain entries have no
   * entry here; only their active chain's guide is ever loaded. */
  readonly previewByPresetKey: ReadonlyMap<string, string>;
  readonly onSelectCanvas: (presetKey: string) => void;
  readonly onSelectMethodChain: (viewKey: string) => void;
};

const MAX_RECENT_ENTRIES = 3;

function entryValue(entry: ViewIndexEntry): string {
  return entry.type === "canvas" ? `c:${entry.presetKey}` : `m:${entry.viewKey}`;
}

function isQuestionExploration(entry: ViewIndexEntry): boolean {
  return entry.type === "canvas" && (entry.kind === "common-question" || entry.kind === "multi-perspective");
}

function isCrossBookTopic(entry: ViewIndexEntry): boolean {
  return entry.type === "canvas" && (entry.kind === "local-bridge" || entry.kind === "layered");
}

/**
 * 按用户的探索意图组织入口，而不是把 Compiler 的 quickAccess 发布提示直接变成信息架构：
 * 全景是稳定起点，问题、跨书主题和方法路径分别进入自己的选择器。各分类内部仍按 priority
 * 排序——这是 Compiler 已经产出的稳定顺序信号，不在这里重新猜测。
 *
 * 每个分类是一个原生 <details>，而不是隐藏选项的 <select>：数量小到可以直接铺成卡片，
 * 且三个分类通向结构完全不同的视图（问题=多视角画布、跨书主题=两书桥接、方法路径=线性
 * 步骤），下拉框会把这种差异拉平成三个看起来一样的控件。
 */
export function ViewPicker({
  entries,
  activeViewKey,
  activePresetKey,
  previewByPresetKey,
  onSelectCanvas,
  onSelectMethodChain,
}: ViewPickerProps) {
  const { t } = useTranslation();
  const [recentValues, setRecentValues] = useState<readonly string[]>([]);

  function isActive(entry: ViewIndexEntry): boolean {
    return entry.type === "canvas"
      ? activeViewKey === "knowledge-canvas" && entry.presetKey === activePresetKey
      : activeViewKey === entry.viewKey;
  }

  function select(entry: ViewIndexEntry): void {
    const value = entryValue(entry);
    setRecentValues((previous) => [value, ...previous.filter((candidate) => candidate !== value)].slice(0, MAX_RECENT_ENTRIES));
    if (entry.type === "canvas" && entry.presetKey !== null) onSelectCanvas(entry.presetKey);
    else if (entry.type === "method-chain") onSelectMethodChain(entry.viewKey);
  }

  const sorted = [...entries].sort((left, right) => left.priority - right.priority);
  const overviewEntry = sorted.find((entry) => entry.type === "canvas" && entry.kind === "full-graph");
  const questionEntries = sorted.filter(isQuestionExploration);
  const crossBookEntries = sorted.filter(isCrossBookTopic);
  const methodPathEntries = sorted.filter((entry) => entry.type === "method-chain");
  const activeQuestionEntry = questionEntries.find(isActive);
  const activeCrossBookEntry = crossBookEntries.find(isActive);
  const activeMethodPathEntry = methodPathEntries.find(isActive);

  function displayTitle(entry: ViewIndexEntry): string {
    return entry.type === "canvas" && entry.kind === "full-graph"
      ? t("common:explore.knowledgeOverviewLabel")
      : entry.title;
  }

  function preview(entry: ViewIndexEntry): string | null {
    return entry.type === "canvas" && entry.presetKey !== null ? (previewByPresetKey.get(entry.presetKey) ?? null) : null;
  }

  // The card's accessible name stays just the title (via aria-label) regardless of whether a
  // preview is present, so "如何重新推进谈判？" stays an exact, stable match — the preview is
  // wired in as a description instead of being concatenated into the name.
  function previewId(entry: ViewIndexEntry): string {
    return `view-picker-preview-${entryValue(entry).replace(":", "-")}`;
  }

  const entryByValue = new Map(sorted.map((entry) => [entryValue(entry), entry] as const));
  const recentEntries = recentValues
    .map((value) => entryByValue.get(value))
    .filter((entry): entry is ViewIndexEntry => entry !== undefined && !isActive(entry));

  function renderCategory(label: string, categoryEntries: readonly ViewIndexEntry[], activeEntry: ViewIndexEntry | undefined) {
    if (categoryEntries.length === 0) return null;
    return (
      <details name="view-picker-group" className="view-picker-category" open={activeEntry !== undefined}>
        <summary>
          <span>{label}</span>
          {activeEntry ? (
            <span aria-hidden="true" className="view-picker-category-active">
              · {displayTitle(activeEntry)}
            </span>
          ) : null}
        </summary>
        <div className="view-picker-cards">
          {categoryEntries.map((entry) => (
            <button
              key={entryValue(entry)}
              type="button"
              className="view-picker-card"
              aria-pressed={isActive(entry)}
              aria-label={displayTitle(entry)}
              aria-describedby={preview(entry) ? `${previewId(entry)}` : undefined}
              onClick={() => select(entry)}
            >
              <span className="view-picker-card-title" aria-hidden="true">
                {displayTitle(entry)}
              </span>
              {preview(entry) ? (
                <span id={previewId(entry)} className="view-picker-card-preview">
                  {preview(entry)}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      </details>
    );
  }

  return (
    <div className="view-picker">
      <div className="view-picker-row" role="group" aria-label={t("common:explore.quickViewsLabel")}>
        {overviewEntry ? (
          <button
            className="view-picker-overview"
            type="button"
            aria-pressed={isActive(overviewEntry)}
            onClick={() => select(overviewEntry)}
          >
            {displayTitle(overviewEntry)}
          </button>
        ) : null}
        {renderCategory(t("common:explore.questionExplorationLabel"), questionEntries, activeQuestionEntry)}
        {renderCategory(t("common:explore.crossBookTopicsLabel"), crossBookEntries, activeCrossBookEntry)}
        {renderCategory(t("common:explore.methodPathsLabel"), methodPathEntries, activeMethodPathEntry)}
      </div>
      {recentEntries.length > 0 ? (
        <div className="view-picker-recent" role="group" aria-label={t("common:explore.recentViewsLabel")}>
          <span className="view-picker-recent-label">{t("common:explore.recentViewsLabel")}</span>
          {recentEntries.map((entry) => (
            <button key={entryValue(entry)} type="button" className="view-picker-recent-chip" onClick={() => select(entry)}>
              {displayTitle(entry)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
