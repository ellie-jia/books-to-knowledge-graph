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
import type { NodeDetailsOpenHandler } from "../components/NodeDetails.js";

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

/**
 * The desktop canvas visually clusters a track's nodes by theme sub-group (流程之力 / 架构之力 /
 * ...); the mobile track used to flatten straight to the book, losing that clustering entirely.
 * This resolves each node's *immediate* parent when that parent is a direct child of the track —
 * the one level of nesting every current preset kind actually uses — and falls back to the track
 * itself for anything shallower (no sub-theme) or deeper (unusual structure this deliberately
 * doesn't guess about, rather than risk mis-grouping it).
 */
function mobileSectionGroup(
  groupId: string,
  byId: ReadonlyMap<string, CanvasRuntimeGroup>,
  trackId: string,
): CanvasRuntimeGroup | undefined {
  const leaf = byId.get(groupId);
  if (!leaf || leaf.id === trackId) return undefined;
  return leaf.parentGroupId === trackId ? leaf : undefined;
}

export type MobileKnowledgeCanvasProps = {
  readonly preset: CanvasRuntimePreset;
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly books: readonly BookRuntime[];
  readonly onOpenNode: NodeDetailsOpenHandler;
  readonly guideFocus?: { readonly nodeIds: ReadonlySet<string>; readonly edgeIds: ReadonlySet<string> };
  readonly ariaLabel?: string;
  readonly hideFocusControls?: boolean;
};

/**
 * `< 48rem` degradation of the Canvas (规格 §6.4「移动呈现」): no `.react-flow` instance, no
 * canvas drag/zoom. The same `buildCanvasModel()`/`applyCanvasFocus()` pure functions the desktop
 * renderer uses drive a vertical reading order instead: description → focus controls → book/
 * semantic tracks (all cards, non-matching ones reordered after but never removed) → explicit
 * relation cards → a common-question support-synthesis card section.
 */
export function MobileKnowledgeCanvas({ preset, nodes, edges, books, onOpenNode, guideFocus, ariaLabel, hideFocusControls = false }: MobileKnowledgeCanvasProps) {
  const { t } = useTranslation();
  const [focus, setFocus] = useState<CanvasFocus>(ALL_FOCUS);

  useEffect(() => {
    setFocus(ALL_FOCUS);
  }, [preset.key]);

  const nodesById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const edgesById = useMemo(() => new Map(edges.map((e) => [e.id, e])), [edges]);
  const bookByKey = useMemo(() => new Map(books.map((b) => [b.key, b])), [books]);
  const model = useMemo(() => buildCanvasModel(preset, nodesById, edgesById), [preset, nodesById, edgesById]);
  const authoredNodeIds = useMemo(() => model.nodes.map((entry) => entry.node.id), [model.nodes]);
  const openNode = (nodeId: string): void => onOpenNode(nodeId, { sequence: authoredNodeIds });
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
    () => guideFocus
      ? { emphasizedNodeIds: new Set(guideFocus.nodeIds), emphasizedEdgeIds: new Set(guideFocus.edgeIds) }
      : applyCanvasFocus(
        nodes,
        edges,
        {
          focusNodeIds: model.focusNodeIds,
          highlightEdgeIds: model.highlightEdgeIds,
          dimNonFocus: model.dimNonFocus,
        },
        focus,
      ),
    [nodes, edges, model, focus, guideFocus],
  );

  const groupById = useMemo(() => new Map(model.groups.map((entry) => [entry.group.id, entry.group])), [model]);

  const tracks: readonly { readonly key: string; readonly title: string; readonly themes: readonly ThemeGroup[] }[] = useMemo(() => {
    const topGroups = model.groups
      .filter((entry) => entry.group.parentGroupId === null)
      .slice()
      .sort((a, b) => a.group.order - b.group.order);

    function cardsMatching(predicate: (entry: (typeof model.nodes)[number]) => boolean): NodeCardModel[] {
      return model.nodes
        .filter(predicate)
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
    }

    return topGroups
      .map((track) => {
        const trackId = track.group.id;
        const sectionsById = new Map<string, CanvasRuntimeGroup>();
        for (const entry of model.nodes) {
          if (topLevelGroupId(entry.groupId, groupById) !== trackId) continue;
          const section = mobileSectionGroup(entry.groupId, groupById, trackId);
          if (section) sectionsById.set(section.id, section);
        }
        const sections = [...sectionsById.values()].sort((a, b) => a.order - b.order);

        // F-05 follow-up: preserve the theme sub-clustering the desktop canvas shows (流程之力 /
        // 架构之力 / ...) as its own heading per section, instead of flattening straight to one
        // card list per book. Falls back to a single unlabeled section when there's no sub-theme
        // to show (mirrors the previous flat behavior exactly).
        const themes: ThemeGroup[] =
          sections.length > 0
            ? sections
                .map((section) => ({
                  key: section.id,
                  title: section.title,
                  nodes: cardsMatching(
                    (entry) =>
                      topLevelGroupId(entry.groupId, groupById) === trackId &&
                      mobileSectionGroup(entry.groupId, groupById, trackId)?.id === section.id,
                  ),
                }))
                .filter((theme) => theme.nodes.length > 0)
            : [{ key: trackId, title: track.group.title, nodes: cardsMatching((entry) => topLevelGroupId(entry.groupId, groupById) === trackId) }];

        return { key: trackId, title: track.group.title, themes };
      })
      .filter((track) => track.themes.some((theme) => theme.nodes.length > 0));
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
    <div className="mobile-knowledge-canvas" data-testid="mobile-knowledge-canvas" {...(ariaLabel ? { role: "region", "aria-label": ariaLabel } : {})}>
      {/* F-06: the panorama surface already shows this exact label on full-graph. */}
      <p className={preset.kind === "full-graph" ? "mobile-knowledge-canvas-title visually-hidden" : "mobile-knowledge-canvas-title"}>
        {preset.kind === "full-graph" ? t("common:explore.knowledgeOverviewLabel") : preset.title}
      </p>
      <p className="mobile-knowledge-canvas-reason">{preset.reason}</p>
      {preset.subject ? <p className="mobile-knowledge-canvas-subject">{preset.subject}</p> : null}
      {!hideFocusControls ? <>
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
      </> : null}

      {tracks.map((track) => {
        // The fallback single-theme case already carries the track's own title as its one
        // ThemeNodeGrid heading — a separate track heading above it would just repeat the same
        // text (the F-06 problem again). Only add one when there are real sub-theme sections to
        // introduce.
        const isFlatFallback = track.themes.length === 1 && track.themes[0]!.key === track.key;
        return (
          <div key={track.key} data-testid="mobile-knowledge-track">
            {isFlatFallback ? null : <h2 className="mobile-track-heading">{track.title}</h2>}
            <ThemeNodeGrid variant="canvas" themes={track.themes} onOpenNode={openNode} />
          </div>
        );
      })}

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
