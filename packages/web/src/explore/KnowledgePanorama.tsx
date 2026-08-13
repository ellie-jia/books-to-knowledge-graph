import type { BookRuntime, KnowledgeEdge, KnowledgeNode, CanvasRuntimePreset } from "@bkg/schema";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ExploreSurfaceHeader } from "../components/ExploreSurfaceHeader.js";
import { relationTypeLabel } from "../i18n/relation-label.js";
import { buildPanoramaModel, defaultPanoramaSelection, updatePanoramaSelection, type PanoramaRelationCell } from "./knowledge-panorama-model.js";
import { PanoramaBookRail } from "./PanoramaBookRail.js";
import { ThemeDetails } from "./ThemeDetails.js";
import { ThemeRelationMatrix } from "./ThemeRelationMatrix.js";

export function KnowledgePanorama({
  routeKey,
  collectionTitle,
  collectionDescription,
  topicViewCount,
  coveredNodeCount,
  totalNodeCount,
  books,
  nodes,
  edges,
  preset,
  onOpenNode,
}: {
  readonly routeKey: string;
  readonly collectionTitle: string;
  readonly collectionDescription: string;
  readonly topicViewCount: number;
  readonly coveredNodeCount: number;
  readonly totalNodeCount: number;
  readonly books: readonly BookRuntime[];
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly preset: CanvasRuntimePreset;
  readonly onOpenNode: (nodeId: string) => void;
}) {
  const { t } = useTranslation();
  const [selectedBookKeys, setSelectedBookKeys] = useState<readonly string[]>(() => defaultPanoramaSelection(books));
  const [activeThemeId, setActiveThemeId] = useState<string | null>(null);
  const [activeCell, setActiveCell] = useState<PanoramaRelationCell | null>(null);
  const model = useMemo(() => buildPanoramaModel({ books, nodes, edges, preset, selectedBookKeys }), [books, edges, nodes, preset, selectedBookKeys]);
  const themeById = new Map(Object.values(model.selectedThemes).flat().map((theme) => [theme.id, theme]));
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const activeTheme = activeThemeId ? themeById.get(activeThemeId) : undefined;
  const activeCellEdges = activeCell ? activeCell.edgeIds.map((edgeId) => edges.find((edge) => edge.id === edgeId)).filter((edge): edge is KnowledgeEdge => edge !== undefined) : [];
  const themeBooks = model.matrix
    ? [model.matrix.rowBook, model.matrix.columnBook]
    : model.books.filter((book) => model.selectedBookKeys.includes(book.key));

  return (
    <div className="knowledge-panorama" data-testid="knowledge-panorama">
      <ExploreSurfaceHeader
        routeKey={routeKey}
        collectionTitle={collectionTitle}
        collectionDescription={collectionDescription}
        activeMode="panorama"
        bookCount={books.length}
        topicViewCount={topicViewCount}
        coveredNodeCount={coveredNodeCount}
        totalNodeCount={totalNodeCount}
      />
      <PanoramaBookRail books={model.books} selectedBookKeys={model.selectedBookKeys} onSelectBook={(bookKey) => { setSelectedBookKeys((current) => updatePanoramaSelection(current, bookKey)); setActiveThemeId(null); setActiveCell(null); }} />
      <div className="panorama-theme-columns">
        {themeBooks.map((book) => (
          <section key={book.key} className="panorama-theme-column" aria-labelledby={`panorama-theme-column-${book.key}`}>
            <h2 id={`panorama-theme-column-${book.key}`}>{book.title}</h2>
            {(model.selectedThemes[book.key] ?? []).map((theme) => <button type="button" className="panorama-theme-tile" key={theme.id} aria-pressed={activeThemeId === theme.id} onClick={() => setActiveThemeId(theme.id)}><span>{theme.title}</span><small>{t("common:panorama.nodeCount", { count: theme.nodeIds.length })}</small></button>)}
          </section>
        ))}
      </div>
      {model.matrix === null ? (
        <section className="panorama-comparison-prompt" data-testid="panorama-comparison-prompt">
          <span aria-hidden="true">{t("common:panorama.comparisonPromptMark")}</span>
          <h2>{t("common:panorama.comparisonPromptTitle")}</h2>
          <p>{t("common:panorama.comparisonPromptDescription")}</p>
        </section>
      ) : (
        <ThemeRelationMatrix matrix={model.matrix} edges={edges} onSelectTheme={setActiveThemeId} onSelectCell={setActiveCell} />
      )}
      {activeTheme ? <ThemeDetails theme={activeTheme} nodes={nodes} onOpenNode={onOpenNode} /> : null}
      {activeCell ? (
        <section className="panorama-relation-details" role="dialog" aria-labelledby="panorama-relation-details-heading" data-testid="panorama-relation-details">
          <div className="panorama-section-heading"><div><p className="panorama-kicker">{themeById.get(activeCell.rowThemeId)?.title ?? t("common:panorama.unknownTheme")} × {themeById.get(activeCell.columnThemeId)?.title ?? t("common:panorama.unknownTheme")}</p><h2 id="panorama-relation-details-heading">{t("common:panorama.relationDetailsHeading")}</h2></div><button type="button" onClick={() => setActiveCell(null)} aria-label={t("common:overlay.close")}>×</button></div>
          {activeCellEdges.map((edge) => <article key={edge.id} className="panorama-relation-entry"><strong>{relationTypeLabel(edge.type, t)}</strong><p>{edge.explanation}</p><small>{nodeById.get(edge.from)?.title ?? t("common:panorama.unknownNode")} → {nodeById.get(edge.to)?.title ?? t("common:panorama.unknownNode")}</small></article>)}
        </section>
      ) : null}
    </div>
  );
}
