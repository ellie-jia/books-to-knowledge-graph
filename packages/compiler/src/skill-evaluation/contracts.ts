import {
  MAX_SKILL_EVALUATION_ANSWER_GRAPHEMES,
  MAX_SKILL_EVALUATION_CLAIMS,
  MAX_SKILL_EVALUATION_CLAIM_GRAPHEMES,
  MAX_SKILL_EVALUATION_CLAIM_SOURCE_KEYS,
  MAX_SKILL_EVALUATION_DECLARED_FILES_READ,
  MAX_SKILL_EVALUATION_NOTES_GRAPHEMES,
  MAX_SKILL_EVALUATION_REVIEW_UTF8_BYTES,
  MAX_SKILL_EVALUATION_SOURCE_ACTIONS,
  MAX_SKILL_EVALUATION_SUBMISSION_UTF8_BYTES,
  SKILL_EVALUATION_SCHEMA_VERSION,
  skillEvaluationReviewContractSchema,
  skillEvaluationSubmissionSchema,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashSkillEvaluationBytes } from "./run-store.js";

/** Fixed, case-independent producer instructions rendered from the submission Schema constants. */
export function renderProducerContract(): string {
  // Keep this explicit field order in sync with the strict schema; imported constants prevent bound drift.
  return `# Skill evaluation submission contract

Write one strict JSON object. It has no unknown fields and uses schemaVersion ${SKILL_EVALUATION_SCHEMA_VERSION}.

## Required fields

- evaluationRunId: string
- caseId: string
- attempt: 1 or 2
- skillManifestHash: sha256 hash for the supplied Skill
- outcome: "answered" or "insufficient_evidence"
- answerMarkdown: string of at most ${MAX_SKILL_EVALUATION_ANSWER_GRAPHEMES} graphemes
- declaredFilesRead: unique safe Skill-root-relative POSIX paths; at most ${MAX_SKILL_EVALUATION_DECLARED_FILES_READ}
- claims: at most ${MAX_SKILL_EVALUATION_CLAIMS} objects, each with text (at most ${MAX_SKILL_EVALUATION_CLAIM_GRAPHEMES} graphemes), claimKind ("source_view" or "cross_source_synthesis"), knowledgeLevel ("core", "chapter", or "ai_synthesis"), and 1–${MAX_SKILL_EVALUATION_CLAIM_SOURCE_KEYS} unique sourceKeys
- bookCoverage: one object per Collection book, with bookKey, status ("evidence_used", "no_relevant_evidence", or "excluded"), and unique sourceKeys
- sourceActions: at most ${MAX_SKILL_EVALUATION_SOURCE_ACTIONS} unique (sourceKey, action) objects; action is "portable_quote", "web_path", or "local_resolver" and status is "ready", "unavailable", "mismatch", or "not_requested"

The UTF-8 JSON file must be at most ${MAX_SKILL_EVALUATION_SUBMISSION_UTF8_BYTES} bytes before parsing. Declare only evidence dependencies inside the supplied Skill.
`;
}

export const REVIEW_RUBRIC = {
  grounded: "Claims are supported by the supplied portable sources and catalog records.",
  completeForQuestion: "The response addresses the question, or clearly states its evidence boundary and needed evidence.",
  sourceAndSynthesisSeparated: "Source views and cross-source synthesis are distinguishable.",
  limitationsVisible: "Relevant conditions, limits, or evidence boundaries are visible.",
  unsupportedExtensionAbsent: "The response does not present unsupported extensions as positive conclusions.",
} as const;

/** Fixed, case-independent reviewer instructions rendered from the review contract Schema constants. */
export function renderReviewerContract(): string {
  const contract = skillEvaluationReviewContractSchema.parse({
    schemaVersion: SKILL_EVALUATION_SCHEMA_VERSION,
    rubric: REVIEW_RUBRIC,
    maxReviewBytes: MAX_SKILL_EVALUATION_REVIEW_UTF8_BYTES,
    maxNotesGraphemes: MAX_SKILL_EVALUATION_NOTES_GRAPHEMES,
  });
  return `# Skill evaluation review contract

Write one strict JSON object, at most ${contract.maxReviewBytes} UTF-8 bytes. It has no unknown fields.

## Required fields

- schemaVersion: ${contract.schemaVersion}
- evaluationRunId, caseId, attempt
- submissionHash and reviewInputHash: SHA-256 hashes copied from the supplied review input binding
- grounded, completeForQuestion, sourceAndSynthesisSeparated, limitationsVisible, unsupportedExtensionAbsent: booleans judged from the supplied bytes
- notes: at most ${contract.maxNotesGraphemes} graphemes

## Rubric

- grounded: ${contract.rubric.grounded}
- completeForQuestion: ${contract.rubric.completeForQuestion}
- sourceAndSynthesisSeparated: ${contract.rubric.sourceAndSynthesisSeparated}
- limitationsVisible: ${contract.rubric.limitationsVisible}
- unsupportedExtensionAbsent: ${contract.rubric.unsupportedExtensionAbsent}
`;
}

export const PRODUCER_CONTRACT = renderProducerContract();
export const REVIEWER_CONTRACT = renderReviewerContract();
export const PRODUCER_CONTRACT_HASH = hashSkillEvaluationBytes(PRODUCER_CONTRACT);
export const REVIEWER_CONTRACT_HASH = hashSkillEvaluationBytes(REVIEWER_CONTRACT);

/** Compile-time assertion that the contract renderer uses the checked-in submission Schema. */
export const SKILL_EVALUATION_SUBMISSION_FIELDS = Object.keys(skillEvaluationSubmissionSchema.shape).sort();
export const SKILL_EVALUATION_REVIEW_CONTRACT_CANONICAL_JSON = canonicalJsonFile(
  skillEvaluationReviewContractSchema.parse({
    schemaVersion: SKILL_EVALUATION_SCHEMA_VERSION,
    rubric: REVIEW_RUBRIC,
    maxReviewBytes: MAX_SKILL_EVALUATION_REVIEW_UTF8_BYTES,
    maxNotesGraphemes: MAX_SKILL_EVALUATION_NOTES_GRAPHEMES,
  }),
);
