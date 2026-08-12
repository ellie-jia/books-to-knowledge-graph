import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { canonicalJsonFile } from "../canonical-json.js";
import { initializeSkillEvaluationRun, hashSkillEvaluationBytes, skillEvaluationRunDirectory } from "./run-store.js";
import { inspectSkillEvaluation, materializeSkillEvaluationReviews } from "./review.js";
import type { SkillEvaluationCase } from "@bkg/schema";

const RUN = `run_${"r".repeat(32)}`;
let root = "";

const CASE: SkillEvaluationCase = {
  schemaVersion: 1,
  caseId: "inspect-boundary",
  target: { kind: "published_collection", routeKey: "negotiation-strategy--a13f2c" },
  prompt: "回答一个受证据边界约束的问题。",
  selectedBookKeys: ["advantage"],
  expectedOutcome: "insufficient_evidence",
  intent: "unsupported",
  evidenceExpectation: { kind: "none" },
  requiredAnswerSections: ["Evidence boundary"],
  maxDeclaredFilesRead: 4,
  repeatCount: 1,
};

async function workspace(): Promise<string> {
  root = await realpath(await mkdtemp(join(tmpdir(), "bkg-skill-eval-review-")));
  const suiteDirectory = join(root, "evals/collection-skill/suites");
  await mkdir(suiteDirectory, { recursive: true });
  const suite = { schemaVersion: 1, suiteId: "formal", casePaths: ["../cases/inspect-boundary.json"] };
  const suiteCases = join(root, "evals/collection-skill/cases");
  await mkdir(suiteCases, { recursive: true });
  await writeFile(join(suiteCases, "inspect-boundary.json"), canonicalJsonFile(CASE));
  await writeFile(join(suiteDirectory, "formal.json"), canonicalJsonFile(suite));
  const suiteHash = hashSkillEvaluationBytes(canonicalJsonFile({ ...suite, cases: [CASE] }));
  await initializeSkillEvaluationRun(root, { evaluationRunId: RUN, suiteHash });
  await mkdir(join(root, skillEvaluationRunDirectory(RUN)), { recursive: true });
  await writeFile(join(root, skillEvaluationRunDirectory(RUN), "sealed-cases.json"), canonicalJsonFile([CASE]));
  return root;
}

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

describe("skill evaluation reviewer preparation", () => {
  it("inspect exposes only public phase data and never sealed expectations", async () => {
    const project = await workspace();
    const result = await inspectSkillEvaluation(project, RUN);
    const output = JSON.stringify(result);
    expect(result).toMatchObject({ evaluationRunId: RUN, phase: "producer", requests: [] });
    expect(output).not.toMatch(/expectedOutcome|intent|evidenceExpectation|requiredAnswerSections|maxDeclaredFilesRead|repeatCount|insufficient_evidence/u);
  });

  it("does not materialize reviewer roots before mechanical producer validation passes", async () => {
    const project = await workspace();
    const result = await materializeSkillEvaluationReviews(project, RUN, {
      evaluationRunId: RUN,
      status: "fail",
      attempts: [],
      failures: [],
      metrics: { declaredFilesRead: { total: 0, maximum: 0, isObservedAccessTrace: false } },
    });
    expect(result).toEqual({ evaluationRunId: RUN, status: "fail", requests: [] });
    await expect(rm(join(project, skillEvaluationRunDirectory(RUN), "reviewer"))).rejects.toMatchObject({ code: "ENOENT" });
  });
});
