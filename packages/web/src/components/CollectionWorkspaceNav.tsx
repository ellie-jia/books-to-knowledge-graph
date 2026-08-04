import { useTranslation } from "react-i18next";
import { Link, NavLink, useLocation } from "react-router-dom";

export type CollectionWorkspaceLoaderData = {
  readonly routeKey: string;
  readonly singleBookKey: string | null;
  readonly isMultiBook: boolean;
  readonly hasExploration: boolean;
  readonly hasSkill: boolean;
};

export function CollectionWorkspaceNav({
  routeKey,
  singleBookKey,
  isMultiBook,
  hasExploration,
  hasSkill,
}: CollectionWorkspaceLoaderData) {
  const { t } = useTranslation();
  const location = useLocation();
  const base = `/collections/${encodeURIComponent(routeKey)}`;
  const homePath = isMultiBook ? base : `${base}/books/${encodeURIComponent(singleBookKey!)}`;
  const explorationIsCurrent = location.pathname.startsWith(`${base}/explore/`)
    || location.pathname === `${base}/graph`;

  return (
    <div
      className="collection-workspace-nav"
      role="group"
      aria-label={t("navigation:workspace.label")}
    >
      <NavLink to={homePath} end>
        {t(isMultiBook ? "navigation:page.overview" : "navigation:page.book")}
      </NavLink>
      {isMultiBook ? <NavLink to={`${base}/connections`}>{t("navigation:page.connections")}</NavLink> : null}
      {hasExploration ? (
        <Link
          to={`${base}/graph`}
          aria-current={explorationIsCurrent ? "page" : undefined}
          className={explorationIsCurrent ? "active" : undefined}
        >
          {t("navigation:page.explore")}
        </Link>
      ) : null}
      {hasSkill ? <NavLink to={`${base}/skill`}>{t("navigation:page.skill")}</NavLink> : null}
      <NavLink to={`${base}/sources`}>{t("navigation:page.sources")}</NavLink>
    </div>
  );
}
