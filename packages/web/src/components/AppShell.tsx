import { useTranslation } from "react-i18next";
import { Link, Outlet, useMatches, useNavigation } from "react-router-dom";
import {
  CollectionWorkspaceNav,
  type CollectionWorkspaceLoaderData,
} from "./CollectionWorkspaceNav.js";
import { LanguageSwitcher } from "./LanguageSwitcher.js";

/**
 * 共享的 header/nav/main 外壳。跳转导航链接是整页第一个可聚焦元素；标题层级从每个
 * 页面自己唯一的 h1 开始——AppShell 本身不渲染任何 heading，避免和页面 h1 冲突
 * （规格 §5.2/§6.1）。Loading 状态来自 Router 的 pending navigation，用
 * aria-live="polite" 播报，不需要每个页面各自实现。
 */
export function AppShell() {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const matches = useMatches();
  const isNavigating = navigation.state !== "idle";
  const workspaceMatch = matches.find((match) => match.id === "collection-workspace");
  const workspace = workspaceMatch?.data as CollectionWorkspaceLoaderData | undefined;

  return (
    <>
      <a className="skip-link visually-hidden" href="#main-content">
        {t("common:skipToContent")}
      </a>
      <header className="app-header">
        <Link to="/collections" className="app-name">
          {t("common:appName")}
        </Link>
        <LanguageSwitcher />
      </header>
      <nav className="app-nav" aria-label={t("navigation:primaryNavigation")}>
        <Link to="/collections">{t("navigation:page.collectionList")}</Link>
        {workspace ? <CollectionWorkspaceNav {...workspace} /> : null}
      </nav>
      <div aria-live="polite" className="visually-hidden">
        {isNavigating ? t("common:loading") : ""}
      </div>
      <main id="main-content">
        <Outlet />
      </main>
    </>
  );
}
