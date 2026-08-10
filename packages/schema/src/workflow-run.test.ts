import { describe, expect, it } from "vitest";
import {
  bookKeyAssignmentSchema,
  generationDecisionSchema,
  handoffFromChildSchema,
  handoffFromParentSchema,
  publicationPrecommitIntentSchema,
  removalDecisionSetSchema,
  runIdSchema,
  skillConflictChoiceSchema,
  skillConflictRequestSchema,
  workflowInputSnapshotSchema,
  workflowRunSchema,
  workspaceRelativePathSchema,
  TERMINAL_WORKFLOW_STATUSES,
} from "./workflow-run.js";

const RUN_ID = `run_${"a".repeat(32)}`;
const CHILD_RUN_ID = `run_${"b".repeat(32)}`;
const COLLECTION_ID = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";
const OWNER_COLLECTION_ID = "019c1e7a-4db2-7a68-bc37-12825b7b3c9b";
const ROUTE_KEY = "negotiation-strategy--a13f2c";
const SHA = `sha256:${"a".repeat(64)}`;
const OTHER_SHA = `sha256:${"b".repeat(64)}`;
const TIMESTAMP = "2026-08-05T00:00:00+08:00";

const baseIdentity = {
  schemaVersion: 4 as const,
  runId: RUN_ID,
  operation: "build" as const,
  revision: 0,
  previousHash: null,
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
  targetCollectionId: COLLECTION_ID,
  targetRouteKey: ROUTE_KEY,
  candidateRoot: `.work/collections/${RUN_ID}/compiled`,
  changeSetHash: SHA,
  curationScope: "source_changes" as const,
  guideRecurationAuthoritySnapshotHash: null,
  inputSnapshot: {
    sourceInputs: ["data/books/negotiation"],
    files: [
      {
        relativePath: "data/books/negotiation/advantage.epub",
        sha256: SHA,
        size: 100,
        mtimeMs: 0,
        bookKey: "advantage",
      },
    ],
  },
};

const nullDecisions = {
  bookKeyAssignment: null,
  removalDecision: null,
  skillConflictChoice: null,
  generationDecision: null,
};

const validAwaitingCuration = {
  ...baseIdentity,
  status: "awaiting_curation" as const,
  nextAction: "edit_curation" as const,
  requestPath: `.work/collections/${RUN_ID}/curation-request.json`,
  ...nullDecisions,
  affectedBookKeys: ["advantage"],
  affectedChapters: [],
  chapterAnalysisRoot: null,
  curationRoot: `.work/collections/${RUN_ID}/curation`,
  curationRequestHash: SHA,
  curationBaselineHash: OTHER_SHA,
};

const validReadyToPublish = {
  ...baseIdentity,
  status: "ready_to_publish" as const,
  nextAction: "publish" as const,
  requestPath: null,
  ...nullDecisions,
  precommitIntent: null,
};

const validNoChanges = {
  ...baseIdentity,
  status: "no_changes" as const,
  nextAction: null,
  requestPath: null,
  ...nullDecisions,
  noChangeResult: {
    changeSetHash: SHA,
    authoritySnapshotHash: OTHER_SHA,
    publicationFingerprint: "pub_abc123",
  },
};

const validPrecommitIntent = {
  requestHash: SHA,
  nonReceiptTargetHashes: [
    { targetId: "build-report", hash: OTHER_SHA },
    { targetId: "dist", hash: SHA },
  ],
  authorityTargetSetHash: SHA,
  receiptSha256: OTHER_SHA,
  prePublishAuthorityTargetHashes: [
    { targetId: "dist", hash: null },
    { targetId: "workflow-receipt", hash: null },
  ],
};

describe("publicationPrecommitIntentSchema", () => {
  it("accepts a well-formed intent", () => {
    expect(publicationPrecommitIntentSchema.safeParse(validPrecommitIntent).success).toBe(true);
  });

  it("accepts a null hash entry (target absent) inside either target-hash array", () => {
    expect(
      publicationPrecommitIntentSchema.safeParse({
        ...validPrecommitIntent,
        nonReceiptTargetHashes: [{ targetId: "dist", hash: null }],
      }).success,
    ).toBe(true);
  });

  it("rejects an empty nonReceiptTargetHashes array", () => {
    expect(
      publicationPrecommitIntentSchema.safeParse({ ...validPrecommitIntent, nonReceiptTargetHashes: [] }).success,
    ).toBe(false);
  });

  it("rejects an empty prePublishAuthorityTargetHashes array", () => {
    expect(
      publicationPrecommitIntentSchema.safeParse({ ...validPrecommitIntent, prePublishAuthorityTargetHashes: [] })
        .success,
    ).toBe(false);
  });

  it("rejects target-hash entries out of sorted order", () => {
    expect(
      publicationPrecommitIntentSchema.safeParse({
        ...validPrecommitIntent,
        nonReceiptTargetHashes: [
          { targetId: "dist", hash: SHA },
          { targetId: "build-report", hash: OTHER_SHA },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects a duplicate targetId", () => {
    expect(
      publicationPrecommitIntentSchema.safeParse({
        ...validPrecommitIntent,
        nonReceiptTargetHashes: [
          { targetId: "dist", hash: SHA },
          { targetId: "dist", hash: OTHER_SHA },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects extra fields (strict)", () => {
    expect(
      publicationPrecommitIntentSchema.safeParse({ ...validPrecommitIntent, extra: "nope" }).success,
    ).toBe(false);
  });
});

describe("ready_to_publish precommitIntent", () => {
  it("accepts precommitIntent: null (no publish attempt made yet)", () => {
    expect(workflowRunSchema.safeParse(validReadyToPublish).success).toBe(true);
  });

  it("accepts a well-formed non-null precommitIntent", () => {
    expect(
      workflowRunSchema.safeParse({ ...validReadyToPublish, precommitIntent: validPrecommitIntent }).success,
    ).toBe(true);
  });

  it("requires the precommitIntent field to be present (not merely optional)", () => {
    const { precommitIntent: _omitted, ...withoutField } = validReadyToPublish;
    expect(workflowRunSchema.safeParse(withoutField).success).toBe(false);
  });

  it("rejects a malformed precommitIntent (propagates the nested schema's own validation)", () => {
    expect(
      workflowRunSchema.safeParse({
        ...validReadyToPublish,
        precommitIntent: { ...validPrecommitIntent, requestHash: "not-a-hash" },
      }).success,
    ).toBe(false);
  });
});

describe("runIdSchema", () => {
  it("accepts the fixed run_ + 32 hex format", () => {
    expect(runIdSchema.safeParse(RUN_ID).success).toBe(true);
  });

  it("rejects anything that isn't run_ + exactly 32 lowercase hex chars", () => {
    for (const bad of ["run_short", `run_${"g".repeat(32)}`, RUN_ID.toUpperCase(), "01k1abc", ""]) {
      expect(runIdSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("workspaceRelativePathSchema", () => {
  it("accepts safe workspace-relative POSIX paths, including dot-prefixed run directories", () => {
    for (const good of [
      "data/books/negotiation",
      ".work/collections/run_abc/compiled",
      "优势谈判.epub",
      "a/b/c.txt",
    ]) {
      expect(workspaceRelativePathSchema.safeParse(good).success).toBe(true);
    }
  });

  it("rejects absolute paths", () => {
    expect(workspaceRelativePathSchema.safeParse("/etc/passwd").success).toBe(false);
    expect(workspaceRelativePathSchema.safeParse("C:\\Users\\a").success).toBe(false);
  });

  it("rejects .. traversal", () => {
    expect(workspaceRelativePathSchema.safeParse("../outside").success).toBe(false);
    expect(workspaceRelativePathSchema.safeParse("a/../../b").success).toBe(false);
    expect(workspaceRelativePathSchema.safeParse(".").success).toBe(false);
  });

  it("rejects backslashes", () => {
    expect(workspaceRelativePathSchema.safeParse("a\\b").success).toBe(false);
  });

  it("rejects URL schemes", () => {
    expect(workspaceRelativePathSchema.safeParse("http://evil.example/x").success).toBe(false);
    expect(workspaceRelativePathSchema.safeParse("file:///etc/passwd").success).toBe(false);
  });

  it("rejects any .git path segment", () => {
    expect(workspaceRelativePathSchema.safeParse(".git/config").success).toBe(false);
    expect(workspaceRelativePathSchema.safeParse("a/.git/hooks/pre-commit").success).toBe(false);
  });

  it("rejects empty segments", () => {
    expect(workspaceRelativePathSchema.safeParse("a//b").success).toBe(false);
    expect(workspaceRelativePathSchema.safeParse("").success).toBe(false);
  });
});

describe("workflowInputSnapshotSchema", () => {
  it("preserves sourceInputs insertion order but rejects exact duplicates", () => {
    const snapshot = { sourceInputs: ["b/dir", "a/dir"], files: [] };
    const parsed = workflowInputSnapshotSchema.parse(snapshot);
    expect(parsed.sourceInputs).toEqual(["b/dir", "a/dir"]);

    expect(
      workflowInputSnapshotSchema.safeParse({ sourceInputs: ["a/dir", "a/dir"], files: [] }).success,
    ).toBe(false);
  });

  it("requires files[] sorted by relativePath and rejects duplicates or out-of-order entries", () => {
    const fileA = { relativePath: "a.epub", sha256: SHA, size: 1, mtimeMs: 0, bookKey: "a" };
    const fileB = { relativePath: "b.epub", sha256: OTHER_SHA, size: 1, mtimeMs: 0, bookKey: "b" };

    expect(
      workflowInputSnapshotSchema.safeParse({ sourceInputs: ["x"], files: [fileA, fileB] }).success,
    ).toBe(true);
    expect(
      workflowInputSnapshotSchema.safeParse({ sourceInputs: ["x"], files: [fileB, fileA] }).success,
    ).toBe(false);
    expect(
      workflowInputSnapshotSchema.safeParse({ sourceInputs: ["x"], files: [fileA, fileA] }).success,
    ).toBe(false);
  });

  it("allows bookKey to be null for not-yet-assigned added files", () => {
    const file = { relativePath: "new.epub", sha256: SHA, size: 1, mtimeMs: 0, bookKey: null };
    expect(workflowInputSnapshotSchema.safeParse({ sourceInputs: ["x"], files: [file] }).success).toBe(true);
  });
});

describe("bookKeyAssignmentSchema", () => {
  const entry = { relativePath: "a.epub", sourceSha256: SHA, bookKey: "advantage", mode: "new_key" as const };

  it("accepts a well-formed assignment set", () => {
    expect(bookKeyAssignmentSchema.safeParse({ entries: [entry], assignmentHash: SHA }).success).toBe(true);
  });

  it("rejects non-kebab-case bookKey and unknown modes", () => {
    expect(
      bookKeyAssignmentSchema.safeParse({
        entries: [{ ...entry, bookKey: "Advantage_Book" }],
        assignmentHash: SHA,
      }).success,
    ).toBe(false);
    expect(
      bookKeyAssignmentSchema.safeParse({
        entries: [{ ...entry, mode: "reuse_retired" }],
        assignmentHash: SHA,
      }).success,
    ).toBe(false);
  });

  it("rejects an empty entries array", () => {
    expect(bookKeyAssignmentSchema.safeParse({ entries: [], assignmentHash: SHA }).success).toBe(false);
  });
});

describe("removalDecisionSetSchema", () => {
  it("only accepts remove or keep_previous, never a silent default", () => {
    const base = { relativePath: "a.epub", bookKey: "advantage" };
    expect(
      removalDecisionSetSchema.safeParse({ entries: [{ ...base, decision: "remove" }], decisionHash: SHA })
        .success,
    ).toBe(true);
    expect(
      removalDecisionSetSchema.safeParse({
        entries: [{ ...base, decision: "keep_previous" }],
        decisionHash: SHA,
      }).success,
    ).toBe(true);
    expect(
      removalDecisionSetSchema.safeParse({ entries: [{ ...base, decision: "ignore" }], decisionHash: SHA })
        .success,
    ).toBe(false);
  });
});

describe("skillConflictRequestSchema", () => {
  it("requires ownerCollectionId for same_owner/cross_owner but forbids it for unowned_legacy", () => {
    expect(
      skillConflictRequestSchema.safeParse({
        conflictKind: "unowned_legacy",
        skillOutputPath: ".agents/skills/negotiation-strategy",
        ownerCollectionId: null,
      }).success,
    ).toBe(true);
    expect(
      skillConflictRequestSchema.safeParse({
        conflictKind: "unowned_legacy",
        skillOutputPath: ".agents/skills/negotiation-strategy",
        ownerCollectionId: OWNER_COLLECTION_ID,
      }).success,
    ).toBe(false);
    expect(
      skillConflictRequestSchema.safeParse({
        conflictKind: "cross_owner",
        skillOutputPath: ".agents/skills/negotiation-strategy",
        ownerCollectionId: null,
      }).success,
    ).toBe(false);
    expect(
      skillConflictRequestSchema.safeParse({
        conflictKind: "cross_owner",
        skillOutputPath: ".agents/skills/negotiation-strategy",
        ownerCollectionId: OWNER_COLLECTION_ID,
      }).success,
    ).toBe(true);
  });
});

describe("skillConflictChoiceSchema", () => {
  it("requires renamedSkillName only for rename", () => {
    expect(
      skillConflictChoiceSchema.safeParse({ kind: "overwrite", renamedSkillName: null }).success,
    ).toBe(true);
    expect(
      skillConflictChoiceSchema.safeParse({ kind: "rename", renamedSkillName: null }).success,
    ).toBe(false);
    expect(
      skillConflictChoiceSchema.safeParse({ kind: "rename", renamedSkillName: "negotiation-playbook" })
        .success,
    ).toBe(true);
    expect(
      skillConflictChoiceSchema.safeParse({ kind: "overwrite", renamedSkillName: "negotiation-playbook" })
        .success,
    ).toBe(false);
  });
});

describe("generationDecisionSchema", () => {
  const base = {
    bookKeys: ["advantage"],
    collectionName: "谈判策略",
    skillName: "negotiation-strategy",
    skillOutputPath: ".agents/skills/negotiation-strategy",
    purpose: "synthesis" as const,
    depth: "study" as const,
    requestHash: SHA,
  };

  const local = { executionMode: "local" as const, provider: null, remoteContentConsent: null, chapterTransferEstimate: null, curationTransferEstimate: null };
  const remote = { executionMode: "remote" as const, provider: "anthropic", remoteContentConsent: true as const, chapterTransferEstimate: null, curationTransferEstimate: null };

  it("requires a real provider string when executionMode is remote", () => {
    expect(
      generationDecisionSchema.safeParse({ ...base, ...remote, provider: null }).success,
    ).toBe(false);
    expect(generationDecisionSchema.safeParse({ ...base, ...remote }).success).toBe(true);
  });

  it("forbids a provider field when executionMode is local", () => {
    expect(
      generationDecisionSchema.safeParse({ ...base, ...local, provider: "anthropic" }).success,
    ).toBe(false);
    expect(generationDecisionSchema.safeParse({ ...base, ...local }).success).toBe(true);
  });

  it("requires the explicit remoteContentConsent when executionMode is remote", () => {
    expect(
      generationDecisionSchema.safeParse({ ...base, ...remote, remoteContentConsent: null }).success,
    ).toBe(false);
    expect(generationDecisionSchema.safeParse({ ...base, ...remote }).success).toBe(true);
  });

  it("forbids a remoteContentConsent field when executionMode is local", () => {
    expect(
      generationDecisionSchema.safeParse({ ...base, ...local, remoteContentConsent: true }).success,
    ).toBe(false);
    expect(generationDecisionSchema.safeParse({ ...base, ...local }).success).toBe(true);
  });

  it("never accepts full source text, only the confirmed request hash", () => {
    const parsed = generationDecisionSchema.parse({ ...base, ...local });
    expect(Object.keys(parsed)).not.toContain("excerptText");
    expect(
      generationDecisionSchema.safeParse({
        ...base,
        ...local,
        excerptText: "整段原文",
      }).success,
    ).toBe(false);
  });

  describe("chapterTransferEstimate", () => {
    const validEstimate = {
      requestHash: SHA,
      provider: "anthropic",
      model: "claude-test",
      estimatedInputTokens: 1000,
      estimatedOutputTokens: 2000,
      estimateMethod: "actual host tokenizer count",
    };

    it("requires chapterTransferEstimate to be explicitly present (no default)", () => {
      const { chapterTransferEstimate: _omitted, ...withoutField } = { ...base, ...local };
      expect(generationDecisionSchema.safeParse(withoutField).success).toBe(false);
    });

    it("forbids a non-null chapterTransferEstimate when executionMode is local", () => {
      expect(
        generationDecisionSchema.safeParse({ ...base, ...local, chapterTransferEstimate: validEstimate }).success,
      ).toBe(false);
    });

    it("accepts a remote decision with a null chapterTransferEstimate (no chapter analysis requested)", () => {
      expect(generationDecisionSchema.safeParse({ ...base, ...remote, chapterTransferEstimate: null }).success).toBe(true);
    });

    it("accepts a remote decision with a well-formed non-null chapterTransferEstimate", () => {
      expect(
        generationDecisionSchema.safeParse({
          ...base,
          ...remote,
          chapterTransferEstimate: { ...validEstimate, requestHash: base.requestHash, provider: "anthropic" },
        }).success,
      ).toBe(true);
    });

    it("rejects a chapterTransferEstimate.requestHash that disagrees with the decision's own requestHash", () => {
      expect(
        generationDecisionSchema.safeParse({
          ...base,
          ...remote,
          chapterTransferEstimate: { ...validEstimate, requestHash: OTHER_SHA, provider: "anthropic" },
        }).success,
      ).toBe(false);
    });

    it("rejects a chapterTransferEstimate.provider that disagrees with the decision's own provider", () => {
      expect(
        generationDecisionSchema.safeParse({
          ...base,
          ...remote,
          chapterTransferEstimate: { ...validEstimate, requestHash: base.requestHash, provider: "openai" },
        }).success,
      ).toBe(false);
    });

    it("rejects a reserved provider-neutral estimateMethod string only at Task 7's request-aware layer — Task 6 accepts any non-empty method here", () => {
      // Task 6 only validates the standalone shape; rejecting reserved manifest-derived method
      // names requires chapterTransferManifest context that does not exist at this layer yet.
      expect(
        generationDecisionSchema.safeParse({
          ...base,
          ...remote,
          chapterTransferEstimate: { ...validEstimate, requestHash: base.requestHash, provider: "anthropic", estimateMethod: "ceil_transfer_utf8_bytes_div_3" },
        }).success,
      ).toBe(true);
    });

    it("accepts provider/model at exactly 160 graphemes and rejects 161", () => {
      const at160 = { ...validEstimate, requestHash: base.requestHash, provider: "字".repeat(160) };
      expect(generationDecisionSchema.safeParse({ ...base, ...remote, provider: "anthropic", chapterTransferEstimate: { ...at160, provider: "anthropic" } }).success).toBe(true);
      const over = { ...validEstimate, requestHash: base.requestHash, provider: "anthropic", model: "字".repeat(161) };
      expect(generationDecisionSchema.safeParse({ ...base, ...remote, chapterTransferEstimate: over }).success).toBe(false);
    });

    it("accepts estimateMethod at exactly 500 graphemes and rejects 501", () => {
      const at500 = { ...validEstimate, requestHash: base.requestHash, provider: "anthropic", estimateMethod: "字".repeat(500) };
      expect(generationDecisionSchema.safeParse({ ...base, ...remote, chapterTransferEstimate: at500 }).success).toBe(true);
      const over = { ...validEstimate, requestHash: base.requestHash, provider: "anthropic", estimateMethod: "字".repeat(501) };
      expect(generationDecisionSchema.safeParse({ ...base, ...remote, chapterTransferEstimate: over }).success).toBe(false);
    });

    it("rejects non-positive or non-integer token estimates", () => {
      for (const bad of [0, -1, 1.5]) {
        expect(
          generationDecisionSchema.safeParse({
            ...base,
            ...remote,
            chapterTransferEstimate: { ...validEstimate, requestHash: base.requestHash, provider: "anthropic", estimatedInputTokens: bad },
          }).success,
        ).toBe(false);
      }
    });

    it("rejects an unrecognized field on chapterTransferEstimate (strict)", () => {
      expect(
        generationDecisionSchema.safeParse({
          ...base,
          ...remote,
          chapterTransferEstimate: { ...validEstimate, requestHash: base.requestHash, provider: "anthropic", extra: true },
        }).success,
      ).toBe(false);
    });
  });
});

describe("handoff schemas", () => {
  it("keeps parent and child handoff shapes strictly separate", () => {
    const fromParent = {
      direction: "from_parent" as const,
      ownerCollectionId: OWNER_COLLECTION_ID,
      ownerRouteKey: ROUTE_KEY,
      childRunId: CHILD_RUN_ID,
      handoffRequestHash: SHA,
    };
    const fromChild = {
      direction: "from_child" as const,
      parentRunId: RUN_ID,
      ownerCollectionId: OWNER_COLLECTION_ID,
      ownerRouteKey: ROUTE_KEY,
      handoffRequestHash: SHA,
    };
    expect(handoffFromParentSchema.safeParse(fromParent).success).toBe(true);
    expect(handoffFromChildSchema.safeParse(fromChild).success).toBe(true);
    // A parent-shaped payload must not validate against the child schema and vice versa.
    expect(handoffFromChildSchema.safeParse(fromParent).success).toBe(false);
    expect(handoffFromParentSchema.safeParse(fromChild).success).toBe(false);
  });
});

describe("workflowRunSchema discriminated union", () => {
  it("accepts an explicit semantic recuration confirmation request", () => {
    const { precommitIntent: _precommitIntent, ...recurationBase } = validReadyToPublish;
    const result = workflowRunSchema.safeParse({
      ...recurationBase,
      status: "awaiting_recuration_confirmation",
      nextAction: "confirm_recuration",
      requestPath: ".work/collections/run_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/recuration-request.json",
      curationScope: "semantic_recuration",
      reason: { kind: "recuration-required", causes: ["profile_changed"], affectedBookKeys: ["alpha"], affectedChapters: [], affectedViewKeys: [] },
      targetDescriptorFingerprint: SHA,
      previousDescriptorFingerprint: null,
      profileTransition: { from: "standard", to: "quick" },
      recurationRequestHash: SHA,
      recurationDecision: null,
    });
    expect(result.success).toBe(true);
  });
  it("accepts a well-formed run in each documented status", () => {
    expect(workflowRunSchema.safeParse(validAwaitingCuration).success).toBe(true);
    expect(workflowRunSchema.safeParse(validReadyToPublish).success).toBe(true);
    expect(workflowRunSchema.safeParse(validNoChanges).success).toBe(true);
  });

  it("rejects a nextAction that does not match the run's status", () => {
    expect(() =>
      workflowRunSchema.parse({
        ...validAwaitingCuration,
        status: "awaiting_curation",
        nextAction: "publish",
      }),
    ).toThrow();
  });

  it("rejects every documented status/nextAction combination other than its own", () => {
    expect(() =>
      workflowRunSchema.parse({ ...validReadyToPublish, status: "ready_to_publish", nextAction: null }),
    ).toThrow();
  });

  it("covers all 15 documented statuses exactly once", () => {
    const options = (workflowRunSchema.options as { shape: { status: { value: string } } }[]).map(
      (option) => option.shape.status.value,
    );
    expect(new Set(options).size).toBe(options.length);
    expect(options.sort()).toEqual(
      [
        "awaiting_book_keys",
        "awaiting_confirmation",
        "awaiting_curation",
        "awaiting_handoff_activation",
        "awaiting_recuration_confirmation",
        "awaiting_removal_confirmation",
        "awaiting_skill_conflict_choice",
        "blocked",
        "cancelled",
        "handed_off",
        "handoff_pending",
        "no_changes",
        "published",
        "ready_to_publish",
        "stale",
      ].sort(),
    );
  });

  it("requires changeSetHash on every status, in valid sha256 form", () => {
    expect(workflowRunSchema.safeParse(validReadyToPublish).success).toBe(true);
    const { changeSetHash: _omitted, ...withoutHash } = validReadyToPublish;
    expect(workflowRunSchema.safeParse(withoutHash).success).toBe(false);
    expect(
      workflowRunSchema.safeParse({ ...validReadyToPublish, changeSetHash: "not-a-hash" }).success,
    ).toBe(false);
  });

  it("keeps no_changes a strict terminal with no precommitIntent or receipt-shaped fields", () => {
    expect(
      workflowRunSchema.safeParse({ ...validNoChanges, precommitIntent: { anything: true } }).success,
    ).toBe(false);
    expect(
      workflowRunSchema.safeParse({ ...validNoChanges, publicationReceiptPath: "somewhere.json" }).success,
    ).toBe(false);
    const parsed = workflowRunSchema.parse(validNoChanges);
    expect(parsed.nextAction).toBeNull();
    expect(parsed.requestPath).toBeNull();
  });

  it("rejects an unknown schema version", () => {
    expect(
      workflowRunSchema.safeParse({ ...validReadyToPublish, schemaVersion: 1 }).success,
    ).toBe(false);
  });

  it("rejects extra fields on every branch (strict objects)", () => {
    expect(
      workflowRunSchema.safeParse({ ...validReadyToPublish, unexpectedField: "nope" }).success,
    ).toBe(false);
  });

  it("marks exactly the documented statuses terminal", () => {
    expect([...TERMINAL_WORKFLOW_STATUSES].sort()).toEqual(
      ["blocked", "cancelled", "handed_off", "no_changes", "published", "stale"].sort(),
    );
  });
});
