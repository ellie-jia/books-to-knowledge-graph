import { describe, expect, it } from "vitest";
import { curationCompleteSubmissionSchema, curationRequestInputSchema } from "./curation-handoff.js";

const VALID = {
  requestHash: `sha256:${"a".repeat(64)}`,
  executionMode: "local" as const,
  provider: null,
  candidateCurationHash: `sha256:${"b".repeat(64)}`,
  modifiedFiles: ["collections/example--a00001/connections.yaml"],
  selfCheckResults: [{ checkId: "connections_resolve", passed: true, notes: "ok" }],
};

describe("curationCompleteSubmissionSchema", () => {
  it("accepts the strict local submission contract", () => {
    expect(curationCompleteSubmissionSchema.parse(VALID)).toEqual(VALID);
  });

  it("requires a provider only for remote execution", () => {
    expect(curationCompleteSubmissionSchema.safeParse({ ...VALID, provider: "remote-agent" }).success).toBe(false);
    expect(
      curationCompleteSubmissionSchema.safeParse({ ...VALID, executionMode: "remote", provider: null }).success,
    ).toBe(false);
    expect(
      curationCompleteSubmissionSchema.safeParse({
        ...VALID,
        executionMode: "remote",
        provider: "remote-agent",
      }).success,
    ).toBe(true);
  });

  it("rejects unknown fields, unsafe paths, and duplicate audit entries", () => {
    expect(curationCompleteSubmissionSchema.safeParse({ ...VALID, unexpected: true }).success).toBe(false);
    expect(curationCompleteSubmissionSchema.safeParse({ ...VALID, modifiedFiles: ["../escape.yaml"] }).success).toBe(
      false,
    );
    expect(
      curationCompleteSubmissionSchema.safeParse({
        ...VALID,
        modifiedFiles: [VALID.modifiedFiles[0], VALID.modifiedFiles[0]],
      }).success,
    ).toBe(false);
    expect(
      curationCompleteSubmissionSchema.safeParse({
        ...VALID,
        selfCheckResults: [VALID.selfCheckResults[0], VALID.selfCheckResults[0]],
      }).success,
    ).toBe(false);
  });
});

function sourceChangesRequest(overrides: Record<string, unknown> = {}) {
  return {
    curationScope: "source_changes" as const,
    authoritySnapshotHash: null,
    curationProfile: "standard" as const,
    curationDescriptorFingerprint: `sha256:${"c".repeat(64)}`,
    requiredStages: ["book-maps", "connections", "presentations", "guides", "quality-review"] as const,
    operation: "update" as const,
    routeKey: "example--a00001",
    candidateBookPackages: [{ bookKey: "advantage", candidatePackageDir: ".work/collections/run_x/compiled/books/advantage" }],
    changedSources: { modified: ["advantage"], renamed: [], added: [], removed: [], rebuildRequired: [] },
    affectedBookKeys: ["advantage"],
    affectedChapters: [] as ReadonlyArray<{ bookKey: string; chapterKeys: readonly string[] }>,
    chapterAnalysisRoot: null as string | null,
    previousAuthorityInventoryHash: `sha256:${"a".repeat(64)}`,
    gateProfile: "normal" as const,
    candidateCurationRoot: ".work/collections/run_x/curation",
    requiredSelfChecks: ["connections_resolve", "sources_resolve"],
    ...overrides,
  };
}

function viewGuidesRequest(overrides: Record<string, unknown> = {}) {
  return {
    curationScope: "view_guides" as const,
    authoritySnapshotHash: `sha256:${"a".repeat(64)}`,
    curationProfile: "standard" as const,
    curationDescriptorFingerprint: `sha256:${"c".repeat(64)}`,
    requiredStages: ["guides", "quality-review"] as const,
    operation: "update" as const,
    routeKey: "example--a00001",
    candidateBookPackages: [],
    changedSources: { modified: [], renamed: [], added: [], removed: [], rebuildRequired: [] },
    affectedBookKeys: [],
    affectedChapters: [] as ReadonlyArray<{ bookKey: string; chapterKeys: readonly string[] }>,
    chapterAnalysisRoot: null as string | null,
    previousAuthorityInventoryHash: null,
    gateProfile: "normal" as const,
    candidateCurationRoot: ".work/collections/run_x/curation",
    requiredSelfChecks: ["guides_validate", "guides_evidence_closed", "guides_only_changed"],
    ...overrides,
  };
}

describe("curationRequestInputSchema — affectedChapters / chapterAnalysisRoot", () => {
  it("accepts a source_changes request with no chapter analysis (empty/null bootstrap)", () => {
    expect(curationRequestInputSchema.safeParse(sourceChangesRequest()).success).toBe(true);
  });

  it("accepts a source_changes request naming affected chapters bound to a chapterAnalysisRoot", () => {
    const request = sourceChangesRequest({
      affectedChapters: [{ bookKey: "advantage", chapterKeys: ["ch01", "ch02"] }],
      chapterAnalysisRoot: ".work/collections/run_x/chapter-analysis",
      requiredStages: ["chapter-digests", "book-maps", "connections", "presentations", "guides", "quality-review"],
    });
    expect(curationRequestInputSchema.safeParse(request).success).toBe(true);
  });

  it("rejects a non-empty affectedChapters with no chapterAnalysisRoot bound", () => {
    const request = sourceChangesRequest({ affectedChapters: [{ bookKey: "advantage", chapterKeys: ["ch01"] }] });
    expect(curationRequestInputSchema.safeParse(request).success).toBe(false);
  });

  it("rejects an affectedChapters entry whose bookKey is not in affectedBookKeys", () => {
    const request = sourceChangesRequest({
      affectedChapters: [{ bookKey: "harvard", chapterKeys: ["ch01"] }],
      chapterAnalysisRoot: ".work/collections/run_x/chapter-analysis",
    });
    expect(curationRequestInputSchema.safeParse(request).success).toBe(false);
  });

  it("rejects duplicate bookKey groups in affectedChapters", () => {
    const request = sourceChangesRequest({
      affectedChapters: [
        { bookKey: "advantage", chapterKeys: ["ch01"] },
        { bookKey: "advantage", chapterKeys: ["ch02"] },
      ],
      chapterAnalysisRoot: ".work/collections/run_x/chapter-analysis",
    });
    expect(curationRequestInputSchema.safeParse(request).success).toBe(false);
  });

  it("rejects an empty chapterKeys array within one group", () => {
    const request = sourceChangesRequest({
      affectedChapters: [{ bookKey: "advantage", chapterKeys: [] }],
      chapterAnalysisRoot: ".work/collections/run_x/chapter-analysis",
    });
    expect(curationRequestInputSchema.safeParse(request).success).toBe(false);
  });

  it("accepts a view_guides request with empty affectedChapters and a null chapterAnalysisRoot", () => {
    expect(curationRequestInputSchema.safeParse(viewGuidesRequest()).success).toBe(true);
  });

  it("rejects a view_guides request carrying any affectedChapters or a non-null chapterAnalysisRoot", () => {
    expect(
      curationRequestInputSchema.safeParse(
        viewGuidesRequest({ affectedChapters: [{ bookKey: "advantage", chapterKeys: ["ch01"] }] }),
      ).success,
    ).toBe(false);
    expect(
      curationRequestInputSchema.safeParse(
        viewGuidesRequest({ chapterAnalysisRoot: ".work/collections/run_x/chapter-analysis" }),
      ).success,
    ).toBe(false);
  });

  it("requires affectedChapters to be explicitly present (no default)", () => {
    const { affectedChapters: _omitted, ...rest } = sourceChangesRequest();
    expect(curationRequestInputSchema.safeParse(rest).success).toBe(false);
  });
});
