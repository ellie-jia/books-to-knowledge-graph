import { useTranslation } from "react-i18next";

export type BookBadgeProps = {
  readonly displayIndex: number;
  readonly colorToken: string;
  readonly title: string | null;
};

/**
 * 书籍身份的主标识是数字，颜色是辅助。调色板只有 6 个，Compiler 会循环复用，
 * 组件只消费 Book.colorToken（规格 §5.1：颜色不承担唯一语义）。
 */
export function BookBadge({ displayIndex, colorToken, title }: BookBadgeProps) {
  const { t } = useTranslation();
  const label =
    title === null
      ? t("common:bookBadge.label", { index: displayIndex })
      : t("common:bookBadge.labelWithTitle", { index: displayIndex, title });
  return (
    <span className={`book-badge book-badge--${colorToken}`} aria-label={label} role="img">
      <span aria-hidden="true">{displayIndex}</span>
    </span>
  );
}
