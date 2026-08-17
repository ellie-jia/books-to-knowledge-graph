import type { BookRuntime, CanvasRuntimePreset, KnowledgeEdge, KnowledgeNode, SourceSpan, ViewIndex } from "@bkg/schema";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ExploreSurfaceHeader } from "../components/ExploreSurfaceHeader.js";
import { buildPanoramaModel, defaultPanoramaSelection, updatePanoramaSelection } from "./knowledge-panorama-model.js";
import { PanoramaBookThemeStage } from "./PanoramaBookThemeStage.js";
import { PanoramaInspector } from "./PanoramaInspector.js";
import { buildPanoramaInspectorModel, type PanoramaInspectorSelection } from "./panorama-inspector-model.js";
import { ThemeRelationMatrix } from "./ThemeRelationMatrix.js";
import type { NodeDetailsOpenHandler } from "../components/NodeDetails.js";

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
  activeBookKeys = null,
  activeRelationId = null,
  activeRelationBookKeys = null,
  onOpenRelation,
  onClearRelation,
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
  readonly onOpenNode: NodeDetailsOpenHandler;
  readonly activeNodeId: string | null;
  readonly onClearNode: () => void;
  readonly activeBookKeys?: readonly string[] | null;
  readonly activeRelationId?: string | null;
  readonly activeRelationBookKeys?: readonly [string, string] | null;
  readonly onOpenRelation?: (edgeId: string, bookKeys: readonly [string, string]) => void;
  readonly onClearRelation?: () => void;
}) {
  const { t } = useTranslation();
  const [selectedBookKeys, setSelectedBookKeys] = useState<readonly string[]>(() => activeBookKeys && activeBookKeys.length > 0
    ? [...activeBookKeys]
    : activeRelationBookKeys ? [...activeRelationBookKeys] : defaultPanoramaSelection(books));
  const [selection, setSelection] = useState<PanoramaInspectorSelection>(() => activeRelationId && activeRelationBookKeys
    ? { kind: "exact-relation", edgeId: activeRelationId, bookKeys: activeRelationBookKeys }
    : activeNodeId ? { kind: "node", nodeId: activeNodeId, returnThemeId: null } : { kind: "empty" });
  const appliedRelationRef = useRef<string | null>(null);
  const restoreFocusRef = useRef<{ element: HTMLElement | null; themeId: string | null }>({ element: null, themeId: null });
  const model = useMemo(() => buildPanoramaModel({ books, nodes, edges, preset, selectedBookKeys }), [books, edges, nodes, preset, selectedBookKeys]);

  const clearInspector = () => {
    setSelection({ kind: "empty" });
    onClearNode();
    onClearRelation?.();
  };

  const selectBrowsingTheme = (themeId: string): void => {
    if (selection.kind === "exact-relation") onClearRelation?.();
    setSelection({ kind: "theme", themeId });
  };

  const selectBrowsingCell = (cell: NonNullable<typeof model.matrix>["cells"][number]): void => {
    if (selection.kind === "exact-relation") onClearRelation?.();
    setSelection({ kind: "cell", cell });
  };

  useEffect(() => {
    if (activeBookKeys !== null) setSelectedBookKeys(activeBookKeys.length > 0 ? [...activeBookKeys] : defaultPanoramaSelection(books));
  }, [activeBookKeys, books]);

  useEffect(() => {
    if (activeRelationId && activeRelationBookKeys) {
      const relationKey = `${activeRelationId}:${activeRelationBookKeys.join(",")}`;
      if (appliedRelationRef.current !== relationKey) {
        appliedRelationRef.current = relationKey;
        setSelection({ kind: "exact-relation", edgeId: activeRelationId, bookKeys: activeRelationBookKeys });
      }
      return;
    }
    appliedRelationRef.current = null;
    setSelection((current) => {
      if (current.kind !== "exact-relation") return current;
      const cell = model.matrix?.cells.find((candidate) => candidate.edgeIds.includes(current.edgeId));
      return cell ? { kind: "cell", cell } : { kind: "empty" };
    });
  }, [activeRelationBookKeys, activeRelationId, model.matrix]);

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
    : selection.kind === "cell"
      ? selection.cell.rowThemeId
      : selection.kind === "exact-relation"
        ? (() => {
          const edge = edges.find((candidate) => candidate.id === selection.edgeId);
          const fromTheme = edge ? Object.values(model.themesByBook).flat().find((theme) => theme.nodeIds.includes(edge.from)) : undefined;
          return fromTheme?.id ?? null;
        })()
        : selection.kind === "node"
          ? selection.returnThemeId
          : null;
  const authoredNodeSequence = useMemo(() => {
    if (selection.kind !== "node") return null;
    const theme = Object.values(model.themesByBook).flat().find((candidate) => candidate.nodeIds.includes(selection.nodeId));
    if (!theme) return null;
    const index = theme.nodeIds.indexOf(selection.nodeId);
    if (index < 0) return null;
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    return {
      previous: theme.nodeIds.slice(0, index).map((nodeId) => nodeById.get(nodeId)).filter((node): node is KnowledgeNode => node !== undefined),
      next: theme.nodeIds.slice(index + 1).map((nodeId) => nodeById.get(nodeId)).filter((node): node is KnowledgeNode => node !== undefined),
    };
  }, [model.themesByBook, nodes, selection]);
  const openPanoramaNode = (nodeId: string): void => {
    const theme = Object.values(model.themesByBook).flat().find((candidate) => candidate.nodeIds.includes(nodeId));
    if (theme) onOpenNode(nodeId, { initialDisclosure: "sources", sequence: theme.nodeIds });
    else onOpenNode(nodeId, { initialDisclosure: "sources" });
  };
  const inspectorModel = useMemo(() => {
    const base = buildPanoramaInspectorModel({
      routeKey,
      selection,
      themesByBook: model.themesByBook,
      nodes,
      edges,
      sources,
      booksByKey: new Map(books.map((book) => [book.key, book])),
      viewIndex,
    });
    if (base.kind !== "node" || authoredNodeSequence === null) return base;
    return { ...base, previousNodes: authoredNodeSequence.previous, nextNodes: authoredNodeSequence.next };
  }, [authoredNodeSequence, books, edges, model.themesByBook, nodes, routeKey, selection, sources, viewIndex]);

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
              selectBrowsingTheme(themeId);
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
            <ThemeRelationMatrix matrix={model.matrix} edges={edges} onSelectTheme={selectBrowsingTheme} onSelectCell={selectBrowsingCell} />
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
            openPanoramaNode(nodeId);
          }}
          onBackToTheme={() => {
            const returnThemeId = selection.kind === "node" ? selection.returnThemeId : null;
            setSelection(returnThemeId ? { kind: "theme", themeId: returnThemeId } : { kind: "empty" });
            onClearNode();
          }}
          onOpenRelation={(edgeId, bookKeys) => {
            setSelection({ kind: "exact-relation", edgeId, bookKeys });
            onOpenRelation?.(edgeId, bookKeys);
          }}
          onClearRelation={() => {
            const edgeId = selection.kind === "exact-relation" ? selection.edgeId : null;
            const cell = edgeId ? model.matrix?.cells.find((candidate) => candidate.edgeIds.includes(edgeId)) : undefined;
            setSelection(cell ? { kind: "cell", cell } : { kind: "empty" });
            onClearRelation?.();
          }}
        />
      </div>
    </div>
  );
}
