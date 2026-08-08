import { describe, expect, it } from "vitest";
import { hashCanonical } from "../fingerprint.js";
import {
  CHAPTER_DIGEST_MERGE_CONTRACT_VERSION,
  CHAPTER_DIGEST_PROMPT_CONTRACT_FINGERPRINT,
  DIGEST_CONTRACT_FINGERPRINT,
  DIGEST_CONTRACT_INPUT,
} from "./contract.js";

describe("chapter digest contract fingerprint", () => {
  it("is computed only from hashCanonical(DIGEST_CONTRACT_INPUT)", () => {
    expect(DIGEST_CONTRACT_FINGERPRINT).toBe(hashCanonical(DIGEST_CONTRACT_INPUT));
  });

  it("re-exports the prompt fingerprint and merge contract version from the same input", () => {
    expect(CHAPTER_DIGEST_PROMPT_CONTRACT_FINGERPRINT).toBe(DIGEST_CONTRACT_INPUT.promptContractFingerprint);
    expect(CHAPTER_DIGEST_MERGE_CONTRACT_VERSION).toBe(DIGEST_CONTRACT_INPUT.mergeContractVersion);
  });

  it.each([
    ["digestSchemaVersion", 2],
    ["requestSchemaVersion", 2],
    ["completionSchemaVersion", 2],
    ["promptContractFingerprint", "chapter-digest-prompt-2"],
    ["mergeContractVersion", "chapter-digest-merge-2"],
  ] as const)("changing %s alone changes the fingerprint", (field, changedValue) => {
    const mutated = { ...DIGEST_CONTRACT_INPUT, [field]: changedValue };
    expect(hashCanonical(mutated)).not.toBe(DIGEST_CONTRACT_FINGERPRINT);
  });

  it("is stable across repeated computation (no wall-clock or path input)", () => {
    expect(hashCanonical(DIGEST_CONTRACT_INPUT)).toBe(DIGEST_CONTRACT_FINGERPRINT);
    expect(hashCanonical({ ...DIGEST_CONTRACT_INPUT })).toBe(DIGEST_CONTRACT_FINGERPRINT);
  });
});
