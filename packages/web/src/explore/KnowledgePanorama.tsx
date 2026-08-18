import type { BookRuntime, CanvasRuntimePreset, KnowledgeEdge, KnowledgeNode, SourceSpan, ViewIndex } from "@bkg/schema";
import type { ReactNode } from "react";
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
  onClearNode,
  activeBookKeys = null,
  activeRelationId = null,
  activeRelationBookKeys = null,
  onOpenRelation,
  onClearRelation,
  nodeDetail,
  nodeDetailNodeId = null,
}: {
  readonly routeKey: string;
  /** 选中知识点时替换右侧面板的详情内容，由 ExplorePage 组装好传入。 */
  readonly nodeDetail?: ReactNode;
  readonly nodeDetailNodeId?: string | null;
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
    : { kind: "empty" });
  const appliedRelationRef = useRef<string | null>(null);
  const model = useMemo(() => buildPanoramaModel({ books, nodes, edges, preset, selectedBookKeys }), [books, edges, nodes, preset, selectedBookKeys]);

  const clearInspector = () => {
    setSelection({ kind: "empty" });
    onClearNode();
    onClearRelation?.();
  };

  const selectBrowsingTheme = (themeId: string): void => {
    if (selection.kind === "exact-relation" || activeRelationId !== null) onClearRelation?.();
    setSelection({ kind: "theme", themeId });
  };

  const selectBrowsingCell = (cell: NonNullable<typeof model.matrix>["cells"][number]): void => {
    if (selection.kind === "exact-relation" || activeRelationId !== null) onClearRelation?.();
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
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && selection.kind !== "empty") {
        event.preventDefault();
        clearInspector();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClearNode, selection.kind]);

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
        : null;
  const inspectorModel = useMemo(() => {
    return buildPanoramaInspectorModel({
      routeKey,
      selection,
      themesByBook: model.themesByBook,
      nodes,
      edges,
      sources,
      booksByKey: new Map(books.map((book) => [book.key, book])),
      viewIndex,
    });
  }, [books, edges, model.themesByBook, nodes, routeKey, selection, sources, viewIndex]);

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
              onClearNode();
            }}
          />
          {/* 矩阵留在这一栏里，与检查器并排：点一格之后说明就出现在右边同一屏内。
              挪出去占满页宽会让说明跑到视口之外。横向滚动是设计写明的行为
              （matrixDescription：可左右滑动查看全部主题列），行表头也是 sticky 的，
              不是需要消掉的缺陷。 */}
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
        {...(nodeDetail === undefined ? {} : { nodeDetail, nodeDetailNodeId })}
        routeKey={routeKey}
          onOpenNode={(nodeId) => {
            const theme = Object.values(model.themesByBook).flat().find((candidate) => candidate.nodeIds.includes(nodeId));
            onOpenNode(nodeId, { initialDisclosure: "sources", ...(theme ? { sequence: theme.nodeIds } : {}) });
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
