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
 * A Collection overview is an orientation surface, so the first book must not consume the whole
 * preview. Take one unseen group contributed by each book per round; a same-title group is still
 * selected once even when several books contribute to it.
 */
export function selectThemeCoveragePreview(
  groups: readonly ThemeCoverageGroup[],
  bookKeys: readonly string[],
  limit: number,
): ThemeCoverageGroup[] {
  if (limit <= 0) return [];
  const selected = new Set<ThemeCoverageGroup>();
  while (selected.size < Math.min(limit, groups.length)) {
    let advanced = false;
    for (const bookKey of bookKeys) {
      const next = groups.find((group) => !selected.has(group) && group.entries.some((entry) => entry.bookKey === bookKey));
      if (!next) continue;
      selected.add(next);
      advanced = true;
      if (selected.size >= limit) break;
    }
    if (!advanced) break;
  }
  for (const group of groups) {
    if (selected.size >= limit) break;
    selected.add(group);
  }
  return [...selected];
}

/** 每个主题一行，直接列出参与书籍及知识点数量；主题顺序不表示方法或步骤顺序。 */
export function ThemeCoverage({
  groups,
  bookKeys,
  limit = groups.length,
}: {
  groups: readonly ThemeCoverageGroup[];
  bookKeys: readonly string[];
  limit?: number;
}) {
  const { t } = useTranslation();
  const visibleGroups = selectThemeCoveragePreview(groups, bookKeys, limit);

  return (
    <ul className="theme-coverage-list theme-coverage-list--preview" data-testid="theme-coverage-list">
      {visibleGroups.map((group) => (
        <li key={group.title} className="theme-coverage-row">
          <span className="theme-coverage-title" title={group.title}>
            {group.title}
          </span>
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
