import { hashCanonical } from "../fingerprint.js";

export const DIGEST_CONTRACT_INPUT = {
  digestSchemaVersion: 1,
  requestSchemaVersion: 1,
  completionSchemaVersion: 1,
  promptContractFingerprint: "chapter-digest-prompt-1",
  mergeContractVersion: "chapter-digest-merge-1",
} as const;

export const CHAPTER_DIGEST_PROMPT_CONTRACT_FINGERPRINT =
  DIGEST_CONTRACT_INPUT.promptContractFingerprint;
export const CHAPTER_DIGEST_MERGE_CONTRACT_VERSION = DIGEST_CONTRACT_INPUT.mergeContractVersion;
export const DIGEST_CONTRACT_FINGERPRINT = hashCanonical(DIGEST_CONTRACT_INPUT);
