import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { countGraphemes, sha256Schema } from "@bkg/schema";

export class AgentAttestationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgentAttestationError";
  }
}

const MAX_AGENT_SELF_CHECK_UTF8_BYTES = 65_536;
const MAX_RESULTS = 64;
const MAX_CHECK_ID_GRAPHEMES = 160;
const MAX_NOTES_GRAPHEMES = 2_000;

const bounded = (max: number) =>
  z.string().min(1).refine((value) => countGraphemes(value) <= max, `文本不超过 ${max} 个 grapheme`);

const agentSelfCheckResultSchema = z
  .object({
    checkId: bounded(MAX_CHECK_ID_GRAPHEMES),
    passed: z.literal(true),
    notes: bounded(MAX_NOTES_GRAPHEMES),
  })
  .strict();

export const agentSelfCheckSubmissionSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: z.string().min(1),
    curationRequestHash: sha256Schema,
    generationDecisionHash: sha256Schema,
    results: z.array(agentSelfCheckResultSchema).max(MAX_RESULTS),
  })
  .strict()
  .superRefine((value, ctx) => {
    const ids = value.results.map((result) => result.checkId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["results"], message: "checkId 不得重复" });
    }
    if (!ids.every((id, index) => index === 0 || id > ids[index - 1]!)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["results"], message: "results 必须按 checkId 升序排列" });
    }
  });

export type AgentSelfCheckResult = z.infer<typeof agentSelfCheckResultSchema>;
export type AgentSelfCheckSubmission = z.infer<typeof agentSelfCheckSubmissionSchema>;

/** Fixed filename read from `chapterAnalysisRoot`; never a caller-selected path. */
export const AGENT_SELF_CHECK_FILE_NAME = "agent-self-checks.json";

/** Rejects an oversized attestation file before `JSON.parse()` ever runs. */
export function parseBoundedAgentSelfCheckSubmissionJson(raw: string): unknown {
  const byteLength = Buffer.byteLength(raw, "utf8");
  if (byteLength > MAX_AGENT_SELF_CHECK_UTF8_BYTES) {
    throw new AgentAttestationError(`agent-self-checks.json exceeds ${MAX_AGENT_SELF_CHECK_UTF8_BYTES} UTF-8 bytes`);
  }
  return JSON.parse(raw) as unknown;
}

export type AgentAttestationBinding = {
  readonly runId: string;
  readonly curationRequestHash: string;
  readonly generationDecisionHash: string;
};

/**
 * Reads and validates the fixed private file `<chapterAnalysisRoot>/agent-self-checks.json`. The
 * Agent's `passed: true` is treated as its explicit attestation, never a Compiler-derived fact —
 * this function only proves the file is well-formed, bound to the current run/request/decision,
 * and covers exactly the requested `agent_semantic` IDs (no less, no more). Returns `null` only
 * when `requiredAgentSemanticIds` is empty and the file is legitimately absent; any other mismatch
 * (missing-but-required, present-but-not-required, stale binding, extra/missing IDs) throws.
 */
export async function readAgentSelfCheckSubmission(
  chapterAnalysisRoot: string,
  binding: AgentAttestationBinding,
  requiredAgentSemanticIds: readonly string[],
): Promise<ReadonlyMap<string, AgentSelfCheckResult>> {
  const path = join(chapterAnalysisRoot, AGENT_SELF_CHECK_FILE_NAME);
  let raw: string | null;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") raw = null;
    else throw error;
  }

  if (raw === null) {
    if (requiredAgentSemanticIds.length > 0) {
      throw new AgentAttestationError(
        `agent-self-checks.json 缺失，但存在必须完成的 agent_semantic 自检项：${[...requiredAgentSemanticIds].sort().join(", ")}`,
      );
    }
    return new Map();
  }
  if (requiredAgentSemanticIds.length === 0) {
    throw new AgentAttestationError("本次 request 没有 agent_semantic 自检项，agent-self-checks.json 不应存在");
  }

  const submission = agentSelfCheckSubmissionSchema.parse(parseBoundedAgentSelfCheckSubmissionJson(raw));
  if (
    submission.runId !== binding.runId ||
    submission.curationRequestHash !== binding.curationRequestHash ||
    submission.generationDecisionHash !== binding.generationDecisionHash
  ) {
    throw new AgentAttestationError("agent-self-checks.json 与当前 run/request/generationDecision 不绑定");
  }

  const resultIds = new Set(submission.results.map((result) => result.checkId));
  const required = new Set(requiredAgentSemanticIds);
  const missing = [...required].filter((id) => !resultIds.has(id)).sort();
  const extra = [...resultIds].filter((id) => !required.has(id)).sort();
  if (missing.length > 0) {
    throw new AgentAttestationError(`agent-self-checks.json 缺少必须完成的自检项：${missing.join(", ")}`);
  }
  if (extra.length > 0) {
    throw new AgentAttestationError(`agent-self-checks.json 包含未被请求的自检项：${extra.join(", ")}`);
  }
  return new Map(submission.results.map((result) => [result.checkId, result]));
}
