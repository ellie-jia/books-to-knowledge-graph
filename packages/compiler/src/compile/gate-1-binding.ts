import { gate1AssessmentSchema } from "@bkg/schema";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { canonicalJsonFile } from "../canonical-json.js";
import type { CompileInput } from "../compile-input.js";
import { Gate1InputError, evaluateGate1, evaluateProjectedGate1, type Gate1Result } from "../curation/gate-1.js";
import type { LoadedCuration } from "../curation/load-curation.js";
import { createFilesystemReader, type AuthorityReader } from "../publication/authority-inventory.js";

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

/**
 * 发布路径的 Gate 1 绑定（decision ten）：先尝试与 `assertCurrentGate1Passed` 相同的精确
 * curationFingerprint 快路径（含 report 逐字节核对）；只有在 evaluateGate1 因为身份/fingerprint
 * 不匹配而抛出 `Gate1InputError`——而不是语义未通过——时，才回退到漂移感知的
 * `evaluateProjectedGate1`。回退路径没有存量 report 可比对：它评估的是针对本次 projection
 * 现算的过滤后结果，天然与磁盘上那份写于原始 assessment 时的 report 不会逐字节相同。
 */
export async function assertCurrentGate1PassedForPublish(
  workspaceRoot: string,
  original: LoadedCuration,
  projected: CompileInput,
  mode: "normal" | "degraded",
  authorityReader?: AuthorityReader,
): Promise<void> {
  const workRelativePath = `.work/collections/${original.collection.id}`;
  const workDir = join(workspaceRoot, ".work", "collections", original.collection.id);
  const assessmentPath = `${workRelativePath}/gate-1-assessment.yaml`;
  const reportPath = `${workRelativePath}/gate-1-report.json`;
  const reader = authorityReader ?? createFilesystemReader(workspaceRoot);

  let assessmentRaw: string;
  let reportRaw: string;
  try {
    [assessmentRaw, reportRaw] = await Promise.all([
      reader.readText(assessmentPath),
      reader.readText(reportPath),
    ]);
  } catch (error) {
    throw new Error(
      `正式发布需要当前 Collection 的 Gate 1 assessment 与 report：${workDir}`,
      { cause: error },
    );
  }
  const assessment = gate1AssessmentSchema.parse(parseYaml(assessmentRaw));

  let result: Gate1Result;
  let usedDriftAwareFallback = false;
  try {
    result = evaluateGate1(original, assessment);
  } catch (error) {
    if (!(error instanceof Gate1InputError)) throw error;
    result = evaluateProjectedGate1({ original, projected, assessment, mode });
    usedDriftAwareFallback = true;
  }

  if (usedDriftAwareFallback) {
    if (!result.passed) {
      throw new Error(
        `Gate 1（漂移感知绑定）未通过：${result.failures.map((failure) => failure.message).join("；")}`,
      );
    }
    return;
  }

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
