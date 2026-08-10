import type { BookRuntime, KnowledgeEdge, KnowledgeNode } from "@bkg/schema";
import type { CanvasRuntimeGroup, CanvasRuntimePreset } from "@bkg/schema/src/canvas-runtime.js";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { NodeCardModel } from "../components/KnowledgeNodeCard.js";
import { ThemeNodeGrid, type ThemeGroup } from "../components/ThemeNodeGrid.js";
import { relationTypeLabel } from "../i18n/relation-label.js";
import { buildCanvasModel } from "./canvas-model.js";
import { CanvasControls } from "./CanvasControls.js";
import { applyCanvasFocus, type CanvasFocus } from "./focus-model.js";

const ALL_FOCUS: CanvasFocus = { bookKey: null, bookKeys: null, provenance: null, relation: null };

/** Walks `parentGroupId` up to the root ancestor — the top-level book/custom group a node's mobile track belongs to. */
function topLevelGroupId(groupId: string, byId: ReadonlyMap<string, CanvasRuntimeGroup>): string {
  let current = byId.get(groupId);
  const seen = new Set<string>();
  while (current && current.parentGroupId !== null && !seen.has(current.id)) {
    seen.add(current.id);
    current = byId.get(current.parentGroupId);
  }
  return current?.id ?? groupId;
}

export type MobileKnowledgeCanvasProps = {
  readonly preset: CanvasRuntimePreset;
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly books: readonly BookRuntime[];
  readonly onOpenNode: (nodeId: string) => void;
};

/**
 * `< 48rem` degradation of the Canvas (规格 §6.4「移动呈现」): no `.react-flow` instance, no
 * canvas drag/zoom. The same `buildCanvasModel()`/`applyCanvasFocus()` pure functions the desktop
 * renderer uses drive a vertical reading order instead: description → focus controls → book/
 * semantic tracks (all cards, non-matching ones reordered after but never removed) → explicit
 * relation cards → a common-question support-synthesis card section.
 */
export function MobileKnowledgeCanvas({ preset, nodes, edges, books, onOpenNode }: MobileKnowledgeCanvasProps) {
  const { t } = useTranslation();
  const [focus, setFocus] = useState<CanvasFocus>(ALL_FOCUS);

  useEffect(() => {
    setFocus(ALL_FOCUS);
  }, [preset.key]);

  const nodesById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const edgesById = useMemo(() => new Map(edges.map((e) => [e.id, e])), [edges]);
  const bookByKey = useMemo(() => new Map(books.map((b) => [b.key, b])), [books]);
  const model = useMemo(() => buildCanvasModel(preset, nodesById, edgesById), [preset, nodesById, edgesById]);
  const relationTypes = useMemo(
    () => [
      ...new Set(
        model.edges
          .filter((edge) => edge.type !== "followed_by" && edge.type !== "branches_to")
          .map((edge) => edge.type),
      ),
    ],
    [model.edges],
  );
  const focusResult = useMemo(
    () =>
      applyCanvasFocus(
        nodes,
        edges,
        {
          focusNodeIds: model.focusNodeIds,
          highlightEdgeIds: model.highlightEdgeIds,
          dimNonFocus: model.dimNonFocus,
        },
        focus,
      ),
    [nodes, edges, model, focus],
  );

  const groupById = useMemo(() => new Map(model.groups.map((entry) => [entry.group.id, entry.group])), [model]);

  const tracks: ThemeGroup[] = useMemo(() => {
    const topGroups = model.groups
      .filter((entry) => entry.group.parentGroupId === null)
      .slice()
      .sort((a, b) => a.group.order - b.group.order);

    return topGroups
      .map((track) => {
        const trackNodes = model.nodes
          .filter((entry) => topLevelGroupId(entry.groupId, groupById) === track.group.id)
          // Non-matching nodes move after matching ones — reordered, never removed.
          .slice()
          .sort((a, b) => {
            const aMatch = focusResult.emphasizedNodeIds.has(a.node.id) ? 0 : 1;
            const bMatch = focusResult.emphasizedNodeIds.has(b.node.id) ? 0 : 1;
            return aMatch - bMatch;
          })
          .map(
            (entry): NodeCardModel => ({
              id: entry.node.id,
              type: entry.node.type,
              title: entry.node.title,
              summary: entry.node.summary,
              bookTitle: entry.node.bookKey !== null ? (bookByKey.get(entry.node.bookKey)?.title ?? null) : null,
              displayIndex: entry.node.bookKey !== null ? (bookByKey.get(entry.node.bookKey)?.displayIndex ?? null) : null,
              provenance: entry.node.provenance,
              titleSource: entry.node.titleSource,
              dimmed: !focusResult.emphasizedNodeIds.has(entry.node.id),
            }),
          );
        return { key: track.group.id, title: track.group.title, nodes: trackNodes };
      })
      .filter((track) => track.nodes.length > 0);
  }, [model, groupById, bookByKey, focusResult]);

  const canvasBooks = books.map((book) => ({
    bookKey: book.key,
    displayIndex: book.displayIndex,
    title: book.title,
    colorToken: book.colorToken,
  }));

  // F-18/F-19: same quantified filter feedback as the desktop canvas.
  const visibleNodeCount = model.nodes.filter((entry) => focusResult.emphasizedNodeIds.has(entry.node.id)).length;
  const totalNodeCount = model.nodes.length;
  const hasActiveFocus = focus.bookKeys !== null || focus.provenance !== null || focus.relation !== null;

  return (
    <div className="mobile-knowledge-canvas" data-testid="mobile-knowledge-canvas">
      {/* F-06: the ViewPicker overview button right above already shows this exact label on full-graph. */}
      <p className={preset.kind === "full-graph" ? "mobile-knowledge-canvas-title visually-hidden" : "mobile-knowledge-canvas-title"}>
        {preset.kind === "full-graph" ? t("common:explore.knowledgeOverviewLabel") : preset.title}
      </p>
      <p className="mobile-knowledge-canvas-reason">{preset.reason}</p>
      {preset.subject ? <p className="mobile-knowledge-canvas-subject">{preset.subject}</p> : null}
      <CanvasControls key={preset.key} focus={focus} onChange={setFocus} books={canvasBooks} relationTypes={relationTypes} />
      <div className="knowledge-canvas-status-row">
        <p className="knowledge-canvas-node-count">
          {t("common:canvas.nodeCountStat", { visible: visibleNodeCount, total: totalNodeCount })}
        </p>
        {hasActiveFocus ? (
          <button type="button" className="knowledge-canvas-reset-focus" onClick={() => setFocus(ALL_FOCUS)}>
            {t("common:canvas.resetFocus")}
          </button>
        ) : null}
      </div>

      {tracks.map((track) => (
        <div key={track.key} data-testid="mobile-knowledge-track">
          <ThemeNodeGrid themes={[track]} onOpenNode={onOpenNode} />
        </div>
      ))}

      <section
        aria-labelledby="mobile-relations-heading"
        className="mobile-knowledge-relations"
        data-testid="mobile-knowledge-relations"
      >
        <h3 id="mobile-relations-heading">{t("common:canvas.relationsCardHeading")}</h3>
        {model.edges.length === 0 ? (
          <p data-testid="mobile-relations-empty">{t("common:bookMap.noInternalRelations")}</p>
        ) : (
          <ul>
            {model.edges.map((edge) => (
              <li
                key={edge.id}
                className={!focusResult.emphasizedEdgeIds.has(edge.id) ? "mobile-knowledge-relation--dimmed" : undefined}
                data-dimmed={!focusResult.emphasizedEdgeIds.has(edge.id)}
              >
                <p>
                  {t("common:canvas.relationEntry", {
                    from: nodesById.get(edge.from)?.title ?? edge.from,
                    to: nodesById.get(edge.to)?.title ?? edge.to,
                    relation: relationTypeLabel(edge.type, t),
                    lineKind: edge.crossBook ? t("relations:lineCrossBook") : t("relations:lineInternal"),
                  })}
                </p>
                <p className="mobile-knowledge-relation-explanation">{edge.explanation}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {model.supportLinks.length > 0 ? (
        <section
          aria-labelledby="mobile-support-heading"
          className="mobile-knowledge-support"
          data-testid="mobile-knowledge-support"
        >
          <h3 id="mobile-support-heading">{t("common:canvas.supportHeading")}</h3>
          <ul>
            {model.supportLinks.map((link, index) => (
              <li key={index}>
                {t("common:canvas.supportEntry", {
                  from: nodesById.get(link.fromNodeId)?.title ?? link.fromNodeId,
                  to: nodesById.get(link.toSynthesisNodeId)?.title ?? link.toSynthesisNodeId,
                  lineKind: t("relations:lineSupport"),
                })}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
