import { z } from "zod";
import {
  chapterTransferEstimateSchema,
  chapterTransferManifestSchema,
  curationTransferEstimateSchema,
  curationTransferManifestSchema,
  generationConfirmationDefaultsSchema,
  candidateBookSummarySchema,
  recurationContextSchema,
  runIdSchema,
  sha256Schema,
  type ChapterTransferEstimate,
  type ChapterTransferManifest,
  type CurationTransferEstimate,
  type CurationTransferManifest,
  type GenerationConfirmationDefaults,
  type CandidateBookSummary,
  type RecurationContext,
} from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";

/**
 * The strict, machine-verifiable object a `show-confirmation` CLI call prints and a decision
 * writer re-verifies before ever creating `.work/collections/<runId>/decisions/generation-decision.json`.
 * This is a private machine contract, not a human-summary blob — every displayed field is bound
 * into `shownHash`, so a value cannot be edited after display without the hash failing to match.
 */

export const TRANSFER_DISCLOSURE = {
  mode: "one_private_chunk_at_a_time",
  excludes: ["full_book", "unrelated_chunk", "private_completion", "local_path"],
} as const;

const transferDisclosureSchema = z
  .object({
    mode: z.literal(TRANSFER_DISCLOSURE.mode),
    excludes: z.tuple([
      z.literal("full_book"),
      z.literal("unrelated_chunk"),
      z.literal("private_completion"),
      z.literal("local_path"),
    ]),
  })
  .strict();

export const skillDestinationChoiceSchema = z
  .object({
    root: z.string().min(1),
    skillOutputPath: z.string().min(1),
    rootState: z.enum(["existing", "creatable"]),
    recommended: z.boolean(),
  })
  .strict();

const baseShape = {
  schemaVersion: z.literal(1),
  runId: runIdSchema,
  requestHash: sha256Schema,
  revision: z.number().int().nonnegative(),
  candidateBooks: z.array(candidateBookSummarySchema).min(1),
  skillDestinationChoices: z.array(skillDestinationChoiceSchema).min(1),
  recurationContext: recurationContextSchema.nullable(),
  effectiveConfig: generationConfirmationDefaultsSchema,
};

export const localGenerationConfirmationShownSchema = z
  .object({
    ...baseShape,
    executionMode: z.literal("local"),
    provider: z.null(),
    chapterTransferManifest: chapterTransferManifestSchema.nullable(),
    curationTransferManifest: curationTransferManifestSchema.nullable(),
    chapterTransferEstimate: z.null(),
    curationTransferEstimate: z.null(),
    transferDisclosure: z.null(),
    requiredConfirmation: z.literal("LOCAL"),
    shownHash: sha256Schema,
  })
  .strict();

export const remoteGenerationConfirmationShownSchema = z
  .object({
    ...baseShape,
    executionMode: z.literal("remote"),
    provider: z.string().min(1),
    chapterTransferManifest: chapterTransferManifestSchema.nullable(),
    curationTransferManifest: curationTransferManifestSchema.nullable(),
    chapterTransferEstimate: chapterTransferEstimateSchema.nullable(),
    curationTransferEstimate: curationTransferEstimateSchema.nullable(),
    transferDisclosure: transferDisclosureSchema,
    requiredConfirmation: z.literal("SEND"),
    shownHash: sha256Schema,
  })
  .strict();

export const generationConfirmationShownSchema = z
  .discriminatedUnion("executionMode", [localGenerationConfirmationShownSchema, remoteGenerationConfirmationShownSchema])
  .superRefine((value, ctx) => {
    if (!value.skillDestinationChoices.some((choice) => choice.skillOutputPath === value.effectiveConfig.skillOutputPath)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "effectiveConfig.skillOutputPath 必须是 skillDestinationChoices 之一",
        path: ["effectiveConfig", "skillOutputPath"],
      });
    }
    if (value.skillDestinationChoices.filter((choice) => choice.recommended).length !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "skillDestinationChoices 必须恰好有一个 recommended",
        path: ["skillDestinationChoices"],
      });
    }
    if (value.executionMode !== "remote") return;
    if (value.chapterTransferManifest === null && value.curationTransferManifest === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "remote confirmation 至少需要一个 transfer manifest" });
    }
    if ((value.chapterTransferManifest === null) !== (value.chapterTransferEstimate === null)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "chapter transfer manifest/estimate 必须成对出现" });
    }
    if ((value.curationTransferManifest === null) !== (value.curationTransferEstimate === null)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "curation transfer manifest/estimate 必须成对出现" });
    }
    if (value.chapterTransferEstimate !== null && value.chapterTransferEstimate.requestHash !== value.requestHash) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "chapterTransferEstimate.requestHash must equal the shown object's requestHash",
        path: ["chapterTransferEstimate", "requestHash"],
      });
    }
    if (value.chapterTransferEstimate !== null && value.chapterTransferEstimate.provider !== value.provider) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "chapterTransferEstimate.provider must equal the shown object's provider",
        path: ["chapterTransferEstimate", "provider"],
      });
    }
    if (value.curationTransferEstimate !== null && value.curationTransferEstimate.provider !== value.provider) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "curationTransferEstimate.provider must equal provider", path: ["curationTransferEstimate", "provider"] });
    }
    if (value.curationTransferEstimate !== null && value.curationTransferManifest !== null && (
      value.curationTransferEstimate.estimatedInputTokens > value.curationTransferManifest.totals.maxInputTokens
      || value.curationTransferEstimate.estimatedOutputTokens > value.curationTransferManifest.totals.maxOutputTokens
    )) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "curation transfer estimate exceeds manifest ceilings" });
    }
  });

export type LocalGenerationConfirmationShown = z.infer<typeof localGenerationConfirmationShownSchema>;
export type RemoteGenerationConfirmationShown = z.infer<typeof remoteGenerationConfirmationShownSchema>;
export type GenerationConfirmationShown = z.infer<typeof generationConfirmationShownSchema>;

export class GenerationConfirmationShownError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GenerationConfirmationShownError";
  }
}

function computeShownHash(value: Record<string, unknown>): string {
  const { shownHash: _omitted, ...rest } = value;
  return hashCanonical(rest);
}

export function buildLocalConfirmationShown(input: {
  readonly runId: string;
  readonly requestHash: string;
  readonly revision: number;
  readonly candidateBooks: readonly CandidateBookSummary[];
  readonly skillDestinationChoices: readonly z.infer<typeof skillDestinationChoiceSchema>[];
  readonly recurationContext: RecurationContext | null;
  readonly effectiveConfig: GenerationConfirmationDefaults;
  readonly chapterTransferManifest: ChapterTransferManifest | null;
  readonly curationTransferManifest?: CurationTransferManifest | null;
}): LocalGenerationConfirmationShown {
  const withoutHash = {
    schemaVersion: 1 as const,
    runId: input.runId,
    requestHash: input.requestHash,
    revision: input.revision,
    candidateBooks: input.candidateBooks,
    skillDestinationChoices: input.skillDestinationChoices,
    recurationContext: input.recurationContext,
    effectiveConfig: input.effectiveConfig,
    executionMode: "local" as const,
    provider: null,
    chapterTransferManifest: input.chapterTransferManifest,
    curationTransferManifest: input.curationTransferManifest ?? null,
    chapterTransferEstimate: null,
    curationTransferEstimate: null,
    transferDisclosure: null,
    requiredConfirmation: "LOCAL" as const,
  };
  const shown = { ...withoutHash, shownHash: computeShownHash(withoutHash) };
  return generationConfirmationShownSchema.parse(shown) as LocalGenerationConfirmationShown;
}

export function buildRemoteConfirmationShown(input: {
  readonly runId: string;
  readonly requestHash: string;
  readonly revision: number;
  readonly candidateBooks: readonly CandidateBookSummary[];
  readonly skillDestinationChoices: readonly z.infer<typeof skillDestinationChoiceSchema>[];
  readonly recurationContext: RecurationContext | null;
  readonly effectiveConfig: GenerationConfirmationDefaults;
  readonly chapterTransferManifest: ChapterTransferManifest | null;
  readonly curationTransferManifest?: CurationTransferManifest | null;
  readonly chapterTransferEstimate: ChapterTransferEstimate | null;
  readonly curationTransferEstimate?: CurationTransferEstimate | null;
  readonly provider: string;
}): RemoteGenerationConfirmationShown {
  const withoutHash = {
    schemaVersion: 1 as const,
    runId: input.runId,
    requestHash: input.requestHash,
    revision: input.revision,
    candidateBooks: input.candidateBooks,
    skillDestinationChoices: input.skillDestinationChoices,
    recurationContext: input.recurationContext,
    effectiveConfig: input.effectiveConfig,
    executionMode: "remote" as const,
    provider: input.provider,
    chapterTransferManifest: input.chapterTransferManifest,
    curationTransferManifest: input.curationTransferManifest ?? null,
    chapterTransferEstimate: input.chapterTransferEstimate,
    curationTransferEstimate: input.curationTransferEstimate ?? null,
    transferDisclosure: TRANSFER_DISCLOSURE,
    requiredConfirmation: "SEND" as const,
  };
  const shown = { ...withoutHash, shownHash: computeShownHash(withoutHash) };
  // Validates through the full union (not just the bare branch shape) so the
  // requestHash/provider cross-field agreement checks always run.
  return generationConfirmationShownSchema.parse(shown) as RemoteGenerationConfirmationShown;
}

/** Recomputes `shownHash` from every other field and rejects any post-display edit. */
export function assertShownHashValid(value: GenerationConfirmationShown): void {
  const recomputed = computeShownHash(value);
  if (recomputed !== value.shownHash) {
    throw new GenerationConfirmationShownError(
      `GenerationConfirmationShown.shownHash（${value.shownHash}）与内容重新计算的结果（${recomputed}）不一致；展示对象已被篡改`,
    );
  }
}

/** Parses untrusted bytes and fully re-verifies internal hash consistency before returning. */
export function parseAndVerifyGenerationConfirmationShown(raw: unknown): GenerationConfirmationShown {
  const parsed = generationConfirmationShownSchema.parse(raw);
  assertShownHashValid(parsed);
  return parsed;
}
