import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import {
  CollectionWorkspaceNav,
  workspaceHomePath,
  type CollectionWorkspaceLoaderData,
} from "./CollectionWorkspaceNav.js";
import { LanguageSwitcher } from "./LanguageSwitcher.js";

export function AppBar({
  workspace,
  exploreIsNested = false,
}: {
  readonly workspace?: CollectionWorkspaceLoaderData;
  readonly exploreIsNested?: boolean;
}) {
  const { t } = useTranslation();
  const location = useLocation();
  const onCollectionList = location.pathname.replace(/\/$/, "") === "/collections";

  return (
    <header className="appbar">
      <div className="appbar-inner">
        <Link
          to="/collections"
          className="app-wordmark"
          aria-label={t("navigation:allCollections")}
          aria-current={onCollectionList ? "page" : undefined}
        >
          <span className="app-wordmark-full" aria-hidden="true">{t("common:appName")}</span>
          <span className="app-wordmark-short" aria-hidden="true">BKG</span>
        </Link>
        {workspace
          ? (
            <div className="appbar-workspace">
              {/* 顶栏是 sticky 的，但此前滚下去只剩四个 tab，从不显示当前在哪个 Collection——
                  对一个核心模型就是"书单"的产品，这是把最重要的上下文丢了。窄屏隐藏：
                  那里导航本来就要横向滚动，而页面 h1 就在眼前，滚动距离也短。 */}
              <Link className="appbar-collection" to={workspaceHomePath(workspace)}>
                {workspace.name}
              </Link>
              <CollectionWorkspaceNav {...workspace} exploreIsNested={exploreIsNested} />
            </div>
          )
          : <span className="appbar-spacer" aria-hidden="true" />}
        <LanguageSwitcher />
      </div>
    </header>
  );
}
