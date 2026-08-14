import type { Collection } from "@bkg/schema";
import { useTranslation } from "react-i18next";
import { Link, type LoaderFunctionArgs, redirect, useLoaderData } from "react-router-dom";
import { PageStatus } from "../components/PageStatus.js";
import { loadBook, loadCollection, loadEdges, loadNodes, loadOverview } from "../data/runtime-data.js";
import { graphAliasTarget } from "../explore/explore-routing.js";
import { OverviewBookShelf } from "../overview/OverviewBookShelf.js";
import { buildCollectionOverviewModel, type CollectionOverviewModel } from "../overview/collection-overview-model.js";
import { OverviewConnectionList } from "../overview/OverviewConnectionList.js";

export type CollectionOverviewLoaderData = {
  readonly model: CollectionOverviewModel;
  readonly sourceMaintenanceStatus: Collection["sourceMaintenanceStatus"];
};

export async function loader({ params, request }: LoaderFunctionArgs): Promise<CollectionOverviewLoaderData | Response> {
  const routeKey = params.routeKey!;
  const signal = request.signal;

  const [collection, overview, nodes, edges] = await Promise.all([
    loadCollection(routeKey, signal),
    loadOverview(routeKey, signal),
    loadNodes(routeKey, signal),
    loadEdges(routeKey, signal),
  ]);

  // 单书 Collection 从列表流直接进入单书地图；本页面组件只处理多书 Collection。承接手写/
  // 旧书签 URL 时仍要能落到正确的单书页面（规格 §6.2 决定六）。
  if (collection.bookKeys.length === 1) {
    return redirect(`/collections/${encodeURIComponent(routeKey)}/books/${encodeURIComponent(collection.bookKeys[0]!)}`);
  }

  const books = await Promise.all(collection.bookKeys.map((bookKey) => loadBook(bookKey, signal)));
  const model = buildCollectionOverviewModel({ collection, overview, books, nodes, edges });

  return { model, sourceMaintenanceStatus: collection.sourceMaintenanceStatus };
}

/** Collection 概览只组合严格模型；主题与关系的 disclosure 状态分别留在子组件内部。 */
export function CollectionOverviewPage() {
  const { t } = useTranslation();
  const { model, sourceMaintenanceStatus } = useLoaderData() as CollectionOverviewLoaderData;

  return (
    <div className="collection-overview-page" data-testid="page-overview">
      <header className="collection-overview-hero">
        <p className="collection-overview-eyebrow">{t("navigation:page.overview")}</p>
        <h1>{model.name}</h1>
        <p className="collection-overview-description" data-testid="collection-description">{model.description}</p>
        <p className="collection-overview-tally" data-testid="collection-overview-tally">
          {t("common:collectionOverview.booksHeading", { count: model.tally.bookCount })}
          {" · "}
          {t("common:collectionOverview.themeCoverageHeading", { count: model.tally.themeCount })}
          {" · "}
          {t("common:collectionOverview.nodesHeading", { count: model.tally.nodeCount })}
          {" · "}
          {t("common:collectionOverview.connectionsHeading", { count: model.tally.connectionCount })}
        </p>
      </header>

      {sourceMaintenanceStatus ? (
        <PageStatus
          variant="error"
          title={t(`common:${sourceMaintenanceStatus.messageKey}`, { count: sourceMaintenanceStatus.isolatedNodeCount })}
        />
      ) : null}

      <OverviewBookShelf books={model.books} />

      <section className="overview-preview-section" aria-labelledby="overview-connections-heading">
        <div className="overview-section-heading">
          <h2 id="overview-connections-heading">
            {t("common:collectionOverview.connectionsHeading", { count: model.tally.connectionCount })}
          </h2>
          <p>{t("common:collectionOverview.connectionsDescription")}</p>
        </div>
        <OverviewConnectionList connections={model.connections} />
      </section>

      <Link className="overview-section-link collection-overview-panorama-link" to={graphAliasTarget(model.routeKey)}>
        {t("common:exploreSurface.panoramaTitle")}
        <span aria-hidden="true">→</span>
      </Link>
    </div>
  );
}
