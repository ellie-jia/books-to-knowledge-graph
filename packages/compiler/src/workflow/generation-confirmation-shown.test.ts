import { describe, expect, it } from "vitest";
import {
  assertShownHashValid,
  buildLocalConfirmationShown,
  buildRemoteConfirmationShown,
  generationConfirmationShownSchema,
  GenerationConfirmationShownError,
  parseAndVerifyGenerationConfirmationShown,
  TRANSFER_DISCLOSURE,
} from "./generation-confirmation-shown.js";

const SHA = `sha256:${"a".repeat(64)}`;

const effectiveConfig = {
  bookKeys: ["advantage"],
  collectionName: "谈判策略",
  skillName: "negotiation-strategy",
  skillOutputPath: ".agents/skills/negotiation-strategy",
  purpose: "synthesis",
  depth: "study" as const,
  curationProfile: "standard" as const,
};

const manifest = {
  schemaVersion: 2 as const,
  requestLimits: {
    maxRequestUtf8Bytes: 131_072 as const,
    maxParagraphsPerChunk: 96 as const,
    maxParagraphUnicodeScalars: 12_000 as const,
    maxParagraphUtf8Bytes: 36_000 as const,
    maxCompletionUtf8BytesPerChunk: 262_144 as const,
  },
  inputTokenEstimateMethod: "ceil_transfer_utf8_bytes_div_3" as const,
  outputTokenEstimateMethod: "chunks_times_2048_target" as const,
  outputTokenCeilingMethod: "chunks_times_completion_utf8_byte_cap" as const,
  books: [
    {
      bookKey: "advantage",
      chapters: [
        {
          chapterKey: "ch01",
          chunkCount: 1,
          paragraphCount: 10,
          sourceTextUtf8Bytes: 1000,
          transferUtf8Bytes: 1200,
          estimatedInputTokens: 400,
          estimatedOutputTokens: 2048,
          maxOutputTokens: 262_144,
        },
      ],
    },
  ],
  totals: {
    bookCount: 1,
    chapterCount: 1,
    chunkCount: 1,
    paragraphCount: 10,
    sourceTextUtf8Bytes: 1000,
    transferUtf8Bytes: 1200,
    estimatedInputTokens: 400,
    estimatedOutputTokens: 2048,
    maxOutputTokens: 262_144,
  },
};

const estimate = {
  requestHash: SHA,
  provider: "anthropic",
  model: "claude-test",
  estimatedInputTokens: 400,
  estimatedOutputTokens: 2048,
  estimateMethod: "actual host tokenizer count",
};

const candidateBooks = [{
  bookKey: "advantage",
  title: "优势谈判",
  chapterCount: 10,
  paragraphCount: 200,
  sourceGranularity: "paragraph" as const,
  traceabilityStatus: "ready" as const,
  parserFingerprint: "parser_test000001",
  sourceFormat: "epub" as const,
  parserProfile: "epub-v1",
  physicalUnitCount: 10,
  structureSource: "nav",
}];
const skillDestinationChoices = [{
  root: ".agents/skills",
  skillOutputPath: effectiveConfig.skillOutputPath,
  rootState: "existing" as const,
  recommended: true,
}];
type BuilderInput = Parameters<typeof buildLocalConfirmationShown>[0];
function buildLocal(input: Omit<BuilderInput, "revision" | "candidateBooks" | "skillDestinationChoices" | "recurationContext">) {
  return buildLocalConfirmationShown({ ...input, revision: 0, candidateBooks, skillDestinationChoices, recurationContext: null });
}
function buildRemote(input: Omit<Parameters<typeof buildRemoteConfirmationShown>[0], "revision" | "candidateBooks" | "skillDestinationChoices" | "recurationContext">) {
  return buildRemoteConfirmationShown({ ...input, revision: 0, candidateBooks, skillDestinationChoices, recurationContext: null });
}

describe("buildLocalConfirmationShown", () => {
  it("builds a valid local shown object with a null estimate/disclosure", () => {
    const shown = buildLocal({ runId: "run_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", requestHash: SHA, effectiveConfig, chapterTransferManifest: null });
    expect(shown.executionMode).toBe("local");
    expect(shown.requiredConfirmation).toBe("LOCAL");
    expect(shown.chapterTransferEstimate).toBeNull();
    expect(shown.transferDisclosure).toBeNull();
    expect(() => assertShownHashValid(shown)).not.toThrow();
  });

  it("allows a local shown object to still carry a manifest (no chapter analysis was requested is a separate null case)", () => {
    const shown = buildLocal({ runId: "run_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", requestHash: SHA, effectiveConfig, chapterTransferManifest: manifest });
    expect(generationConfirmationShownSchema.safeParse(shown).success).toBe(true);
  });
});

describe("buildRemoteConfirmationShown", () => {
  it("builds a valid remote shown object with the fixed disclosure tuple", () => {
    const shown = buildRemote({
      runId: "run_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      requestHash: SHA,
      effectiveConfig,
      chapterTransferManifest: manifest,
      chapterTransferEstimate: estimate,
      provider: "anthropic",
    });
    expect(shown.requiredConfirmation).toBe("SEND");
    expect(shown.transferDisclosure).toEqual(TRANSFER_DISCLOSURE);
    expect(() => assertShownHashValid(shown)).not.toThrow();
  });

  it("rejects a mismatched chapterTransferEstimate.requestHash", () => {
    expect(() =>
      buildRemote({
        runId: "run_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        requestHash: SHA,
        effectiveConfig,
        chapterTransferManifest: manifest,
        chapterTransferEstimate: { ...estimate, requestHash: `sha256:${"b".repeat(64)}` },
        provider: "anthropic",
      }),
    ).toThrow();
  });

  it("rejects a mismatched chapterTransferEstimate.provider", () => {
    expect(() =>
      buildRemote({
        runId: "run_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        requestHash: SHA,
        effectiveConfig,
        chapterTransferManifest: manifest,
        chapterTransferEstimate: estimate,
        provider: "openai",
      }),
    ).toThrow();
  });
});

describe("generationConfirmationShownSchema (discriminated union)", () => {
  it("rejects a local-shaped object claiming executionMode remote", () => {
    const shown = buildLocal({ runId: "run_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", requestHash: SHA, effectiveConfig, chapterTransferManifest: null });
    const tampered = { ...shown, executionMode: "remote" as const };
    expect(generationConfirmationShownSchema.safeParse(tampered).success).toBe(false);
  });

  it("rejects wrong fixed disclosure values on a remote object", () => {
    const shown = buildRemote({
      runId: "run_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      requestHash: SHA,
      effectiveConfig,
      chapterTransferManifest: manifest,
      chapterTransferEstimate: estimate,
      provider: "anthropic",
    });
    const badOrder = {
      ...shown,
      transferDisclosure: { mode: "one_private_chunk_at_a_time", excludes: ["unrelated_chunk", "full_book", "private_completion", "local_path"] },
    };
    expect(generationConfirmationShownSchema.safeParse(badOrder).success).toBe(false);
  });

  it("rejects a missing required field", () => {
    const shown = buildLocal({ runId: "run_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", requestHash: SHA, effectiveConfig, chapterTransferManifest: null });
    const { runId: _omitted, ...withoutRunId } = shown;
    expect(generationConfirmationShownSchema.safeParse(withoutRunId).success).toBe(false);
  });

  it("rejects an extra unrecognized field (strict)", () => {
    const shown = buildLocal({ runId: "run_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", requestHash: SHA, effectiveConfig, chapterTransferManifest: null });
    expect(generationConfirmationShownSchema.safeParse({ ...shown, extra: true }).success).toBe(false);
  });

  it("requires the selected destination to be displayed and exactly one choice to be recommended", () => {
    const shown = buildLocal({ runId: "run_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", requestHash: SHA, effectiveConfig, chapterTransferManifest: null });
    const missingSelectedPath = {
      ...shown,
      skillDestinationChoices: [{ ...shown.skillDestinationChoices[0]!, skillOutputPath: ".agents/skills/other" }],
    };
    expect(generationConfirmationShownSchema.safeParse(missingSelectedPath).success).toBe(false);
    const noRecommendation = {
      ...shown,
      skillDestinationChoices: shown.skillDestinationChoices.map((choice) => ({ ...choice, recommended: false })),
    };
    expect(generationConfirmationShownSchema.safeParse(noRecommendation).success).toBe(false);
  });
});

describe("assertShownHashValid / parseAndVerifyGenerationConfirmationShown", () => {
  it("throws GenerationConfirmationShownError when a displayed field is edited after hashing", () => {
    const shown = buildLocal({ runId: "run_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", requestHash: SHA, effectiveConfig, chapterTransferManifest: null });
    const tampered = { ...shown, effectiveConfig: { ...shown.effectiveConfig, collectionName: "改过的名字" } };
    expect(() => assertShownHashValid(tampered)).toThrow(GenerationConfirmationShownError);
  });

  it("parseAndVerifyGenerationConfirmationShown rejects structurally invalid input before hash checking", () => {
    expect(() => parseAndVerifyGenerationConfirmationShown({ not: "valid" })).toThrow();
  });

  it("parseAndVerifyGenerationConfirmationShown accepts a genuinely untampered object round-tripped through JSON", () => {
    const shown = buildRemote({
      runId: "run_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      requestHash: SHA,
      effectiveConfig,
      chapterTransferManifest: manifest,
      chapterTransferEstimate: estimate,
      provider: "anthropic",
    });
    const roundTripped = JSON.parse(JSON.stringify(shown));
    expect(parseAndVerifyGenerationConfirmationShown(roundTripped)).toEqual(shown);
  });
});
