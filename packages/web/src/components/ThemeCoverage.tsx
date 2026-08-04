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

/** 每个主题一行，直接列出参与书籍及知识点数量；主题顺序不表示方法或步骤顺序。 */
export function ThemeCoverage({ groups }: { groups: readonly ThemeCoverageGroup[] }) {
  const { t } = useTranslation();

  return (
    <ul className="theme-coverage-list" data-testid="theme-coverage-list">
      {groups.map((group) => (
        <li key={group.title} className="theme-coverage-row">
          <span className="theme-coverage-title">{group.title}</span>
          <ul className="theme-coverage-entries">
            {group.entries.map((entry) => (
              <li key={entry.bookKey} className="theme-coverage-entry" data-testid="theme-coverage-entry">
                <span className={`theme-coverage-book theme-coverage-book--book-${entry.displayIndex}`}>
                  {t("common:collectionOverview.bookLabel", { index: entry.displayIndex })}
                </span>
                <span className="theme-coverage-count">
                  {t("common:themeCoverage.knowledgeCount", { count: entry.nodeCount })}
                </span>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
