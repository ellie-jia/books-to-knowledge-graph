import { getCurationProfileContract, viewCurationFileSchema, type CurationProfile } from "@bkg/schema";

export type PresentationValidationInput = {
  readonly profile: CurationProfile;
  readonly bookKeys: readonly string[];
  readonly nodeRefs: ReadonlySet<string>;
  readonly guideRefs: ReadonlySet<string>;
  readonly views: readonly unknown[];
};

export function validatePresentations(input: PresentationValidationInput): void {
  const contract = getCurationProfileContract(input.profile);
  let authoredCanvas = 0;
  let methodChains = 0;
  for (const raw of input.views) {
    const view = viewCurationFileSchema.parse(raw);
    if (view.type === "canvas-preset") authoredCanvas += 1;
    if (view.type === "method-chain") methodChains += 1;
    const refs = view.type === "canvas-preset"
      ? [...view.focusNodeKeys, ...view.highlightEdgeKeys]
      : view.type === "local-bridges"
        ? view.bridges.flatMap((bridge) => [...bridge.coreEdgeKeys, ...bridge.defaultContext.nodeKeys])
        : view.type === "method-chain"
          ? [...view.steps.map((step) => step.nodeKey), ...view.transitions.flatMap((transition) => [transition.from, transition.to, transition.edgeKey]), ...view.branches.flatMap((branch) => [branch.fromNodeKey, ...branch.nodeKeys, ...branch.edgeKeys])]
          : [];
    for (const ref of refs) if (!input.nodeRefs.has(ref) && !input.guideRefs.has(ref)) throw new Error(`view 引用了未解析 ref：${ref}`);
    if (view.type !== "overview" && !input.guideRefs.has(view.type === "canvas-preset" ? view.key : view.type === "method-chain" ? view.key : view.bridges[0]!.key)) throw new Error("每个 authored view 必须有 guide");
  }
  if (authoredCanvas > contract.maxAuthoredCanvasViews) throw new Error("authored Canvas 超出 profile cap");
  if (methodChains > contract.maxMethodChains) throw new Error("MethodChain 超出 profile cap");
  if (input.bookKeys.length === 1 && input.views.some((view) => (view as { type?: string }).type === "local-bridges")) throw new Error("单书 Collection 不得有 bridge view");
}
