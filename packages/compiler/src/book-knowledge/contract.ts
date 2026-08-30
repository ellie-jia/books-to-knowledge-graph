import { z } from "zod";
import {
  generationContractCommonFieldsShape,
  promptBundleHashSchema,
} from "../generation-contract-common.js";
import { hashCanonical } from "../fingerprint.js";

/**
 * The complete Book Knowledge generation contract (ADR 0002/0004). `bookKnowledgeContractFingerprint`
 * feeds `requestKey = hash(packageId + fingerprint)` (plan "Honest LLM addressing"). Every field here
 * must change the fingerprint when it changes — that is what lets a prompt edit or model swap mint a
 * new request instead of silently reusing a stale sealed result.
 */

export const BOOK_KNOWLEDGE_GENERATION_CONTRACT_SCHEMA_VERSION = 1;

export const bookKnowledgeGenerationBudgetSchema = z
  .object({
    maxNodesPerBook: z.number().int().positive(),
    /** Every eligible chapter, always — this is the sole baseline budget (ADR 0002), no profiles. */
    chapterDigestCoverageRatio: z.literal(1),
  })
  .strict();

export const bookKnowledgePromptBundleHashesSchema = z
  .object({
    digest: promptBundleHashSchema,
    node: promptBundleHashSchema,
    relation: promptBundleHashSchema,
  })
  .strict();

export const bookKnowledgeGenerationContractSchema = z
  .object({
    schemaVersion: z.literal(BOOK_KNOWLEDGE_GENERATION_CONTRACT_SCHEMA_VERSION),
    promptBundleHashes: bookKnowledgePromptBundleHashesSchema,
    ...generationContractCommonFieldsShape,
    budget: bookKnowledgeGenerationBudgetSchema,
  })
  .strict();

export type BookKnowledgePromptBundleHashes = z.infer<typeof bookKnowledgePromptBundleHashesSchema>;
export type BookKnowledgeGenerationBudget = z.infer<typeof bookKnowledgeGenerationBudgetSchema>;
export type BookKnowledgeGenerationContract = z.infer<typeof bookKnowledgeGenerationContractSchema>;

/**
 * Rejects unknown fields (via `.parse`) and hashes canonical JSON — recursively sorted keys, no
 * timestamps, workspace paths, or run IDs anywhere in the contract shape above.
 */
export function bookKnowledgeContractFingerprint(contract: BookKnowledgeGenerationContract): string {
  return hashCanonical(bookKnowledgeGenerationContractSchema.parse(contract));
}
