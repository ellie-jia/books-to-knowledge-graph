import type { Collection } from "@bkg/schema";
import { useTranslation } from "react-i18next";
import { type LoaderFunctionArgs, useLoaderData } from "react-router-dom";
import { loadCollection } from "../data/runtime-data.js";

export type SourceBrowserLoaderData = { readonly collection: Collection };

export async function loader({ params, request }: LoaderFunctionArgs): Promise<SourceBrowserLoaderData> {
  const collection = await loadCollection(params.routeKey!, request.signal);
  return { collection };
}

/** Task 5 stub: title + loader data probe only. Real chapter reader lands in Task 12. */
export function SourceBrowserPage() {
  const { t } = useTranslation();
  const { collection } = useLoaderData() as SourceBrowserLoaderData;

  return (
    <div data-testid="page-sources">
      <h1>{t("navigation:page.sources")}</h1>
      <p data-testid="sources-collection-name">{collection.name}</p>
    </div>
  );
}
