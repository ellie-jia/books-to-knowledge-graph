import type { BookManifest, SkillConflictChoice, SkillConflictRequest, WorkflowInputSnapshot } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { readBookPackageFiles } from "../curation/load-curation.js";

/**
 * Builds the real, machine-verifiable confirmation summary shown to the Agent before a generation
 * run: actual candidate book facts, never sample numbers. Provider, token counts, and duration are
 * deliberately absent — those are the Agent's own knowledge of its current execution
 * configuration, added only in the returned `generationDecision` (see `@bkg/schema`'s
 * `generationDecisionSchema`), never guessed here. See product-spec.md §8.1 "生成确认".
 */

export class GenerationRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GenerationRequestError";
  }
}

export type CandidateBookSummary = {
  readonly bookKey: string;
  readonly title: string;
  readonly chapterCount: number;
  readonly paragraphCount: number;
  readonly sourceGranularity: BookManifest["sourceGranularity"];
  readonly traceabilityStatus: BookManifest["traceabilityStatus"];
  readonly parserFingerprint: string;
};

/** Reads a candidate Book Package (already written under the run's candidate root) for its real facts. */
export async function summarizeCandidateBook(candidatePackageDir: string): Promise<CandidateBookSummary> {
  const { manifest, chapters, paragraphs } = await readBookPackageFiles(candidatePackageDir);
  return {
    bookKey: manifest.bookKey,
    title: manifest.title,
    chapterCount: chapters.chapters.length,
    paragraphCount: paragraphs.length,
    sourceGranularity: manifest.sourceGranularity,
    traceabilityStatus: manifest.traceabilityStatus,
    parserFingerprint: manifest.parserFingerprint,
  };
}

export type GenerationDefaultConfig = {
  readonly purpose: "synthesis";
  readonly depth: "reference" | "study";
};

/** product-spec.md §8.1 "生成确认": synthesis purpose, `study` depth, unless the Agent overrides. */
export const DEFAULT_GENERATION_CONFIG: GenerationDefaultConfig = { purpose: "synthesis", depth: "study" };

/** Batch form of `summarizeCandidateBook`, in the given order — build-coordinator.ts always has more than one candidate book to summarize at once. */
export async function summarizeCandidateBooks(
  candidatePackageDirs: readonly string[],
): Promise<readonly CandidateBookSummary[]> {
  return Promise.all(candidatePackageDirs.map((dir) => summarizeCandidateBook(dir)));
}

export type GenerationRequestInput = {
  readonly candidateBooks: readonly CandidateBookSummary[];
  readonly anchorResolverFingerprint: string;
  readonly inputSnapshot: WorkflowInputSnapshot;
  readonly defaultConfig: GenerationDefaultConfig;
  /** The detected conflict, or `null` when the proposed Skill path has no owner and doesn't exist. */
  readonly skillConflict: SkillConflictRequest | null;
  /** The Agent's resolution, or `null` before a conflict has been (or needs to be) resolved. */
  readonly skillConflictChoice: SkillConflictChoice | null;
};

export type GenerationRequest = GenerationRequestInput & {
  readonly requestHash: string;
};

/**
 * Covers candidate books, the input snapshot, default config, and the Skill conflict set
 * (detected conflict + resolution, whichever is known at the time). Resolving a conflict changes
 * `skillConflictChoice` from `null` to a concrete choice, which — by design — changes this hash:
 * any confirmation computed against the pre-resolution hash is stale and must be rejected.
 */
export function computeGenerationRequestHash(input: GenerationRequestInput): string {
  return hashCanonical(input);
}

export function buildGenerationRequest(input: GenerationRequestInput): GenerationRequest {
  if (input.candidateBooks.length === 0) {
    throw new GenerationRequestError("generation request 至少需要一本候选书籍");
  }
  return { ...input, requestHash: computeGenerationRequestHash(input) };
}

/**
 * The Agent's `generationDecision.requestHash` must reference the exact request it was shown.
 * Any prior decision, or a request recomputed after a change-set/skill-conflict update, produces
 * a different hash — referencing a stale one is rejected outright, never silently accepted.
 */
export function assertDecisionMatchesRequest(request: GenerationRequest, decisionRequestHash: string): void {
  if (decisionRequestHash !== request.requestHash) {
    throw new GenerationRequestError(
      `generationDecision.requestHash（${decisionRequestHash}）与当前 request hash` +
        `（${request.requestHash}）不一致；request 在决定提交前已发生变化，需要重新确认`,
    );
  }
}
