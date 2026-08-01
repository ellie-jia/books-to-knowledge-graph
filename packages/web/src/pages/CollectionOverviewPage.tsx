import type { Collection } from "@bkg/schema";
import { type LoaderFunctionArgs, useLoaderData } from "react-router-dom";
import { loadCollection } from "../data/runtime-data.js";

export type CollectionOverviewLoaderData = { readonly collection: Collection };

export async function loader({ params, request }: LoaderFunctionArgs): Promise<CollectionOverviewLoaderData> {
  const collection = await loadCollection(params.routeKey!, request.signal);
  return { collection };
}

/** Task 5 stub: title + loader data probe only. Real overview (books, themes, connections) lands in Task 7. */
export function CollectionOverviewPage() {
  const { collection } = useLoaderData() as CollectionOverviewLoaderData;

  return (
    <div data-testid="page-overview">
      <h1>{collection.name}</h1>
      <p data-testid="collection-description">{collection.description}</p>
    </div>
  );
}
