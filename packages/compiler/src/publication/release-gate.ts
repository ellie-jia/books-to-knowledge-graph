import {
  publicationDecisionSchema,
  type IsolationPlan,
  type PublicationDecision,
} from "@bkg/schema";
import type { CompileInput } from "../compile-input.js";
import type { DistData } from "../emit-dist-data.js";

type ReleaseReason = PublicationDecision["reasons"][number];

function compareCodePoints(left: string, right: string): number {
  const leftPoints = [...left];
  const rightPoints = [...right];
  const length = Math.min(leftPoints.length, rightPoints.length);
  for (let index = 0; index < length; index += 1) {
    const leftPoint = leftPoints[index]!.codePointAt(0)!;
    const rightPoint = rightPoints[index]!.codePointAt(0)!;
    if (leftPoint !== rightPoint) return leftPoint < rightPoint ? -1 : 1;
  }
  return leftPoints.length - rightPoints.length;
}

function sortedReasons(reasons: Iterable<ReleaseReason>): ReleaseReason[] {
  return [...reasons].sort((left, right) =>
    compareCodePoints(
      `${left.objectKey}\0${left.code}\0${left.detail}`,
      `${right.objectKey}\0${right.code}\0${right.detail}`,
    ),
  );
}

function knowledgeNodeCount(input: CompileInput): number {
  return input.books.reduce((count, book) => count + book.bookMap.items.length, 0) +
    input.synthesis.items.length;
}

function hasIsolation(plan: IsolationPlan): boolean {
  return plan.sourceRefs.length > 0 ||
    plan.nodeRefs.length > 0 ||
    plan.edgeRefs.length > 0 ||
    plan.invalidCanvasKeys.length > 0 ||
    plan.invalidMethodChainKeys.length > 0;
}

function requiredPresentationKeys(input: CompileInput): Map<string, "Canvas" | "MethodChain"> {
  return new Map([
    ...input.views.presets
      .filter((preset) => preset.requiredForRelease)
      .map((preset) => [preset.key, "Canvas"] as const),
    ...input.views.methodChains
      .filter((chain) => chain.requiredForRelease)
      .map((chain) => [chain.key, "MethodChain"] as const),
  ]);
}

function projectedPresentationKeys(input: CompileInput, nodeCount: number): Set<string> {
  return new Set([
    ...(nodeCount > 0 ? ["full-graph"] : []),
    ...input.views.presets.map((preset) => preset.key),
    ...input.views.methodChains.map((chain) => chain.key),
  ]);
}

/** Evaluate a publication projection without compiling or mutating either input. */
export function evaluateRelease(
  original: CompileInput,
  projected: CompileInput,
  plan: IsolationPlan,
): PublicationDecision {
  const reasons: ReleaseReason[] = [];
  const projectedNodeCount = knowledgeNodeCount(projected);
  const originalCrossBookEdgeCount = original.connections.connections.length;
  const projectedCrossBookEdgeCount = projected.connections.connections.length;
  const projectedPresentations = projectedPresentationKeys(projected, projectedNodeCount);
  const invalidPresentations = new Set([
    ...plan.invalidCanvasKeys,
    ...plan.invalidMethodChainKeys,
  ]);

  if (projected.dataOrigin === "formal_curation") {
    const originalConnections = new Map(
      original.connections.connections.map((connection) => [connection.key, connection]),
    );
    for (const connection of projected.connections.connections) {
      const recommendation = connection.recommendedPresetKey;
      const originalRecommendation = originalConnections.get(connection.key)?.recommendedPresetKey;
      const recommendationRemovedByIsolation =
        recommendation === undefined &&
        originalRecommendation !== undefined &&
        invalidPresentations.has(originalRecommendation);

      if (
        !recommendationRemovedByIsolation &&
        (recommendation === undefined || !projectedPresentations.has(recommendation))
      ) {
        reasons.push({
          code: "connection_recommendation_missing",
          objectKey: connection.key,
          detail: recommendation
            ? `Formal connection recommendation ${recommendation} is not available in the publication projection`
            : "Formal cross-book connection has no recommended Canvas or MethodChain target",
        });
      }
    }
  }

  for (const [key, kind] of requiredPresentationKeys(original)) {
    if (invalidPresentations.has(key) || !projectedPresentations.has(key)) {
      reasons.push({
        code: "required_presentation_isolated",
        objectKey: key,
        detail: `Required ${kind} ${key} is not complete in the publication projection`,
      });
    }
  }

  if (projectedNodeCount < original.collection.releasePolicy.minNodeCount) {
    reasons.push({
      code: "node_count_below_floor",
      objectKey: original.routeKey,
      detail: `Projected node count ${projectedNodeCount} is below releasePolicy.minNodeCount ${original.collection.releasePolicy.minNodeCount}`,
    });
  }

  const requiredChapterCoverage = original.collection.releasePolicy.minChapterDigestCoverageRatio;
  if (requiredChapterCoverage > 0) {
    for (const book of projected.books) {
      const report = book.chapterDigests?.report;
      const ratio = report?.coverageRatio ?? 0;
      if (!report || report.parsedChapterCount === 0 || ratio < requiredChapterCoverage) {
        reasons.push({
          code: "chapter_digest_coverage_below_floor",
          objectKey: book.manifest.bookKey,
          detail: `Chapter Digest coverage ${ratio} is below releasePolicy.minChapterDigestCoverageRatio ${requiredChapterCoverage}`,
        });
      }
    }
  }

  if (
    projectedCrossBookEdgeCount < original.collection.releasePolicy.minCrossBookEdgeCount
  ) {
    reasons.push({
      code: "cross_book_edge_count_below_floor",
      objectKey: original.routeKey,
      detail: `Projected cross-book edge count ${projectedCrossBookEdgeCount} is below releasePolicy.minCrossBookEdgeCount ${original.collection.releasePolicy.minCrossBookEdgeCount}`,
    });
  }

  if (originalCrossBookEdgeCount > 0 && projectedCrossBookEdgeCount === 0) {
    reasons.push({
      code: "cross_book_edges_eliminated",
      objectKey: original.routeKey,
      detail: "The original collection had cross-book edges but the projection has none",
    });
  }

  const defaultPresetKey = original.collection.defaultCanvasPresetKey;
  const projectedCanvasKeys = new Set([
    ...(projectedNodeCount > 0 ? ["full-graph"] : []),
    ...projected.views.presets.map((preset) => preset.key),
  ]);
  if (plan.invalidCanvasKeys.includes(defaultPresetKey) || !projectedCanvasKeys.has(defaultPresetKey)) {
    reasons.push({
      code: "default_canvas_preset_missing",
      objectKey: defaultPresetKey,
      detail: `Default Canvas preset ${defaultPresetKey} is not available in the projection`,
    });
  }

  if (projectedPresentations.size === 0) {
    reasons.push({
      code: "router_has_no_presentation",
      objectKey: original.routeKey,
      detail: "No usable Canvas or MethodChain presentation remains for routing",
    });
  }

  if (reasons.length === 0 && hasIsolation(plan)) {
    const requiredKeys = requiredPresentationKeys(original);
    for (const key of [...invalidPresentations].sort(compareCodePoints)) {
      if (!requiredKeys.has(key)) {
        reasons.push({
          code: "optional_presentation_isolated",
          objectKey: key,
          detail: `Optional presentation ${key} was removed as a complete dependency unit`,
        });
      }
    }
  }

  return publicationDecisionSchema.parse({
    status: reasons.some((reason) => reason.code !== "optional_presentation_isolated")
      ? "blocked"
      : hasIsolation(plan)
        ? "degraded"
        : "published",
    isolatedSourceCount: plan.sourceRefs.length,
    isolatedNodeCount: plan.nodeRefs.length,
    isolatedEdgeCount: plan.edgeRefs.length,
    reasons: sortedReasons(reasons),
  });
}

/** Apply the public maintenance notice to an immutable DistData projection. */
export function applyPublicationStatus(
  data: DistData,
  decision: PublicationDecision,
): DistData {
  if (decision.status === "blocked") {
    throw new Error("Cannot apply publication status to a blocked candidate");
  }

  return {
    ...data,
    collection: {
      ...data.collection,
      sourceMaintenanceStatus: decision.status === "degraded"
        ? {
            state: "degraded",
            isolatedNodeCount: decision.isolatedNodeCount,
            messageKey: "collection.sourceChanged",
          }
        : null,
    },
  };
}
