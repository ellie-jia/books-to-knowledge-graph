import { describe, expect, it } from "vitest";
import { collectionSkillManifestSchema } from "./collection-skill-manifest.js";
import {
  artifactManifestSchema,
  buildReportSchema,
  PUBLICATION_TRANSACTION_SCHEMA_VERSION,
  PUBLICATION_TRANSACTION_SCHEMA_VERSIONS,
} from "./publication.js";
import { publicationSourceManifestSchema } from "./publication-source-manifest.js";

const hash = (letter: string) => `sha256:${letter.repeat(64)}`;

function sourceManifest() {
  return {
    schemaVersion: 2 as const,
    collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
    sourceInputs: ["data/books"], anchorResolverFingerprint: "resolver_a",
    scannedAt: "2026-07-31T12:00:00.000Z",
    files: [{
      sourceKey: "source-a", relativePath: "a.epub", format: "epub" as const, parserProfile: "epub-v1",
      parserFingerprint: "parser_a", parserDescriptorHash: hash("descriptor-a"),
      size: 1, modifiedAt: "2026-07-31T12:00:00.000Z", sha256: hash("a"), bookKey: "book-a",
      sourceGranularity: "paragraph" as const, traceabilityStatus: "ready" as const,
    }],
  };
}

function report() {
  return {
    schemaVersion: 1,
    generatedAt: "2026-07-31T12:00:00.000Z",
    status: "published",
    publicationFingerprint: "pub_123456789abc",
    inputSnapshotHash: hash("a"),
    outputManifestHash: hash("b"),
    collections: [
      {
        collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
        routeKey: "negotiation-strategy--a13f2c",
        isolatedSourceCount: 0,
        isolatedNodeCount: 0,
        isolatedEdgeCount: 0,
        nodeCount: 25,
        crossBookEdgeCount: 4,
        presentationCount: 8,
        skillManifestHash: hash("c"),
      },
    ],
    excerptBudget: { bookCount: 2, usedGraphemes: 3000, maxGraphemes: 6000 },
    securityScan: { rulesVersion: "scan-rules-1", blockingFindingCount: 0, findingCount: 0, findings: [] },
    versions: { node: "20.19.0", icu: "77.1", compiler: "1.2.0" },
  };
}

describe("publication schemas", () => {
  it("accepts a canonical published build report", () => {
    expect(() => buildReportSchema.parse(report())).not.toThrow();
  });

  it("rejects unknown fields, unsafe published reports, and invalid hashes", () => {
    expect(buildReportSchema.safeParse({ ...report(), unexpected: true }).success).toBe(false);
    expect(
      buildReportSchema.safeParse({
        ...report(),
        securityScan: {
          rulesVersion: "scan-rules-1",
          blockingFindingCount: 1,
          findingCount: 1,
          findings: [{ severity: "block", ruleId: "rule", path: "out.md", line: 1, message: "blocked" }],
        },
      }).success,
    ).toBe(false);
    expect(buildReportSchema.safeParse({ ...report(), inputSnapshotHash: "sha256:short" }).success).toBe(false);
  });

  it("requires unique artifact paths", () => {
    expect(
      artifactManifestSchema.safeParse({
        schemaVersion: 1,
        files: [
          { path: "a", bytes: 1, sha256: hash("a") },
          { path: "a", bytes: 2, sha256: hash("b") },
        ],
        manifestHash: hash("c"),
      }).success,
    ).toBe(false);
  });

  it("permits source-only or edge-only degraded isolation", () => {
    const degraded = report();
    degraded.status = "degraded";
    degraded.collections[0]!.isolatedSourceCount = 1;
    degraded.collections[0]!.isolatedEdgeCount = 2;
    expect(buildReportSchema.safeParse(degraded).success).toBe(true);
  });

  it("keeps source and skill manifests portable, sorted, and strict", () => {
    expect(
      publicationSourceManifestSchema.safeParse(sourceManifest()).success,
    ).toBe(true);
    expect(
      collectionSkillManifestSchema.safeParse({
        schemaVersion: 4,
        key: "publication-fixture", name: "Publication Fixture",
        collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3caa", sourceBookKeys: ["book-a", "book-b"],
        skillBrowsePath: "dist/skills/publication-fixture--f00003", entryFile: "SKILL.md",
        files: [
          { path: "SKILL.md", mediaType: "text/markdown" },
          { path: "agents/openai.yaml", mediaType: "application/yaml" },
          { path: "books/index.md", mediaType: "text/markdown" },
          { path: "catalog.md", mediaType: "text/markdown" },
          { path: "catalog/index.json", mediaType: "application/json" },
          { path: "glossary/index.md", mediaType: "text/markdown" },
          { path: "modules/first.md", mediaType: "text/markdown" },
          { path: "modules/index.md", mediaType: "text/markdown" },
          { path: "modules/second.md", mediaType: "text/markdown" },
          { path: "playbooks/index.md", mediaType: "text/markdown" },
          { path: "references/index.json", mediaType: "application/json" },
        ],
        moduleKeys: ["first", "second"],
        modules: [
          { moduleKey: "first", title: "First", category: "question", conclusion: "First conclusion.", webPath: "/collections/publication-fixture--f00003/explore/knowledge-canvas?preset=first" },
          { moduleKey: "second", title: "Second", category: "method", conclusion: "Second conclusion.", webPath: "/collections/publication-fixture--f00003/explore/second" },
        ],
        mode: "multi_book",
        capabilities: {
          fullChapterKnowledge: true, authoredReasoningModules: true, portableSourceQuotes: true,
          localSourceResolution: true, groundedQuestionAnswering: true, evidenceInsufficiency: true,
          crossBookRelations: true, crossBookComparison: true,
        },
        catalogPath: "catalog/index.json", moduleIndexPath: "modules/index.md", bookIndexPath: "books/index.md",
        glossaryIndexPath: "glossary/index.md", playbookIndexPath: "playbooks/index.md", sourceIndexPath: "references/index.json",
      }).success,
    ).toBe(true);
  });

  it("keeps sourceInputs in original expression order, rejecting only exact duplicates", () => {
    // sourceInputs 是用户原始输入表达式，不强制排序——只有 files[] 才要求按 relativePath 排序。
    expect(
      publicationSourceManifestSchema.safeParse({
        ...sourceManifest(), sourceInputs: ["z-input", "a-input"],
      }).success,
    ).toBe(true);
    expect(
      publicationSourceManifestSchema.safeParse({
        ...sourceManifest(), sourceInputs: ["same-input", "same-input"],
      }).success,
    ).toBe(false);
    expect(publicationSourceManifestSchema.safeParse({ ...sourceManifest(), files: [] }).success).toBe(false);
  });

  it("accepts two books in the same Collection with their own distinct sourceFormat/parserProfile/parserFingerprint (Task 9)", () => {
    const mixed = sourceManifest();
    const withPdf = {
      ...mixed,
      files: [
        ...mixed.files,
        {
          sourceKey: "source-b", relativePath: "b.pdf", format: "pdf" as const, parserProfile: "pdf-text-v1",
          parserFingerprint: "parser_b", parserDescriptorHash: hash("descriptor-b"),
          size: 2, modifiedAt: "2026-07-31T12:00:00.000Z", sha256: hash("b"), bookKey: "book-b",
          sourceGranularity: "paragraph" as const, traceabilityStatus: "ready" as const,
        },
      ],
    };
    expect(publicationSourceManifestSchema.safeParse(withPdf).success).toBe(true);
  });

  it("rejects a v1 (unversioned) manifest — schemaVersion is a required literal 2", () => {
    const { schemaVersion: _omitted, ...unversioned } = sourceManifest();
    expect(publicationSourceManifestSchema.safeParse(unversioned).success).toBe(false);
    expect(publicationSourceManifestSchema.safeParse({ ...sourceManifest(), schemaVersion: 1 }).success).toBe(false);
  });

  it("rejects an unrecognized format — no longer a free-form string guessed from a file extension", () => {
    const mixed = sourceManifest();
    expect(
      publicationSourceManifestSchema.safeParse({
        ...mixed,
        files: [{ ...mixed.files[0]!, format: "not-a-real-format" }],
      }).success,
    ).toBe(false);
  });
});

describe("PUBLICATION_TRANSACTION_SCHEMA_VERSION(S)", () => {
  it("the current version (used to seal every new journal) is the last entry in the accepted-versions list", () => {
    expect(PUBLICATION_TRANSACTION_SCHEMA_VERSIONS.at(-1)).toBe(PUBLICATION_TRANSACTION_SCHEMA_VERSION);
  });

  it("v1 (pre workflow-receipt target kind) is still an accepted version, for recovering a leftover journal sealed before this bump", () => {
    expect(PUBLICATION_TRANSACTION_SCHEMA_VERSIONS).toContain(1);
  });
});
