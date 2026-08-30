import { describe, expect, it } from "vitest";
import {
  bookKnowledgeContractFingerprint,
  bookKnowledgeGenerationContractSchema,
  type BookKnowledgeGenerationContract,
} from "./contract.js";

function fakeHash(seed: string): string {
  return `sha256:${seed.repeat(64).slice(0, 64)}`;
}

const BASE_CONTRACT: BookKnowledgeGenerationContract = {
  schemaVersion: 1,
  promptBundleHashes: {
    digest: fakeHash("1"),
    node: fakeHash("2"),
    relation: fakeHash("3"),
  },
  provider: "anthropic",
  model: "claude-opus-5",
  generationParameters: { temperature: 0.2, seed: 7, maxOutputTokens: 8_000 },
  implementationVersion: "1.0.0",
  evidenceContractVersion: "1.0.0",
  outputLanguage: "zh",
  normalizationRules: "nfc-v1",
  budget: { maxNodesPerBook: 100, chapterDigestCoverageRatio: 1 },
};

type Mutation = { readonly name: string; readonly mutate: (contract: BookKnowledgeGenerationContract) => BookKnowledgeGenerationContract };

const CONTRACT_MUTATIONS: readonly Mutation[] = [
  { name: "digest prompt bundle hash", mutate: (c) => ({ ...c, promptBundleHashes: { ...c.promptBundleHashes, digest: fakeHash("9") } }) },
  { name: "node prompt bundle hash", mutate: (c) => ({ ...c, promptBundleHashes: { ...c.promptBundleHashes, node: fakeHash("9") } }) },
  { name: "relation prompt bundle hash", mutate: (c) => ({ ...c, promptBundleHashes: { ...c.promptBundleHashes, relation: fakeHash("9") } }) },
  { name: "provider", mutate: (c) => ({ ...c, provider: "openai" }) },
  { name: "model", mutate: (c) => ({ ...c, model: "claude-sonnet-5" }) },
  { name: "temperature", mutate: (c) => ({ ...c, generationParameters: { ...c.generationParameters, temperature: 0.7 } }) },
  { name: "seed", mutate: (c) => ({ ...c, generationParameters: { ...c.generationParameters, seed: 42 } }) },
  { name: "maxOutputTokens", mutate: (c) => ({ ...c, generationParameters: { ...c.generationParameters, maxOutputTokens: 4_000 } }) },
  { name: "implementationVersion", mutate: (c) => ({ ...c, implementationVersion: "1.1.0" }) },
  { name: "evidenceContractVersion", mutate: (c) => ({ ...c, evidenceContractVersion: "1.1.0" }) },
  { name: "outputLanguage", mutate: (c) => ({ ...c, outputLanguage: "en" }) },
  { name: "normalizationRules", mutate: (c) => ({ ...c, normalizationRules: "nfc-v2" }) },
  { name: "budget.maxNodesPerBook", mutate: (c) => ({ ...c, budget: { ...c.budget, maxNodesPerBook: 50 } }) },
];

describe("bookKnowledgeContractFingerprint", () => {
  it.each(CONTRACT_MUTATIONS.map((m) => [m.name, m.mutate] as const))(
    "changes when %s changes",
    (_name, mutate) => {
      expect(bookKnowledgeContractFingerprint(mutate(BASE_CONTRACT))).not.toBe(
        bookKnowledgeContractFingerprint(BASE_CONTRACT),
      );
    },
  );

  it("is stable for an unchanged contract regardless of object identity", () => {
    const copy = JSON.parse(JSON.stringify(BASE_CONTRACT));
    expect(bookKnowledgeContractFingerprint(copy)).toBe(bookKnowledgeContractFingerprint(BASE_CONTRACT));
  });

  it("is stable regardless of key insertion order", () => {
    const reordered = {
      budget: BASE_CONTRACT.budget,
      normalizationRules: BASE_CONTRACT.normalizationRules,
      outputLanguage: BASE_CONTRACT.outputLanguage,
      evidenceContractVersion: BASE_CONTRACT.evidenceContractVersion,
      implementationVersion: BASE_CONTRACT.implementationVersion,
      generationParameters: BASE_CONTRACT.generationParameters,
      model: BASE_CONTRACT.model,
      provider: BASE_CONTRACT.provider,
      promptBundleHashes: BASE_CONTRACT.promptBundleHashes,
      schemaVersion: BASE_CONTRACT.schemaVersion,
    } as BookKnowledgeGenerationContract;
    expect(bookKnowledgeContractFingerprint(reordered)).toBe(bookKnowledgeContractFingerprint(BASE_CONTRACT));
  });

  it("rejects an unknown field instead of silently ignoring it", () => {
    const withExtra = { ...BASE_CONTRACT, curationProfile: "deep" };
    expect(() => bookKnowledgeContractFingerprint(withExtra as BookKnowledgeGenerationContract)).toThrow();
  });

  it("rejects a contract with an unexpected schema version", () => {
    const wrongVersion = { ...BASE_CONTRACT, schemaVersion: 2 };
    expect(bookKnowledgeGenerationContractSchema.safeParse(wrongVersion).success).toBe(false);
  });

  it("rejects a malformed prompt bundle hash", () => {
    const malformed = { ...BASE_CONTRACT, promptBundleHashes: { ...BASE_CONTRACT.promptBundleHashes, digest: "not-a-hash" } };
    expect(bookKnowledgeGenerationContractSchema.safeParse(malformed).success).toBe(false);
  });
});
