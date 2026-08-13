import { useTranslation } from "react-i18next";
import { ExploreModeSwitch, type ExploreMode } from "./ExploreModeSwitch.js";

export type ExploreSurfaceHeaderProps = {
  readonly routeKey: string;
  readonly collectionTitle: string;
  readonly collectionDescription: string;
  readonly activeMode: ExploreMode;
  readonly bookCount: number;
  readonly topicViewCount: number;
  readonly coveredNodeCount: number;
  readonly totalNodeCount: number;
};

export function ExploreSurfaceHeader({
  routeKey,
  collectionTitle,
  collectionDescription,
  activeMode,
  bookCount,
  topicViewCount,
  coveredNodeCount,
  totalNodeCount,
}: ExploreSurfaceHeaderProps) {
  const { t } = useTranslation();
  return (
    <header className="explore-surface-header">
      <p className="explore-surface-eyebrow">{t("common:exploreSurface.eyebrow")}</p>
      <h1>{collectionTitle}</h1>
      <p className="explore-surface-standfirst">{collectionDescription}</p>
      <p className="explore-surface-tally">
        {t("common:exploreSurface.tally", { bookCount, viewCount: topicViewCount, coveredNodeCount, totalNodeCount })}
      </p>
      <ExploreModeSwitch
        routeKey={routeKey}
        activeMode={activeMode}
        topicViewCount={topicViewCount}
        coveredNodeCount={coveredNodeCount}
        totalNodeCount={totalNodeCount}
      />
    </header>
  );
}
