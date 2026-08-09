import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AGENT_SELF_CHECK_FILE_NAME,
  AgentAttestationError,
  agentSelfCheckSubmissionSchema,
  parseBoundedAgentSelfCheckSubmissionJson,
  readAgentSelfCheckSubmission,
  type AgentAttestationBinding,
} from "./agent-attestation.js";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshDir(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-agent-attestation-"));
  return tempRoot;
}

const BINDING: AgentAttestationBinding = {
  runId: "run_x",
  curationRequestHash: `sha256:${"a".repeat(64)}`,
  generationDecisionHash: `sha256:${"b".repeat(64)}`,
};

function submission(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    runId: BINDING.runId,
    curationRequestHash: BINDING.curationRequestHash,
    generationDecisionHash: BINDING.generationDecisionHash,
    results: [
      { checkId: "chapter_relation_changes_reviewed", passed: true, notes: "reviewed" },
      { checkId: "chapter_source_faithfulness", passed: true, notes: "faithful" },
    ],
    ...overrides,
  };
}

describe("agentSelfCheckSubmissionSchema", () => {
  it("accepts a sorted, unique, bounded submission", () => {
    expect(agentSelfCheckSubmissionSchema.safeParse(submission()).success).toBe(true);
  });

  it("rejects duplicate checkIds", () => {
    const value = submission({
      results: [
        { checkId: "chapter_source_faithfulness", passed: true, notes: "a" },
        { checkId: "chapter_source_faithfulness", passed: true, notes: "b" },
      ],
    });
    expect(agentSelfCheckSubmissionSchema.safeParse(value).success).toBe(false);
  });

  it("rejects results not sorted by checkId", () => {
    const value = submission({
      results: [
        { checkId: "chapter_source_faithfulness", passed: true, notes: "a" },
        { checkId: "chapter_discarded_candidates_reviewed", passed: true, notes: "b" },
      ],
    });
    expect(agentSelfCheckSubmissionSchema.safeParse(value).success).toBe(false);
  });

  it("rejects passed: false (the field is a literal true attestation, not a boolean verdict)", () => {
    const value = submission({ results: [{ checkId: "x", passed: false, notes: "n" }] });
    expect(agentSelfCheckSubmissionSchema.safeParse(value).success).toBe(false);
  });

  it("rejects empty notes", () => {
    const value = submission({ results: [{ checkId: "x", passed: true, notes: "" }] });
    expect(agentSelfCheckSubmissionSchema.safeParse(value).success).toBe(false);
  });

  it("accepts checkId at exactly 160 graphemes and notes at exactly 2000 graphemes", () => {
    const value = submission({
      results: [{ checkId: "a".repeat(160), passed: true, notes: "b".repeat(2_000) }],
    });
    expect(agentSelfCheckSubmissionSchema.safeParse(value).success).toBe(true);
  });

  it("rejects checkId past 160 graphemes and notes past 2000 graphemes", () => {
    expect(
      agentSelfCheckSubmissionSchema.safeParse(
        submission({ results: [{ checkId: "a".repeat(161), passed: true, notes: "n" }] }),
      ).success,
    ).toBe(false);
    expect(
      agentSelfCheckSubmissionSchema.safeParse(
        submission({ results: [{ checkId: "x", passed: true, notes: "b".repeat(2_001) }] }),
      ).success,
    ).toBe(false);
  });

  it("accepts exactly 64 results and rejects 65", () => {
    const make = (count: number) =>
      submission({
        results: Array.from({ length: count }, (_, index) => ({
          checkId: `check-${String(index).padStart(3, "0")}`,
          passed: true,
          notes: "ok",
        })),
      });
    expect(agentSelfCheckSubmissionSchema.safeParse(make(64)).success).toBe(true);
    expect(agentSelfCheckSubmissionSchema.safeParse(make(65)).success).toBe(false);
  });

  it("rejects unknown top-level fields", () => {
    expect(agentSelfCheckSubmissionSchema.safeParse(submission({ unexpected: true })).success).toBe(false);
  });
});

describe("parseBoundedAgentSelfCheckSubmissionJson", () => {
  it("accepts a payload at exactly the 65536 byte cap", () => {
    const value = submission({
      results: [{ checkId: "x", passed: true, notes: "n" }],
    });
    const base = JSON.stringify(value);
    const padLen = 65_536 - Buffer.byteLength(base.replace(/"n"/, '""'), "utf8");
    const padded = { ...value, results: [{ checkId: "x", passed: true, notes: "n".repeat(padLen) }] };
    const raw = JSON.stringify(padded);
    expect(Buffer.byteLength(raw, "utf8")).toBe(65_536);
    expect(() => parseBoundedAgentSelfCheckSubmissionJson(raw)).not.toThrow();
  });

  it("rejects a payload one byte past the 65536 byte cap", () => {
    const value = submission({ results: [{ checkId: "x", passed: true, notes: "n" }] });
    const base = JSON.stringify(value);
    const padLen = 65_536 - Buffer.byteLength(base.replace(/"n"/, '""'), "utf8") + 1;
    const padded = { ...value, results: [{ checkId: "x", passed: true, notes: "n".repeat(padLen) }] };
    const raw = JSON.stringify(padded);
    expect(Buffer.byteLength(raw, "utf8")).toBe(65_537);
    expect(() => parseBoundedAgentSelfCheckSubmissionJson(raw)).toThrow(AgentAttestationError);
  });
});

describe("readAgentSelfCheckSubmission", () => {
  it("returns an empty map when no agent_semantic checks are required and the file is absent", async () => {
    const root = await freshDir();
    const result = await readAgentSelfCheckSubmission(root, BINDING, []);
    expect(result.size).toBe(0);
  });

  it("throws when required checks exist but the file is missing", async () => {
    const root = await freshDir();
    await expect(
      readAgentSelfCheckSubmission(root, BINDING, ["chapter_source_faithfulness"]),
    ).rejects.toThrow(AgentAttestationError);
  });

  it("throws when the file is present but nothing was required (empty-source-set)", async () => {
    const root = await freshDir();
    await writeFile(join(root, AGENT_SELF_CHECK_FILE_NAME), JSON.stringify(submission()), "utf8");
    await expect(readAgentSelfCheckSubmission(root, BINDING, [])).rejects.toThrow(AgentAttestationError);
  });

  it("reads back exactly the requested results when everything matches", async () => {
    const root = await freshDir();
    await writeFile(join(root, AGENT_SELF_CHECK_FILE_NAME), JSON.stringify(submission()), "utf8");
    const result = await readAgentSelfCheckSubmission(root, BINDING, [
      "chapter_relation_changes_reviewed",
      "chapter_source_faithfulness",
    ]);
    expect(result.size).toBe(2);
    expect(result.get("chapter_source_faithfulness")?.notes).toBe("faithful");
  });

  it("rejects a submission bound to a different runId/curationRequestHash/generationDecisionHash", async () => {
    const root = await freshDir();
    await writeFile(
      join(root, AGENT_SELF_CHECK_FILE_NAME),
      JSON.stringify(submission({ runId: "different-run" })),
      "utf8",
    );
    await expect(
      readAgentSelfCheckSubmission(root, BINDING, ["chapter_source_faithfulness", "chapter_relation_changes_reviewed"]),
    ).rejects.toThrow(/不绑定/);
  });

  it("rejects a submission missing a required checkId", async () => {
    const root = await freshDir();
    await writeFile(join(root, AGENT_SELF_CHECK_FILE_NAME), JSON.stringify(submission()), "utf8");
    await expect(
      readAgentSelfCheckSubmission(root, BINDING, [
        "chapter_relation_changes_reviewed",
        "chapter_source_faithfulness",
        "chapter_promotion_selection_reasonable",
      ]),
    ).rejects.toThrow(/缺少/);
  });

  it("rejects a submission carrying an extra, unrequested checkId", async () => {
    const root = await freshDir();
    await writeFile(join(root, AGENT_SELF_CHECK_FILE_NAME), JSON.stringify(submission()), "utf8");
    await expect(
      readAgentSelfCheckSubmission(root, BINDING, ["chapter_source_faithfulness"]),
    ).rejects.toThrow(/未被请求/);
  });

  it("rejects an oversized file before parsing (oversized-file)", async () => {
    const root = await freshDir();
    await mkdir(root, { recursive: true });
    const huge = submission({ results: [{ checkId: "x", passed: true, notes: "n".repeat(70_000) }] });
    await writeFile(join(root, AGENT_SELF_CHECK_FILE_NAME), JSON.stringify(huge), "utf8");
    await expect(readAgentSelfCheckSubmission(root, BINDING, ["x"])).rejects.toThrow(AgentAttestationError);
  });
});
