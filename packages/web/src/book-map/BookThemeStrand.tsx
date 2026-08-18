import { useTranslation } from "react-i18next";
import type { BookMapThemeSection } from "./book-map-model.js";

export type BookThemeStrandProps = {
  readonly themes: readonly BookMapThemeSection[];
  readonly activeThemeKey?: string | null;
  readonly onSelectTheme?: (themeKey: string) => void;
  /** Total chapters in the book — the scale the coverage bar is drawn against. */
  readonly chapterCount?: number;
};

function coverageLabel(theme: BookMapThemeSection): string {
  return theme.coverageRuns.map(({ startOrder, endOrder }) => startOrder === endOrder ? String(startOrder) : `${startOrder}–${endOrder}`).join(", ");
}

/**
 * 覆盖条：把 coverageRuns 按整本书的章节数摆成位置条。断开的主题在条上直接看得见
 * 断开，不必先读「分 2 段」那行文字；rail 打开、脉络收窄成序号轴时，它也是唯一
 * 还留得住的覆盖信号。纯装饰，覆盖信息已经在按钮的 aria-label 里念过。
 */
function CoverageBar({ theme, chapterCount }: { readonly theme: BookMapThemeSection; readonly chapterCount: number }) {
  return (
    <span className="book-theme-strand__coverage-bar" aria-hidden="true">
      {theme.coverageRuns.map((run) => (
        <i
          key={`${run.startOrder}-${run.endOrder}`}
          style={{
            insetInlineStart: `${((run.startOrder - 1) / chapterCount) * 100}%`,
            width: `${((run.endOrder - run.startOrder + 1) / chapterCount) * 100}%`,
          }}
        />
      ))}
    </span>
  );
}

export function BookThemeStrand({ themes, activeThemeKey, onSelectTheme, chapterCount }: BookThemeStrandProps) {
  const { t } = useTranslation();
  const currentKey = activeThemeKey ?? themes[0]?.key ?? null;
  const currentIndex = Math.max(0, themes.findIndex((theme) => theme.key === currentKey));

  return (
    <nav className="book-theme-strand" data-testid="book-theme-strand" aria-label={t("common:bookReading.themesLabel")}>
      <div className="book-theme-strand__heading">
        <h2>{t("common:bookReading.themesLabel")}</h2>
        <progress
          className="book-theme-strand__progress"
          max={Math.max(themes.length, 1)}
          value={themes.length === 0 ? 0 : currentIndex + 1}
          aria-valuemin={0}
          aria-valuemax={Math.max(themes.length, 1)}
          aria-valuenow={themes.length === 0 ? 0 : currentIndex + 1}
          aria-label={t("common:bookReading.themeProgress", { current: themes.length === 0 ? 0 : currentIndex + 1, total: themes.length })}
        />
      </div>
      <ol className="book-theme-strand__list">
        {themes.map((theme, index) => {
          const isCurrent = theme.key === currentKey;
          return (
            <li
              key={theme.key}
              className={`book-theme-strand__item${isCurrent ? " is-current" : ""}`}
              aria-current={isCurrent ? "true" : undefined}
              data-theme-key={theme.key}
            >
              <button
                type="button"
                className="book-theme-strand__button"
                aria-label={`${theme.title} · ${theme.summary} · ${t("common:bookReading.chapterCoverage", { coverage: coverageLabel(theme) })} · ${t("common:bookReading.nodeCount", { count: theme.nodeCount })}`}
                onClick={() => onSelectTheme?.(theme.key)}
              >
                <span className="book-theme-strand__number" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                {chapterCount ? <CoverageBar theme={theme} chapterCount={chapterCount} /> : null}
                <span className="book-theme-strand__title">{theme.title}</span>
                <span className="book-theme-strand__summary">{theme.summary}</span>
                <span className="book-theme-strand__coverage">
                  {t("common:bookReading.chapterCoverage", { coverage: coverageLabel(theme) })}
                </span>
                <span className="book-theme-strand__counts">
                  {t("common:bookReading.nodeCount", { count: theme.nodeCount })} · {t("common:bookReading.chapterCount", { count: theme.chapterCount })}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
