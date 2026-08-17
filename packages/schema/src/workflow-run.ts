import { z } from "zod";
import { chapterTransferEstimateSchema } from "./chapter-transfer.js";
import { curationTransferEstimateSchema } from "./curation-transfer.js";
import { generationDepthSchema, generationPurposeSchema } from "./generation-config.js";
export { generationDepthSchema, generationPurposeSchema } from "./generation-config.js";
import { sha256Schema, semanticKeySchema } from "./primitives.js";
import { collectionIdSchema, routeKeySchema } from "./runtime.js";

/**
 * `.work/collections/<runId>/workflow-run.json` schema. This is the *internal*, fully detailed
 * persisted record that `run-store.ts` reads/writes; the CLI's `--json` stdout response (built in
 * a later task) is a small projection of it, not this shape itself. See product-spec.md §8.1.
 */
export const WORKFLOW_RUN_SCHEMA_VERSION = 5;

// --- Ordering helpers -------------------------------------------------------------------------
// Mirrors packages/schema/src/publication.ts's private sortedUniqueArray/compareCodePoints: kept
// as a local copy (not exported/shared) because each schema module owns its own tiny primitives
// in this codebase, and this is the only place workflow-run.ts needs it.

/** Keep schema ordering aligned with compiler manifests for non-BMP Unicode path segments. */
function compareCodePoints(left: string, right: string): number {
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    const leftPoint = left.codePointAt(leftIndex)!;
    const rightPoint = right.codePointAt(rightIndex)!;
    if (leftPoint !== rightPoint) return leftPoint < rightPoint ? -1 : 1;
    leftIndex += leftPoint > 0xffff ? 2 : 1;
    rightIndex += rightPoint > 0xffff ? 2 : 1;
  }
  return leftIndex === left.length ? (rightIndex === right.length ? 0 : -1) : 1;
}

function strictlySortedUnique<T>(values: readonly T[], key: (value: T) => string): boolean {
  return values.every((value, index) => {
    if (index === 0) return true;
    return compareCodePoints(key(values[index - 1]!), key(value)) < 0;
  });
}

/**
 * Array whose canonical persisted order is sorted-by-key, ascending, no duplicate keys.
 *
 * `minLength` is enforced inside the same `superRefine` rather than via a chained `.min()`:
 * `.superRefine()` returns a `ZodEffects`, which has no array-specific methods to chain further.
 */
export function sortedUniqueArray<T extends z.ZodTypeAny>(
  schema: T,
  key: (value: z.infer<T>) => string,
  minLength = 0,
) {
  return z.array(schema).superRefine((values, ctx) => {
    if (values.length < minLength) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `数组至少需要 ${minLength} 项` });
      return;
    }
    if (!strictlySortedUnique(values, key)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "数组必须按 key 稳定排序且不含重复值" });
    }
  });
}

/** Array with no canonical sort order (e.g. user-typed expressions), but no exact duplicates. */
function uniqueArray<T extends z.ZodTypeAny>(schema: T, key: (value: z.infer<T>) => string, minLength = 0) {
  return z.array(schema).superRefine((values, ctx) => {
    if (values.length < minLength) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `数组至少需要 ${minLength} 项` });
      return;
    }
    const seen = new Set<string>();
    for (const value of values) {
      const k = key(value);
      if (seen.has(k)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `数组不得包含重复值：${k}` });
        return;
      }
      seen.add(k);
    }
  });
}

// --- Shared primitives -------------------------------------------------------------------------

const URL_SCHEME_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;

/**
 * Safe, workspace-relative POSIX path: no absolute path, no `..` traversal, no backslash, no URL
 * scheme, and no `.git` path segment. Every path persisted in a workflow run is workspace-relative
 * so the run directory stays portable and reviewable — never a host-absolute path (see §8.1: the
 * absolute `--workspace` value itself is ambient CLI context, never written into run JSON).
 */
export const workspaceRelativePathSchema = z
  .string()
  .min(1)
  .refine((value) => !URL_SCHEME_PATTERN.test(value), "路径不能是 URL（含 scheme://）")
  .refine((value) => !value.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(value), "路径必须是相对路径")
  .refine((value) => !value.includes("\\"), "路径不得包含反斜杠")
  .refine((value) => !value.includes("\0"), "路径不得包含 NUL 字节")
  .refine((value) => {
    const segments = value.split("/");
    return segments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
  }, "路径不得包含空 segment、`.` 或 `..`")
  .refine((value) => !value.split("/").includes(".git"), "路径不得包含 `.git`");

/** `run_` + 128 bits of crypto-random hex. Fixed length, unguessable, no embedded timestamp. */
export const runIdSchema = z.string().regex(/^run_[0-9a-f]{32}$/, "runId 必须是 run_ + 32 位十六进制");

export const workflowOperationSchema = z.enum(["build", "update"]);
export const workflowCurationScopeSchema = z.enum(["source_changes", "view_guides", "semantic_recuration"]);

/** Mirrors publication.ts's `pub_...` format without importing it — see the same note above. */
const publicationFingerprintSchema = z.string().regex(/^pub_[a-zA-Z0-9_-]+$/);

const isoDateTimeSchema = z.string().datetime({ offset: true });

// --- Input snapshot -----------------------------------------------------------------------------

export const workflowSourceFileSchema = z
  .object({
    relativePath: workspaceRelativePathSchema,
    sha256: sha256Schema,
    size: z.number().int().nonnegative(),
    mtimeMs: z.number().nonnegative(),
    /** `null` until an `added` file's bookKey is assigned (see bookKeyAssignmentSchema below). */
    bookKey: semanticKeySchema.nullable(),
  })
  .strict();

export const workflowInputSnapshotSchema = z
  .object({
    /** Raw user-typed expressions (dir/file/quoted glob), insertion order preserved — never resorted. */
    sourceInputs: uniqueArray(z.string().min(1), (value) => value, 1),
    /** Expanded, hashed file snapshot — canonical sort order, the sole basis for change detection. */
    files: sortedUniqueArray(workflowSourceFileSchema, (file) => file.relativePath),
  })
  .strict();

// --- BookKey assignment (added sources) ----------------------------------------------------------

export const bookKeyAssignmentModeSchema = z.enum(["new_key", "reuse_active", "reuse_identity_rebuild"]);

export const bookKeyAssignmentEntrySchema = z
  .object({
    relativePath: workspaceRelativePathSchema,
    sourceSha256: sha256Schema,
    bookKey: semanticKeySchema,
    mode: bookKeyAssignmentModeSchema,
  })
  .strict();

export const bookKeyAssignmentSchema = z
  .object({
    entries: sortedUniqueArray(bookKeyAssignmentEntrySchema, (entry) => entry.relativePath, 1),
    assignmentHash: sha256Schema,
  })
  .strict();

// --- Removal confirmation -------------------------------------------------------------------------

export const removalDecisionKindSchema = z.enum(["remove", "keep_previous"]);

export const removalDecisionEntrySchema = z
  .object({
    relativePath: workspaceRelativePathSchema,
    bookKey: semanticKeySchema,
    decision: removalDecisionKindSchema,
  })
  .strict();

export const removalDecisionSetSchema = z
  .object({
    entries: sortedUniqueArray(removalDecisionEntrySchema, (entry) => entry.relativePath, 1),
    decisionHash: sha256Schema,
  })
  .strict();

// --- Skill conflict -------------------------------------------------------------------------------

export const skillConflictKindSchema = z.enum(["unowned_legacy", "same_owner", "cross_owner"]);
export const skillConflictChoiceKindSchema = z.enum(["update_fold_in", "overwrite", "rename"]);

export const skillConflictRequestSchema = z
  .object({
    conflictKind: skillConflictKindSchema,
    skillOutputPath: workspaceRelativePathSchema,
    /** The Collection that currently owns `skillOutputPath`; null when it's an unowned legacy directory. */
    ownerCollectionId: collectionIdSchema.nullable(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.conflictKind === "unowned_legacy" && value.ownerCollectionId !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "unowned_legacy 不得有 ownerCollectionId" });
    }
    if (value.conflictKind !== "unowned_legacy" && value.ownerCollectionId === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${value.conflictKind} 必须有 ownerCollectionId` });
    }
  });

export const skillConflictChoiceSchema = z
  .object({
    kind: skillConflictChoiceKindSchema,
    renamedSkillName: semanticKeySchema.nullable(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.kind === "rename" && value.renamedSkillName === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "rename 必须提供 renamedSkillName" });
    }
    if (value.kind !== "rename" && value.renamedSkillName !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "只有 rename 才能有 renamedSkillName" });
    }
  });

// --- Generation decision --------------------------------------------------------------------------

export const executionModeSchema = z.enum(["local", "remote"]);

export const generationDecisionSchema = z
  .object({
    bookKeys: sortedUniqueArray(semanticKeySchema, (key) => key, 1),
    collectionName: z.string().min(1),
    skillName: semanticKeySchema,
    skillOutputPath: workspaceRelativePathSchema,
    /** V1 only ships the synthesis purpose described in product-spec §8.1; not a free-form enum. */
    purpose: generationPurposeSchema,
    depth: generationDepthSchema,
    executionMode: executionModeSchema,
    /** Required (non-null) exactly when executionMode is "remote"; CLI must never guess this. */
    provider: z.string().min(1).nullable(),
    /**
     * Remote mode's explicit "only the necessary excerpts are sent, and only after this
     * confirmation" consent (product-spec §8.1). `true` exactly when executionMode is "remote";
     * local mode carries no consent field at all — there is nothing being sent to consent to.
     */
    remoteContentConsent: z.literal(true).nullable(),
    requestHash: sha256Schema,
    /** The exact presentation this decision answers. */
    presentationHash: sha256Schema,
    presentationRevision: z.number().int().nonnegative(),
    /**
     * Required (never defaulted) so no v2 record or accidental omission can hide it. Task 6 only
     * enforces the executionMode-only half of the truth table (local ⇒ null); the full
     * chapterTransferManifest-aware three-branch table is Task 7's `chapterTransferManifest`-bound
     * refinement once that field exists on the request/decision.
     */
    chapterTransferEstimate: chapterTransferEstimateSchema.nullable(),
    curationTransferEstimate: curationTransferEstimateSchema.nullable(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.executionMode === "remote" && value.provider === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "远程模式必须提供实际 provider" });
    }
    if (value.executionMode === "local" && value.provider !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "本地模式不得包含 provider 字段" });
    }
    if (value.executionMode === "remote" && value.remoteContentConsent !== true) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "远程模式必须显式记录\"确认后才发送必要原文\"的 consent",
      });
    }
    if (value.executionMode === "local" && value.remoteContentConsent !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "本地模式不得包含 remoteContentConsent 字段" });
    }
    if (value.executionMode === "local" && value.chapterTransferEstimate !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "本地模式不得包含 chapterTransferEstimate" });
    }
    if (value.executionMode === "local" && value.curationTransferEstimate !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "本地模式不得包含 curationTransferEstimate" });
    }
    if (value.curationTransferEstimate !== null && value.provider !== value.curationTransferEstimate.provider) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "curationTransferEstimate.provider 必须等于 decision 的 provider" });
    }
    if (value.chapterTransferEstimate !== null && value.chapterTransferEstimate.requestHash !== value.requestHash) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "chapterTransferEstimate.requestHash 必须等于 decision 的 requestHash" });
    }
    if (value.chapterTransferEstimate !== null && value.provider !== null && value.chapterTransferEstimate.provider !== value.provider) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "chapterTransferEstimate.provider 必须等于 decision 的 provider" });
    }
  });

// --- Handoff (build → owner update) ------------------------------------------------------------

/**
 * Strict discriminated union over the handoff's two sides. The parent (`build`) only ever carries
 * `fromParent`; the child (`update`) only ever carries `fromChild`. This is intentionally not a
 * shared bag of optional fields — see product-spec.md §8.1 "同名 Skill 处理".
 */
export const handoffFromParentSchema = z
  .object({
    direction: z.literal("from_parent"),
    ownerCollectionId: collectionIdSchema,
    ownerRouteKey: routeKeySchema,
    childRunId: runIdSchema,
    handoffRequestHash: sha256Schema,
  })
  .strict();

export const handoffFromChildSchema = z
  .object({
    direction: z.literal("from_child"),
    parentRunId: runIdSchema,
    ownerCollectionId: collectionIdSchema,
    ownerRouteKey: routeKeySchema,
    handoffRequestHash: sha256Schema,
  })
  .strict();

// --- Terminal-state payloads ----------------------------------------------------------------------

export const noChangeResultSchema = z
  .object({
    changeSetHash: sha256Schema,
    authoritySnapshotHash: sha256Schema,
    publicationFingerprint: publicationFingerprintSchema,
  })
  .strict();

export const blockedReasonSchema = z.object({ code: z.string().min(1), message: z.string().min(1) }).strict();
export const staleReasonSchema = z.object({ code: z.string().min(1), message: z.string().min(1) }).strict();

// --- Publication precommit (workflow publication receipt) ----------------------------------------

/**
 * One transaction target's content-hash at some point in time. `hash: null` means the target was
 * absent. Deliberately a local duplicate of `workflow-publication-receipt.ts`'s own
 * `workflowTargetHashEntrySchema` shape rather than an import — see this file's module doc for why
 * each schema module here owns its own tiny shared primitives instead of reaching across files.
 */
const publicationTargetHashEntrySchema = z
  .object({
    targetId: z.string().min(1),
    hash: sha256Schema.nullable(),
  })
  .strict();

/**
 * Durable write-ahead marker for the self-reference-free publish-with-receipt sequence (see
 * `packages/compiler/src/workflow/publication-receipt.ts`). Written via run-store CAS onto a
 * `ready_to_publish` run *before* the receipt candidate file itself is written, so a crash at any
 * point afterward can be resumed without risking a duplicate publish: `receiptSha256` is what the
 * authority `workflow-receipt.json`'s canonical hash must equal for this run to be considered
 * already committed; `prePublishAuthorityTargetHashes` is what every authority target's hash must
 * still equal (receipt target included) for a not-yet-committed retry to be safe rather than stale.
 */
export const publicationPrecommitIntentSchema = z
  .object({
    requestHash: sha256Schema,
    nonReceiptTargetHashes: sortedUniqueArray(publicationTargetHashEntrySchema, (entry) => entry.targetId, 1),
    authorityTargetSetHash: sha256Schema,
    receiptSha256: sha256Schema,
    prePublishAuthorityTargetHashes: sortedUniqueArray(publicationTargetHashEntrySchema, (entry) => entry.targetId, 1),
  })
  .strict();

// --- The run record -------------------------------------------------------------------------------

const runIdentityShape = {
  schemaVersion: z.literal(WORKFLOW_RUN_SCHEMA_VERSION),
  runId: runIdSchema,
  operation: workflowOperationSchema,
  /** CAS token: 0 on first persisted revision, incrementing by exactly 1 per accepted write. */
  revision: z.number().int().nonnegative(),
  /** sha256 of the canonical previous revision's full JSON; null only when revision === 0. */
  previousHash: sha256Schema.nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  targetCollectionId: collectionIdSchema,
  targetRouteKey: routeKeySchema,
  candidateRoot: workspaceRelativePathSchema,
  inputSnapshot: workflowInputSnapshotSchema,
  /**
   * Canonical hash of the change-set computed from `inputSnapshot` against the previous
   * authoritative SourceManifest (see `computeChangeSetHash` in the compiler's
   * `workflow/change-set.ts`). Every run computes one during prepare — a `build` run's "previous"
   * is simply empty, so its change-set is "everything added". Resuming re-validates this hash;
   * any drift forces the run to `stale` rather than continuing on a plan that no longer matches
   * the filesystem.
   */
  changeSetHash: sha256Schema,
  curationScope: workflowCurationScopeSchema,
  guideRecurationAuthoritySnapshotHash: sha256Schema.nullable(),
};

/** Decisions accumulate across states; each is null until its stage has been resolved. */
const decisionsShape = {
  bookKeyAssignment: bookKeyAssignmentSchema.nullable(),
  removalDecision: removalDecisionSetSchema.nullable(),
  skillConflictChoice: skillConflictChoiceSchema.nullable(),
  generationDecision: generationDecisionSchema.nullable(),
};

function waitingState<Status extends string, NextAction extends string, Extra extends z.ZodRawShape>(
  status: Status,
  nextAction: NextAction,
  extra: Extra,
) {
  return z
    .object({
      ...runIdentityShape,
      status: z.literal(status),
      nextAction: z.literal(nextAction),
      requestPath: workspaceRelativePathSchema,
      ...decisionsShape,
      ...extra,
    })
    .strict();
}

function terminalState<Status extends string, Extra extends z.ZodRawShape>(status: Status, extra: Extra) {
  return z
    .object({
      ...runIdentityShape,
      status: z.literal(status),
      nextAction: z.null(),
      requestPath: z.null(),
      ...decisionsShape,
      ...extra,
    })
    .strict();
}

const pendingBookKeySchema = z.object({ relativePath: workspaceRelativePathSchema, sourceSha256: sha256Schema }).strict();
const pendingRemovalSchema = z.object({ relativePath: workspaceRelativePathSchema, bookKey: semanticKeySchema }).strict();

export const awaitingBookKeysStateSchema = waitingState("awaiting_book_keys", "assign_book_keys", {
  pendingBookKeys: sortedUniqueArray(pendingBookKeySchema, (entry) => entry.relativePath, 1),
});

export const awaitingRemovalConfirmationStateSchema = waitingState(
  "awaiting_removal_confirmation",
  "confirm_removals",
  { pendingRemovals: sortedUniqueArray(pendingRemovalSchema, (entry) => entry.relativePath, 1) },
);

export const awaitingSkillConflictChoiceStateSchema = waitingState(
  "awaiting_skill_conflict_choice",
  "choose_skill_conflict",
  { skillConflictRequest: skillConflictRequestSchema },
);

export const awaitingGenerationReviewStateSchema = waitingState(
  "awaiting_generation_review",
  "present_generation_confirmation",
  {
    /** The request hash is held before anything is shown so the request cannot be swapped. */
    generationRequestHash: sha256Schema,
    /** The revision that the next presentation must use. */
    nextRevision: z.number().int().nonnegative(),
  },
);

export const awaitingConfirmationStateSchema = waitingState("awaiting_confirmation", "confirm_generation", {
  /**
   * Canonical hash of the Compiler-generated `generation-request.json`, captured when the run enters
   * `awaiting_confirmation`. The decision's requestHash and the request file's recomputed hash must
   * both match this value, so replacing the request and decision together cannot change what was
   * actually presented for confirmation.
   */
  generationRequestHash: sha256Schema,
  presentationHash: sha256Schema,
  presentationRevision: z.number().int().nonnegative(),
  presentationRelativePath: workspaceRelativePathSchema,
});

export const recurationCauseSchema = z.enum(["profile_changed", "skill_changed", "schema_changed", "prompt_changed", "explicit_recuration"]);
export const recurationAffectedChapterSchema = z.object({ bookKey: semanticKeySchema, chapterKeys: sortedUniqueArray(semanticKeySchema, (key) => key, 1) }).strict();
export const recurationProfileTransitionSchema = z.object({ from: semanticKeySchema.nullable(), to: semanticKeySchema }).strict();
export const recurationContextSchema = z.object({
  reason: z.object({
    kind: z.literal("recuration-required"),
    causes: sortedUniqueArray(recurationCauseSchema, (cause) => cause, 1),
    affectedBookKeys: sortedUniqueArray(semanticKeySchema, (key) => key),
    affectedChapters: sortedUniqueArray(recurationAffectedChapterSchema, (group) => group.bookKey),
    affectedViewKeys: sortedUniqueArray(semanticKeySchema, (key) => key),
  }).strict(),
  targetDescriptorFingerprint: sha256Schema,
  previousDescriptorFingerprint: sha256Schema.nullable(),
  profileTransition: recurationProfileTransitionSchema,
  recurationRequestHash: sha256Schema,
}).strict();

/**
 * Mirrors `curation-handoff.ts`'s exported `affectedChapterGroupSchema` (not imported directly —
 * that module imports *from* this one, so the reverse import would be circular). Both schemas
 * must be kept in sync; `curation-handoff.test.ts` and `workflow-run.test.ts` each lock their own
 * copy's shape.
 */
const localAffectedChapterGroupSchema = z
  .object({
    bookKey: semanticKeySchema,
    chapterKeys: sortedUniqueArray(semanticKeySchema, (key) => key, 1),
  })
  .strict();

export const awaitingCurationStateSchema = waitingState("awaiting_curation", "edit_curation", {
  affectedBookKeys: sortedUniqueArray(semanticKeySchema, (key) => key),
  affectedChapters: sortedUniqueArray(localAffectedChapterGroupSchema, (group) => group.bookKey),
  chapterAnalysisRoot: workspaceRelativePathSchema.nullable(),
  curationRoot: workspaceRelativePathSchema,
  /**
   * Canonical hashes of `curation-request.json` and `curation-baseline.json` captured at the exact
   * moment this run entered `awaiting_curation` — never trusted from the files' own self-reported
   * content at resume time. Either file being edited or replaced in place (a request with its
   * `requiredSelfChecks` weakened, or a baseline swapped for one that already bakes in the Agent's
   * undeclared edits) now changes a hash this run itself remembers, not just a field inside the
   * same mutable file being checked against itself.
   */
  curationRequestHash: sha256Schema,
  curationBaselineHash: sha256Schema,
});

export const handoffPendingStateSchema = z
  .object({
    ...runIdentityShape,
    status: z.literal("handoff_pending"),
    nextAction: z.literal("finalize_handoff"),
    requestPath: z.null(),
    ...decisionsShape,
    handoff: handoffFromParentSchema,
  })
  .strict();

export const handedOffStateSchema = terminalState("handed_off", { handoff: handoffFromParentSchema });

export const awaitingHandoffActivationStateSchema = waitingState(
  "awaiting_handoff_activation",
  "activate_handoff",
  { handoff: handoffFromChildSchema },
);

export const readyToPublishStateSchema = z
  .object({
    ...runIdentityShape,
    status: z.literal("ready_to_publish"),
    nextAction: z.literal("publish"),
    requestPath: z.null(),
    ...decisionsShape,
    /**
     * `null` until the publish-with-receipt sequence has captured its pre-publish snapshot and
     * computed the receipt it intends to commit; set exactly once per attempt via `casAdvanceRun`
     * before the receipt candidate file is ever written (status stays `ready_to_publish` — this is
     * not a state transition, just a durable marker within it). See `publicationPrecommitIntentSchema`.
     */
    precommitIntent: publicationPrecommitIntentSchema.nullable(),
  })
  .strict();

export const publishedStateSchema = terminalState("published", {});
export const noChangesStateSchema = terminalState("no_changes", { noChangeResult: noChangeResultSchema });
export const blockedStateSchema = terminalState("blocked", { blockedReason: blockedReasonSchema });
export const staleStateSchema = terminalState("stale", { staleReason: staleReasonSchema });
export const cancelledStateSchema = terminalState("cancelled", { cancelledReason: z.string().min(1).nullable() });

export const workflowRunSchema = z.discriminatedUnion("status", [
  awaitingBookKeysStateSchema,
  awaitingRemovalConfirmationStateSchema,
  awaitingSkillConflictChoiceStateSchema,
  awaitingGenerationReviewStateSchema,
  awaitingConfirmationStateSchema,
  awaitingCurationStateSchema,
  handoffPendingStateSchema,
  handedOffStateSchema,
  awaitingHandoffActivationStateSchema,
  readyToPublishStateSchema,
  publishedStateSchema,
  noChangesStateSchema,
  blockedStateSchema,
  staleStateSchema,
  cancelledStateSchema,
]);

export type WorkflowRunStatus = WorkflowRun["status"];
export type WorkflowOperation = z.infer<typeof workflowOperationSchema>;
export type WorkflowCurationScope = z.infer<typeof workflowCurationScopeSchema>;
export type WorkflowSourceFile = z.infer<typeof workflowSourceFileSchema>;
export type WorkflowInputSnapshot = z.infer<typeof workflowInputSnapshotSchema>;
export type BookKeyAssignmentMode = z.infer<typeof bookKeyAssignmentModeSchema>;
export type BookKeyAssignmentEntry = z.infer<typeof bookKeyAssignmentEntrySchema>;
export type BookKeyAssignment = z.infer<typeof bookKeyAssignmentSchema>;
export type RemovalDecisionKind = z.infer<typeof removalDecisionKindSchema>;
export type RemovalDecisionSet = z.infer<typeof removalDecisionSetSchema>;
export type SkillConflictKind = z.infer<typeof skillConflictKindSchema>;
export type SkillConflictRequest = z.infer<typeof skillConflictRequestSchema>;
export type SkillConflictChoiceKind = z.infer<typeof skillConflictChoiceKindSchema>;
export type SkillConflictChoice = z.infer<typeof skillConflictChoiceSchema>;
export type GenerationDecision = z.infer<typeof generationDecisionSchema>;
export type RecurationContext = z.infer<typeof recurationContextSchema>;
export type HandoffFromParent = z.infer<typeof handoffFromParentSchema>;
export type HandoffFromChild = z.infer<typeof handoffFromChildSchema>;
export type NoChangeResult = z.infer<typeof noChangeResultSchema>;
export type PublicationTargetHashEntry = z.infer<typeof publicationTargetHashEntrySchema>;
export type PublicationPrecommitIntent = z.infer<typeof publicationPrecommitIntentSchema>;
export type WorkflowRun = z.infer<typeof workflowRunSchema>;

/** Statuses that reject every further `casWriteRun` call — resuming one of these must fail. */
export const TERMINAL_WORKFLOW_STATUSES = new Set<WorkflowRunStatus>([
  "handed_off",
  "published",
  "no_changes",
  "blocked",
  "stale",
  "cancelled",
]);
