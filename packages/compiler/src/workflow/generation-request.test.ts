import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { WorkflowInputSnapshot } from "@bkg/schema";
import { TEST_PARSER_FINGERPRINT, writeFormalWorkspace } from "../curation/formal-workspace.test-support.js";
import {
  DEFAULT_GENERATION_CONFIG,
  GenerationRequestError,
  assertDecisionMatchesRequest,
  buildGenerationRequest,
  computeGenerationRequestHash,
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
    candidateBooks,
    anchorResolverFingerprint: "resolver_aaaaaaaaaaaa",
    inputSnapshot: INPUT_SNAPSHOT,
    defaultConfig: { purpose: "synthesis", depth: "study" },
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

describe("assertDecisionMatchesRequest", () => {
  it("accepts a decision whose requestHash matches the current request", async () => {
    const root = await freshWorkspace();
    const bookA = await summarizeCandidateBook(join(root, "compiled/books/book-a"));
    const request = buildGenerationRequest(baseInput([bookA]));
    expect(() => assertDecisionMatchesRequest(request, request.requestHash)).not.toThrow();
  });

  it("rejects a decision that references a stale request hash", async () => {
    const root = await freshWorkspace();
    const bookA = await summarizeCandidateBook(join(root, "compiled/books/book-a"));
    const request = buildGenerationRequest(baseInput([bookA]));
    const staleHash = `sha256:${"0".repeat(64)}`;
    expect(() => assertDecisionMatchesRequest(request, staleHash)).toThrow(GenerationRequestError);
  });
});
