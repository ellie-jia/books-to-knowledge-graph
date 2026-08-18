import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

export type CollectionCardBook = {
  readonly bookKey: string;
  readonly title: string;
  readonly displayIndex: number;
  readonly colorToken: string;
};

export type CollectionCardModel = {
  readonly routeKey: string;
  readonly name: string;
  readonly description: string;
  readonly books: readonly CollectionCardBook[];
  readonly bookCount: number;
  readonly presentationCount: number;
  readonly crossBookEdgeCount: number;
  readonly hasSkill: boolean;
};

/** Single-book Collections skip the overview page entirely — the list is the only place that decides this. */
function collectionHref(collection: CollectionCardModel): string {
  if (collection.bookCount === 1) {
    return `/collections/${collection.routeKey}/books/${encodeURIComponent(collection.books[0]!.bookKey)}`;
  }
  return `/collections/${collection.routeKey}`;
}

/**
 * 整行可点击、可键盘激活的语义列表项。accessible name 是完整插值模板（不是拼接翻译片段），
 * 统计信息用文字而不是图标表达（规格 §6.1）。
 */
export function CollectionCard({ collection }: { collection: CollectionCardModel }) {
  const { t } = useTranslation();
  const href = collectionHref(collection);
  const accessibleName = t("common:collectionCard.accessibleName", {
    name: collection.name,
    description: collection.description,
  });

  return (
    <li className="collection-directory-item">
      <Link to={href} className="collection-directory-row" aria-label={accessibleName}>
        <div className="collection-directory-main">
          <h2 className="collection-directory-title" data-testid="collection-card-name">
            {collection.name}
          </h2>
          <p className="collection-directory-description" data-testid="collection-card-description">
            {collection.description}
          </p>
          <p className="collection-directory-books" data-testid="collection-card-books">
            {collection.books.map((book) => (
              <span
                key={book.bookKey}
                className={`collection-directory-book collection-directory-book--${book.colorToken}`}
              >
                <span className="collection-directory-book-index" aria-hidden="true">
                  {book.displayIndex}
                </span>
                {book.title}
              </span>
            ))}
          </p>
        </div>
        <div className="collection-directory-facts" data-testid="collection-card-stats">
          <span>{t("common:collectionCard.crossBookEdgeCount", { count: collection.crossBookEdgeCount })}</span>
          <span>{t("common:collectionCard.bookCount", { count: collection.bookCount })}</span>
          <span>{t("common:collectionCard.presentationCount", { count: collection.presentationCount })}</span>
          {/* Skill 是状态不是计数，和上面三个数值同形会被当成第四个指标读。
              单独一档，并且两种状态都渲染——缺席等于隐形。 */}
          <span
            className="collection-directory-skill"
            data-has-skill={collection.hasSkill}
          >
            {t(
              collection.hasSkill
                ? "common:collectionCard.skillAvailable"
                : "common:collectionCard.skillUnavailable",
            )}
          </span>
        </div>
      </Link>
    </li>
  );
}
