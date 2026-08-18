import { describe, expect, it } from "vitest";
import { isolationPlanSchema, publicationDecisionSchema, type IsolationPlan } from "@bkg/schema";
import { fixtureToCompileInput, type CompileInput } from "../compile-input.js";
import { buildDistData } from "../emit-dist-data.js";
import { loadFixture } from "../load-fixture.js";
import { localSourceFingerprintsFor } from "../local-source-fingerprints.test-support.js";
import { buildIsolationPlan, projectCompileInput } from "./isolation.js";
import { applyPublicationStatus, evaluateRelease } from "./release-gate.js";

const FIXTURE = "fixtures/ui/publication";

async function loadInput(): Promise<CompileInput> {
  const input = fixtureToCompileInput(await loadFixture(FIXTURE));
  return { ...input, isolatedSourceRefs: [] };
}

function emptyPlan(): IsolationPlan {
  return isolationPlanSchema.parse({
    sourceRefs: [],
    nodeRefs: [],
    edgeRefs: [],
    synthesisRefs: [],
    invalidCanvasKeys: [],
    invalidMethodChainKeys: [],
    invalidModuleKeys: [],
    reasons: [],
  });
}

function isolate(input: CompileInput, ...sourceRefs: string[]) {
  const original = { ...input, isolatedSourceRefs: sourceRefs };
  const plan = buildIsolationPlan(original);
  return { original, plan, projected: projectCompileInput(original, plan) };
}

function reasonCodes(decision: ReturnType<typeof evaluateRelease>): string[] {
  return decision.reasons.map((reason) => reason.code);
}

describe("degraded publication release gate", () => {
  it("publishes normally without isolation and leaves maintenance status null", async () => {
    const input = await loadInput();
    const decision = evaluateRelease(input, input, emptyPlan());
    const data = buildDistData(input, {
      localSourceFingerprints: localSourceFingerprintsFor(input),
      portableExcerptPolicy: { portableQuoteMaxRatioPerBook: 1 },
    });

    expect(publicationDecisionSchema.parse(decision)).toEqual(decision);
    expect(decision).toEqual({
      status: "published",
      isolatedSourceCount: 0,
      isolatedNodeCount: 0,
      isolatedEdgeCount: 0,
      reasons: [],
    });
    expect(applyPublicationStatus(data, decision)).toEqual(data);
    expect(applyPublicationStatus(data, decision)).not.toBe(data);
    expect(data.collection.sourceMaintenanceStatus).toBeNull();
  });

  it("allows a normal formal publication when a surviving cross-book connection has no recommendation", async () => {
    const input = { ...(await loadInput()), dataOrigin: "formal_curation" as const };
    const decision = evaluateRelease(input, input, emptyPlan());

    expect(decision.status).toBe("published");
    expect(decision.reasons).not.toContainEqual({
      code: "connection_recommendation_missing",
      objectKey: input.connections.connections[0]!.key,
      detail: expect.any(String),
    });
  });

  it("blocks a formal publication when a declared connection recommendation is unresolved", async () => {
    const fixture = await loadInput();
    const input: CompileInput = {
      ...fixture,
      dataOrigin: "formal_curation",
      connections: {
        connections: fixture.connections.connections.map((connection, index) =>
          index === 0
            ? { ...connection, recommendedPresetKey: "does-not-exist" }
            : connection,
        ),
      },
    };
    const decision = evaluateRelease(input, input, emptyPlan());

    expect(decision.status).toBe("blocked");
    expect(decision.reasons).toContainEqual({
      code: "connection_recommendation_missing",
      objectKey: input.connections.connections[0]!.key,
      detail: expect.stringContaining("does-not-exist"),
    });
  });

  it("publishes degraded when only an optional Canvas is swallowed and policy floors survive", async () => {
    const input = await loadInput();
    const optionalOnly: CompileInput = {
      ...input,
      dataOrigin: "formal_curation",
      connections: {
        connections: input.connections.connections.map((connection) => ({
          ...connection,
          recommendedPresetKey: "optional-publication-preset",
        })),
      },
      views: {
        ...input.views,
        presets: input.views.presets.map((preset) =>
          preset.key === "optional-publication-preset" && preset.authoring === "canvas-preset"
            ? {
                ...preset,
                grouping: {
                  type: "custom" as const,
                  groups: [{ key: "alpha", title: "Alpha", order: 1, nodeKeys: ["publication-alpha/alpha-act"] }],
                },
                highlightEdgeKeys: [],
              }
            : preset,
        ),
      },
    };
    const { original, plan, projected } = isolate(optionalOnly, "publication-alpha/alpha-three");
    const decision = evaluateRelease(original, projected, plan);

    expect(projected.connections.connections[0]!.recommendedPresetKey).toBeUndefined();
    expect(projected.views.presets.map((preset) => preset.key)).not.toContain(
      "optional-publication-preset",
    );
    expect(projected.views.presets).toHaveLength(input.views.presets.length - 1);
    expect(decision.status).toBe("degraded");
    expect(decision.isolatedNodeCount).toBe(2);
    expect(reasonCodes(decision)).toEqual(["optional_presentation_isolated"]);
  });

  it.each([
    ["Canvas", "required-publication-preset", "invalidCanvasKeys"],
    ["MethodChain", "required-publication-chain", "invalidMethodChainKeys"],
  ] as const)("blocks when a required %s is isolated", async (_kind, key, planField) => {
    const input = await loadInput();
    const plan = { ...emptyPlan(), [planField]: [key] };
    const projected = {
      ...input,
      views: {
        ...input.views,
        presets: input.views.presets.filter((preset) => preset.key !== key),
        methodChains: input.views.methodChains.filter((chain) => chain.key !== key),
      },
    };

    const decision = evaluateRelease(input, projected, plan);

    expect(decision.status).toBe("blocked");
    expect(decision.reasons).toContainEqual({
      code: "required_presentation_isolated",
      objectKey: key,
      detail: expect.any(String),
    });
  });

  it("blocks when projected nodes fall below releasePolicy.minNodeCount", async () => {
    const input = await loadInput();
    const { original, plan, projected } = isolate(
      input,
      "publication-alpha/alpha-one",
      "publication-alpha/alpha-two",
      "publication-alpha/alpha-three",
    );
    const decision = evaluateRelease(original, projected, plan);

    expect(decision.status).toBe("blocked");
    expect(reasonCodes(decision)).toContain("node_count_below_floor");
  });

  it("blocks when cross-book edges fall below the configured floor", async () => {
    const input = await loadInput();
    const original = {
      ...input,
      collection: {
        ...input.collection,
        releasePolicy: { ...input.collection.releasePolicy, minCrossBookEdgeCount: 2 },
      },
    };
    const decision = evaluateRelease(original, original, emptyPlan());

    expect(decision.status).toBe("blocked");
    expect(reasonCodes(decision)).toContain("cross_book_edge_count_below_floor");
  });

  it.each([
    [1, 20, 20, "published"],
    [1, 19, 20, "blocked"],
    [0.8, 16, 20, "published"],
    [0.8, 15, 20, "blocked"],
  ] as const)("enforces chapter coverage floor %s for %s/%s chapters", async (floor, analyzed, parsed, status) => {
    const input = await loadInput();
    const withCoverage: CompileInput = {
      ...input,
      collection: {
        ...input.collection,
        releasePolicy: { ...input.collection.releasePolicy, minChapterDigestCoverageRatio: floor },
      },
      books: input.books.map((book) => ({
        ...book,
        chapterDigests: {
          durable: { state: "absent" as const, digests: [], lock: null },
          report: {
            schemaVersion: 1 as const,
            bookKey: book.manifest.bookKey,
            parsedChapterCount: parsed,
            analyzedChapterCount: analyzed,
            semanticUnitCount: analyzed,
            promotedNodeCount: 0,
            unavailableChapterCount: parsed - analyzed,
            coverageRatio: analyzed / parsed,
            chapters: Array.from({ length: parsed }, (_, index) => ({
              chapterKey: `ch${String(index + 1).padStart(2, "0")}`,
              state: index < analyzed ? "ready" as const : "unavailable" as const,
              chunkCount: index < analyzed ? 1 : 0,
              semanticUnitCount: index < analyzed ? 1 : 0,
              promotedNodeIds: [],
              zeroPromotionReason: index < analyzed ? "No reusable promotion." : null,
              digestPath: index < analyzed ? `books/${book.manifest.bookKey}/chapter-digests/ch${String(index + 1).padStart(2, "0")}.json` : null,
            })),
          },
        },
      })),
    };

    const decision = evaluateRelease(withCoverage, withCoverage, emptyPlan());
    expect(decision.status).toBe(status);
    expect(reasonCodes(decision).includes("chapter_digest_coverage_below_floor")).toBe(status === "blocked");
  });

  it("blocks when isolation reduces existing cross-book edges to zero even with a zero floor", async () => {
    const input = await loadInput();
    const zeroFloor = {
      ...input,
      collection: {
        ...input.collection,
        releasePolicy: { ...input.collection.releasePolicy, minCrossBookEdgeCount: 0 },
      },
    };
    const { original, plan, projected } = isolate(zeroFloor, "publication-alpha/alpha-two");
    const decision = evaluateRelease(original, projected, plan);

    expect(decision.status).toBe("blocked");
    expect(reasonCodes(decision)).toContain("cross_book_edges_eliminated");
  });

  it("blocks when the default Canvas preset is absent from the projection", async () => {
    const input = await loadInput();
    const projected = {
      ...input,
      views: {
        ...input.views,
        presets: input.views.presets.filter(
          (preset) => preset.key !== input.collection.defaultCanvasPresetKey,
        ),
      },
    };
    const decision = evaluateRelease(input, projected, {
      ...emptyPlan(),
      invalidCanvasKeys: [input.collection.defaultCanvasPresetKey],
    });

    expect(decision.status).toBe("blocked");
    expect(reasonCodes(decision)).toContain("default_canvas_preset_missing");
  });

  it("blocks when no usable presentation can enter the Router", async () => {
    const input = await loadInput();
    const noKnowledge: CompileInput = {
      ...input,
      collection: {
        ...input.collection,
        defaultCanvasPresetKey: "full-graph",
        releasePolicy: { minNodeCount: 0, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 },
      },
      books: input.books.map((book) => ({
        ...book,
        bookMap: { ...book.bookMap, themes: [], items: [], relations: [] },
      })),
      connections: { connections: [] },
      synthesis: { items: [] },
      views: { ...input.views, presets: [], methodChains: [] },
    };
    const decision = evaluateRelease(noKnowledge, noKnowledge, emptyPlan());

    expect(decision.status).toBe("blocked");
    expect(reasonCodes(decision)).toContain("router_has_no_presentation");
  });

  it("keeps dependency isolation collection-local", async () => {
    const first = await loadInput();
    const second = await loadInput();
    const { original, plan, projected } = isolate(first, "publication-alpha/alpha-three");

    expect(evaluateRelease(original, projected, plan).status).toBe("degraded");
    expect(evaluateRelease(second, second, emptyPlan()).status).toBe("published");
    expect(second.views.presets).toHaveLength(2);
  });

  it("applies only degraded status without mutating data and rejects blocked candidates", async () => {
    const input = await loadInput();
    const data = buildDistData(input, {
      localSourceFingerprints: localSourceFingerprintsFor(input),
      portableExcerptPolicy: { portableQuoteMaxRatioPerBook: 1 },
    });
    const degraded = publicationDecisionSchema.parse({
      status: "degraded",
      isolatedSourceCount: 1,
      isolatedNodeCount: 2,
      isolatedEdgeCount: 1,
      reasons: [{ code: "optional_presentation_isolated", objectKey: "optional", detail: "isolated" }],
    });
    const blocked = publicationDecisionSchema.parse({ ...degraded, status: "blocked" });

    const applied = applyPublicationStatus(data, degraded);
    expect(applied).not.toBe(data);
    expect(applied.collection).not.toBe(data.collection);
    expect(applied.collection.sourceMaintenanceStatus).toEqual({
      state: "degraded",
      isolatedNodeCount: 2,
      messageKey: "collection.sourceChanged",
    });
    expect(data.collection.sourceMaintenanceStatus).toBeNull();
    expect(() => applyPublicationStatus(data, blocked)).toThrow(/blocked/);
  });
});
