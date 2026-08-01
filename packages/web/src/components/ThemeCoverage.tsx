import { useTranslation } from "react-i18next";

export type ThemeCoverageEntry = {
  readonly bookKey: string;
  readonly displayIndex: number;
  readonly nodeCount: number;
};

export type ThemeCoverageGroup = {
  readonly title: string;
  readonly entries: readonly ThemeCoverageEntry[];
};

/**
 * 每个主题一行，行内每本书一条进度条。条宽按全局最大节点数归一化，数值始终同时以文字显示——
 * 颜色和条宽都不是唯一信息载体（规格 §5.1）。主题顺序只是列表顺序，不代表方法或步骤顺序。
 */
export function ThemeCoverage({ groups }: { groups: readonly ThemeCoverageGroup[] }) {
  const { t } = useTranslation();
  const maxCount = Math.max(1, ...groups.flatMap((group) => group.entries.map((entry) => entry.nodeCount)));

  return (
    <ul className="theme-coverage-list" data-testid="theme-coverage-list">
      {groups.map((group) => (
        <li key={group.title} className="theme-coverage-row">
          <span className="theme-coverage-title">{group.title}</span>
          <ul className="theme-coverage-bars">
            {group.entries.map((entry) => {
              const accessibleName = t("common:themeCoverage.barAccessibleName", {
                bookIndex: entry.displayIndex,
                theme: group.title,
                count: entry.nodeCount,
              });
              const percent = Math.round((entry.nodeCount / maxCount) * 100);
              return (
                <li key={entry.bookKey} className="theme-coverage-bar-item">
                  <span className={`book-index book-index--book-${entry.displayIndex}`} aria-hidden="true">
                    {entry.displayIndex}
                  </span>
                  <div
                    role="progressbar"
                    aria-label={accessibleName}
                    aria-valuenow={entry.nodeCount}
                    aria-valuemin={0}
                    aria-valuemax={maxCount}
                    className="theme-coverage-bar-track"
                  >
                    <div className="theme-coverage-bar-fill" style={{ width: `${percent}%` }} />
                  </div>
                  <span className="theme-coverage-count" aria-hidden="true">
                    {entry.nodeCount}
                  </span>
                </li>
              );
            })}
          </ul>
        </li>
      ))}
    </ul>
  );
}
