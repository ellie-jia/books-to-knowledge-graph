import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import type { AgentStage, WorkflowRun } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { connectionCandidatesRelativePath } from "./connection-candidates.js";
import { connectionDispositionRelativePath } from "./connection-disposition.js";
import { isCompilerOwnedLock } from "./stage-request.js";
import { derivedThemeDocumentsRelativePath } from "./theme-documents.js";
import { priorAuthoritySnapshotRelativePath } from "./prior-authority-snapshot.js";

export type AgentStageRootContext = Pick<
  Extract<WorkflowRun, { status: "awaiting_curation" }>,
  "runId" | "targetRouteKey" | "curationRoot" | "chapterAnalysisRoot" | "affectedBookKeys"
>;

function pathInside(root: string, target: string): boolean {
  const base = resolve(root);
  const candidate = resolve(target);
  return candidate === base || candidate.startsWith(`${base}/`);
}

function outputDeclarationMatches(declaredPath: string, outputPath: string): boolean {
  const declaration = declaredPath.endsWith("placeholder.yaml")
    ? declaredPath.slice(0, -"placeholder.yaml".length)
    : declaredPath.endsWith("placeholder.json")
      ? declaredPath.slice(0, -"placeholder.json".length)
      : declaredPath;
  return outputPath === declaration || outputPath.startsWith(declaration.endsWith("/") ? declaration : `${declaration}/`);
}

async function sha256File(path: string): Promise<{ readonly sha256: string; readonly bytes: number }> {
  const info = await lstat(path);
  if (info.isSymbolicLink() || !info.isFile()) throw new Error(`Agent stage output 必须是普通文件：${path}`);

  // Node on macOS does not expose openat(2) here, so this is best-effort containment, not fully
  // race-proof: O_NOFOLLOW and identity checks narrow the path-swap window without closing it.
  const handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const openedInfo = await handle.stat();
    if (!openedInfo.isFile() || openedInfo.dev !== info.dev || openedInfo.ino !== info.ino || openedInfo.size !== info.size) {
      throw new Error(`Agent stage output 在读取期间发生替换或变化：${path}`);
    }
    const bytes = await handle.readFile();
    const afterInfo = await handle.stat();
    if (afterInfo.dev !== openedInfo.dev || afterInfo.ino !== openedInfo.ino || afterInfo.size !== openedInfo.size) {
      throw new Error(`Agent stage output 在读取期间发生变化：${path}`);
    }
    return { sha256: `sha256:${createHash("sha256").update(bytes).digest("hex")}`, bytes: bytes.byteLength };
  } finally {
    await handle.close();
  }
}

export function stageRoots(run: AgentStageRootContext, stage: AgentStage): { inputs: string[]; outputs: string[] } {
  const privateRoot = `.work/collections/${run.runId}/agent-curation/candidates`;
  const collectionRoot = `${run.curationRoot}/collections/${run.targetRouteKey}`;
  switch (stage) {
    case "chapter-digests": return {
      inputs: run.chapterAnalysisRoot ? [run.chapterAnalysisRoot] : [],
      outputs: [
        `${privateRoot}/chapter-sources`,
        ...(run.chapterAnalysisRoot ? [run.chapterAnalysisRoot] : []),
        `${run.curationRoot}/books`,
      ],
    };
    case "book-maps": return {
      inputs: [`${run.curationRoot}/books`, `${privateRoot}/chapter-sources`],
      outputs: [
        `${privateRoot}/promotion-assessments`,
        `${privateRoot}/theme-summary-assessments.json`,
        ...run.affectedBookKeys.map((bookKey) => `${run.curationRoot}/books/${bookKey}/book-map.yaml`),
      ],
    };
    case "connections": return { inputs: [`${run.curationRoot}/books`, `${run.curationRoot}/collections/${run.targetRouteKey}/collection.yaml`, `${privateRoot}/promotion-finalizations`, priorAuthoritySnapshotRelativePath(run.runId), derivedThemeDocumentsRelativePath(run.runId), connectionCandidatesRelativePath(run.runId)], outputs: [`${collectionRoot}/connections.yaml`, connectionDispositionRelativePath(run.runId)] };
    case "presentations": return { inputs: [`${run.curationRoot}/books`, `${collectionRoot}/connections.yaml`], outputs: [`${collectionRoot}/views`] };
    case "guides": return { inputs: [`${collectionRoot}/views`, `${run.curationRoot}/books`], outputs: [`${collectionRoot}/views`] };
    case "quality-review": return { inputs: [run.curationRoot, `${privateRoot}/promotion-assessments`, `${privateRoot}/promotion-finalizations`, priorAuthoritySnapshotRelativePath(run.runId), connectionDispositionRelativePath(run.runId), `${privateRoot}/theme-summary-assessments.json`, `.work/collections/${run.runId}/agent-curation/requests/quality-facts.json`], outputs: [`${privateRoot}/quality-review.json`] };
  }
}

export async function snapshotInputFiles(
  workspaceRoot: string,
  roots: readonly string[],
  excludedOutputs: readonly string[] = [],
): Promise<{ paths: string[]; bytes: number; hash: string }> {
  const root = resolve(workspaceRoot);
  const entries: { path: string; sha256: string; bytes: number }[] = [];
  const walk = async (relativePath: string): Promise<void> => {
    const absolute = resolve(root, relativePath);
    if (!pathInside(root, absolute)) throw new Error(`stage input 路径逃出 workspace：${relativePath}`);
    let info;
    try { info = await lstat(absolute); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    if (info.isSymbolicLink()) throw new Error(`stage input 不得是符号链接：${relativePath}`);
    if (info.isDirectory()) {
      for (const child of (await readdir(absolute)).sort()) await walk(`${relativePath}/${child}`);
      return;
    }
    if (!info.isFile()) throw new Error(`stage input 必须是普通文件：${relativePath}`);
    if (isCompilerOwnedLock(relativePath)) return;
    if (excludedOutputs.some((output) => outputDeclarationMatches(output, relativePath))) return;
    if (
      relativePath.includes("/chapter-analysis/")
      && (relativePath.endsWith("-complete.json")
        || relativePath.endsWith("-merge.json")
        || relativePath.endsWith("/agent-self-checks.json"))
    ) return;
    const actual = await sha256File(absolute);
    entries.push({ path: relativePath, ...actual });
  };
  for (const inputRoot of roots) await walk(inputRoot);
  entries.sort((left, right) => left.path.localeCompare(right.path));
  return { paths: entries.map((entry) => entry.path), bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0), hash: hashCanonical(entries) };
}
