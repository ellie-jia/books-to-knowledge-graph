import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { WorkflowInputSnapshot } from "@bkg/schema";
import { TEST_PARSER_FINGERPRINT, writeFormalWorkspace } from "../curation/formal-workspace.test-support.js";
import { hashCanonical } from "../fingerprint.js";
import {
  DEFAULT_GENERATION_CONFIG,
  GenerationRequestError,
  buildGenerationRequest,
  computeGenerationRequestHash,
  parseAndVerifyConfirmedGenerationRequest,
  parseAndVerifyGenerationRequest,
  summarizeCandidateBook,
  summarizeCandidateBooks,
  type CandidateBookSummary,
  type GenerationRequestInput,
} from "./generation-request.js";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshWorkspace(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-generation-request-"));
  await writeFormalWorkspace(tempRoot);
  return tempRoot;
}

const INPUT_SNAPSHOT: WorkflowInputSnapshot = {
  sourceInputs: ["data/books/book-a.epub", "data/books/book-b.epub"],
  files: [
    { relativePath: "data/books/book-a.epub", sha256: `sha256:${"7".repeat(64)}`, size: 10, mtimeMs: 0, bookKey: "book-a" },
    { relativePath: "data/books/book-b.epub", sha256: `sha256:${"7".repeat(64)}`, size: 10, mtimeMs: 0, bookKey: "book-b" },
  ],
};

function baseInput(candidateBooks: readonly CandidateBookSummary[]): GenerationRequestInput {
  return {
    candidateBooks: [...candidateBooks],
    recurationContext: null,
    anchorResolverFingerprint: "resolver_aaaaaaaaaaaa",
    inputSnapshot: INPUT_SNAPSHOT,
    confirmationDefaults: {
      bookKeys: [...candidateBooks].map((book) => book.bookKey).sort(),
      collectionName: "curation-test",
      skillName: "curation-test",
      skillOutputPath: ".agents/skills/curation-test",
      purpose: "synthesis",
      depth: "study",
      curationProfile: "standard",
    },
    chapterTransferManifest: null, curationTransferManifest: null,
    skillConflict: null,
    skillConflictChoice: null,
  };
}

describe("summarizeCandidateBook", () => {
  it("reads real chapter/paragraph counts and fingerprints from the candidate Book Package, never sample numbers", async () => {
    const root = await freshWorkspace();
    const summary = await summarizeCandidateBook(join(root, "compiled/books/book-a"));

    expect(summary).toEqual({
      bookKey: "book-a",
      title: "Book A",
      chapterCount: 1,
      paragraphCount: 2,
      sourceGranularity: "paragraph",
      traceabilityStatus: "ready",
      parserFingerprint: TEST_PARSER_FINGERPRINT,
      sourceFormat: "epub",
      parserProfile: "epub-v1",
      physicalUnitCount: 1,
      structureSource: "nav",
    });
  });

  it("reflects a degraded book's real traceabilityStatus rather than assuming ready", async () => {
    const root = await freshWorkspace();
    await writeFormalWorkspace(root, { bookATraceability: "degraded" });
    const summary = await summarizeCandidateBook(join(root, "compiled/books/book-a"));
    expect(summary.traceabilityStatus).toBe("degraded");
  });
});

describe("summarizeCandidateBooks", () => {
  it("summarizes multiple candidate Book Packages in the given order", async () => {
    const root = await freshWorkspace();
    const summaries = await summarizeCandidateBooks([
      join(root, "compiled/books/book-a"),
      join(root, "compiled/books/book-b"),
    ]);
    expect(summaries.map((summary) => summary.bookKey)).toEqual(["book-a", "book-b"]);
  });

  it("matches calling summarizeCandidateBook individually", async () => {
    const root = await freshWorkspace();
    const bookA = await summarizeCandidateBook(join(root, "compiled/books/book-a"));
    const bookB = await summarizeCandidateBook(join(root, "compiled/books/book-b"));
    const batch = await summarizeCandidateBooks([join(root, "compiled/books/book-a"), join(root, "compiled/books/book-b")]);
    expect(batch).toEqual([bookA, bookB]);
  });
});

describe("DEFAULT_GENERATION_CONFIG", () => {
  it("defaults to synthesis purpose and study depth per product-spec.md §8.1", () => {
    expect(DEFAULT_GENERATION_CONFIG).toEqual({ purpose: "synthesis", depth: "study" });
  });
});

describe("buildGenerationRequest", () => {
  it("requires at least one candidate book", () => {
    expect(() => buildGenerationRequest(baseInput([]))).toThrow(GenerationRequestError);
  });

  it("computes a request hash from real input, not a placeholder", async () => {
    const root = await freshWorkspace();
    const bookA = await summarizeCandidateBook(join(root, "compiled/books/book-a"));
    const request = buildGenerationRequest(baseInput([bookA]));
    expect(request.requestHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(request.candidateBooks).toEqual([bookA]);
  });
});

describe("computeGenerationRequestHash", () => {
  it("changes when the resolved Skill conflict choice is added, invalidating the pre-resolution hash", async () => {
    const root = await freshWorkspace();
    const bookA = await summarizeCandidateBook(join(root, "compiled/books/book-a"));
    const beforeChoice = baseInput([bookA]);
    const afterChoice: GenerationRequestInput = {
      ...beforeChoice,
      skillConflict: { conflictKind: "unowned_legacy", skillOutputPath: ".agents/skills/curation-test", ownerCollectionId: null },
      skillConflictChoice: { kind: "overwrite", renamedSkillName: null },
    };

    expect(computeGenerationRequestHash(beforeChoice)).not.toBe(computeGenerationRequestHash(afterChoice));
  });

  it("is deterministic for the same input", async () => {
    const root = await freshWorkspace();
    const bookA = await summarizeCandidateBook(join(root, "compiled/books/book-a"));
    const input = baseInput([bookA]);
    expect(computeGenerationRequestHash(input)).toBe(computeGenerationRequestHash(input));
  });

  it("changes when the input snapshot changes", async () => {
    const root = await freshWorkspace();
    const bookA = await summarizeCandidateBook(join(root, "compiled/books/book-a"));
    const input = baseInput([bookA]);
    const mutated: GenerationRequestInput = {
      ...input,
      inputSnapshot: { ...INPUT_SNAPSHOT, sourceInputs: ["data/books/negotiation"] },
    };
    expect(computeGenerationRequestHash(input)).not.toBe(computeGenerationRequestHash(mutated));
  });
});

describe("parseAndVerifyGenerationRequest", () => {
  it("accepts a decision whose requestHash matches the current, internally-consistent request", async () => {
    const root = await freshWorkspace();
    const bookA = await summarizeCandidateBook(join(root, "compiled/books/book-a"));
    const request = buildGenerationRequest(baseInput([bookA]));
    const raw = JSON.stringify(request);
    expect(parseAndVerifyGenerationRequest(raw, request.requestHash, request.requestHash)).toEqual(request);
  });

  it("rejects a decision that references a stale request hash", async () => {
    const root = await freshWorkspace();
    const bookA = await summarizeCandidateBook(join(root, "compiled/books/book-a"));
    const request = buildGenerationRequest(baseInput([bookA]));
    const raw = JSON.stringify(request);
    const staleHash = `sha256:${"0".repeat(64)}`;
    expect(() => parseAndVerifyGenerationRequest(raw, request.requestHash, staleHash)).toThrow(GenerationRequestError);
  });

  it("rejects a request whose content was edited in place while its requestHash was left untouched", async () => {
    const root = await freshWorkspace();
    const bookA = await summarizeCandidateBook(join(root, "compiled/books/book-a"));
    const request = buildGenerationRequest(baseInput([bookA]));
    const tampered = {
      ...request,
      candidateBooks: [{ ...bookA, title: "A Different Title" }],
    };
    const raw = JSON.stringify(tampered);
    expect(() => parseAndVerifyGenerationRequest(raw, request.requestHash, request.requestHash)).toThrow(
      GenerationRequestError,
    );
  });

  it("rejects a self-consistent replacement request even when the decision references its new hash", async () => {
    const root = await freshWorkspace();
    const bookA = await summarizeCandidateBook(join(root, "compiled/books/book-a"));
    const original = buildGenerationRequest(baseInput([bookA]));
    const replacement = buildGenerationRequest({
      ...baseInput([bookA]),
      anchorResolverFingerprint: "resolver_replacement",
    });
    expect(() =>
      parseAndVerifyGenerationRequest(
        JSON.stringify(replacement),
        original.requestHash,
        replacement.requestHash,
      ),
    ).toThrow(/generationRequestHash/);
  });

  it("rejects malformed JSON", () => {
    expect(() =>
      parseAndVerifyGenerationRequest("not json", `sha256:${"0".repeat(64)}`, `sha256:${"0".repeat(64)}`),
    ).toThrow(
      GenerationRequestError,
    );
  });

  it("rejects a request that doesn't match the schema", () => {
    const raw = JSON.stringify({ not: "a generation request" });
    expect(() =>
      parseAndVerifyGenerationRequest(raw, `sha256:${"0".repeat(64)}`, `sha256:${"0".repeat(64)}`),
    ).toThrow();
  });
});

describe("parseAndVerifyConfirmedGenerationRequest", () => {
  async function legacyConfirmedRequest(): Promise<Record<string, unknown>> {
    const root = await freshWorkspace();
    const bookA = await summarizeCandidateBook(join(root, "compiled/books/book-a"));
    const current = buildGenerationRequest(baseInput([bookA]));
    const legacyBooks = current.candidateBooks.map((book) => {
      const { sourceFormat, parserProfile, physicalUnitCount, structureSource, ...legacy } = book;
      void sourceFormat;
      void parserProfile;
      void physicalUnitCount;
      void structureSource;
      return legacy;
    });
    const { requestHash: ignoredHash, ...currentContent } = current;
    void ignoredHash;
    const legacyContent = { ...currentContent, candidateBooks: legacyBooks };
    return { ...legacyContent, requestHash: hashCanonical(legacyContent) };
  }

  it("resumes an already-confirmed pre-multi-format request without inventing source metadata", async () => {
    const legacy = await legacyConfirmedRequest();
    const requestHash = legacy.requestHash as string;

    const parsed = parseAndVerifyConfirmedGenerationRequest(JSON.stringify(legacy), requestHash, requestHash);

    expect(parsed).toEqual(legacy);
    expect(parsed.candidateBooks[0]).not.toHaveProperty("sourceFormat");
    expect(() => parseAndVerifyGenerationRequest(JSON.stringify(legacy), requestHash, requestHash)).toThrow();
  });

  it("rejects a partially migrated candidate rather than downgrading it to the legacy contract", async () => {
    const legacy = await legacyConfirmedRequest();
    const [first, ...rest] = legacy.candidateBooks as Array<Record<string, unknown>>;
    const { requestHash: ignoredHash, ...legacyContent } = legacy;
    void ignoredHash;
    const content = {
      ...legacyContent,
      candidateBooks: [{ ...first, sourceFormat: "epub" }, ...rest],
    };
    const requestHash = hashCanonical(content);
    const partial = { ...content, requestHash };

    expect(() => parseAndVerifyConfirmedGenerationRequest(JSON.stringify(partial), requestHash, requestHash)).toThrow();
  });

  it("still rejects edited legacy content whose bound hash belongs to the original request", async () => {
    const legacy = await legacyConfirmedRequest();
    const requestHash = legacy.requestHash as string;
    const [first, ...rest] = legacy.candidateBooks as Array<Record<string, unknown>>;
    const tampered = { ...legacy, candidateBooks: [{ ...first, title: "tampered" }, ...rest] };

    expect(() => parseAndVerifyConfirmedGenerationRequest(JSON.stringify(tampered), requestHash, requestHash)).toThrow(
      GenerationRequestError,
    );
  });
});
