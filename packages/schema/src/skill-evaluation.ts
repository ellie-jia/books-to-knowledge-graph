import { z } from "zod";
import { skillCatalogEntrySchema } from "./collection-skill-catalog.js";
import { countGraphemes } from "./graphemes.js";
import { sha256Schema, semanticKeySchema } from "./primitives.js";
import { routeKeySchema } from "./runtime.js";
import { runIdSchema } from "./workflow-run.js";

export const SKILL_EVALUATION_SCHEMA_VERSION = 1 as const;

export const MAX_SKILL_EVALUATION_SUBMISSION_UTF8_BYTES = 262_144 as const;
export const MAX_SKILL_EVALUATION_ANSWER_GRAPHEMES = 12_000 as const;
export const MAX_SKILL_EVALUATION_CLAIMS = 64 as const;
export const MAX_SKILL_EVALUATION_CLAIM_GRAPHEMES = 800 as const;
export const MAX_SKILL_EVALUATION_CLAIM_SOURCE_KEYS = 16 as const;
// The formal exhaustive case traverses 66 chapter catalog leaves plus the
// orientation indexes. Keep the cap bounded, but large enough for that real
// dependency closure rather than the earlier synthetic 64-file assumption.
export const MAX_SKILL_EVALUATION_DECLARED_FILES_READ = 96 as const;
export const MAX_SKILL_EVALUATION_SOURCE_ACTIONS = 64 as const;
export const MAX_SKILL_EVALUATION_REVIEW_INPUT_UTF8_BYTES = 262_144 as const;
export const MAX_SKILL_EVALUATION_REVIEW_UTF8_BYTES = 32_768 as const;
export const MAX_SKILL_EVALUATION_NOTES_GRAPHEMES = 4_000 as const;
export const MAX_SKILL_EVALUATION_ISOLATION_FAILURES = 64 as const;

function hasUniqueKeys<T>(values: readonly T[], key: (value: T) => string): boolean {
  const seen = new Set<string>();
  for (const value of values) {
    const valueKey = key(value);
    if (seen.has(valueKey)) return false;
    seen.add(valueKey);
  }
  return true;
}

function uniqueArray<T extends z.ZodTypeAny>(schema: T, key: (value: z.infer<T>) => string, options: { min?: number; max?: number } = {}) {
  let array = z.array(schema);
  if (options.min !== undefined) array = array.min(options.min);
  if (options.max !== undefined) array = array.max(options.max);
  return array.superRefine((values, ctx) => {
    if (!hasUniqueKeys(values, key)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "数组不得包含重复值" });
    }
  });
}

function isSafeRelativePath(value: string): boolean {
  if (value.length === 0 || value.startsWith("/") || value.includes("\\") || value.includes("\0")) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) return false;
  const segments = value.split("/");
  return segments.every((segment) => segment.length > 0 && segment !== "." && segment !== ".." && segment !== ".git");
}

/** Safe, portable, Skill-root-relative POSIX path. */
export const skillEvaluationRelativePathSchema = z
  .string()
  .refine(isSafeRelativePath, "path 必须是安全的相对 POSIX 路径");

function isSafeReferencePath(value: string): boolean {
  return isSafeRelativePath(value) && value.split("/").every((segment) => semanticKeySchema.safeParse(segment).success);
}

/** Safe slash-delimited identifiers such as source keys and catalog entry keys. */
export const skillEvaluationReferencePathSchema = z
  .string()
  .refine(isSafeReferencePath, "reference 必须由安全的 semantic key segment 组成");

export const skillEvaluationSourceKeySchema = skillEvaluationReferencePathSchema.refine(
  (value) => value.split("/").length === 2,
  "sourceKey 必须由 bookKey/sourceId 组成",
);

/**
 * Lexically canonical POSIX absolute path. The compiler additionally verifies realpath/no-symlink
 * properties before execution; those filesystem facts cannot be established by a JSON schema.
 */
export function isCanonicalAbsoluteExecutionPath(value: string): boolean {
  if (value.length < 2 || !value.startsWith("/") || value.includes("\\") || value.includes("\0")) return false;
  const segments = value.slice(1).split("/");
  return segments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

export const canonicalAbsoluteExecutionPathSchema = z
  .string()
  .refine(isCanonicalAbsoluteExecutionPath, "path 必须是规范化的绝对 POSIX 路径");

export function isPathContainedByExecutionRoot(executionRoot: string, candidate: string): boolean {
  return candidate.startsWith(`${executionRoot}/`);
}

function addContainedPathIssues(
  value: { executionRoot: string } & Record<string, unknown>,
  fields: readonly string[],
  ctx: z.RefinementCtx,
): void {
  for (const field of fields) {
    const candidate = value[field];
    if (typeof candidate !== "string" || !isPathContainedByExecutionRoot(value.executionRoot, candidate)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${field} 必须位于 executionRoot 内`, path: [field] });
    }
  }
}

function hasExactPaths(actual: readonly string[], expected: readonly string[]): boolean {
  return actual.length === expected.length && actual.every((path, index) => path === expected[index]);
}

const graphemeBoundedString = (max: number, label: string) => z.string().refine(
  (value) => countGraphemes(value) <= max,
  `${label} 不超过 ${max} graphemes`,
);

const safeIdSchema = semanticKeySchema;
const selectedBookKeysSchema = uniqueArray(safeIdSchema, (value) => value, { min: 1 });
const sourceKeysSchema = uniqueArray(skillEvaluationSourceKeySchema, (value) => value, { min: 1, max: MAX_SKILL_EVALUATION_CLAIM_SOURCE_KEYS });

export const skillEvaluationTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("published_collection"), routeKey: routeKeySchema }).strict(),
  z.object({ kind: z.literal("single_book_projection"), sourceRouteKey: routeKeySchema, bookKey: safeIdSchema }).strict(),
]);

export const skillEvaluationOutcomeSchema = z.enum(["answered", "insufficient_evidence"]);
export const skillEvaluationIntentSchema = z.enum([
  "authored",
  "definition",
  "method",
  "comparison",
  "exhaustive",
  "open_corpus",
  "source_lookup",
  "unsupported",
]);

export const skillEvaluationEvidenceExpectationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("module"), moduleKey: safeIdSchema }).strict(),
  z.object({ kind: z.literal("catalog_entries"), entryKeys: uniqueArray(skillEvaluationReferencePathSchema, (value) => value, { min: 1 }) }).strict(),
  z.object({
    kind: z.literal("all_entries_of_kind"),
    bookKey: safeIdSchema,
    entryKind: z.enum(["concept", "method", "mechanism", "condition", "limitation"]),
  }).strict(),
  z.object({ kind: z.literal("selected_books"), minimumSourcesPerBook: z.number().int().positive() }).strict(),
  z.object({ kind: z.literal("none") }).strict(),
]);

export const skillEvaluationCaseSchema = z.object({
  schemaVersion: z.literal(SKILL_EVALUATION_SCHEMA_VERSION),
  caseId: safeIdSchema,
  target: skillEvaluationTargetSchema,
  prompt: z.string().min(1),
  selectedBookKeys: selectedBookKeysSchema,
  expectedOutcome: skillEvaluationOutcomeSchema,
  intent: skillEvaluationIntentSchema,
  evidenceExpectation: skillEvaluationEvidenceExpectationSchema,
  requiredAnswerSections: uniqueArray(z.string().min(1), (value) => value),
  maxDeclaredFilesRead: z.number().int().nonnegative().max(MAX_SKILL_EVALUATION_DECLARED_FILES_READ),
  repeatCount: z.union([z.literal(1), z.literal(2)]),
}).strict();

const attemptSchema = z.union([z.literal(1), z.literal(2)]);
const isolationPathsSchema = z.object({
  readPaths: uniqueArray(canonicalAbsoluteExecutionPathSchema, (value) => value),
  writePaths: uniqueArray(canonicalAbsoluteExecutionPathSchema, (value) => value),
}).strict();

export const skillEvaluationRequestSchema = z.object({
  schemaVersion: z.literal(SKILL_EVALUATION_SCHEMA_VERSION),
  evaluationRunId: runIdSchema,
  caseId: safeIdSchema,
  attempt: attemptSchema,
  executionRoot: canonicalAbsoluteExecutionPathSchema,
  requestPath: canonicalAbsoluteExecutionPathSchema,
  skillRoot: canonicalAbsoluteExecutionPathSchema,
  skillManifestHash: sha256Schema,
  prompt: z.string().min(1),
  selectedBookKeys: selectedBookKeysSchema,
  submissionContractPath: canonicalAbsoluteExecutionPathSchema,
  submissionContractHash: sha256Schema,
  submissionPath: canonicalAbsoluteExecutionPathSchema,
  requiredIsolation: isolationPathsSchema,
  instructions: z.string().min(1),
}).strict().superRefine((value, ctx) => {
  addContainedPathIssues(value, ["requestPath", "skillRoot", "submissionContractPath", "submissionPath"], ctx);
  const expectedReads = [value.requestPath, value.submissionContractPath, value.skillRoot];
  if (!hasExactPaths(value.requiredIsolation.readPaths, expectedReads)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "producer readPaths 必须精确匹配固定 allowlist", path: ["requiredIsolation", "readPaths"] });
  }
  if (!hasExactPaths(value.requiredIsolation.writePaths, [value.submissionPath])) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "producer writePaths 必须精确匹配固定 allowlist", path: ["requiredIsolation", "writePaths"] });
  }
});

const skillEvaluationClaimSchema = z.object({
  text: z.string().min(1).refine(
    (value) => countGraphemes(value) <= MAX_SKILL_EVALUATION_CLAIM_GRAPHEMES,
    `claim text 不超过 ${MAX_SKILL_EVALUATION_CLAIM_GRAPHEMES} graphemes`,
  ),
  claimKind: z.enum(["source_view", "cross_source_synthesis"]),
  knowledgeLevel: z.enum(["core", "chapter", "ai_synthesis"]),
  sourceKeys: sourceKeysSchema,
}).strict();

const skillEvaluationBookCoverageSchema = z.object({
  bookKey: safeIdSchema,
  status: z.enum(["evidence_used", "no_relevant_evidence", "excluded"]),
  sourceKeys: uniqueArray(skillEvaluationSourceKeySchema, (value) => value),
}).strict();

const skillEvaluationSourceActionSchema = z.object({
  sourceKey: skillEvaluationSourceKeySchema,
  action: z.enum(["portable_quote", "web_path", "local_resolver"]),
  status: z.enum(["ready", "unavailable", "mismatch", "not_requested"]),
}).strict();

export const skillEvaluationSubmissionSchema = z.object({
  schemaVersion: z.literal(SKILL_EVALUATION_SCHEMA_VERSION),
  evaluationRunId: runIdSchema,
  caseId: safeIdSchema,
  attempt: attemptSchema,
  skillManifestHash: sha256Schema,
  outcome: skillEvaluationOutcomeSchema,
  answerMarkdown: graphemeBoundedString(MAX_SKILL_EVALUATION_ANSWER_GRAPHEMES, "answerMarkdown"),
  declaredFilesRead: uniqueArray(skillEvaluationRelativePathSchema, (value) => value, { max: MAX_SKILL_EVALUATION_DECLARED_FILES_READ }),
  claims: z.array(skillEvaluationClaimSchema).max(MAX_SKILL_EVALUATION_CLAIMS),
  // The compiler checks exact Collection order and full coverage after loading the bound catalog.
  bookCoverage: uniqueArray(skillEvaluationBookCoverageSchema, (value) => value.bookKey, { min: 1 }),
  sourceActions: uniqueArray(skillEvaluationSourceActionSchema, (value) => `${value.sourceKey}\u0000${value.action}`, { max: MAX_SKILL_EVALUATION_SOURCE_ACTIONS }),
}).strict();

export const skillEvaluationIsolationReceiptSchema = z.object({
  schemaVersion: z.literal(SKILL_EVALUATION_SCHEMA_VERSION),
  evaluationRunId: runIdSchema,
  caseId: safeIdSchema,
  attempt: attemptSchema,
  phase: z.enum(["producer", "reviewer"]),
  mode: z.literal("filesystem_allowlist"),
  requestHash: sha256Schema,
  readPaths: uniqueArray(canonicalAbsoluteExecutionPathSchema, (value) => value),
  writePaths: uniqueArray(canonicalAbsoluteExecutionPathSchema, (value) => value),
}).strict();

const isolationFailureEntrySchema = z.object({
  caseId: safeIdSchema,
  attempt: attemptSchema,
  phase: z.enum(["producer", "reviewer"]),
  reason: z.enum(["missing_receipt", "request_hash_mismatch", "allowlist_mismatch"]),
}).strict();

export const skillEvaluationIsolationFailureSchema = z.object({
  schemaVersion: z.literal(SKILL_EVALUATION_SCHEMA_VERSION),
  evaluationRunId: runIdSchema,
  status: z.literal("isolation_unavailable"),
  failures: uniqueArray(isolationFailureEntrySchema, (failure) => `${failure.caseId}\u0000${failure.attempt}\u0000${failure.phase}`, { min: 1, max: MAX_SKILL_EVALUATION_ISOLATION_FAILURES }),
}).strict();

function isSafeWebPath(value: string): boolean {
  if (!value.startsWith("/") || value.includes("\\") || value.includes("\0")) return false;
  const pathname = value.split(/[?#]/, 1)[0]!;
  return pathname.split("/").every((segment, index) => index === 0 || (segment.length > 0 && segment !== "." && segment !== ".."));
}

const skillEvaluationPortableSourceSchema = z.object({
  sourceKey: skillEvaluationSourceKeySchema,
  bookKey: safeIdSchema,
  bookTitle: z.string().min(1),
  chapterTitle: z.string().min(1),
  quote: z.string().min(1),
  portableQuotePath: skillEvaluationRelativePathSchema,
  webPath: z.string().refine(isSafeWebPath, "webPath 必须是安全的绝对 web path"),
}).strict();

export const skillEvaluationReviewInputSchema = z.object({
  schemaVersion: z.literal(SKILL_EVALUATION_SCHEMA_VERSION),
  evaluationRunId: runIdSchema,
  caseId: safeIdSchema,
  attempt: attemptSchema,
  submissionHash: sha256Schema,
  prompt: z.string().min(1),
  selectedBookKeys: selectedBookKeysSchema,
  answerMarkdown: graphemeBoundedString(MAX_SKILL_EVALUATION_ANSWER_GRAPHEMES, "answerMarkdown"),
  portableSources: uniqueArray(skillEvaluationPortableSourceSchema, (source) => source.sourceKey),
  catalogEntries: uniqueArray(skillCatalogEntrySchema, (entry) => entry.entryKey),
}).strict();

export const skillEvaluationReviewRequestSchema = z.object({
  schemaVersion: z.literal(SKILL_EVALUATION_SCHEMA_VERSION),
  evaluationRunId: runIdSchema,
  caseId: safeIdSchema,
  attempt: attemptSchema,
  executionRoot: canonicalAbsoluteExecutionPathSchema,
  requestPath: canonicalAbsoluteExecutionPathSchema,
  reviewInputPath: canonicalAbsoluteExecutionPathSchema,
  reviewInputHash: sha256Schema,
  reviewContractPath: canonicalAbsoluteExecutionPathSchema,
  reviewContractHash: sha256Schema,
  reviewPath: canonicalAbsoluteExecutionPathSchema,
  requiredIsolation: isolationPathsSchema,
  instructions: z.string().min(1),
}).strict().superRefine((value, ctx) => {
  addContainedPathIssues(value, ["requestPath", "reviewInputPath", "reviewContractPath", "reviewPath"], ctx);
  const expectedReads = [value.requestPath, value.reviewContractPath, value.reviewInputPath];
  if (!hasExactPaths(value.requiredIsolation.readPaths, expectedReads)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "reviewer readPaths 必须精确匹配固定 allowlist", path: ["requiredIsolation", "readPaths"] });
  }
  if (!hasExactPaths(value.requiredIsolation.writePaths, [value.reviewPath])) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "reviewer writePaths 必须精确匹配固定 allowlist", path: ["requiredIsolation", "writePaths"] });
  }
});

export const skillEvaluationReviewSchema = z.object({
  schemaVersion: z.literal(SKILL_EVALUATION_SCHEMA_VERSION),
  evaluationRunId: runIdSchema,
  caseId: safeIdSchema,
  attempt: attemptSchema,
  submissionHash: sha256Schema,
  reviewInputHash: sha256Schema,
  grounded: z.boolean(),
  completeForQuestion: z.boolean(),
  sourceAndSynthesisSeparated: z.boolean(),
  limitationsVisible: z.boolean(),
  unsupportedExtensionAbsent: z.boolean(),
  notes: graphemeBoundedString(MAX_SKILL_EVALUATION_NOTES_GRAPHEMES, "notes"),
}).strict();

export const skillEvaluationReviewContractSchema = z.object({
  schemaVersion: z.literal(SKILL_EVALUATION_SCHEMA_VERSION),
  rubric: z.object({
    grounded: z.string().min(1),
    completeForQuestion: z.string().min(1),
    sourceAndSynthesisSeparated: z.string().min(1),
    limitationsVisible: z.string().min(1),
    unsupportedExtensionAbsent: z.string().min(1),
  }).strict(),
  maxReviewBytes: z.literal(MAX_SKILL_EVALUATION_REVIEW_UTF8_BYTES),
  maxNotesGraphemes: z.literal(MAX_SKILL_EVALUATION_NOTES_GRAPHEMES),
}).strict();

function assertUtf8ByteCap(label: string, contents: string | Uint8Array, maxBytes: number): void {
  const actualBytes = typeof contents === "string" ? new TextEncoder().encode(contents).byteLength : contents.byteLength;
  if (actualBytes > maxBytes) {
    throw new Error(`${label} exceeds ${maxBytes} UTF-8 bytes before JSON parse (actual=${actualBytes})`);
  }
}

/** Call before JSON.parse on producer submission bytes. */
export function assertSkillEvaluationSubmissionByteCap(contents: string | Uint8Array): void {
  assertUtf8ByteCap("Skill evaluation submission", contents, MAX_SKILL_EVALUATION_SUBMISSION_UTF8_BYTES);
}

/** Call before JSON.parse on independent reviewer input bytes. */
export function assertSkillEvaluationReviewInputByteCap(contents: string | Uint8Array): void {
  assertUtf8ByteCap("Skill evaluation review input", contents, MAX_SKILL_EVALUATION_REVIEW_INPUT_UTF8_BYTES);
}

/** Call before JSON.parse on independent reviewer result bytes. */
export function assertSkillEvaluationReviewByteCap(contents: string | Uint8Array): void {
  assertUtf8ByteCap("Skill evaluation review", contents, MAX_SKILL_EVALUATION_REVIEW_UTF8_BYTES);
}

export type SkillEvaluationTarget = z.infer<typeof skillEvaluationTargetSchema>;
export type SkillEvaluationOutcome = z.infer<typeof skillEvaluationOutcomeSchema>;
export type SkillEvaluationIntent = z.infer<typeof skillEvaluationIntentSchema>;
export type SkillEvaluationEvidenceExpectation = z.infer<typeof skillEvaluationEvidenceExpectationSchema>;
export type SkillEvaluationCase = z.infer<typeof skillEvaluationCaseSchema>;
export type SkillEvaluationRequest = z.infer<typeof skillEvaluationRequestSchema>;
export type SkillEvaluationClaim = z.infer<typeof skillEvaluationClaimSchema>;
export type SkillEvaluationBookCoverage = z.infer<typeof skillEvaluationBookCoverageSchema>;
export type SkillEvaluationSourceAction = z.infer<typeof skillEvaluationSourceActionSchema>;
export type SkillEvaluationSubmission = z.infer<typeof skillEvaluationSubmissionSchema>;
export type SkillEvaluationIsolationReceipt = z.infer<typeof skillEvaluationIsolationReceiptSchema>;
export type SkillEvaluationIsolationFailure = z.infer<typeof skillEvaluationIsolationFailureSchema>;
export type SkillEvaluationPortableSource = z.infer<typeof skillEvaluationPortableSourceSchema>;
export type SkillEvaluationReviewInput = z.infer<typeof skillEvaluationReviewInputSchema>;
export type SkillEvaluationReviewRequest = z.infer<typeof skillEvaluationReviewRequestSchema>;
export type SkillEvaluationReview = z.infer<typeof skillEvaluationReviewSchema>;
export type SkillEvaluationReviewContract = z.infer<typeof skillEvaluationReviewContractSchema>;
