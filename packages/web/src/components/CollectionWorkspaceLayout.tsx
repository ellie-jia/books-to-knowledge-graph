import { Outlet, type LoaderFunctionArgs } from "react-router-dom";
import { type ReactElement } from "react";
import { loadSkillManifest } from "../data/skill-path.js";
import { loadDistIndex } from "../data/runtime-data.js";
import { CollectionWorkspaceRailProvider, useCollectionWorkspaceRail } from "./collection-workspace-rail-context.js";
import type { CollectionWorkspaceLoaderData } from "./CollectionWorkspaceNav.js";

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
    name: entry.name,
    singleBookKey: entry.bookCount === 1 ? entry.books[0]!.bookKey : null,
    isMultiBook: entry.bookCount > 1,
    hasExploration: entry.bookCount > 1 && entry.presentationCount > 0,
    hasSkill: entry.hasSkill,
  };
}

/**
 * Fixed workspace shell around every `/collections/:routeKey/*` page (regulation §5.2/§4.3):
 * 多书 Collection 固定为概览、探索、Skill、来源；Book Map 入口只在概览卡片中，
 * 不在导航重复。单书 Collection 用 canonical Book Map 取代没有独立页面的概览项，并隐藏
 * 探索 (its graph structure belongs to the Book Map, not a second Collection-level entry
 * point — decision 10). Skill only appears when the publish actually produced one.
 *
 * The eager AppBar owns the workspace destinations. This layout only supplies the loader data that
 * AppBar consumes and the content Outlet; nested breadcrumb state remains an AppShell concern.
 */
export function CollectionWorkspaceLayout(): ReactElement {
  return (
    <CollectionWorkspaceRailProvider>
      <CollectionWorkspaceFrame />
    </CollectionWorkspaceRailProvider>
  );
}

export function CollectionWorkspaceFrame(): ReactElement {
  const rail = useCollectionWorkspaceRail();
  if (rail === null) throw new Error("CollectionWorkspaceFrame requires CollectionWorkspaceRailProvider");

  return (
    <div className="collection-workspace-frame">
      <div
        className={`collection-workspace${rail.railOpen ? " collection-workspace--rail-open" : ""}`}
        data-testid="collection-workspace"
        {...(rail.railOpen ? { "data-rail-open": "true" } : {})}
      >
        <div className="collection-workspace-content">
          <Outlet />
        </div>
      </div>
    </div>
  );
}
