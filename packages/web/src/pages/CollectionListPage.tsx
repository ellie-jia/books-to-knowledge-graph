import type { DistIndex } from "@bkg/schema";
import { useTranslation } from "react-i18next";
import { type LoaderFunctionArgs, useLoaderData } from "react-router-dom";
import { CollectionCard } from "../components/CollectionCard.js";
import { PageStatus } from "../components/PageStatus.js";
import { loadDistIndex } from "../data/runtime-data.js";

export type CollectionListLoaderData = { readonly index: DistIndex };

export async function loader({ request }: LoaderFunctionArgs): Promise<CollectionListLoaderData> {
  const index = await loadDistIndex(request.signal);
  return { index };
}

/**
 * 页面只读取 `/data/index.json` 一次；卡片显示的 description/书名都已经在 index 里，
 * 不为列表 fan-out 请求任何 collection.json 或 book runtime（规格 §6.1）。
 */
export function CollectionListPage() {
  const { t } = useTranslation();
  const { index } = useLoaderData() as CollectionListLoaderData;

  return (
    <div data-testid="page-collection-list">
      <h1>{t("navigation:page.collectionList")}</h1>
      {index.collections.length === 0 ? (
        <PageStatus
          variant="empty"
          title={t("common:collectionList.emptyTitle")}
          description={t("common:collectionList.emptyDescription")}
        />
      ) : (
        <ul className="collection-card-list" data-testid="collection-list">
          {index.collections.map((collection) => (
            <CollectionCard key={collection.routeKey} collection={collection} />
          ))}
        </ul>
      )}
    </div>
  );
}
