import { describe, expect, it } from "vitest";
import { fixtureToCompileInput, type CompileInput } from "./compile-input.js";
import { buildBookRuntimes } from "./emit-book-runtime.js";
import { buildDistData } from "./emit-dist-data.js";
import { buildDistIndex } from "./emit-dist-index.js";
import { buildLocalSources } from "./emit-local-sources.js";
import { buildOverview } from "./emit-overview.js";
import { buildIdentityCandidates } from "./identity-ledger.js";
import { loadFixture } from "./load-fixture.js";
import { localSourceFingerprintsFor } from "./local-source-fingerprints.test-support.js";
import { buildCollectionSkill, type SkillBuild } from "./skill/build-skill.js";
import { validateOutputs } from "./validate-outputs.js";
import type { ViewIndex } from "@bkg/schema";
import { buildCanvas } from "./views/emit-canvas.js";
import { buildMethodChains } from "./views/emit-method-chain.js";
import { buildViewIndex, presentationKeys } from "./views/emit-view-index.js";

const FIXTURE = "fixtures/ui/publication";

async function buildFullPipeline() {
  const input: CompileInput = { ...fixtureToCompileInput(await loadFixture(FIXTURE)), isolatedSourceRefs: [] };
  const data = buildDistData(input, {
    localSourceFingerprints: localSourceFingerprintsFor(input),
    portableExcerptPolicy: { portableQuoteMaxRatioPerBook: 1 },
  });
  const localSources = buildLocalSources(input);
  const bookRuntimes = await buildBookRuntimes(input, data);
  const canvas = await buildCanvas(input, data);
  const methodChains = buildMethodChains(input, data);
  const viewIndex = buildViewIndex(data, canvas, methodChains);
  const keys = presentationKeys(canvas, methodChains);
  const overview = buildOverview(input, data, viewIndex);
  const skill = buildCollectionSkill({ input, data, books: bookRuntimes, canvas, methodChains, viewIndex });
  const distIndex = buildDistIndex([
    { input, data, presentationCount: canvas.presets.length + methodChains.length, hasSkill: true },
  ]);
  const identityCandidates = buildIdentityCandidates(input, data, {}, keys);
  return { input, data, localSources, bookRuntimes, canvas, methodChains, viewIndex, overview, skill, distIndex, identityCandidates };
}

describe("validateOutputs (existing 9-argument contract)", () => {
  it("passes for a valid pipeline without publicationExtras", async () => {
    const p = await buildFullPipeline();
    expect(() =>
      validateOutputs(p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates, p.canvas, p.methodChains, p.viewIndex),
    ).not.toThrow();
  });

  it("rejects a theme inventory whose summary drifts from BookRuntime", async () => {
    const p = await buildFullPipeline();
    const first = p.overview.themeCoverage[0]!;
    const tamperedOverview = {
      ...p.overview,
      themeCoverage: p.overview.themeCoverage.map((theme) =>
        theme === first ? { ...theme, summary: "故意漂移的主题说明。它不应通过完整投影校验。" } : theme,
      ),
    };
    expect(() =>
      validateOutputs(p.data, p.localSources, p.bookRuntimes, tamperedOverview, p.distIndex, p.identityCandidates, p.canvas, p.methodChains, p.viewIndex),
    ).toThrow(/theme projection mismatch/);
  });

  it("rejects a missing theme from the complete overview inventory", async () => {
    const p = await buildFullPipeline();
    const tamperedOverview = { ...p.overview, themeCoverage: p.overview.themeCoverage.slice(1) };
    expect(() =>
      validateOutputs(p.data, p.localSources, p.bookRuntimes, tamperedOverview, p.distIndex, p.identityCandidates, p.canvas, p.methodChains, p.viewIndex),
    ).toThrow(/theme inventory/);
  });

  it("rejects every tampered ViewIndex discovery field and inventory change", async () => {
    const p = await buildFullPipeline();
    const first = p.viewIndex.entries[0]!;
    const tamperedEntries: Array<[string, ViewIndex["entries"]]> = [
      ["nodeIds", [{ ...first, nodeIds: [], nodeCount: 0 }]],
      ["nodeCount", [{ ...first, nodeCount: first.nodeCount + 1 }]],
      ["bookKeys", [{ ...first, bookKeys: [] }]],
      ["relationTypes", [{ ...first, relationTypes: [] }]],
      ["viewKey", [{ ...first, viewKey: "tampered-view" }]],
      ["presetKey", [{ ...first, presetKey: "tampered-preset" }]],
      ["title", [{ ...first, title: "篡改标题" }]],
      ["reason", [{ ...first, reason: "篡改理由" }]],
      ["priority", [{ ...first, priority: first.priority + 1 }]],
      ["requiredForRelease", [{ ...first, requiredForRelease: !first.requiredForRelease }]],
      ["quickAccess", [{ ...first, quickAccess: !first.quickAccess }]],
      ["kind", [{ ...first, kind: "full-graph" }]],
      ["conclusion", [{ ...first, conclusion: "篡改结论" }]],
      ["type", [{ ...first, type: "method-chain", presetKey: null, kind: null, conclusion: "篡改结论" }]],
    ];
    for (const [field, entries] of tamperedEntries) {
      expect(() => validateOutputs(
        p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates,
        p.canvas, p.methodChains, { ...p.viewIndex, entries },
      ), field).toThrow();
    }
    expect(() => validateOutputs(
      p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates,
      p.canvas, p.methodChains, { ...p.viewIndex, totalNodeCount: p.viewIndex.totalNodeCount + 1 },
    )).toThrow();
    expect(() => validateOutputs(
      p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates,
      p.canvas, p.methodChains, { ...p.viewIndex, entries: [...p.viewIndex.entries, first] },
    )).toThrow();
    expect(() => validateOutputs(
      p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates,
      p.canvas, p.methodChains, { ...p.viewIndex, entries: p.viewIndex.entries.slice(1) },
    )).toThrow();
  });

  it("rejects a tampered MethodChain node inventory and metadata", async () => {
    const p = await buildFullPipeline();
    const methodEntry = p.viewIndex.entries.find((entry) => entry.type === "method-chain")!;
    expect(() => validateOutputs(
      p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates,
      p.canvas, p.methodChains, {
        ...p.viewIndex,
        entries: p.viewIndex.entries.map((entry) => entry === methodEntry
          ? { ...entry, nodeIds: [], nodeCount: 0 }
          : entry),
      },
    )).toThrow();
  });
});

describe("validateOutputs publicationExtras", () => {
  it("accepts a valid Skill build: manifest, CollectionSkillManifest, and reference index", async () => {
    const p = await buildFullPipeline();
    expect(() =>
      validateOutputs(
        p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates, p.canvas, p.methodChains, p.viewIndex,
        { skill: p.skill },
      ),
    ).not.toThrow();
  });

  it("rejects a Skill whose CollectionSkillManifest.moduleKeys drifted from its actual module files", async () => {
    const p = await buildFullPipeline();
    const tampered: SkillBuild = {
      ...p.skill,
      collectionSkillManifest: { ...p.skill.collectionSkillManifest, moduleKeys: [...p.skill.collectionSkillManifest.moduleKeys, "phantom-module"] },
    };
    expect(() =>
      validateOutputs(
        p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates, p.canvas, p.methodChains, p.viewIndex,
        { skill: tampered },
      ),
    ).toThrow(/moduleKeys/);
  });

  it("rejects schema-valid Skill module metadata drift from the authoritative ViewIndex", async () => {
    const p = await buildFullPipeline();
    const first = p.skill.collectionSkillManifest.modules[0]!;
    const tampered: SkillBuild = {
      ...p.skill,
      collectionSkillManifest: {
        ...p.skill.collectionSkillManifest,
        modules: p.skill.collectionSkillManifest.modules.map((module) => module === first
          ? { ...module, title: "漂移标题" }
          : module),
      },
    };
    expect(() => validateOutputs(
      p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates, p.canvas, p.methodChains, p.viewIndex,
      { skill: tampered },
    )).toThrow(/canonical projection/);
  });

  it("rejects a Skill whose CollectionSkillManifest.files has an extra path not in the actual output", async () => {
    const p = await buildFullPipeline();
    const tampered: SkillBuild = {
      ...p.skill,
      collectionSkillManifest: {
        ...p.skill.collectionSkillManifest,
        files: [
          ...p.skill.collectionSkillManifest.files,
          { path: "phantom.md", mediaType: "text/markdown" as const },
        ].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0)),
      },
    };
    expect(() =>
      validateOutputs(
        p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates, p.canvas, p.methodChains, p.viewIndex,
        { skill: tampered },
      ),
    ).toThrow(/files/);
  });

  it("rejects a Skill whose CollectionSkillManifest.files is missing an actually produced path", async () => {
    const p = await buildFullPipeline();
    const tampered: SkillBuild = {
      ...p.skill,
      collectionSkillManifest: {
        ...p.skill.collectionSkillManifest,
        files: p.skill.collectionSkillManifest.files.filter((file) => file.path !== "SKILL.md"),
      },
    };
    expect(() =>
      validateOutputs(
        p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates, p.canvas, p.methodChains, p.viewIndex,
        { skill: tampered },
      ),
    ).toThrow();
  });

  it("rejects a Skill whose CollectionSkillManifest.files renamed a path relative to the actual output", async () => {
    const p = await buildFullPipeline();
    const tampered: SkillBuild = {
      ...p.skill,
      collectionSkillManifest: {
        ...p.skill.collectionSkillManifest,
        files: p.skill.collectionSkillManifest.files.map((file) =>
          file.path === "catalog.md" ? { ...file, path: "catalog-renamed.md" } : file,
        ).sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0)),
      },
    };
    expect(() =>
      validateOutputs(
        p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates, p.canvas, p.methodChains, p.viewIndex,
        { skill: tampered },
      ),
    ).toThrow(/files/);
  });

  it("rejects a Skill artifact manifest that fails its own schema", async () => {
    const p = await buildFullPipeline();
    const tampered: SkillBuild = { ...p.skill, manifest: { ...p.skill.manifest, manifestHash: "not-a-hash" as never } };
    expect(() =>
      validateOutputs(
        p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates, p.canvas, p.methodChains, p.viewIndex,
        { skill: tampered },
      ),
    ).toThrow();
  });

  it("accepts a schema-valid scan report and rejects a malformed one", async () => {
    const p = await buildFullPipeline();
    const validReport = { rulesVersion: "scan-rules-1", blockingFindingCount: 0, findingCount: 0, findings: [] };
    expect(() =>
      validateOutputs(
        p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates, p.canvas, p.methodChains, p.viewIndex,
        { scanReport: validReport },
      ),
    ).not.toThrow();

    expect(() =>
      validateOutputs(
        p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates, p.canvas, p.methodChains, p.viewIndex,
        { scanReport: { ...validReport, blockingFindingCount: 1 } }, // findings array says 0 blocking
      ),
    ).toThrow();
  });

  it("accepts a schema-valid build report and rejects a malformed one", async () => {
    const p = await buildFullPipeline();
    const validReport = {
      schemaVersion: 1,
      generatedAt: "2026-01-01T00:00:00.000Z",
      status: "published",
      publicationFingerprint: "pub_aaaaaaaaaaaa",
      inputSnapshotHash: `sha256:${"1".repeat(64)}`,
      outputManifestHash: `sha256:${"2".repeat(64)}`,
      collections: [],
      excerptBudget: { bookCount: 0, usedGraphemes: 0, maxGraphemes: 0 },
      securityScan: { rulesVersion: "scan-rules-1", blockingFindingCount: 0, findingCount: 0, findings: [] },
      versions: { node: "20.0.0", icu: "77.1", compiler: "1.2.0" },
    };
    expect(() =>
      validateOutputs(
        p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates, p.canvas, p.methodChains, p.viewIndex,
        { buildReport: validReport },
      ),
    ).not.toThrow();

    expect(() =>
      validateOutputs(
        p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates, p.canvas, p.methodChains, p.viewIndex,
        { buildReport: { ...validReport, status: "published", securityScan: { ...validReport.securityScan, blockingFindingCount: 1 } } },
      ),
    ).toThrow();
  });

  it("accepts a schema-valid source manifest and rejects a malformed one", async () => {
    const p = await buildFullPipeline();
    const validManifest = {
      schemaVersion: 2,
      collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
      sourceInputs: ["data/books/a.epub"],
      anchorResolverFingerprint: "resolver_aaaaaaaaaaaa",
      scannedAt: "2026-01-01T00:00:00.000Z",
      files: [
        {
          sourceKey: "book-a",
          relativePath: "data/books/a.epub",
          format: "epub",
          parserProfile: "epub-v1",
          parserFingerprint: "parser_35b539008452",
          parserDescriptorHash: `sha256:${"c".repeat(64)}`,
          size: 10,
          modifiedAt: "2026-01-01T00:00:00.000Z",
          sha256: `sha256:${"1".repeat(64)}`,
          bookKey: "book-a",
          sourceGranularity: "paragraph",
          traceabilityStatus: "ready",
        },
      ],
    };
    expect(() =>
      validateOutputs(
        p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates, p.canvas, p.methodChains, p.viewIndex,
        { sourceManifest: validManifest },
      ),
    ).not.toThrow();

    expect(() =>
      validateOutputs(
        p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates, p.canvas, p.methodChains, p.viewIndex,
        { sourceManifest: { ...validManifest, files: [] } }, // files requires min(1)
      ),
    ).toThrow();
  });

  it("ignores keys that were not supplied in publicationExtras", async () => {
    const p = await buildFullPipeline();
    expect(() =>
      validateOutputs(
        p.data, p.localSources, p.bookRuntimes, p.overview, p.distIndex, p.identityCandidates, p.canvas, p.methodChains, p.viewIndex,
        {},
      ),
    ).not.toThrow();
  });
});
