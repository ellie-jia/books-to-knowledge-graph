import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { BookRuntime, KnowledgeEdge, KnowledgeNode } from "@bkg/schema";
import { CanvasLegend } from "./CanvasLegend.js";
import { DockedGuidedFigure } from "./DockedGuidedFigure.js";
import { GuidedCaveats } from "./GuidedCaveats.js";
import { GuidedEvidenceDisclosure } from "./GuidedEvidence.js";
import { GuidedReadingHeader } from "./GuidedReadingHeader.js";
import type { QuestionReadingModel } from "./guided-reading-model.js";
import { KnowledgeCanvas } from "./KnowledgeCanvas.js";
import { MobileKnowledgeCanvas } from "./MobileKnowledgeCanvas.js";
import { useMediaQuery } from "../hooks/use-media-query.js";
import type { NodeDetailsOpenHandler } from "../components/NodeDetails.js";

export type QuestionReadingViewProps = {
  readonly model: QuestionReadingModel;
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly books: readonly BookRuntime[];
  readonly onOpenNode: NodeDetailsOpenHandler;
};

export function QuestionReadingView({ model, nodes, edges, books, onOpenNode }: QuestionReadingViewProps) {
  const { t } = useTranslation();
  const isDesktop = useMediaQuery("(min-width: 48rem)");
  const [activeStepKey, setActiveStepKey] = useState<string | null>(null);
  const [figureNodeId, setFigureNodeId] = useState<string | null>(null);
  const readPairRef = useRef<HTMLDivElement | null>(null);
  const stepsRef = useRef<HTMLElement | null>(null);
  const activeIndex = model.steps.findIndex((step) => step.key === activeStepKey);
  const active = activeIndex >= 0 ? model.steps[activeIndex] : undefined;
  const guideFocus = active ? { nodeIds: new Set(active.nodes.map((node) => node.id)), edgeIds: new Set(active.edgeIds) } : undefined;
  const figureNode = figureNodeId ? nodes.find((node) => node.id === figureNodeId) : undefined;
  const authoredNodeIds = useMemo(() => (model.figurePreset.groups ?? []).flatMap((group) => group.nodeIds), [model.figurePreset.groups]);
  const openFigureNode = (nodeId: string) => setFigureNodeId((current) => current === nodeId ? null : nodeId);
  const canvasElement = isDesktop ? (
    <><KnowledgeCanvas preset={model.figurePreset} nodes={nodes} edges={edges} books={books} onOpenNode={openFigureNode} onOpenRelation={() => setFigureNodeId(null)} {...(guideFocus ? { guideFocus } : {})} ariaLabel={t("common:guided.figureTitle")} hidePresentationHeader compactLegend hideLegendDisclaimer hideFocusControls inlineRelationDetails visuallyHideRelationList />
    {figureNode ? <section className="guided-figure-node-detail" aria-live="polite"><strong>{figureNode.title}</strong><p>{figureNode.summary}</p><button type="button" onClick={() => onOpenNode(figureNode.id, { initialDisclosure: "sources", sequence: authoredNodeIds })}>{t("common:guided.openNodeDetails")}</button></section> : null}</>
  ) : (
    <><MobileKnowledgeCanvas preset={model.figurePreset} nodes={nodes} edges={edges} books={books} onOpenNode={onOpenNode} {...(guideFocus ? { guideFocus } : {})} ariaLabel={t("common:guided.figureTitle")} hideFocusControls /><CanvasLegend books={books.map((book) => ({ bookKey: book.key, displayIndex: book.displayIndex, title: book.title, colorToken: book.colorToken }))} hideDisclaimer /></>
  );
  return <article className="guided-reading guided-reading--question">
    <GuidedReadingHeader model={model} />
    <div ref={readPairRef} className="guided-question-readpair">
      <section ref={stepsRef} className="guided-question-steps" aria-labelledby="guided-question-steps-title">
        <div className="guided-section-heading"><h2 id="guided-question-steps-title" className="guided-section-title">{t("common:guided.stepsHeading")}</h2><p>{t("common:guided.questionStepHint")}</p></div>
        <ol className="guided-step-list">
          {model.steps.map((step, index) => <li key={step.key} className="guided-step">
            <button type="button" aria-pressed={step.key === activeStepKey} onClick={() => setActiveStepKey((current) => current === step.key ? null : step.key)}>
              <span className="guided-step-number">{index + 1}</span><span className="guided-step-title">{step.title}</span><span className="guided-step-explanation">{step.explanation}</span>
            </button>
            <GuidedEvidenceDisclosure label={t("common:guided.questionEvidenceDisclosure")} why={step.why} how={step.how} sources={step.sources} />
          </li>)}
        </ol>
      </section>
      <DockedGuidedFigure title={t("common:guided.figureTitle")} meta={active ? t("common:guided.figureActiveMeta", { step: activeIndex + 1, nodeCount: active.nodes.length }) : t("common:guided.figureMeta", { nodeCount: model.coverage.nodeCount, edgeCount: model.figurePreset.layoutEdgeIds.length, supportCount: model.figurePreset.supportLinks.length })} revealKey={activeStepKey} activationRegionRef={stepsRef} boundaryRef={readPairRef}>
        {canvasElement}
      </DockedGuidedFigure>
    </div>
    <p className="guided-figure-disclaimer">{t("common:canvas.legendSummaryDisclaimer")}</p>
    <GuidedCaveats conditions={model.conditions} limitations={model.limitations} />
  </article>;
}
