import { useTranslation } from "react-i18next";

export type OutlineChapter = {
  readonly chapterKey: string;
  readonly title: string;
  readonly order: number;
};

/**
 * 原书目录导航。桌面和移动共用同一份内容——移动端由调用方（BookMapPage）决定是直接渲染
 * 还是包进可关闭的 Overlay，本组件本身不关心自己被放在哪种容器里。
 */
export function BookOutline({
  chapters,
  activeChapterKey,
  onSelectChapter,
}: {
  chapters: readonly OutlineChapter[];
  activeChapterKey: string | null;
  onSelectChapter: (chapterKey: string) => void;
}) {
  const { t } = useTranslation();
  const sorted = [...chapters].sort((left, right) => left.order - right.order);

  return (
    <nav aria-label={t("common:bookOutline.label")} className="book-outline" data-testid="book-outline">
      <ul>
        {sorted.map((chapter) => (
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
