import { describe, expect, it } from "vitest";
import {
  candidateBookSummarySchema,
  generationConfirmationDefaultsSchema,
  generationRequestInputSchema,
  generationRequestSchema,
} from "./generation-request.js";

const SHA = `sha256:${"a".repeat(64)}`;

function candidateBook(bookKey = "advantage") {
  return {
    bookKey,
    title: "优势谈判",
    chapterCount: 10,
    paragraphCount: 200,
    sourceGranularity: "paragraph" as const,
    traceabilityStatus: "ready" as const,
    parserFingerprint: "parser_test000001",
    sourceFormat: "epub" as const,
    parserProfile: "epub-v1",
    physicalUnitCount: 12,
    structureSource: "nav",
  };
}

function confirmationDefaults(bookKeys = ["advantage"]) {
  return {
    bookKeys,
    collectionName: "谈判策略",
    skillName: "negotiation-strategy",
    skillOutputPath: ".agents/skills/negotiation-strategy",
    purpose: "synthesis",
    depth: "study" as const,
    curationProfile: "standard" as const,
  };
}

function requestInput() {
  return {
    candidateBooks: [candidateBook()],
    recurationContext: null,
    anchorResolverFingerprint: "resolver_aaaaaaaaaaaa",
    inputSnapshot: {
      sourceInputs: ["data/books/advantage.epub"],
      files: [{ relativePath: "data/books/advantage.epub", sha256: SHA, size: 10, mtimeMs: 0, bookKey: "advantage" }],
    },
    confirmationDefaults: confirmationDefaults(),
    chapterTransferManifest: null, curationTransferManifest: null,
    skillConflict: null,
    skillConflictChoice: null,
  };
}

describe("candidateBookSummarySchema", () => {
  it("accepts a well-formed candidate summary", () => {
    expect(candidateBookSummarySchema.safeParse(candidateBook()).success).toBe(true);
  });

  it("rejects an unknown field (strict)", () => {
    expect(candidateBookSummarySchema.safeParse({ ...candidateBook(), extra: 1 }).success).toBe(false);
  });

  it("rejects a negative chapterCount", () => {
    expect(candidateBookSummarySchema.safeParse({ ...candidateBook(), chapterCount: -1 }).success).toBe(false);
  });

  it("accepts every first-batch ready sourceFormat", () => {
    for (const sourceFormat of ["epub", "pdf", "docx", "html", "text"] as const) {
      expect(candidateBookSummarySchema.safeParse({ ...candidateBook(), sourceFormat }).success).toBe(true);
    }
  });

  it("rejects an unrecognized sourceFormat", () => {
    expect(candidateBookSummarySchema.safeParse({ ...candidateBook(), sourceFormat: "not-a-format" }).success).toBe(false);
  });

  it("rejects an empty parserProfile", () => {
    expect(candidateBookSummarySchema.safeParse({ ...candidateBook(), parserProfile: "" }).success).toBe(false);
  });

  it("rejects a negative physicalUnitCount", () => {
    expect(candidateBookSummarySchema.safeParse({ ...candidateBook(), physicalUnitCount: -1 }).success).toBe(false);
  });

  it("accepts a zero physicalUnitCount (degenerate but not malformed)", () => {
    expect(candidateBookSummarySchema.safeParse({ ...candidateBook(), physicalUnitCount: 0 }).success).toBe(true);
  });

  it("rejects an empty structureSource", () => {
    expect(candidateBookSummarySchema.safeParse({ ...candidateBook(), structureSource: "" }).success).toBe(false);
  });

  it("requires sourceFormat/parserProfile/physicalUnitCount/structureSource — none are optional", () => {
    const { sourceFormat: _f, ...withoutSourceFormat } = candidateBook();
    const { parserProfile: _p, ...withoutParserProfile } = candidateBook();
    const { physicalUnitCount: _u, ...withoutPhysicalUnitCount } = candidateBook();
    const { structureSource: _s, ...withoutStructureSource } = candidateBook();
    expect(candidateBookSummarySchema.safeParse(withoutSourceFormat).success).toBe(false);
    expect(candidateBookSummarySchema.safeParse(withoutParserProfile).success).toBe(false);
    expect(candidateBookSummarySchema.safeParse(withoutPhysicalUnitCount).success).toBe(false);
    expect(candidateBookSummarySchema.safeParse(withoutStructureSource).success).toBe(false);
  });
});

describe("generationConfirmationDefaultsSchema", () => {
  it("accepts well-formed defaults", () => {
    expect(generationConfirmationDefaultsSchema.safeParse(confirmationDefaults()).success).toBe(true);
  });

  it("rejects duplicate bookKeys", () => {
    expect(generationConfirmationDefaultsSchema.safeParse(confirmationDefaults(["advantage", "advantage"])).success).toBe(false);
  });

  it("rejects an empty bookKeys array", () => {
    expect(generationConfirmationDefaultsSchema.safeParse(confirmationDefaults([])).success).toBe(false);
  });

  it("rejects bookKeys out of code-point order", () => {
    expect(generationConfirmationDefaultsSchema.safeParse(confirmationDefaults(["harvard", "advantage"])).success).toBe(false);
  });

  it("accepts an already-normalized skillOutputPath but rejects a trailing slash (normalization happens upstream in resolveSkillDestination, not in this schema)", () => {
    expect(generationConfirmationDefaultsSchema.safeParse(confirmationDefaults()).success).toBe(true);
    const withTrailingSlash = generationConfirmationDefaultsSchema.safeParse({
      ...confirmationDefaults(),
      skillOutputPath: ".agents/skills/negotiation-strategy/",
    });
    expect(withTrailingSlash.success).toBe(false);
  });

  it("rejects an empty collectionName", () => {
    expect(generationConfirmationDefaultsSchema.safeParse({ ...confirmationDefaults(), collectionName: "" }).success).toBe(false);
  });

  it("trims whitespace-only purpose to empty and rejects it", () => {
    expect(generationConfirmationDefaultsSchema.safeParse({ ...confirmationDefaults(), purpose: "   " }).success).toBe(false);
  });

  it("rejects an unrecognized depth", () => {
    expect(generationConfirmationDefaultsSchema.safeParse({ ...confirmationDefaults(), depth: "deep" }).success).toBe(false);
  });
});

describe("generationRequestInputSchema / generationRequestSchema", () => {
  it("accepts a well-formed request input with no chapter analysis", () => {
    expect(generationRequestInputSchema.safeParse(requestInput()).success).toBe(true);
  });

  it("rejects an empty candidateBooks array", () => {
    expect(generationRequestInputSchema.safeParse({ ...requestInput(), candidateBooks: [] }).success).toBe(false);
  });

  it("rejects a legacy defaultConfig field instead of confirmationDefaults (strict, no compatibility union)", () => {
    const { confirmationDefaults: _omitted, ...rest } = requestInput();
    const legacyShaped = { ...rest, defaultConfig: { purpose: "synthesis", depth: "study" } };
    expect(generationRequestInputSchema.safeParse(legacyShaped).success).toBe(false);
  });

  it("requires chapterTransferManifest to be explicitly present (null is valid, undefined is not)", () => {
    const { chapterTransferManifest: _omitted, ...rest } = requestInput();
    expect(generationRequestInputSchema.safeParse(rest).success).toBe(false);
  });

  it("accepts and hashes a full generationRequestSchema record", () => {
    const full = { ...requestInput(), requestHash: SHA };
    expect(generationRequestSchema.safeParse(full).success).toBe(true);
  });

  it("rejects generationRequestSchema without a requestHash", () => {
    expect(generationRequestSchema.safeParse(requestInput()).success).toBe(false);
  });

  it("rejects an unknown top-level field on the input schema (strict)", () => {
    expect(generationRequestInputSchema.safeParse({ ...requestInput(), extra: true }).success).toBe(false);
  });
});
