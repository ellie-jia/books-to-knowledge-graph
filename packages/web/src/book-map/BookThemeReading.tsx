import type { BookRuntime } from "@bkg/schema";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ChapterDigest, type ChapterDigestSourceLabel } from "../components/ChapterDigest.js";
import { relationTypeLabel } from "../i18n/relation-label.js";
import type {
  BookMapAuthoredViewLink,
  BookMapChapterRow,
  BookMapNodeRow,
  BookMapThemeSection,
} from "./book-map-model.js";

export type BookThemeReadingProps = {
  readonly theme: BookMapThemeSection;
  readonly bookKey: string;
  readonly routeKey: string;
  readonly availableSourceKeys?: ReadonlySet<string>;
  readonly sourceLabels?: ReadonlyMap<string, ChapterDigestSourceLabel>;
  readonly nodeLabels?: ReadonlyMap<string, string>;
  readonly authoredViewLinks?: readonly BookMapAuthoredViewLink[];
  readonly activeChapterKey?: string | null;
  readonly onChapterChange?: (chapterKey: string | null) => void;
  readonly onOpenNode?: (nodeId: string) => void;
};

function sourceHref(routeKey: string, bookKey: string, chapterKey: string, sourceKey: string): string {
  return `/collections/${encodeURIComponent(routeKey)}/sources?book=${encodeURIComponent(bookKey)}&chapter=${encodeURIComponent(chapterKey)}&source=${encodeURIComponent(sourceKey)}`;
}

function chapterDescriptor(row: BookMapChapterRow): BookRuntime["outline"][number] {
  return {
    chapterKey: row.digest.chapterKey,
    title: row.title,
    order: row.order,
    digestPath: row.digest.digestPath,
    digestState: row.digest.digestState,
  };
}

function uniqueSourceKeys(nodes: readonly BookMapNodeRow[]): ReadonlySet<string> {
  return new Set(nodes.flatMap((node) => node.sourceLocations.map((location) => location.sourceKey)));
}

function sourceLabelsFor(theme: BookMapThemeSection): ReadonlyMap<string, ChapterDigestSourceLabel> {
  return new Map(theme.rows.flatMap((row) => row.kind === "chapter"
    ? row.nodes.flatMap((node) => node.sourceLocations.map((location) => [location.sourceKey, {
      chapterLabel: location.chapterTitle,
      paragraphStart: location.paragraphStart,
      paragraphEnd: location.paragraphEnd,
    }] as const))
    : []));
}

function nodeLabelsFor(theme: BookMapThemeSection): ReadonlyMap<string, string> {
  return new Map(theme.rows.flatMap((row) => row.kind === "chapter"
    ? row.nodes.map((node) => [node.nodeId, node.title] as const)
    : []));
}

function ChapterNode({
  node,
  bookKey,
  routeKey,
  onOpenNode,
}: {
  readonly node: BookMapNodeRow;
  readonly bookKey: string;
  readonly routeKey: string;
  readonly onOpenNode: ((nodeId: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const sameBookRelations = node.relationAnnotations.filter((relation) => relation.href === null);
  const crossBookRelations = node.relationAnnotations.filter((relation) => relation.href !== null);
  return (
    <li className="book-theme-reading__node" data-node-id={node.nodeId}>
      <div className="book-theme-reading__node-heading">
        <h4>{node.title}</h4>
        <button
          className="book-theme-reading__open-node"
          type="button"
          aria-label={t("common:bookReading.openNode", { title: node.title })}
          onClick={() => onOpenNode?.(node.nodeId)}
        >
          {t("common:bookReading.openNode", { title: node.title })}
        </button>
      </div>
      <p className="book-theme-reading__node-summary">{node.summary}</p>
      {node.spansChapters.length > 1 ? <p className="book-theme-reading__spans">{t("common:bookReading.spansChapters", { count: node.spansChapters.length })}</p> : null}
      {node.sourceLocations.length > 0 ? (
        <div className="book-theme-reading__sources">
          <h5>{t("common:bookReading.sourceLocations")}</h5>
          <ul>
            {node.sourceLocations.map((location) => (
              <li key={location.sourceKey}>
                <Link to={sourceHref(routeKey, bookKey, location.chapterKey, location.sourceKey)}>
                  {t("common:bookReading.sourceLocation", {
                    chapter: location.chapterTitle,
                    start: location.paragraphStart,
                    end: location.paragraphEnd,
                  })}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {sameBookRelations.length > 0 ? (
        <div className="book-theme-reading__relations">
          <h5>{t("common:bookReading.relations")}</h5>
          <ul>
            {sameBookRelations.map((relation) => (
              <li key={relation.edgeId}>
                <span className="book-theme-reading__relation-label">
                  {relationTypeLabel(relation.type, t)} · {t(relation.direction === "from" ? "common:nodeDetails.relationToward" : "common:nodeDetails.relationFrom")}
                </span>
                <span>{relation.otherNodeTitle}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {crossBookRelations.length > 0 ? (
        <div className="book-theme-reading__cross-book-list">
          {crossBookRelations.map((relation) => (
            <div className="book-theme-reading__cross-book" key={relation.edgeId}>
              <span className="book-theme-reading__cross-book-heading">
                {t("common:bookReading.crossBookConnection", { type: relationTypeLabel(relation.type, t) })}
              </span>
              <p className="book-theme-reading__cross-book-target">
                <span>{t(relation.direction === "from" ? "common:bookReading.crossBookToward" : "common:bookReading.crossBookFrom")}</span>{" "}
                <strong>{relation.otherNodeTitle}</strong>
                {relation.otherBookTitle ? <span>{t("common:bookReading.crossBookOtherBook", { title: relation.otherBookTitle })}</span> : null}
              </p>
              <p className="book-theme-reading__cross-book-explanation">{relation.explanation}</p>
              <Link to={relation.href!}>{t("common:bookReading.openCrossBookRelation")}</Link>
            </div>
          ))}
        </div>
      ) : null}
    </li>
  );
}

function ExpandedChapter({
  row,
  bookKey,
  routeKey,
  nodes,
  availableSourceKeys,
  sourceLabels,
  nodeLabels,
  onOpenNode,
}: {
  readonly row: BookMapChapterRow;
  readonly bookKey: string;
  readonly routeKey: string;
  readonly nodes: readonly BookMapNodeRow[];
  readonly availableSourceKeys: ReadonlySet<string> | undefined;
  readonly sourceLabels: ReadonlyMap<string, ChapterDigestSourceLabel> | undefined;
  readonly nodeLabels: ReadonlyMap<string, string> | undefined;
  readonly onOpenNode: ((nodeId: string) => void) | undefined;
}) {
  return (
    <div className="book-theme-reading__detail" data-testid={`book-theme-reading-detail-${row.chapterKey}`}>
      {nodes.length > 0 ? <ul className="book-theme-reading__nodes">{nodes.map((node) => <ChapterNode key={node.nodeId} node={node} bookKey={bookKey} routeKey={routeKey} onOpenNode={onOpenNode} />)}</ul> : null}
      <ChapterDigest
        bookKey={bookKey}
        chapter={chapterDescriptor(row)}
        routeKey={routeKey}
        availableSourceKeys={availableSourceKeys ?? uniqueSourceKeys(nodes)}
        showPromotedNodes={false}
        {...(sourceLabels ? { sourceLabels } : {})}
        {...(nodeLabels ? { nodeLabels } : {})}
        {...(onOpenNode ? { onOpenNode } : {})}
      />
    </div>
  );
}

export function BookThemeReading({
  theme,
  bookKey,
  routeKey,
  availableSourceKeys,
  sourceLabels: sourceLabelsProp,
  nodeLabels: nodeLabelsProp,
  authoredViewLinks = [],
  activeChapterKey,
  onChapterChange,
  onOpenNode,
}: BookThemeReadingProps) {
  const { t } = useTranslation();
  const [internalChapterKey, setInternalChapterKey] = useState<string | null>(null);
  const expandedChapterKey = activeChapterKey === undefined ? internalChapterKey : activeChapterKey;
  const sourceLabels = sourceLabelsProp ?? sourceLabelsFor(theme);
  const nodeLabels = nodeLabelsProp ?? nodeLabelsFor(theme);
  const themeViewLinks = authoredViewLinks.filter((link) => link.nodeIds.length === 0 || link.nodeIds.some((nodeId) => theme.nodeIds.includes(nodeId)));

  function toggleChapter(chapterKey: string): void {
    const next = expandedChapterKey === chapterKey ? null : chapterKey;
    if (activeChapterKey === undefined) setInternalChapterKey(next);
    onChapterChange?.(next);
  }

  return (
    <section className="book-theme-reading" data-testid="book-theme-reading" aria-labelledby={`book-theme-reading-title-${theme.key}`}>
      <header className="book-theme-reading__header">
        <p className="book-theme-reading__eyebrow">{t("common:bookReading.themesLabel")}</p>
        <h2 id={`book-theme-reading-title-${theme.key}`}>{theme.title}</h2>
        <p className="book-theme-reading__summary">{theme.summary}</p>
        <p className="book-theme-reading__counts">
          {t("common:bookReading.nodeCount", { count: theme.nodeCount })} · {t("common:bookReading.chapterCount", { count: theme.chapterCount })}
        </p>
        {themeViewLinks.length > 0 ? (
          <div className="book-theme-reading__authored-views">
            <h3>{t("common:bookReading.authoredViews")}</h3>
            <ul>
              {themeViewLinks.map((link) => <li key={`${link.type}:${link.viewKey}:${link.href}`}><Link to={link.href}>{t("common:bookReading.openAuthoredView", { title: link.title })}</Link></li>)}
            </ul>
          </div>
        ) : null}
      </header>
      <ol className="book-theme-reading__chapters">
        {theme.rows.map((row) => {
          if (row.kind === "gap") {
            return <li className="book-theme-reading__gap" key={`gap-${row.fromChapterKey}-${row.toChapterKey}`}>{t("common:bookReading.gap", { count: row.missingChapterKeys.length })}</li>;
          }
          const expanded = expandedChapterKey === row.chapterKey;
          const chapterButtonLabel = t(`common:bookReading.${expanded ? "collapseChapter" : "expandChapter"}`, { title: row.title });
          // href 只在 book-map-model.ts 判定跨书（fromBookKey !== toBookKey）时才会被填成
          // panorama URL，同书关系恒为 null——不必新增字段，这个已有信号就是准确的跨书判据。
          // 折叠状态下就要能扫出来，否则得逐章展开才能发现，66 章的书扫描成本太高。
          const hasCrossBookRelation = row.nodes.some((node) => node.relationAnnotations.some((relation) => relation.href !== null));
          const accessibleChapterLabel = hasCrossBookRelation
            ? `${chapterButtonLabel} · ${t("common:bookReading.crossBookMarker")}`
            : chapterButtonLabel;
          return (
            <li className={`book-theme-reading__chapter${expanded ? " is-expanded" : ""}`} key={row.chapterKey}>
              <button
                type="button"
                className="book-theme-reading__chapter-row"
                aria-expanded={expanded}
                aria-controls={`book-theme-reading-detail-${row.chapterKey}`}
                aria-label={accessibleChapterLabel}
                onClick={() => toggleChapter(row.chapterKey)}
              >
                <span className="book-theme-reading__chapter-order">
                  {t("common:bookReading.chapterLabel", { order: row.order })}
                  {hasCrossBookRelation ? (
                    <span className="book-theme-reading__chapter-cross" aria-label={t("common:bookReading.crossBookMarker")}>⊕</span>
                  ) : null}
                </span>
                <span className="book-theme-reading__chapter-title">{row.title}</span>
                <span className="book-theme-reading__chapter-nodes">{row.nodes.map((node) => node.title).join(" · ")}</span>
              </button>
              {expanded ? <ExpandedChapter row={row} bookKey={bookKey} routeKey={routeKey} nodes={row.nodes} availableSourceKeys={availableSourceKeys} sourceLabels={sourceLabels} nodeLabels={nodeLabels} onOpenNode={onOpenNode} /> : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
