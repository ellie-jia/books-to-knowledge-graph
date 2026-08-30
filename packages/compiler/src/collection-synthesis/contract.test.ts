import { describe, expect, it } from "vitest";
import {
  collectionSynthesisContractFingerprint,
  collectionSynthesisGenerationContractSchema,
  type CollectionSynthesisGenerationContract,
} from "./contract.js";

function fakeHash(seed: string): string {
  return `sha256:${seed.repeat(64).slice(0, 64)}`;
}

const BASE_CONTRACT: CollectionSynthesisGenerationContract = {
  schemaVersion: 1,
  promptBundleHashes: {
    synthesis: fakeHash("4"),
    review: fakeHash("5"),
  },
  provider: "anthropic",
  model: "claude-opus-5",
  generationParameters: { temperature: 0.2, seed: 7, maxOutputTokens: 16_000 },
  implementationVersion: "1.0.0",
  evidenceContractVersion: "1.0.0",
  outputLanguage: "zh",
  normalizationRules: "nfc-v1",
  budget: {
    maxThemes: 24,
    maxCrossBookRelations: 60,
    maxViewsPerKind: 8,
    coveragePolicy: "complete_with_deterministic_fallback",
  },
};

type Mutation = {
  readonly name: string;
  readonly mutate: (contract: CollectionSynthesisGenerationContract) => CollectionSynthesisGenerationContract;
};

const CONTRACT_MUTATIONS: readonly Mutation[] = [
  { name: "synthesis prompt bundle hash", mutate: (c) => ({ ...c, promptBundleHashes: { ...c.promptBundleHashes, synthesis: fakeHash("9") } }) },
  { name: "review prompt bundle hash", mutate: (c) => ({ ...c, promptBundleHashes: { ...c.promptBundleHashes, review: fakeHash("9") } }) },
  { name: "provider", mutate: (c) => ({ ...c, provider: "openai" }) },
  { name: "model", mutate: (c) => ({ ...c, model: "claude-sonnet-5" }) },
  { name: "temperature", mutate: (c) => ({ ...c, generationParameters: { ...c.generationParameters, temperature: 0.7 } }) },
  { name: "seed", mutate: (c) => ({ ...c, generationParameters: { ...c.generationParameters, seed: 42 } }) },
  { name: "maxOutputTokens", mutate: (c) => ({ ...c, generationParameters: { ...c.generationParameters, maxOutputTokens: 4_000 } }) },
  { name: "implementationVersion", mutate: (c) => ({ ...c, implementationVersion: "1.1.0" }) },
  { name: "evidenceContractVersion", mutate: (c) => ({ ...c, evidenceContractVersion: "1.1.0" }) },
  { name: "outputLanguage", mutate: (c) => ({ ...c, outputLanguage: "en" }) },
  { name: "normalizationRules", mutate: (c) => ({ ...c, normalizationRules: "nfc-v2" }) },
  { name: "budget.maxThemes", mutate: (c) => ({ ...c, budget: { ...c.budget, maxThemes: 12 } }) },
  { name: "budget.maxCrossBookRelations", mutate: (c) => ({ ...c, budget: { ...c.budget, maxCrossBookRelations: 30 } }) },
  { name: "budget.maxViewsPerKind", mutate: (c) => ({ ...c, budget: { ...c.budget, maxViewsPerKind: 4 } }) },
];

describe("collectionSynthesisContractFingerprint", () => {
  it.each(CONTRACT_MUTATIONS.map((m) => [m.name, m.mutate] as const))(
    "changes when %s changes",
    (_name, mutate) => {
      expect(collectionSynthesisContractFingerprint(mutate(BASE_CONTRACT))).not.toBe(
        collectionSynthesisContractFingerprint(BASE_CONTRACT),
      );
    },
  );

  it("is stable for an unchanged contract regardless of object identity", () => {
    const copy = JSON.parse(JSON.stringify(BASE_CONTRACT));
    expect(collectionSynthesisContractFingerprint(copy)).toBe(collectionSynthesisContractFingerprint(BASE_CONTRACT));
  });

  it("rejects an unknown field instead of silently ignoring it", () => {
    const withExtra = { ...BASE_CONTRACT, focus: "僵局" };
    expect(() => collectionSynthesisContractFingerprint(withExtra as CollectionSynthesisGenerationContract)).toThrow();
  });

  it("rejects a contract with an unexpected schema version", () => {
    const wrongVersion = { ...BASE_CONTRACT, schemaVersion: 2 };
    expect(collectionSynthesisGenerationContractSchema.safeParse(wrongVersion).success).toBe(false);
  });

  it("rejects a coverage policy other than the deterministic-fallback contract", () => {
    const wrongPolicy = { ...BASE_CONTRACT, budget: { ...BASE_CONTRACT.budget, coveragePolicy: "best_effort" } };
    expect(collectionSynthesisGenerationContractSchema.safeParse(wrongPolicy).success).toBe(false);
  });
});
