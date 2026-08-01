import type { DistIndex } from "@bkg/schema";
import { useTranslation } from "react-i18next";
import { type LoaderFunctionArgs, useLoaderData } from "react-router-dom";
import { loadDistIndex } from "../data/runtime-data.js";

export type CollectionListLoaderData = { readonly index: DistIndex };

export async function loader({ request }: LoaderFunctionArgs): Promise<CollectionListLoaderData> {
  const index = await loadDistIndex(request.signal);
  return { index };
}

/** Task 5 stub: title + loader data probe only. Real card list lands in Task 6. */
export function CollectionListPage() {
  const { t } = useTranslation();
  const { index } = useLoaderData() as CollectionListLoaderData;

  return (
    <div data-testid="page-collection-list">
      <h1>{t("navigation:page.collectionList")}</h1>
      <p data-testid="collection-count">{index.collections.length}</p>
    </div>
  );
}
