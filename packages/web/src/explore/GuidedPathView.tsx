import { useTranslation } from "react-i18next";
import type { PathReadingModel, GuidedMethodBranch, MethodPathNode, PathTransition } from "./guided-reading-model.js";
import { GuidedCaveats } from "./GuidedCaveats.js";
import { GuidedEvidenceDisclosure } from "./GuidedEvidence.js";
import { GuidedReadingHeader } from "./GuidedReadingHeader.js";
import type { GuidedNodeRef } from "./view-guide-model.js";
import { relationTypeLabel } from "../i18n/relation-label.js";
import type { NodeDetailsOpenHandler } from "../components/NodeDetails.js";

export type GuidedPathViewProps = {
  readonly model: PathReadingModel;
  readonly onOpenNode: NodeDetailsOpenHandler;
};

function NodeIdentity({ node, onOpenNode, initialDisclosure = "sources" }: { readonly node: { id: string; title: string; book: { displayIndex: number; title: string } | null }; readonly onOpenNode: NodeDetailsOpenHandler; readonly initialDisclosure?: "sources" | "relations" }) {
  const bookIndex = node.book?.displayIndex;
  return <div className="guided-path-node-identity"><button type="button" className="guided-path-node-button" onClick={() => onOpenNode(node.id, { initialDisclosure })}><span className={`guided-path-number${bookIndex === undefined ? "" : ` guided-path-number--book-${bookIndex}`}`}>{bookIndex ?? "—"}</span><span className="guided-path-node-copy"><strong>{node.title}</strong><span className="guided-path-node-separator" aria-hidden="true"> · </span><small className="guided-source-meta">{node.book?.title ?? "综合结论"}</small></span></button></div>;
}

function ContextNode({ node, onOpenNode }: { readonly node: GuidedNodeRef; readonly onOpenNode: NodeDetailsOpenHandler }) {
  const bookIndex = node.book?.displayIndex;
  return <button type="button" className="guided-context-node-button" onClick={() => onOpenNode(node.id, { initialDisclosure: "sources" })}>
    <span className="guided-context-node-title">
      {bookIndex === undefined ? null : <span className={`guided-context-book guided-context-book--${bookIndex}`} aria-hidden="true">{bookIndex}</span>}
      <strong>{node.title}</strong>
    </span>
    <span className="guided-context-node-summary">{node.summary}</span>
  </button>;
}

function Transition({ item, bridge, t }: { readonly item: PathTransition; readonly bridge: boolean; readonly t: (key: string, options?: Record<string, unknown>) => string }) {
  return <aside className="guided-transition" aria-label={bridge ? t("common:guided.bridgeTransitionLabel") : t("common:guided.transitionLabel", { title: item.toNodeTitle })}>
    <div className="guided-transition-card">
      <div className="guided-transition-heading">
        <span className="guided-transition-label">{bridge ? t("common:guided.bridgeTransitionLabel") : t("common:guided.transitionLabel", { title: item.toNodeTitle })}</span>
        <span className="guided-transition-type">{relationTypeLabel(item.type, t)}</span>
        {item.crossBook ? <span className="guided-transition-cross-book">{t("common:guided.crossBookTransition", { from: item.fromBook?.title ?? "综合", to: item.toBook?.title ?? "综合" })}</span> : null}
      </div>
      <p className="guided-transition-explanation">{item.explanation}</p>
    </div>
  </aside>;
}

function Branch({ branch, onOpenNode, t }: { readonly branch: GuidedMethodBranch; readonly onOpenNode: NodeDetailsOpenHandler; readonly t: (key: string, options?: Record<string, unknown>) => string }) {
  return <details className="guided-branch">
    <summary>{t("common:guided.branchWhen", { when: branch.when })}</summary>
    <div className="guided-branch-body"><p className="guided-source-meta">{branch.fromNode.title}</p><ol>
      {branch.steps.map((step) => <li key={step.node.id} className="guided-branch-step"><NodeIdentity node={step.node} onOpenNode={onOpenNode} initialDisclosure={step.incomingTransition ? "relations" : "sources"} />{step.incomingTransition ? <Transition item={step.incomingTransition} bridge={false} t={t} /> : null}{step.branches.map((nested, index) => <Branch key={`${nested.when}-${index}`} branch={nested} onOpenNode={onOpenNode} t={t} />)}</li>)}
    </ol></div>
  </details>;
}

function MethodNode({ item, block, onOpenNode, t }: { readonly item: MethodPathNode; readonly block: PathReadingModel["blocks"][number]; readonly onOpenNode: NodeDetailsOpenHandler; readonly t: (key: string, options?: Record<string, unknown>) => string }) {
  return <div className="guided-method-node">
    {item.phase ? <h3 className="guided-method-phase">{t("common:guided.phaseLabel", { title: item.phase.title })}</h3> : null}
    <NodeIdentity node={item.node} onOpenNode={onOpenNode} initialDisclosure="sources" />
    {block.methodNodes[0] === item ? <div className="guided-path-explanation"><p className="guided-reading-prose">{block.explanation}</p><p className="guided-path-how-label">{t("common:guided.howLabel")}</p><ul className="guided-path-actions">{block.how.map((action) => <li key={action}>{action}</li>)}</ul><GuidedEvidenceDisclosure label={t("common:guided.pathEvidenceDisclosure")} why={block.why} sources={block.sources} /></div> : null}
    {item.branches.map((branch, index) => <Branch key={`${branch.when}-${index}`} branch={branch} onOpenNode={onOpenNode} t={t} />)}
    {item.transitionsAfter.map((transition) => <Transition key={transition.edgeId} item={transition} bridge={false} t={t} />)}
  </div>;
}

export function GuidedPathView({ model, onOpenNode }: GuidedPathViewProps) {
  const { t } = useTranslation();
  const translate = (key: string, options?: Record<string, unknown>) => options === undefined ? t(key) : t(key, options);
  const bridge = model.category === "cross-book";
  return <article className={`guided-reading guided-reading--${model.category}`}>
    <GuidedReadingHeader model={model} />
    <section className="guided-path-section" aria-labelledby="guided-path-title">
      <div className="guided-section-heading"><h2 id="guided-path-title" className="guided-section-title">{t(bridge ? "common:guided.bridgeHeading" : "common:guided.pathHeading")}</h2>{bridge ? <p className="guided-path-intro">{t("common:guided.bridgeIntro")}</p> : null}</div>
      <ol className="guided-path">
        {model.blocks.map((block) => <li className="guided-path-block" key={block.key}>
          <div className="guided-path-block-heading"><span className="guided-path-block-number" aria-hidden="true">{block.index + 1}</span><h3 className="guided-path-title">{block.title}</h3>{bridge ? null : <>{block.methodNodes[0] ? <span className={`guided-method-role guided-method-role--${block.methodNodes[0].role}`}>{t(`common:guided.role.${block.methodNodes[0].role}`)}</span> : null}{block.methodNodes.some((item) => item.isEntry) ? <span className="guided-method-entry">{t("common:guided.entryLabel")}</span> : null}</>}</div>
          {bridge ? <><div className="guided-path-nodes">{block.nodes.map((node) => <NodeIdentity key={node.id} node={node} onOpenNode={onOpenNode} />)}</div><p className="guided-path-explanation guided-reading-prose">{block.explanation}</p><p className="guided-path-how-label">{t("common:guided.howLabel")}</p><ul className="guided-path-actions">{block.how.map((action) => <li key={action}>{action}</li>)}</ul><GuidedEvidenceDisclosure label={translate("common:guided.pathEvidenceDisclosure")} why={block.why} sources={block.sources} />{block.transitionsAfter.map((item) => <Transition key={item.edgeId} item={item} bridge t={translate} />)}</> : <div className="guided-method-nodes">{block.methodNodes.map((item) => <MethodNode key={item.node.id} item={item} block={block} onOpenNode={onOpenNode} t={translate} />)}</div>}
        </li>)}
      </ol>
    </section>
    {bridge && model.contextNodes.length > 0 ? <section className="guided-context" aria-labelledby="guided-context-title"><h2 id="guided-context-title" className="guided-section-title">{t("common:guided.contextHeading")}</h2><p>{t("common:guided.contextIntro")}</p><ul>{model.contextNodes.map((node) => <li className="guided-context-node" key={node.id}><ContextNode node={node} onOpenNode={onOpenNode} /></li>)}</ul></section> : null}
    <GuidedCaveats conditions={model.conditions} limitations={model.limitations} />
  </article>;
}
