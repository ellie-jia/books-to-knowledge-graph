import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BookKnowledge, BookKnowledgeNode, BookKnowledgeNodeRef } from "@bkg/schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CollectionSynthesisGenerationContract } from "./contract.js";
import { collectionSynthesisRequestKey, synthesize, type SynthesisInputBook } from "./generate.js";

const dirs: string[] = [];
function workspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "collection-synthesis-generate-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function fakeHash(seed: string): string {
  return `sha256:${seed.repeat(64).slice(0, 64)}`;
}

const KNOWLEDGE_A = `bk_${"a".repeat(64)}`;
const KNOWLEDGE_B = `bk_${"b".repeat(64)}`;

const CONTRACT: CollectionSynthesisGenerationContract = {
  schemaVersion: 1,
  promptBundleHashes: { synthesis: fakeHash("4"), review: fakeHash("5") },
  provider: "anthropic",
  model: "claude-opus-5",
  generationParameters: { temperature: 0.2, seed: 7, maxOutputTokens: 16_000 },
  implementationVersion: "1.0.0",
  evidenceContractVersion: "1.0.0",
  outputLanguage: "zh",
  normalizationRules: "nfc-v1",
  budget: { maxThemes: 24, maxCrossBookRelations: 60, maxViewsPerKind: 8, coveragePolicy: "complete_with_deterministic_fallback" },
};

function node(itemKey: string, chapterKey: string): BookKnowledgeNode {
  return {
    itemKey,
    type: "method",
    title: itemKey,
    titleSource: "curated_label",
    summary: `${itemKey} 的摘要说明。`,
    chapterKey,
    evidenceRefs: [{ chapterKey, anchorIds: ["pa_1"] }],
  };
}

function bookKnowledge(itemKeys: readonly string[]): BookKnowledge {
  const nodes = itemKeys.map((itemKey) => node(itemKey, "ch01"));
  return {
    schemaVersion: 1,
    packageId: `pkg_${"1".repeat(64)}`,
    chapterDigests: [{ chapterKey: "ch01", summary: "章节摘要。", itemKeys: [...itemKeys] }],
    nodes,
    relations: [],
    coverage: { chapterCount: 1, coveredChapterCount: 1, nodeCount: nodes.length },
    generator: { contractFingerprint: "x", provider: "anthropic", model: "claude-test", generatedAt: "2026-08-28T00:00:00Z" },
  };
}

const BOOK_A: SynthesisInputBook = {
  bookSlug: "negotiation-strategy",
  title: "谈判策略",
  knowledgeId: KNOWLEDGE_A,
  knowledge: bookKnowledge(["verify-authority-first", "escalate-when-blocked"]),
};
const BOOK_B: SynthesisInputBook = {
  bookSlug: "harvard-course",
  title: "哈佛谈判术",
  knowledgeId: KNOWLEDGE_B,
  knowledge: bookKnowledge(["map-the-decision-chain"]),
};
const BOOKS = [BOOK_A, BOOK_B];

function allSortedKnowledgeNodeRefs(books: readonly SynthesisInputBook[]): BookKnowledgeNodeRef[] {
  const refs = books.flatMap((book) => book.knowledge.nodes.map((n) => ({ knowledgeId: book.knowledgeId, itemKey: n.itemKey })));
  return refs.sort((a, b) => `${a.knowledgeId}::${a.itemKey}`.localeCompare(`${b.knowledgeId}::${b.itemKey}`));
}

function placeEverythingDraft() {
  return vi.fn(async ({ focus }: { focus: string | null }) => ({
    overview: "两本书共同讨论如何在谈判中识别并接触真正有权力做决定的人。",
    themes: [
      {
        key: "authority",
        title: "权限核验",
        summary: "在投入谈判之前先确认对方权限。",
        memberRefs: [
          { knowledgeId: KNOWLEDGE_A, itemKey: "escalate-when-blocked" },
          { knowledgeId: KNOWLEDGE_A, itemKey: "verify-authority-first" },
          { knowledgeId: KNOWLEDGE_B, itemKey: "map-the-decision-chain" },
        ],
      },
    ],
    bookRoles: [
      { knowledgeId: KNOWLEDGE_A, role: "x", strengths: "x", boundaries: "x", uniqueMaterial: "x" },
      { knowledgeId: KNOWLEDGE_B, role: "x", strengths: "x", boundaries: "x", uniqueMaterial: "x" },
    ],
    crossBookRelations: [],
    views:
      focus !== null
        ? [
            {
              kind: "focus" as const,
              key: "focus-view",
              title: `聚焦：${focus}`,
              summary: "针对用户关注点的补充视图。",
              memberRefs: [{ knowledgeId: KNOWLEDGE_A, itemKey: "escalate-when-blocked" }],
            },
          ]
        : [],
  }));
}

describe("synthesize", () => {
  it("considers every pinned baseline node even when focus is supplied", async () => {
    const generate = placeEverythingDraft();
    const result = await synthesize({
      workspaceRoot: workspace(),
      collectionName: "谈判合集",
      knowledge: BOOKS,
      focus: "僵局",
      contract: CONTRACT,
      generate,
    });
    expect(result.coverage.baselineRefs).toEqual(allSortedKnowledgeNodeRefs(BOOKS));
    expect(result.views.some((view) => view.kind === "focus" && view.title.includes("僵局"))).toBe(true);
  });

  it("performs zero model calls on a request-key cache hit", async () => {
    const root = workspace();
    const options = {
      workspaceRoot: root,
      collectionName: "谈判合集",
      knowledge: BOOKS,
      contract: CONTRACT,
      generate: placeEverythingDraft(),
    };
    const first = await synthesize(options);
    const secondGenerate = placeEverythingDraft();
    const second = await synthesize({ ...options, generate: secondGenerate });
    expect(second).toEqual(first);
    expect(secondGenerate).not.toHaveBeenCalled();
  });

  it("regenerates when focus changes, and the baseline coverage still stays complete", async () => {
    const root = workspace();
    const withoutFocus = await synthesize({
      workspaceRoot: root,
      collectionName: "谈判合集",
      knowledge: BOOKS,
      contract: CONTRACT,
      generate: placeEverythingDraft(),
    });
    const withFocus = await synthesize({
      workspaceRoot: root,
      collectionName: "谈判合集",
      knowledge: BOOKS,
      focus: "僵局",
      contract: CONTRACT,
      generate: placeEverythingDraft(),
    });
    expect(
      collectionSynthesisRequestKey(
        BOOKS.map((b) => b.knowledgeId),
        CONTRACT,
        null,
      ),
    ).not.toBe(
      collectionSynthesisRequestKey(
        BOOKS.map((b) => b.knowledgeId),
        CONTRACT,
        "僵局",
      ),
    );
    expect(withFocus.coverage.baselineRefs).toEqual(withoutFocus.coverage.baselineRefs);
    expect(withFocus).not.toEqual(withoutFocus);
  });

  it("closes a model-left coverage gap through deterministic fallback rather than failing", async () => {
    const generate = vi.fn(async () => ({
      overview: "概览。",
      themes: [
        {
          key: "authority",
          title: "权限核验",
          summary: "x",
          memberRefs: [{ knowledgeId: KNOWLEDGE_A, itemKey: "verify-authority-first" }],
        },
      ],
      bookRoles: [
        { knowledgeId: KNOWLEDGE_A, role: "x", strengths: "x", boundaries: "x", uniqueMaterial: "x" },
        { knowledgeId: KNOWLEDGE_B, role: "x", strengths: "x", boundaries: "x", uniqueMaterial: "x" },
      ],
      crossBookRelations: [],
      views: [],
    }));
    const result = await synthesize({
      workspaceRoot: workspace(),
      collectionName: "谈判合集",
      knowledge: BOOKS,
      contract: CONTRACT,
      generate,
    });
    expect(result.coverage.unreachableRefs).toEqual([]);
    expect(result.coverage.fallbackAssignedRefs.length).toBeGreaterThan(0);
    expect(result.coverage.baselineRefs).toEqual(allSortedKnowledgeNodeRefs(BOOKS));
  });
});
