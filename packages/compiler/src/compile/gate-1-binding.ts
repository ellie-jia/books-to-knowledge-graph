import { gate1AssessmentSchema } from "@bkg/schema";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { canonicalJsonFile } from "../canonical-json.js";
import { evaluateGate1 } from "../curation/gate-1.js";
import type { LoadedCuration } from "../curation/load-curation.js";

/**
 * 把正式编译绑定到当前 Gate 1 快照。
 *
 * 不能只读取旧报告中的 `passed`：connections.yaml、Book Map、locks 或 evaluator 变化后，
 * 旧报告仍可能留在 `.work/`。这里用当前 LoadedCuration 重新评估，并要求磁盘报告与新结果
 * 逐字节一致。
 */
export async function assertCurrentGate1Passed(
  workspaceRoot: string,
  loaded: LoadedCuration,
): Promise<void> {
  const workDir = join(workspaceRoot, ".work", "collections", loaded.collection.id);
  const assessmentPath = join(workDir, "gate-1-assessment.yaml");
  const reportPath = join(workDir, "gate-1-report.json");

  let assessmentRaw: string;
  let reportRaw: string;
  try {
    [assessmentRaw, reportRaw] = await Promise.all([
      readFile(assessmentPath, "utf8"),
      readFile(reportPath, "utf8"),
    ]);
  } catch (error) {
    throw new Error(
      `正式编译需要当前 Collection 的 Gate 1 assessment 与 report：${workDir}`,
      { cause: error },
    );
  }

  const assessment = gate1AssessmentSchema.parse(parseYaml(assessmentRaw));
  const result = evaluateGate1(loaded, assessment);
  const expectedReport = canonicalJsonFile(result);
  if (reportRaw !== expectedReport) {
    throw new Error(
      "Gate 1 report 与当前 assessment、curation 或 evaluator 不一致；请重新运行 gate-1",
    );
  }
  if (!result.passed) {
    throw new Error(
      `Gate 1 未通过：${result.failures.map((failure) => failure.message).join("；")}`,
    );
  }
}
