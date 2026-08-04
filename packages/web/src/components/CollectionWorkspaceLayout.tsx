import { useTranslation } from "react-i18next";
import { NavLink, Outlet, type LoaderFunctionArgs, useLoaderData } from "react-router-dom";
import { loadSkillManifest } from "../data/skill-path.js";
import { loadDistIndex } from "../data/runtime-data.js";

export type CollectionWorkspaceLoaderData = {
  readonly routeKey: string;
  readonly singleBookKey: string | null;
  readonly isMultiBook: boolean;
  readonly hasExploration: boolean;
  readonly hasSkill: boolean;
};

/**
 * A missing entry is a genuine 404 (regulation §4.3 route table); an entry that claims a Skill
 * exists but whose manifest fails to load must surface as corruption, not a silently-hidden nav
 * item — the `await` below is deliberately unguarded so that failure propagates to `errorElement`.
 */
export async function loader({ params, request }: LoaderFunctionArgs): Promise<CollectionWorkspaceLoaderData> {
  const routeKey = params.routeKey!;
  const signal = request.signal;

  const distIndex = await loadDistIndex(signal);
  const entry = distIndex.collections.find((candidate) => candidate.routeKey === routeKey);
  if (!entry) throw new Response("Not Found", { status: 404 });

  if (entry.hasSkill) {
    await loadSkillManifest(routeKey, signal);
  }

  return {
    routeKey,
    singleBookKey: entry.bookCount === 1 ? entry.books[0]!.bookKey : null,
    isMultiBook: entry.bookCount > 1,
    hasExploration: entry.bookCount > 1 && entry.presentationCount > 0,
    hasSkill: entry.hasSkill,
  };
}

/**
 * Fixed workspace shell around every `/collections/:routeKey/*` page (regulation §5.2/§4.3):
 * 多书 Collection 固定为概览、关联、探索、Skill、来源；Book Map 入口只在概览卡片中，
 * 不在导航重复。单书 Collection 用 canonical Book Map 取代没有独立页面的概览项，并隐藏
 * 关联/探索 (their graph structure belongs to the Book Map, not a second Collection-level entry
 * point — decision 10). Collection 名称由各页面的 h1 承担，不在导航上方重复；Skill only
 * appears when the publish actually produced one.
 */
export function CollectionWorkspaceLayout() {
  const { t } = useTranslation();
  const { routeKey, singleBookKey, isMultiBook, hasExploration, hasSkill } =
    useLoaderData() as CollectionWorkspaceLoaderData;

  const base = `/collections/${encodeURIComponent(routeKey)}`;
  const homePath = isMultiBook ? base : `${base}/books/${encodeURIComponent(singleBookKey!)}`;

  return (
    <div className="collection-workspace">
      <nav aria-label={t("navigation:workspace.label")} className="collection-workspace-nav">
        <NavLink to={homePath} end>
          {t(isMultiBook ? "navigation:page.overview" : "navigation:page.book")}
        </NavLink>
        {isMultiBook ? <NavLink to={`${base}/connections`}>{t("navigation:page.connections")}</NavLink> : null}
        {hasExploration ? <NavLink to={`${base}/graph`}>{t("navigation:page.explore")}</NavLink> : null}
        {hasSkill ? <NavLink to={`${base}/skill`}>{t("navigation:page.skill")}</NavLink> : null}
        <NavLink to={`${base}/sources`}>{t("navigation:page.sources")}</NavLink>
      </nav>
      <div className="collection-workspace-content">
        <Outlet />
      </div>
    </div>
  );
}
