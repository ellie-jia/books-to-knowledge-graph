import { useTranslation } from "react-i18next";

export type SourceOutlineChapter = {
  readonly chapterKey: string;
  readonly title: string;
};

/**
 * 章节标题只来自本地 index（已通过 ready 门槛的书才有），不从 portable BookRuntime.outline
 * 猜正文可用性——outline 里的章节不保证真的有本地原文。桌面/移动共用同一份内容，容器由
 * 调用方（SourceBrowserPage）决定，跟 BookOutline 的既有分工一致。
 */
export function SourceOutline({
  bookTitle,
  chapters,
  activeChapterKey,
  onSelectChapter,
}: {
  bookTitle: string;
  chapters: readonly SourceOutlineChapter[];
  activeChapterKey: string | null;
  onSelectChapter: (chapterKey: string) => void;
}) {
  const { t } = useTranslation();

  return (
    <nav aria-label={t("common:sourceBrowser.outlineLabel")} className="source-outline" data-testid="source-outline">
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
