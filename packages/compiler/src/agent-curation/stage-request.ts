import { agentStageRequestSchema, AGENT_STAGE_ORDER, stageIndex, type AgentStage, type AgentStageRequest } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";

export type StageRequestInput = Omit<AgentStageRequest, "schemaVersion">;

export function buildAgentStageRequest(input: StageRequestInput): AgentStageRequest {
  const index = stageIndex(input.stage);
  if (index < 0 || input.stageIndex !== index) throw new Error(`stageIndex 与 stage 不一致：${input.stage}`);
  if (input.declaredInputs.some((path) => path.includes("identity.lock.json") || path.includes("anchors.lock.json"))) {
    throw new Error("Agent stage 不得声明 identity.lock.json 或 anchors.lock.json");
  }
  if (input.declaredOutputs.some((path) => isCompilerOwnedLock(path))) {
    throw new Error("Agent stage 不得写入 Compiler-owned lock");
  }
  return agentStageRequestSchema.parse({ schemaVersion: 1, ...input });
}

export function isCompilerOwnedLock(path: string): boolean {
  return path.endsWith("identity.lock.json")
    || path.endsWith("anchors.lock.json")
    || path.endsWith("chapter-digests.lock.json")
    || path.endsWith("curation.lock.json");
}

export function hashAgentStageRequest(request: AgentStageRequest): string {
  return hashCanonical(request);
}

export function stagePlan(stage: AgentStage): { readonly inputs: readonly string[]; readonly outputs: readonly string[] } {
  switch (stage) {
    case "chapter-digests":
      return {
        inputs: ["chapter-analysis/"],
        outputs: ["chapter-analysis/", "agent-curation/candidates/chapter-sources/", "curation/books/"],
      };
    case "book-maps":
      return { inputs: ["curation/books/", "agent-curation/candidates/chapter-sources/"], outputs: ["agent-curation/candidates/promotion-assessments/", "agent-curation/candidates/theme-summary-assessments.json", "curation/books/<bookKey>/book-map.yaml"] };
    case "connections":
      return { inputs: ["curation/books/", "curation/collections/", "agent-curation/prior-authority-snapshot.json", "agent-curation/candidates/promotion-finalizations/", "agent-curation/connections/requests/derived-theme-documents.json", "agent-curation/connections/requests/connection-candidates.json"], outputs: ["curation/collections/connections.yaml", "agent-curation/candidates/connection-disposition-receipt.json"] };
    case "presentations":
      return { inputs: ["curation/books/", "curation/collections/connections.yaml"], outputs: ["curation/collections/views/"] };
    case "guides":
      return { inputs: ["curation/collections/views/", "curation/books/"], outputs: ["curation/collections/views/"] };
    case "quality-review":
      return { inputs: ["curation/", "agent-curation/prior-authority-snapshot.json", "agent-curation/candidates/theme-summary-assessments.json", "agent-curation/candidates/"], outputs: ["agent-curation/candidates/quality-review.json"] };
  }
}

export function assertRequiredStagePlan(requiredStages: readonly AgentStage[]): void {
  let previous = -1;
  for (const stage of requiredStages) {
    const index = AGENT_STAGE_ORDER.indexOf(stage);
    if (index <= previous) throw new Error("requiredStages 必须是 canonical 顺序且无重复");
    previous = index;
  }
}
