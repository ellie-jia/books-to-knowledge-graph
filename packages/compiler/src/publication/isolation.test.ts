import { describe, expect, it } from "vitest";
import { isolationPlanSchema } from "@bkg/schema";
import { fixtureToCompileInput, type CompileInput } from "../compile-input.js";
import { buildBookRuntimes } from "../emit-book-runtime.js";
import { buildDistData } from "../emit-dist-data.js";
import { buildDistIndex } from "../emit-dist-index.js";
import { buildLocalSources } from "../emit-local-sources.js";
import { buildOverview } from "../emit-overview.js";
import { buildPublicationIdentityCandidates } from "../identity-ledger.js";
import { loadFixture } from "../load-fixture.js";
import { localSourceFingerprintsFor } from "../local-source-fingerprints.test-support.js";
import { validateOutputs } from "../validate-outputs.js";
import { buildCanvas } from "../views/emit-canvas.js";
import { buildMethodChains } from "../views/emit-method-chain.js";
import { buildViewIndex, presentationKeys } from "../views/emit-view-index.js";
import { buildIsolationPlan, projectCompileInput } from "./isolation.js";

const FIXTURE = "fixtures/ui/publication";

async function loadInput(): Promise<CompileInput> {
  const input = fixtureToCompileInput(await loadFixture(FIXTURE));
  return { ...input, isolatedSourceRefs: [] };
}

function isolate(input: CompileInput, ...sourceRefs: string[]) {
  const drifted = { ...input, isolatedSourceRefs: sourceRefs };
  const plan = buildIsolationPlan(drifted);
  return { plan, projected: projectCompileInput(drifted, plan) };
}

function build(input: CompileInput) {
  return buildDistData(input, {
    localSourceFingerprints: localSourceFingerprintsFor(input),
    portableExcerptPolicy: { portableQuoteMaxRatioPerBook: 1 },
  });
}

describe("publication source-drift isolation", () => {
  it("builds a stable, schema-valid closure for an optional preset source", async () => {
    const loaded = await loadInput();
    const input: CompileInput = {
      ...loaded,
      connections: {
        connections: loaded.connections.connections.map((connection) => ({
          ...connection,
          recommendedPresetKey: "optional-publication-preset",
        })),
      },
    };
    const { plan, projected } = isolate(input, "publication-alpha/alpha-one");

    expect(plan).toEqual({
      sourceRefs: ["publication-alpha/alpha-one"],
      nodeRefs: ["publication-alpha/alpha-observe"],
      edgeRefs: ["publication-alpha/observe-to-decide"],
      synthesisRefs: [],
      invalidCanvasKeys: ["optional-publication-preset"],
      invalidMethodChainKeys: ["required-publication-chain"],
      invalidModuleKeys: ["optional-publication-preset", "required-publication-chain"],
      reasons: expect.any(Array),
    });
    expect(isolationPlanSchema.parse(plan)).toEqual(plan);
    expect(buildIsolationPlan({ ...input, isolatedSourceRefs: [...input.isolatedSourceRefs, "publication-alpha/alpha-one", "publication-alpha/alpha-one"] })).toEqual(plan);
    expect(projected.views.presets.map((preset) => preset.key)).toEqual([
      "required-publication-preset",
    ]);
    expect(projected.views.methodChains).toEqual([]);
    expect(projected.connections.connections[0]!.recommendedPresetKey).toBeUndefined();
    expect(input.connections.connections[0]!.recommendedPresetKey).toBe(
      "optional-publication-preset",
    );
    expect(projected.isolatedSourceRefs).toEqual([]);
    expect(input.books[0]!.bookMap.items.map((item) => item.key)).toContain("alpha-observe");
  });

  it("records required Canvas and MethodChain invalidation without partially rewriting them", async () => {
    const input = await loadInput();
    const requiredCanvas = isolate(input, "publication-beta/beta-two");
    expect(requiredCanvas.plan.invalidCanvasKeys).toEqual([
      "optional-publication-preset",
      "required-publication-preset",
    ]);
    expect(requiredCanvas.plan.invalidMethodChainKeys).toEqual(["required-publication-chain"]);
    expect(requiredCanvas.projected.views.presets).toEqual([]);

    const middleStep = isolate(input, "publication-alpha/alpha-two");
    expect(middleStep.plan.invalidMethodChainKeys).toEqual(["required-publication-chain"]);
    expect(middleStep.projected.views.methodChains).toEqual([]);
  });

  it("drops recommendedPresetKey when it points at an invalidated MethodChain, not only an invalidated Canvas preset", async () => {
    const loaded = await loadInput();
    const input: CompileInput = {
      ...loaded,
      connections: {
        connections: loaded.connections.connections.map((connection) => ({
          ...connection,
          recommendedPresetKey: "required-publication-chain",
        })),
      },
    };
    const { plan, projected } = isolate(input, "publication-alpha/alpha-one");
    expect(plan.invalidMethodChainKeys).toEqual(["required-publication-chain"]);
    expect(projected.connections.connections[0]!.recommendedPresetKey).toBeUndefined();
    expect(input.connections.connections[0]!.recommendedPresetKey).toBe(
      "required-publication-chain",
    );

    // The connection survives isolation with a stripped recommendation: overview/ViewIndex
    // generation must keep working end to end and publish target: null, not throw on a
    // recommendedPresetKey that no longer resolves to anything.
    const data = build(projected);
    const canvas = await buildCanvas(projected, data);
    const methodChains = buildMethodChains(projected, data);
    const viewIndex = buildViewIndex(projected, canvas, methodChains);
    const overview = buildOverview(projected, data, viewIndex);
    const summary = overview.connections.find(
      (connection) => connection.connectionKey === projected.connections.connections[0]!.key,
    );
    expect(summary?.target).toBeNull();
  });

  it("removes a synthesis when any supported node is isolated", async () => {
    const input = await loadInput();
    const { plan, projected } = isolate(input, "publication-alpha/alpha-three");

    expect(plan.synthesisRefs).toEqual(["collection/combined-synthetic-action"]);
    expect(projected.synthesis.items).toEqual([]);
  });

  it("removes an evidence-only cross-book edge while retaining its endpoints", async () => {
    const input = await loadInput();
    const alpha = input.books[0]!;
    const source = alpha.bookMap.sources["alpha-three"]!;
    const withEvidenceOnlySource: CompileInput = {
      ...input,
      books: [
        {
          ...alpha,
          bookMap: {
            ...alpha.bookMap,
            sources: { ...alpha.bookMap.sources, "alpha-evidence": source },
          },
        },
        input.books[1]!,
      ],
      connections: {
        connections: input.connections.connections.map((connection) => ({
          ...connection,
          evidenceSourceRefs: ["publication-alpha/alpha-evidence", "publication-beta/beta-two"],
        })),
      },
    };
    const { plan, projected } = isolate(withEvidenceOnlySource, "publication-alpha/alpha-evidence");

    expect(plan.nodeRefs).toEqual([]);
    expect(plan.edgeRefs).toEqual(["collection/alpha-to-beta"]);
    expect(projected.connections.connections).toEqual([]);
    expect(projected.books[0]!.bookMap.items).toHaveLength(alpha.bookMap.items.length);
  });

  it("scopes a shared book source to one Collection projection", async () => {
    const first = await loadInput();
    const second: CompileInput = {
      ...first,
      routeKey: "second-collection--f00004",
      collection: {
        ...first.collection,
        id: "019c1e7b-6fc4-7c81-9d52-1f2e3d4c5b6b",
        name: "Second Collection",
        skill_name: "second-collection",
        slug: "second-collection",
        skillOutputPath: ".agents/skills/second-collection/",
      },
      views: { sourceFiles: [], presets: [], methodChains: [], overview: null },
    };

    const firstProjection = isolate(first, "publication-alpha/alpha-one").projected;
    const secondProjection = isolate(second).projected;
    expect(firstProjection.books[0]!.bookMap.items.map((item) => item.key)).not.toContain("alpha-observe");
    expect(secondProjection.books[0]!.bookMap.items.map((item) => item.key)).toContain("alpha-observe");
  });

  it("recomputes non-empty themes and passes the existing builders", async () => {
    const input = await loadInput();
    const { projected } = isolate(input, "publication-alpha/alpha-three");
    const alphaTheme = projected.books[0]!.bookMap.themes[0]!;

    expect(alphaTheme.itemRefs).toEqual(["alpha-observe", "alpha-decide"]);
    expect(alphaTheme.sourceRefs).toEqual(["alpha-one", "alpha-two"]);
    const data = build(projected);
    const localSources = buildLocalSources(projected);
    const bookRuntimes = await buildBookRuntimes(projected, data);
    const canvas = await buildCanvas(projected, data);
    const methods = buildMethodChains(projected, data);
    const viewIndex = buildViewIndex(projected, canvas, methods);
    const keys = presentationKeys(canvas, methods);
    const overview = buildOverview(projected, data, viewIndex);
    const distIndex = buildDistIndex([
      { input: projected, data, presentationCount: canvas.presets.length + methods.length },
    ]);
    const identity = buildPublicationIdentityCandidates(input, projected, data, {}, keys);
    expect(data.nodes.some((node) => node.title === "执行合成动作")).toBe(false);
    expect(canvas.presets.map((preset) => preset.key)).toContain("required-publication-preset");
    expect(methods.map((method) => method.key)).toContain("required-publication-chain");
    expect(localSources.books).toHaveLength(2);
    validateOutputs(
      data,
      localSources,
      bookRuntimes,
      overview,
      distIndex,
      identity,
      canvas,
      methods,
      viewIndex,
    );
  });

  it("drops a theme when all of its items are isolated", async () => {
    const input = await loadInput();
    const { projected } = isolate(
      input,
      "publication-alpha/alpha-one",
      "publication-alpha/alpha-two",
      "publication-alpha/alpha-three",
    );

    expect(projected.books[0]!.bookMap.themes).toEqual([]);
  });
});
