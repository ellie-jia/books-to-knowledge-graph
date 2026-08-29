import {
  isolationPlanSchema,
  type IsolationPlan,
} from "@bkg/schema";
import type { CompileInput, PublicationProjection } from "../compile-input.js";
import type { ViewPreset } from "../views/load-views.js";

type IsolationReason = IsolationPlan["reasons"][number];

function sorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort();
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function refsIntersect(refs: readonly string[], removed: ReadonlySet<string>): boolean {
  return refs.some((ref) => removed.has(ref));
}

function presetNodeRefs(preset: ViewPreset, input: CompileInput): string[] {
  if (preset.authoring === "local-bridge") {
    return [
      ...preset.defaultContext.nodeKeys,
      ...preset.guide.steps.flatMap((step) => step.nodeKeys),
    ];
  }

  const refs = [...preset.focusNodeKeys];
  if (preset.grouping.type === "custom") {
    refs.push(...preset.grouping.groups.flatMap((group) => group.nodeKeys));
  }
  if (preset.grouping.type === "book-structure") {
    const themes = new Map<string, readonly string[]>(
      input.books.flatMap((book) =>
        book.bookMap.themes.map((theme) => [
          `${book.manifest.bookKey}/${theme.key}`,
          theme.itemRefs.map((itemKey) => `${book.manifest.bookKey}/${itemKey}`),
        ] as const),
      ),
    );
    refs.push(...preset.grouping.groupRefs.flatMap((groupRef) => themes.get(groupRef) ?? []));
  }
  refs.push(...preset.guide.steps.flatMap((step) => step.nodeKeys));
  return refs;
}

function presetEdgeRefs(preset: ViewPreset): string[] {
  if (preset.authoring === "local-bridge") {
    return [
      ...preset.coreEdgeKeys,
      ...preset.defaultContext.edgeKeys,
      ...preset.guide.steps.flatMap((step) => step.edgeKeys),
    ];
  }
  return [...preset.highlightEdgeKeys, ...preset.guide.steps.flatMap((step) => step.edgeKeys)];
}

function presetSourceRefs(preset: ViewPreset): string[] {
  return [
    ...preset.guide.steps.flatMap((step) => step.sourceRefs),
    ...preset.guide.conditions.flatMap((statement) => statement.sourceRefs),
    ...preset.guide.limitations.flatMap((statement) => statement.sourceRefs),
  ];
}

function methodNodeRefs(chain: CompileInput["views"]["methodChains"][number]): string[] {
  return [
    ...chain.entryNodeKeys,
    ...chain.steps.map((step) => step.nodeKey),
    ...chain.transitions.flatMap((transition) => [transition.from, transition.to]),
    ...chain.branches.flatMap((branch) => [branch.fromNodeKey, ...branch.nodeKeys]),
    ...chain.phases.flatMap((phase) => phase.nodeKeys),
    ...chain.guide.steps.flatMap((step) => step.nodeKeys),
  ];
}

function methodEdgeRefs(chain: CompileInput["views"]["methodChains"][number]): string[] {
  return [
    ...chain.transitions.map((transition) => transition.edgeKey),
    ...chain.branches.flatMap((branch) => branch.edgeKeys),
    ...chain.guide.steps.flatMap((step) => step.edgeKeys),
  ];
}

function methodSourceRefs(chain: CompileInput["views"]["methodChains"][number]): string[] {
  return [
    ...chain.guide.steps.flatMap((step) => step.sourceRefs),
    ...chain.guide.conditions.flatMap((statement) => statement.sourceRefs),
    ...chain.guide.limitations.flatMap((statement) => statement.sourceRefs),
  ];
}

function addReason(
  reasons: Map<string, IsolationReason>,
  code: string,
  objectKey: string,
  detail: string,
): void {
  const reason = { code, objectKey, detail };
  reasons.set(`${objectKey}\0${code}\0${detail}`, reason);
}

/** Compute the complete semantic dependency closure without consulting runtime IDs. */
export function buildIsolationPlan(input: CompileInput): IsolationPlan {
  const sourceRefs = new Set(input.isolatedSourceRefs);
  const knownSources = new Set(
    input.books.flatMap((book) =>
      Object.keys(book.bookMap.sources).map((sourceLabel) => `${book.manifest.bookKey}/${sourceLabel}`),
    ),
  );
  for (const sourceRef of sourceRefs) {
    if (!knownSources.has(sourceRef)) throw new Error(`隔离 source ref 不存在：${sourceRef}`);
  }

  const nodeRefs = new Set<string>();
  const edgeRefs = new Set<string>();
  const synthesisRefs = new Set<string>();
  const invalidCanvasKeys = new Set<string>();
  const invalidMethodChainKeys = new Set<string>();
  const reasons = new Map<string, IsolationReason>();

  for (const sourceRef of sourceRefs) {
    addReason(reasons, "source_drift", sourceRef, `source ${sourceRef} 需要隔离`);
  }

  for (const book of input.books) {
    const bookKey = book.manifest.bookKey;
    for (const item of book.bookMap.items) {
      const itemRef = `${bookKey}/${item.key}`;
      const scopedSources = item.sourceRefs.map((source) => `${bookKey}/${source}`);
      if (refsIntersect(scopedSources, sourceRefs)) {
        nodeRefs.add(itemRef);
        addReason(reasons, "node_source_isolated", itemRef, `节点 ${itemRef} 引用了隔离来源`);
      }
    }
  }

  for (const book of input.books) {
    const bookKey = book.manifest.bookKey;
    for (const relation of book.bookMap.relations) {
      const edgeRef = `${bookKey}/${relation.key}`;
      const endpoints = [`${bookKey}/${relation.from}`, `${bookKey}/${relation.to}`];
      const evidence = relation.evidenceSourceRefs.map((source) => `${bookKey}/${source}`);
      if (refsIntersect(endpoints, nodeRefs) || refsIntersect(evidence, sourceRefs)) {
        edgeRefs.add(edgeRef);
        addReason(reasons, "edge_dependency_isolated", edgeRef, `边 ${edgeRef} 的端点或证据已隔离`);
      }
    }
  }
  for (const connection of input.connections.connections) {
    const edgeRef = `collection/${connection.key}`;
    if (
      refsIntersect([connection.from, connection.to], nodeRefs) ||
      refsIntersect(connection.evidenceSourceRefs, sourceRefs)
    ) {
      edgeRefs.add(edgeRef);
      addReason(reasons, "edge_dependency_isolated", edgeRef, `边 ${edgeRef} 的端点或证据已隔离`);
    }
  }

  for (const synthesis of input.synthesis.items) {
    const synthesisRef = `collection/${synthesis.key}`;
    if (refsIntersect(synthesis.supportedBy, nodeRefs)) {
      synthesisRefs.add(synthesisRef);
      nodeRefs.add(synthesisRef);
      addReason(
        reasons,
        "synthesis_support_isolated",
        synthesisRef,
        `综合节点 ${synthesisRef} 的 supportedBy 已隔离`,
      );
    }
  }

  for (const preset of input.views.presets) {
    if (
      refsIntersect(presetNodeRefs(preset, input), nodeRefs) ||
      refsIntersect(presetEdgeRefs(preset), edgeRefs) ||
      refsIntersect(presetSourceRefs(preset), sourceRefs)
    ) {
      invalidCanvasKeys.add(preset.key);
      addReason(
        reasons,
        "canvas_dependency_isolated",
        preset.key,
        `Canvas ${preset.key} 引用了隔离节点或边`,
      );
    }
  }
  for (const chain of input.views.methodChains) {
    if (
      refsIntersect(methodNodeRefs(chain), nodeRefs) ||
      refsIntersect(methodEdgeRefs(chain), edgeRefs) ||
      refsIntersect(methodSourceRefs(chain), sourceRefs)
    ) {
      invalidMethodChainKeys.add(chain.key);
      addReason(
        reasons,
        "method_chain_dependency_isolated",
        chain.key,
        `MethodChain ${chain.key} 引用了隔离节点或边`,
      );
    }
  }

  const invalidModuleKeys = new Set([...invalidCanvasKeys, ...invalidMethodChainKeys]);
  for (const moduleKey of invalidModuleKeys) {
    addReason(
      reasons,
      "module_dependency_isolated",
      moduleKey,
      `Skill module ${moduleKey} 跟随失效 presentation 隔离`,
    );
  }

  return isolationPlanSchema.parse({
    sourceRefs: sorted(sourceRefs),
    nodeRefs: sorted(nodeRefs),
    edgeRefs: sorted(edgeRefs),
    synthesisRefs: sorted(synthesisRefs),
    invalidCanvasKeys: sorted(invalidCanvasKeys),
    invalidMethodChainKeys: sorted(invalidMethodChainKeys),
    invalidModuleKeys: sorted(invalidModuleKeys),
    reasons: [...reasons.values()].sort((left, right) =>
      compareStrings(
        `${left.objectKey}\0${left.code}\0${left.detail}`,
        `${right.objectKey}\0${right.code}\0${right.detail}`,
      ),
    ),
  });
}

/** Build a publication-only projection; the authoritative curation input remains untouched. */
export function projectCompileInput(
  input: CompileInput,
  plan: IsolationPlan,
): PublicationProjection {
  const removedSources = new Set(plan.sourceRefs);
  const removedNodes = new Set(plan.nodeRefs);
  const removedEdges = new Set(plan.edgeRefs);
  const removedSynthesis = new Set(plan.synthesisRefs);
  const invalidCanvas = new Set(plan.invalidCanvasKeys);
  const invalidMethods = new Set(plan.invalidMethodChainKeys);

  const books = input.books.map((book) => {
    const bookKey = book.manifest.bookKey;
    const sources = Object.fromEntries(
      Object.entries(book.bookMap.sources).filter(
        ([sourceLabel]) => !removedSources.has(`${bookKey}/${sourceLabel}`),
      ),
    );
    const items = book.bookMap.items.filter((item) => !removedNodes.has(`${bookKey}/${item.key}`));
    const itemByKey = new Map(items.map((item) => [item.key, item]));
    const themes = book.bookMap.themes.flatMap((theme) => {
      const itemRefs = theme.itemRefs.filter((itemRef) => itemByKey.has(itemRef));
      if (itemRefs.length === 0) return [];
      const sourceRefs = sorted(itemRefs.flatMap((itemRef) => itemByKey.get(itemRef)!.sourceRefs));
      return [{ ...theme, sourceRefs, itemRefs }];
    });
    const relations = book.bookMap.relations.filter(
      (relation) => !removedEdges.has(`${bookKey}/${relation.key}`),
    );
    return {
      ...book,
      bookMap: { ...book.bookMap, sources, themes, items, relations },
    };
  });

  const remainingConnectionKeys = new Set(
    input.connections.connections
      .filter((connection) => !removedEdges.has(`collection/${connection.key}`))
      .map((connection) => connection.key),
  );
  const connections = {
    connections: input.connections.connections
      .filter((connection) => remainingConnectionKeys.has(connection.key))
      .map((connection) => {
        if (
          connection.recommendedPresetKey &&
          (invalidCanvas.has(connection.recommendedPresetKey) ||
            invalidMethods.has(connection.recommendedPresetKey))
        ) {
          const { recommendedPresetKey: _removed, ...withoutInvalidRecommendation } = connection;
          return withoutInvalidRecommendation;
        }
        return connection;
      }),
  };
  const synthesis = {
    items: input.synthesis.items.filter(
      (item) => !removedSynthesis.has(`collection/${item.key}`),
    ),
  };
  const overview = input.views.overview
    ? {
        ...input.views.overview,
        recommendedConnectionKeys: input.views.overview.recommendedConnectionKeys.filter((key) =>
          remainingConnectionKeys.has(key),
        ),
      }
    : null;

  return {
    ...input,
    books,
    connections,
    synthesis,
    views: {
      ...input.views,
      presets: input.views.presets.filter((preset) => !invalidCanvas.has(preset.key)),
      methodChains: input.views.methodChains.filter((chain) => !invalidMethods.has(chain.key)),
      overview,
    },
    isolatedSourceRefs: [] as const,
  };
}
