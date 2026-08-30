import { z } from "zod";
import {
  generationContractCommonFieldsShape,
  promptBundleHashSchema,
} from "../generation-contract-common.js";
import { hashCanonical } from "../fingerprint.js";

/**
 * The complete Collection Synthesis generation contract (ADR 0003/0004). Feeds
 * `synthesisRequestKey = hash(sorted knowledgeIds + fingerprint + optional focus)`.
 * Structurally the counterpart of `../book-knowledge/contract.ts`; kept as a separate module
 * because the two contracts invalidate independently (a synthesis-prompt edit must not force
 * every pinned book's baseline to regenerate, and vice versa).
 */

export const COLLECTION_SYNTHESIS_GENERATION_CONTRACT_SCHEMA_VERSION = 1;

export const collectionSynthesisGenerationBudgetSchema = z
  .object({
    maxThemes: z.number().int().positive(),
    maxCrossBookRelations: z.number().int().positive(),
    maxViewsPerKind: z.number().int().positive(),
    /** Every pinned baseline node must end up placed or deterministically fallback-assigned (ADR 0003). */
    coveragePolicy: z.literal("complete_with_deterministic_fallback"),
  })
  .strict();

export const collectionSynthesisPromptBundleHashesSchema = z
  .object({
    synthesis: promptBundleHashSchema,
    review: promptBundleHashSchema,
  })
  .strict();

export const collectionSynthesisGenerationContractSchema = z
  .object({
    schemaVersion: z.literal(COLLECTION_SYNTHESIS_GENERATION_CONTRACT_SCHEMA_VERSION),
    promptBundleHashes: collectionSynthesisPromptBundleHashesSchema,
    ...generationContractCommonFieldsShape,
    budget: collectionSynthesisGenerationBudgetSchema,
  })
  .strict();

export type CollectionSynthesisPromptBundleHashes = z.infer<typeof collectionSynthesisPromptBundleHashesSchema>;
export type CollectionSynthesisGenerationBudget = z.infer<typeof collectionSynthesisGenerationBudgetSchema>;
export type CollectionSynthesisGenerationContract = z.infer<typeof collectionSynthesisGenerationContractSchema>;

/**
 * Rejects unknown fields (via `.parse`) and hashes canonical JSON — recursively sorted keys, no
 * timestamps, workspace paths, or run IDs anywhere in the contract shape above.
 */
export function collectionSynthesisContractFingerprint(contract: CollectionSynthesisGenerationContract): string {
  return hashCanonical(collectionSynthesisGenerationContractSchema.parse(contract));
}
