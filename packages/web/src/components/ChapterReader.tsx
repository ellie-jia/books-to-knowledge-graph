import type { LocalSourceChapter } from "@bkg/schema";
import { useState, type Ref } from "react";
import { useTranslation } from "react-i18next";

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
  const { t } = useTranslation("common");
  const [fontSize, setFontSize] = useState<"small" | "medium" | "large">("medium");
  const paragraphs = [...chapter.paragraphs]
    .sort((left, right) => left.order - right.order)
    .filter((paragraph, index) => index !== 0 || paragraph.text.trim() !== chapter.title.trim());
  const fontSizeOptions = [
    { value: "small" as const, label: t("sourceBrowser.fontSizeSmall") },
    { value: "medium" as const, label: t("sourceBrowser.fontSizeMedium") },
    { value: "large" as const, label: t("sourceBrowser.fontSizeLarge") },
  ];

  return (
    <article className={`chapter-reader chapter-reader--font-${fontSize}`} data-testid="chapter-reader">
      <div className="chapter-reader-toolbar">
        <span id="chapter-font-size-label">{t("sourceBrowser.fontSizeLabel")}</span>
        <div className="chapter-reader-font-controls" role="group" aria-labelledby="chapter-font-size-label">
          {fontSizeOptions.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={fontSize === option.value}
              onClick={() => setFontSize(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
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
