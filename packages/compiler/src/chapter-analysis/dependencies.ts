export type ChapterDependencyInput = {
  readonly sourceRefs: readonly string[];
  readonly promotedNodeRefs: readonly string[];
};

export type DependencyGraph = {
  readonly nodes: readonly {
    readonly key: string;
    readonly sourceRefs: readonly string[];
  }[];
  readonly edges: readonly {
    readonly key: string;
    readonly fromNodeKey: string;
    readonly toNodeKey: string;
    readonly sourceRefs: readonly string[];
  }[];
  readonly guides: readonly {
    readonly key: string;
    readonly nodeRefs: readonly string[];
  }[];
  readonly views: readonly {
    readonly key: string;
    readonly nodeRefs: readonly string[];
  }[];
};

export type ChapterDependencyClosure = {
  readonly sourceRefs: readonly string[];
  readonly nodeKeys: readonly string[];
  readonly edgeKeys: readonly string[];
  readonly guideKeys: readonly string[];
  readonly viewKeys: readonly string[];
};

function sorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

export function deriveChapterDependencyClosure(
  digest: ChapterDependencyInput,
  graph: DependencyGraph,
): ChapterDependencyClosure {
  const sourceRefs = new Set(digest.sourceRefs);
  const nodeKeys = new Set(digest.promotedNodeRefs);
  for (const node of graph.nodes) {
    if (node.sourceRefs.some((sourceRef) => sourceRefs.has(sourceRef))) nodeKeys.add(node.key);
  }

  const edgeKeys = new Set<string>();
  for (const edge of graph.edges) {
    if (
      nodeKeys.has(edge.fromNodeKey) ||
      nodeKeys.has(edge.toNodeKey) ||
      edge.sourceRefs.some((sourceRef) => sourceRefs.has(sourceRef))
    ) {
      edgeKeys.add(edge.key);
    }
  }
  const guideKeys = new Set(
    graph.guides
      .filter((guide) => guide.nodeRefs.some((nodeRef) => nodeKeys.has(nodeRef)))
      .map((guide) => guide.key),
  );
  const viewKeys = new Set(
    graph.views
      .filter((view) => view.nodeRefs.some((nodeRef) => nodeKeys.has(nodeRef)))
      .map((view) => view.key),
  );

  return {
    sourceRefs: sorted(sourceRefs),
    nodeKeys: sorted(nodeKeys),
    edgeKeys: sorted(edgeKeys),
    guideKeys: sorted(guideKeys),
    viewKeys: sorted(viewKeys),
  };
}
