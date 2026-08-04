import type { ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import type { ViewIndex } from "@bkg/schema/src/view-index.js";

type ViewIndexEntry = ViewIndex["entries"][number];

export type ViewPickerProps = {
  readonly entries: ViewIndex["entries"];
  /** `params.viewKey`: `"knowledge-canvas"` for every Canvas preset, or a MethodChain's own key. */
  readonly activeViewKey: string;
  /** The resolved `?preset=` value; meaningless (and ignored) while a MethodChain is active. */
  readonly activePresetKey: string | null;
  readonly onSelectCanvas: (presetKey: string) => void;
  readonly onSelectMethodChain: (viewKey: string) => void;
};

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
 */
export function ViewPicker({
  entries,
  activeViewKey,
  activePresetKey,
  onSelectCanvas,
  onSelectMethodChain,
}: ViewPickerProps) {
  const { t } = useTranslation();

  function isActive(entry: ViewIndexEntry): boolean {
    return entry.type === "canvas"
      ? activeViewKey === "knowledge-canvas" && entry.presetKey === activePresetKey
      : activeViewKey === entry.viewKey;
  }

  function select(entry: ViewIndexEntry): void {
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

  function handleQuestionChange(event: ChangeEvent<HTMLSelectElement>): void {
    const entry = questionEntries.find((candidate) => entryValue(candidate) === event.target.value);
    if (entry) select(entry);
  }

  function handleCrossBookChange(event: ChangeEvent<HTMLSelectElement>): void {
    const entry = crossBookEntries.find((candidate) => entryValue(candidate) === event.target.value);
    if (entry) select(entry);
  }

  function handleMethodPathChange(event: ChangeEvent<HTMLSelectElement>): void {
    const entry = methodPathEntries.find((candidate) => entryValue(candidate) === event.target.value);
    if (entry) select(entry);
  }

  return (
    <div className="view-picker" role="group" aria-label={t("common:explore.quickViewsLabel")}>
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
      {questionEntries.length > 0 ? (
        <label className="view-picker-category">
          <span>{t("common:explore.questionExplorationLabel")}</span>
          <select
            value={activeQuestionEntry ? entryValue(activeQuestionEntry) : ""}
            onChange={handleQuestionChange}
          >
            <option value="" disabled>
              {t("common:explore.questionExplorationPlaceholder")}
            </option>
            {questionEntries.map((entry) => (
              <option key={entryValue(entry)} value={entryValue(entry)}>
                {entry.title}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {crossBookEntries.length > 0 ? (
        <label className="view-picker-category">
          <span>{t("common:explore.crossBookTopicsLabel")}</span>
          <select
            value={activeCrossBookEntry ? entryValue(activeCrossBookEntry) : ""}
            onChange={handleCrossBookChange}
          >
            <option value="" disabled>
              {t("common:explore.crossBookTopicsPlaceholder")}
            </option>
            {crossBookEntries.map((entry) => (
              <option key={entryValue(entry)} value={entryValue(entry)}>
                {displayTitle(entry)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {methodPathEntries.length > 0 ? (
        <label className="view-picker-category">
          <span>{t("common:explore.methodPathsLabel")}</span>
          <select
            value={activeMethodPathEntry ? entryValue(activeMethodPathEntry) : ""}
            onChange={handleMethodPathChange}
          >
            <option value="" disabled>
              {t("common:explore.methodPathsPlaceholder")}
            </option>
            {methodPathEntries.map((entry) => (
              <option key={entryValue(entry)} value={entryValue(entry)}>
                {displayTitle(entry)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </div>
  );
}
