import type { BookRuntime, CanvasRuntimePreset, KnowledgeEdge, KnowledgeNode, SourceSpan, ViewIndex } from "@bkg/schema";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ExploreSurfaceHeader } from "../components/ExploreSurfaceHeader.js";
import { buildPanoramaModel, defaultPanoramaSelection, updatePanoramaSelection } from "./knowledge-panorama-model.js";
import { PanoramaBookThemeStage } from "./PanoramaBookThemeStage.js";
import { PanoramaConnectionBand } from "./PanoramaConnectionBand.js";
import { PanoramaInspector } from "./PanoramaInspector.js";
import { buildPanoramaInspectorModel, type PanoramaInspectorSelection } from "./panorama-inspector-model.js";
import { ThemeRelationMatrix } from "./ThemeRelationMatrix.js";

export function KnowledgePanorama({
  routeKey,
  collectionTitle,
  collectionDescription,
  sources,
  viewIndex,
  topicViewCount,
  coveredNodeCount,
  totalNodeCount,
  books,
  nodes,
  edges,
  preset,
  onOpenNode,
  activeNodeId,
  onClearNode,
}: {
  readonly routeKey: string;
  readonly collectionTitle: string;
  readonly collectionDescription: string;
  readonly sources: readonly SourceSpan[];
  readonly viewIndex: ViewIndex;
  readonly topicViewCount: number;
  readonly coveredNodeCount: number;
  readonly totalNodeCount: number;
  readonly books: readonly BookRuntime[];
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly preset: CanvasRuntimePreset;
  readonly onOpenNode: (nodeId: string) => void;
  readonly activeNodeId: string | null;
  readonly onClearNode: () => void;
}) {
  const { t } = useTranslation();
  const [selectedBookKeys, setSelectedBookKeys] = useState<readonly string[]>(() => defaultPanoramaSelection(books));
  const [selection, setSelection] = useState<PanoramaInspectorSelection>(() => activeNodeId ? { kind: "node", nodeId: activeNodeId, returnThemeId: null } : { kind: "empty" });
  const restoreFocusRef = useRef<{ element: HTMLElement | null; themeId: string | null }>({ element: null, themeId: null });
  const model = useMemo(() => buildPanoramaModel({ books, nodes, edges, preset, selectedBookKeys }), [books, edges, nodes, preset, selectedBookKeys]);

  const clearInspector = () => {
    setSelection({ kind: "empty" });
    onClearNode();
  };

  useEffect(() => {
    if (activeNodeId !== null) {
      setSelection((current) => current.kind === "node" && current.nodeId === activeNodeId
        ? current
        : { kind: "node", nodeId: activeNodeId, returnThemeId: current.kind === "theme" ? current.themeId : null });
    } else {
      setSelection((current) => current.kind === "node"
        ? (current.returnThemeId ? { kind: "theme", themeId: current.returnThemeId } : { kind: "empty" })
        : current);
    }
  }, [activeNodeId]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && selection.kind !== "empty") {
        event.preventDefault();
        clearInspector();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClearNode, selection.kind]);

  useEffect(() => {
    if (selection.kind !== "empty") return;
    const { element, themeId } = restoreFocusRef.current;
    restoreFocusRef.current = { element: null, themeId: null };
    if (element?.isConnected) {
      element.focus();
      return;
    }
    if (themeId === null) return;
    const themeButton = Array.from(document.querySelectorAll<HTMLElement>("[data-panorama-theme-id]"))
      .find((candidate) => candidate.dataset.panoramaThemeId === themeId);
    themeButton?.focus();
  }, [selection.kind]);

  const activeThemeId = selection.kind === "theme"
    ? selection.themeId
    : selection.kind === "relation"
      ? selection.cell.rowThemeId
      : selection.kind === "node"
        ? selection.returnThemeId
        : null;
  const inspectorModel = useMemo(() => buildPanoramaInspectorModel({
    routeKey,
    selection,
    themesByBook: model.themesByBook,
    nodes,
    edges,
    sources,
    booksByKey: new Map(books.map((book) => [book.key, book])),
    viewIndex,
  }), [books, edges, model.themesByBook, nodes, routeKey, selection, sources, viewIndex]);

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
      <div className="panorama-stage-layout">
        <div className="panorama-stage-main">
          <PanoramaConnectionBand books={model.books} selectedBookKeys={model.selectedBookKeys} relationCountByBookPair={model.relationCountByBookPair} />
          <PanoramaBookThemeStage
            books={model.books}
            themesByBook={model.themesByBook}
            selectedBookKeys={model.selectedBookKeys}
            relationCountByBookKey={model.relationCountByBookKey}
            activeThemeId={activeThemeId}
            onSelectBook={(bookKey) => {
              setSelectedBookKeys((current) => updatePanoramaSelection(current, bookKey));
              clearInspector();
            }}
            onSelectTheme={(themeId) => {
              setSelection({ kind: "theme", themeId });
              if (activeNodeId !== null) onClearNode();
            }}
          />
          {model.matrix === null ? (
            <section className="panorama-comparison-prompt" data-testid="panorama-comparison-prompt">
              <span aria-hidden="true">{t("common:panorama.comparisonPromptMark")}</span>
              <h2>{t("common:panorama.comparisonPromptTitle")}</h2>
              <p>{t("common:panorama.comparisonPromptDescription")}</p>
            </section>
          ) : (
            <ThemeRelationMatrix matrix={model.matrix} edges={edges} onSelectTheme={(themeId) => setSelection({ kind: "theme", themeId })} onSelectCell={(cell) => setSelection({ kind: "relation", cell })} />
          )}
        </div>
      <PanoramaInspector
        model={inspectorModel}
        routeKey={routeKey}
          onOpenNode={(nodeId) => {
            restoreFocusRef.current = {
              element: document.activeElement instanceof HTMLElement ? document.activeElement : null,
              themeId: activeThemeId,
            };
            setSelection({ kind: "node", nodeId, returnThemeId: activeThemeId });
            onOpenNode(nodeId);
          }}
          onBackToTheme={() => {
            const returnThemeId = selection.kind === "node" ? selection.returnThemeId : null;
            setSelection(returnThemeId ? { kind: "theme", themeId: returnThemeId } : { kind: "empty" });
            onClearNode();
          }}
          onClose={clearInspector}
        />
      </div>
    </div>
  );
}
