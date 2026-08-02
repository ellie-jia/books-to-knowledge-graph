import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

export type CollectionCardModel = {
  readonly routeKey: string;
  readonly name: string;
  readonly description: string;
  readonly books: readonly { readonly bookKey: string; readonly title: string }[];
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
 * 整卡可点击、可键盘激活的语义列表项。accessible name 是完整插值模板（不是拼接翻译片段），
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
    <li className="collection-card-item">
      <Link to={href} className="collection-card" aria-label={accessibleName}>
        <span className="collection-card-name" data-testid="collection-card-name">
          {collection.name}
        </span>
        <span className="collection-card-description" data-testid="collection-card-description">
          {collection.description}
        </span>
        <span className="collection-card-stats" data-testid="collection-card-stats">
          {t("common:collectionCard.bookCount", { count: collection.bookCount })}
          {" · "}
          {t("common:collectionCard.presentationCount", { count: collection.presentationCount })}
          {" · "}
          {t("common:collectionCard.crossBookEdgeCount", { count: collection.crossBookEdgeCount })}
          {" · "}
          {t(
            collection.hasSkill
              ? "common:collectionCard.skillAvailable"
              : "common:collectionCard.skillUnavailable",
          )}
        </span>
        <span className="collection-card-books" data-testid="collection-card-books">
          {collection.books.map((book) => book.title).join(t("common:collectionCard.bookSeparator"))}
        </span>
      </Link>
    </li>
  );
}
