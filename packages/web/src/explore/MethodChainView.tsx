import type { BookRuntime, KnowledgeNode } from "@bkg/schema";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { KnowledgeNodeCard, type NodeCardModel } from "../components/KnowledgeNodeCard.js";
import { useMediaQuery } from "../hooks/use-media-query.js";
import type {
  MethodChainBranchView,
  MethodChainModel,
  MethodChainSection,
  MethodChainStepView,
  MethodChainTransitionView,
} from "./method-chain-model.js";

export type MethodChainViewProps = {
  readonly model: MethodChainModel;
  readonly books: readonly BookRuntime[];
  readonly onOpenNode: (nodeId: string) => void;
  readonly activeNodeIds?: ReadonlySet<string>;
};

function toCardModel(node: KnowledgeNode, bookByKey: ReadonlyMap<string, BookRuntime>): NodeCardModel {
  const book = node.bookKey !== null ? bookByKey.get(node.bookKey) : undefined;
  return {
    id: node.id,
    type: node.type,
    title: node.title,
    summary: node.summary,
    bookTitle: book?.title ?? null,
    displayIndex: book?.displayIndex ?? null,
    provenance: node.provenance,
    titleSource: node.titleSource,
  };
}

function StepCard({
  step,
  incomingTransitions = [],
  branchesByOriginNodeId,
  bookByKey,
  onOpenNode,
  activeNodeIds,
}: {
  step: MethodChainStepView;
  /** Only passed on mobile — desktop shows every transition in its own separate list instead. */
  incomingTransitions?: readonly MethodChainTransitionView[];
  branchesByOriginNodeId: ReadonlyMap<string, readonly MethodChainBranchView[]>;
  bookByKey: ReadonlyMap<string, BookRuntime>;
  onOpenNode: (nodeId: string) => void;
  activeNodeIds?: ReadonlySet<string>;
}) {
  const { t } = useTranslation();
  return (
    <li className={`method-chain-step${activeNodeIds?.has(step.node.id) ? " is-guide-active" : ""}`} data-role={step.role}>
      {incomingTransitions.map((transition) => (
        <p key={transition.edge.id} className="method-chain-transition-note">
          {transition.edge.explanation}
        </p>
      ))}
      {step.isEntry ? <span className="method-chain-step-entry">{t("common:methodChain.entryLabel")}</span> : null}
      <KnowledgeNodeCard node={toCardModel(step.node, bookByKey)} onOpen={onOpenNode} />
      <BranchesList
        branches={branchesByOriginNodeId.get(step.node.id) ?? []}
        branchesByOriginNodeId={branchesByOriginNodeId}
        bookByKey={bookByKey}
        onOpenNode={onOpenNode}
      />
    </li>
  );
}

function TransitionsList({ transitions }: { transitions: readonly MethodChainTransitionView[] }) {
  const { t } = useTranslation();
  if (transitions.length === 0) return null;
  return (
    <section
      className="method-chain-transitions"
      data-testid="method-chain-transitions"
      aria-labelledby="method-chain-transitions-heading"
    >
      <h3 id="method-chain-transitions-heading">{t("common:methodChain.transitionsHeading")}</h3>
      <ul>
        {transitions.map((transition) => (
          <li key={transition.edge.id}>
            {t("common:methodChain.transitionEntry", {
              from: transition.from.title,
              to: transition.to.title,
              explanation: transition.edge.explanation,
            })}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Every transition whose `.to` is this node — a mobile step can have more than one incoming link. */
function incomingTransitionsByNodeId(
  transitions: readonly MethodChainTransitionView[],
): ReadonlyMap<string, readonly MethodChainTransitionView[]> {
  const map = new Map<string, MethodChainTransitionView[]>();
  for (const transition of transitions) {
    const bucket = map.get(transition.to.id);
    if (bucket) bucket.push(transition);
    else map.set(transition.to.id, [transition]);
  }
  return map;
}

function BranchDisclosure({
  branch,
  branchesByOriginNodeId,
  bookByKey,
  onOpenNode,
  activeNodeIds,
}: {
  branch: MethodChainBranchView;
  branchesByOriginNodeId: ReadonlyMap<string, readonly MethodChainBranchView[]>;
  bookByKey: ReadonlyMap<string, BookRuntime>;
  onOpenNode: (nodeId: string) => void;
  activeNodeIds?: ReadonlySet<string>;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  return (
    <li className="method-chain-branch">
      <button
        type="button"
        className="method-chain-branch-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        {t("common:methodChain.branchDisclosureLabel", { when: branch.when })}
      </button>
      {expanded ? (
        <ol className="method-chain-branch-steps">
          {branch.steps.map((step) => (
            <li
              key={step.node.id}
              className={activeNodeIds?.has(step.node.id) ? "is-guide-active" : undefined}
            >
              {step.incomingEdge ? (
                <p className="method-chain-transition-note">{step.incomingEdge.explanation}</p>
              ) : null}
              <KnowledgeNodeCard node={toCardModel(step.node, bookByKey)} onOpen={onOpenNode} />
              <BranchesList
                branches={branchesByOriginNodeId.get(step.node.id) ?? []}
                branchesByOriginNodeId={branchesByOriginNodeId}
                bookByKey={bookByKey}
                onOpenNode={onOpenNode}
                {...(activeNodeIds ? { activeNodeIds } : {})}
              />
            </li>
          ))}
        </ol>
      ) : null}
    </li>
  );
}

function BranchesList({
  branches,
  branchesByOriginNodeId,
  bookByKey,
  onOpenNode,
  activeNodeIds,
}: {
  branches: readonly MethodChainBranchView[];
  branchesByOriginNodeId: ReadonlyMap<string, readonly MethodChainBranchView[]>;
  bookByKey: ReadonlyMap<string, BookRuntime>;
  onOpenNode: (nodeId: string) => void;
  activeNodeIds?: ReadonlySet<string>;
}) {
  const { t } = useTranslation();
  if (branches.length === 0) return null;
  const headingId = `method-chain-branches-heading-${branches[0]!.fromNode.id}`;
  return (
    <section className="method-chain-branches" aria-labelledby={headingId}>
      <h3 id={headingId}>{t("common:methodChain.branchesHeading")}</h3>
      <ul>
        {branches.map((branch, index) => (
          <BranchDisclosure
            key={`${branch.fromNode.id}:${branch.when}:${index}`}
            branch={branch}
            branchesByOriginNodeId={branchesByOriginNodeId}
            bookByKey={bookByKey}
            onOpenNode={onOpenNode}
            {...(activeNodeIds ? { activeNodeIds } : {})}
          />
        ))}
      </ul>
    </section>
  );
}

function DesktopSection({
  section,
  branchesByOriginNodeId,
  bookByKey,
  onOpenNode,
  activeNodeIds,
}: {
  section: MethodChainSection;
  branchesByOriginNodeId: ReadonlyMap<string, readonly MethodChainBranchView[]>;
  bookByKey: ReadonlyMap<string, BookRuntime>;
  onOpenNode: (nodeId: string) => void;
  activeNodeIds?: ReadonlySet<string>;
}) {
  const { t } = useTranslation();
  return (
    <div className="method-chain-section">
      {section.phaseTitle !== null ? <h3>{section.phaseTitle}</h3> : null}
      <div className="method-chain-columns" data-testid="method-chain-columns">
        {section.roleColumns.map((column) => (
          <div key={column.role} className="method-chain-column">
            <h4>{t(`knowledge:methodChainRole.${column.role}`)}</h4>
            <ul>
              {column.steps.map((step) => (
                <StepCard
                  key={step.node.id}
                  step={step}
                  branchesByOriginNodeId={branchesByOriginNodeId}
                  bookByKey={bookByKey}
                  onOpenNode={onOpenNode}
                  {...(activeNodeIds ? { activeNodeIds } : {})}
                />
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

function MobileSection({
  section,
  incomingByNodeId,
  branchesByOriginNodeId,
  bookByKey,
  onOpenNode,
  activeNodeIds,
}: {
  section: MethodChainSection;
  incomingByNodeId: ReadonlyMap<string, readonly MethodChainTransitionView[]>;
  branchesByOriginNodeId: ReadonlyMap<string, readonly MethodChainBranchView[]>;
  bookByKey: ReadonlyMap<string, BookRuntime>;
  onOpenNode: (nodeId: string) => void;
  activeNodeIds?: ReadonlySet<string>;
}) {
  return (
    <div className="method-chain-section">
      {section.phaseTitle !== null ? <h3>{section.phaseTitle}</h3> : null}
      <ol className="method-chain-steps-flat" data-testid="method-chain-steps">
        {section.steps.map((step) => (
          <StepCard
            key={step.node.id}
            step={step}
            incomingTransitions={incomingByNodeId.get(step.node.id) ?? []}
            branchesByOriginNodeId={branchesByOriginNodeId}
            bookByKey={bookByKey}
            onOpenNode={onOpenNode}
            {...(activeNodeIds ? { activeNodeIds } : {})}
          />
        ))}
      </ol>
    </div>
  );
}

/**
 * 独立方法链渲染器（规格 §6.6.2）：只画编译好的 steps/transitions/branches/phases，不调用
 * React Flow，不读 Canvas positions，也不把顺序推断为未声明的 edge——真实顺序完全来自
 * `transitions`。桌面按 role 分栏（原理/判断/方法/行动），配一份独立的转换说明列表；窄屏
 * 改为保持 `steps` 声明顺序的纵向列表，把每条 transition 的 explanation 显示在它连接的两步
 * 之间。phase 标题始终展开、没有折叠控件；branch 默认收起，用原生 button + aria-expanded
 * 的 disclosure 展开。
 */
export function MethodChainView({ model, books, onOpenNode, activeNodeIds }: MethodChainViewProps) {
  const isDesktop = useMediaQuery("(min-width: 48rem)");
  const bookByKey = new Map(books.map((book) => [book.key, book]));
  const incomingByNodeId = incomingTransitionsByNodeId(model.transitions);
  const branchesByOriginNodeId = new Map<string, MethodChainBranchView[]>();
  for (const branch of model.branches) {
    const bucket = branchesByOriginNodeId.get(branch.fromNode.id);
    if (bucket) bucket.push(branch);
    else branchesByOriginNodeId.set(branch.fromNode.id, [branch]);
  }

  return (
    <div className="method-chain-view" data-testid="method-chain-view">
      <h2>{model.title}</h2>
      <p className="method-chain-goal">{model.goal}</p>

      {model.sections.map((section) =>
        isDesktop ? (
          <DesktopSection
            key={section.key}
            section={section}
            branchesByOriginNodeId={branchesByOriginNodeId}
            bookByKey={bookByKey}
            onOpenNode={onOpenNode}
            {...(activeNodeIds ? { activeNodeIds } : {})}
          />
        ) : (
          <MobileSection
            key={section.key}
            section={section}
            incomingByNodeId={incomingByNodeId}
            branchesByOriginNodeId={branchesByOriginNodeId}
            bookByKey={bookByKey}
            onOpenNode={onOpenNode}
            {...(activeNodeIds ? { activeNodeIds } : {})}
          />
        ),
      )}

      {isDesktop ? <TransitionsList transitions={model.transitions} /> : null}
    </div>
  );
}
