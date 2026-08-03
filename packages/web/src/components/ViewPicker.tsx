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

const QUICK_ACCESS_LIMIT = 5;

function entryValue(entry: ViewIndexEntry): string {
  return entry.type === "canvas" ? `c:${entry.presetKey}` : `m:${entry.viewKey}`;
}

/**
 * 完整全景固定为第一个快捷入口，顶部最多显示 5 个预设，其余（包括超出 5 个的 quickAccess
 * 预设、非 quickAccess 预设和全部 MethodChain）进入"更多视图"下拉（规格 §6.6.1）。两个分区
 * 都按 priority 排序——这是 Compiler 已经产出的稳定顺序信号，不在这里重新猜测。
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
  const quickAccess = sorted.filter((entry) => entry.quickAccess).slice(0, QUICK_ACCESS_LIMIT);
  const quickAccessValues = new Set(quickAccess.map(entryValue));
  const moreEntries = sorted.filter((entry) => !quickAccessValues.has(entryValue(entry)));
  const activeMoreEntry = moreEntries.find(isActive);

  function handleMoreChange(event: ChangeEvent<HTMLSelectElement>): void {
    const entry = moreEntries.find((candidate) => entryValue(candidate) === event.target.value);
    if (entry) select(entry);
  }

  return (
    <div className="view-picker">
      <div className="view-picker-quick" role="group" aria-label={t("common:explore.quickViewsLabel")}>
        {quickAccess.map((entry) => (
          <button
            key={entryValue(entry)}
            type="button"
            aria-pressed={isActive(entry)}
            onClick={() => select(entry)}
          >
            {entry.title}
          </button>
        ))}
      </div>
      {moreEntries.length > 0 ? (
        <label className="view-picker-more">
          <span>{t("common:explore.moreViewsLabel")}</span>
          <select value={activeMoreEntry ? entryValue(activeMoreEntry) : ""} onChange={handleMoreChange}>
            <option value="" disabled>
              {t("common:explore.moreViewsPlaceholder")}
            </option>
            {moreEntries.map((entry) => (
              <option key={entryValue(entry)} value={entryValue(entry)}>
                {entry.title}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </div>
  );
}
