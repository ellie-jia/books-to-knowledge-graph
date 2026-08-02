import type { LocalSourceChapter } from "@bkg/schema";
import type { Ref } from "react";

/**
 * anchorId 是段落自己的 DOM id（source 定位靠它，不靠 order 或段落序号）；命中的
 * portable SourceSpan.anchorIds 用高亮 class 标记，同时保留足够颜色对比（不仅靠色相区分）。
 * 标题可编程聚焦（tabIndex=-1）——source 定位后焦点移到这里，不强制移到正文段落本身。
 */
export function ChapterReader({
  chapter,
  highlightedAnchorIds,
  titleRef,
}: {
  chapter: LocalSourceChapter;
  highlightedAnchorIds: readonly string[];
  titleRef?: Ref<HTMLHeadingElement>;
}) {
  const paragraphs = [...chapter.paragraphs].sort((left, right) => left.order - right.order);

  return (
    <article className="chapter-reader" data-testid="chapter-reader">
      <h2 ref={titleRef} tabIndex={-1}>
        {chapter.title}
      </h2>
      {paragraphs.map((paragraph) => (
        <p
          key={paragraph.anchorId}
          id={paragraph.anchorId}
          className={
            highlightedAnchorIds.includes(paragraph.anchorId) ? "chapter-paragraph chapter-paragraph--highlighted" : "chapter-paragraph"
          }
        >
          {paragraph.text}
        </p>
      ))}
    </article>
  );
}
