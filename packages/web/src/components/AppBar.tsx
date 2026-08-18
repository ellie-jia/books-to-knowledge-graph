import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import {
  CollectionWorkspaceNav,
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
          ? <CollectionWorkspaceNav {...workspace} exploreIsNested={exploreIsNested} />
          : <span className="appbar-spacer" aria-hidden="true" />}
        <LanguageSwitcher />
      </div>
    </header>
  );
}
