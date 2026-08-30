import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bookKnowledgeNodeSchema, bookKnowledgeSchema } from "@bkg/schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RawChapterDigest } from "../agent-curation/chapter-digests.js";
import type { BookKnowledgeGenerationContract } from "./contract.js";
import { bookKnowledgeRequestKey, generateBookKnowledge } from "./generate.js";

const dirs: string[] = [];
function workspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "book-knowledge-generate-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const PACKAGE_ID = `pkg_${"a".repeat(64)}`;

function fakeHash(seed: string): string {
  return `sha256:${seed.repeat(64).slice(0, 64)}`;
}

const CONTRACT: BookKnowledgeGenerationContract = {
  schemaVersion: 1,
  promptBundleHashes: { digest: fakeHash("1"), node: fakeHash("2"), relation: fakeHash("3") },
  provider: "anthropic",
  model: "claude-opus-5",
  generationParameters: { temperature: 0.2, seed: 7, maxOutputTokens: 8_000 },
  implementationVersion: "1.0.0",
  evidenceContractVersion: "1.0.0",
  outputLanguage: "zh",
  normalizationRules: "nfc-v1",
  budget: { maxNodesPerBook: 100, chapterDigestCoverageRatio: 1 },
};

function chapterDigestFor(chapterKey: string): RawChapterDigest {
  return {
    chapterKey,
    summary: `${chapterKey} 的摘要。`,
    nodes: [
      {
        itemKey: `${chapterKey}-node`,
        type: "method",
        title: `${chapterKey} 的方法`,
        titleSource: "curated_label",
        summary: `来自 ${chapterKey} 的方法说明。`,
        evidenceRefs: [{ chapterKey, anchorIds: ["pa_1"] }],
      },
    ],
  };
}

function makeGenerators() {
  const generateChapter = vi.fn(async (chapterKey: string) => chapterDigestFor(chapterKey));
  const generateRelations = vi.fn(async () => []);
  return { generateChapter, generateRelations };
}

describe("generateBookKnowledge", () => {
  it("generates a complete baseline covering every chapter", async () => {
    const { generateChapter, generateRelations } = makeGenerators();
    const knowledge = await generateBookKnowledge({
      workspaceRoot: workspace(),
      packageId: PACKAGE_ID,
      chapters: [{ chapterKey: "ch01" }, { chapterKey: "ch02" }],
      contract: CONTRACT,
      generateChapter,
      generateRelations,
    });
    expect(knowledge.coverage).toEqual({ chapterCount: 2, coveredChapterCount: 2, nodeCount: 2 });
    expect(knowledge.nodes.map((node) => node.itemKey).sort()).toEqual(["ch01-node", "ch02-node"]);
    expect(generateChapter).toHaveBeenCalledTimes(2);
  });

  it("performs zero model calls on a request-key cache hit", async () => {
    const root = workspace();
    const options = {
      workspaceRoot: root,
      packageId: PACKAGE_ID,
      chapters: [{ chapterKey: "ch01" }],
      contract: CONTRACT,
      ...makeGenerators(),
    };
    const first = await generateBookKnowledge(options);

    const second = { ...makeGenerators() };
    const result = await generateBookKnowledge({ ...options, ...second });
    expect(result).toEqual(first);
    expect(second.generateChapter).not.toHaveBeenCalled();
    expect(second.generateRelations).not.toHaveBeenCalled();
  });

  it("regenerates when the contract fingerprint changes", async () => {
    const root = workspace();
    const first = await generateBookKnowledge({
      workspaceRoot: root,
      packageId: PACKAGE_ID,
      chapters: [{ chapterKey: "ch01" }],
      contract: CONTRACT,
      ...makeGenerators(),
    });
    const changedContract = { ...CONTRACT, model: "claude-sonnet-5" };
    const second = makeGenerators();
    const regenerated = await generateBookKnowledge({
      workspaceRoot: root,
      packageId: PACKAGE_ID,
      chapters: [{ chapterKey: "ch01" }],
      contract: changedContract,
      ...second,
    });
    expect(second.generateChapter).toHaveBeenCalledTimes(1);
    expect(regenerated.generator.model).toBe("claude-sonnet-5");
    expect(bookKnowledgeRequestKey(PACKAGE_ID, changedContract)).not.toBe(bookKnowledgeRequestKey(PACKAGE_ID, CONTRACT));
    expect(regenerated).not.toEqual(first);
  });

  it("propagates chapter assembly errors without sealing anything", async () => {
    const root = workspace();
    const generateChapter = vi.fn(async (chapterKey: string) => ({
      ...chapterDigestFor(chapterKey),
      nodes: [{ ...chapterDigestFor(chapterKey).nodes[0]!, evidenceRefs: [{ chapterKey: "ch99", anchorIds: ["pa_1"] }] }],
    }));
    const generateRelations = vi.fn(async () => []);
    await expect(
      generateBookKnowledge({
        workspaceRoot: root,
        packageId: PACKAGE_ID,
        chapters: [{ chapterKey: "ch01" }],
        contract: CONTRACT,
        generateChapter,
        generateRelations,
      }),
    ).rejects.toThrow();
    expect(
      await generateBookKnowledge({
        workspaceRoot: root,
        packageId: PACKAGE_ID,
        chapters: [{ chapterKey: "ch01" }],
        contract: CONTRACT,
        ...makeGenerators(),
      }),
    ).toBeTruthy();
  });
});

describe("rejects collection and runtime identities in reusable Book Knowledge", () => {
  function node(overrides: Partial<Record<string, unknown>> = {}) {
    return {
      itemKey: "verify-authority-first",
      type: "method",
      title: "先核验权限",
      titleSource: "curated_label",
      summary: "在深入谈判前先确认对方权限。",
      chapterKey: "ch01",
      evidenceRefs: [{ chapterKey: "ch01", anchorIds: ["pa_1"] }],
      ...overrides,
    };
  }
  function bookKnowledge(overrides: Partial<Record<string, unknown>> = {}) {
    return {
      schemaVersion: 1,
      packageId: PACKAGE_ID,
      chapterDigests: [{ chapterKey: "ch01", summary: "x", itemKeys: ["verify-authority-first"] }],
      nodes: [node()],
      relations: [],
      coverage: { chapterCount: 1, coveredChapterCount: 1, nodeCount: 1 },
      generator: { contractFingerprint: "x", provider: "anthropic", model: "claude-test", generatedAt: "2026-08-28T00:00:00Z" },
      ...overrides,
    };
  }

  it("rejects a Collection bookKey on the top-level object", () => {
    expect(bookKnowledgeSchema.safeParse({ ...bookKnowledge(), bookKey: "advantage" }).success).toBe(false);
  });

  it("rejects a Collection id on the top-level object", () => {
    expect(bookKnowledgeSchema.safeParse({ ...bookKnowledge(), collectionId: "col_x" }).success).toBe(false);
  });

  it("rejects a runtime node id on a node", () => {
    expect(bookKnowledgeNodeSchema.safeParse({ ...node(), nodeId: "n_advantage_1" }).success).toBe(false);
  });
});
