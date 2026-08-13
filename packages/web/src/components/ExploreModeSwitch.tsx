import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { KNOWLEDGE_PANORAMA_PRESET_KEY } from "../explore/explore-routing.js";

export type ExploreMode = "panorama" | "topics";

export type ExploreModeSwitchProps = {
  readonly routeKey: string;
  readonly activeMode: ExploreMode;
  readonly topicViewCount: number;
  readonly coveredNodeCount: number;
  readonly totalNodeCount: number;
};

export function ExploreModeSwitch({ routeKey, activeMode, topicViewCount, coveredNodeCount, totalNodeCount }: ExploreModeSwitchProps) {
  const { t } = useTranslation();
  const base = `/collections/${encodeURIComponent(routeKey)}`;
  const indexPath = `${base}/explore`;
  const panoramaPath = `${base}/explore/knowledge-canvas?preset=${KNOWLEDGE_PANORAMA_PRESET_KEY}`;
  return (
    <nav className="explore-mode-switch" aria-label={t("common:exploreIndex.modeLabel")}>
      <Link to={panoramaPath} className={`explore-mode-switch-cell${activeMode === "panorama" ? " active" : ""}`} aria-current={activeMode === "panorama" ? "page" : undefined}>
        <span className="explore-mode-switch-mark" aria-hidden="true">{t("common:exploreIndex.panoramaMark")}</span>
        <span>
          <strong>{t("common:exploreSurface.panoramaTitle")}</strong>
          <small>{t("common:exploreSurface.panoramaDescription")}</small>
        </span>
      </Link>
      <Link to={indexPath} className={`explore-mode-switch-cell${activeMode === "topics" ? " active" : ""}`} aria-current={activeMode === "topics" ? "page" : undefined}>
        <span className="explore-mode-switch-mark" aria-hidden="true">{t("common:exploreIndex.topicViewsMark")}</span>
        <span>
          <strong>{t("common:exploreSurface.topicsTitle")}</strong>
          <small>{t("common:exploreSurface.topicsDescription", { topicViewCount, coveredNodeCount, totalNodeCount })}</small>
        </span>
      </Link>
    </nav>
  );
}
