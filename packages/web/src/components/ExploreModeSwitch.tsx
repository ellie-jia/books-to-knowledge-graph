import { useTranslation } from "react-i18next";
import { NavLink, useLocation } from "react-router-dom";
import { KNOWLEDGE_PANORAMA_PRESET_KEY } from "../explore/explore-routing.js";

export function ExploreModeSwitch({ routeKey }: { readonly routeKey: string }) {
  const { t } = useTranslation();
  const location = useLocation();
  const base = `/collections/${encodeURIComponent(routeKey)}`;
  const indexPath = `${base}/explore`;
  const panoramaPath = `${base}/explore/knowledge-canvas?preset=${KNOWLEDGE_PANORAMA_PRESET_KEY}`;
  const isIndex = location.pathname === indexPath;
  return (
    <nav className="explore-mode-switch" aria-label={t("common:exploreIndex.modeLabel")}>
      <NavLink to={panoramaPath} aria-current={!isIndex ? "page" : undefined}>
        <span className="explore-mode-switch-mark" aria-hidden="true">{t("common:exploreIndex.panoramaMark")}</span>
        {t("common:explore.knowledgeOverviewLabel")}
      </NavLink>
      <NavLink to={indexPath} end aria-current={isIndex ? "page" : undefined}>
        <span className="explore-mode-switch-mark" aria-hidden="true">{t("common:exploreIndex.topicViewsMark")}</span>
        {t("common:exploreIndex.topicViewsLabel")}
      </NavLink>
    </nav>
  );
}
