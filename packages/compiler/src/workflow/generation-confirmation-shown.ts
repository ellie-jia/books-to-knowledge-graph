import { z } from "zod";
import {
  chapterTransferEstimateSchema,
  chapterTransferManifestSchema,
  generationConfirmationDefaultsSchema,
  sha256Schema,
  type ChapterTransferEstimate,
  type ChapterTransferManifest,
  type GenerationConfirmationDefaults,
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

const baseShape = {
  schemaVersion: z.literal(1),
  runId: z.string().min(1),
  requestHash: sha256Schema,
  effectiveConfig: generationConfirmationDefaultsSchema,
};

export const localGenerationConfirmationShownSchema = z
  .object({
    ...baseShape,
    executionMode: z.literal("local"),
    provider: z.null(),
    chapterTransferManifest: chapterTransferManifestSchema.nullable(),
    chapterTransferEstimate: z.null(),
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
    chapterTransferManifest: chapterTransferManifestSchema,
    chapterTransferEstimate: chapterTransferEstimateSchema,
    transferDisclosure: transferDisclosureSchema,
    requiredConfirmation: z.literal("SEND"),
    shownHash: sha256Schema,
  })
  .strict();

export const generationConfirmationShownSchema = z
  .discriminatedUnion("executionMode", [localGenerationConfirmationShownSchema, remoteGenerationConfirmationShownSchema])
  .superRefine((value, ctx) => {
    if (value.executionMode !== "remote") return;
    if (value.chapterTransferEstimate.requestHash !== value.requestHash) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "chapterTransferEstimate.requestHash must equal the shown object's requestHash",
        path: ["chapterTransferEstimate", "requestHash"],
      });
    }
    if (value.chapterTransferEstimate.provider !== value.provider) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "chapterTransferEstimate.provider must equal the shown object's provider",
        path: ["chapterTransferEstimate", "provider"],
      });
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
  readonly effectiveConfig: GenerationConfirmationDefaults;
  readonly chapterTransferManifest: ChapterTransferManifest | null;
}): LocalGenerationConfirmationShown {
  const withoutHash = {
    schemaVersion: 1 as const,
    runId: input.runId,
    requestHash: input.requestHash,
    effectiveConfig: input.effectiveConfig,
    executionMode: "local" as const,
    provider: null,
    chapterTransferManifest: input.chapterTransferManifest,
    chapterTransferEstimate: null,
    transferDisclosure: null,
    requiredConfirmation: "LOCAL" as const,
  };
  const shown = { ...withoutHash, shownHash: computeShownHash(withoutHash) };
  return generationConfirmationShownSchema.parse(shown) as LocalGenerationConfirmationShown;
}

export function buildRemoteConfirmationShown(input: {
  readonly runId: string;
  readonly requestHash: string;
  readonly effectiveConfig: GenerationConfirmationDefaults;
  readonly chapterTransferManifest: ChapterTransferManifest;
  readonly chapterTransferEstimate: ChapterTransferEstimate;
  readonly provider: string;
}): RemoteGenerationConfirmationShown {
  const withoutHash = {
    schemaVersion: 1 as const,
    runId: input.runId,
    requestHash: input.requestHash,
    effectiveConfig: input.effectiveConfig,
    executionMode: "remote" as const,
    provider: input.provider,
    chapterTransferManifest: input.chapterTransferManifest,
    chapterTransferEstimate: input.chapterTransferEstimate,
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
