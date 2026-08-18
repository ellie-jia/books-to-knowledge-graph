import { useTranslation } from "react-i18next";

export type SourceOutlineChapter = {
  readonly chapterKey: string;
  readonly title: string;
};

/**
 * 章节列表由调用方按当前 mode 解析后传入：reader 使用已通过 ready 门槛的本地 index，
 * evidence 使用 portable BookRuntime.outline。本组件不推断本地可用性，也不管理 mode 或
 * 数据请求；桌面/移动共用同一份内容，容器由 SourceBrowserPage 决定。
 */
export function SourceOutline({
  bookTitle,
  chapters,
  activeChapterKey,
  onSelectChapter,
  className,
}: {
  bookTitle: string;
  chapters: readonly SourceOutlineChapter[];
  activeChapterKey: string | null;
  onSelectChapter: (chapterKey: string) => void;
  className?: string;
}) {
  const { t } = useTranslation();

  return (
    <nav
      aria-label={t("common:sourceBrowser.outlineLabel")}
      className={className ? `source-outline ${className}` : "source-outline"}
      data-testid="source-outline"
    >
      <p className="source-outline-book">{bookTitle}</p>
      <ul>
        {chapters.map((chapter) => (
          <li key={chapter.chapterKey}>
            <button
              type="button"
              aria-current={activeChapterKey === chapter.chapterKey ? "true" : undefined}
              onClick={() => onSelectChapter(chapter.chapterKey)}
            >
              {chapter.title}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
