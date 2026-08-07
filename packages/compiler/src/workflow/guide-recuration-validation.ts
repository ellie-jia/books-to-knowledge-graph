import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { guideRecurationAuthoritySnapshotSchema, viewCurationFileSchema, type WorkflowRun } from "@bkg/schema";
import { parse as parseYaml } from "yaml";
import { hashCanonical } from "../fingerprint.js";

export class GuideRecurationValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GuideRecurationValidationError";
  }
}

type JsonObject = Record<string, unknown>;

function asObject(value: unknown, label: string): JsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new GuideRecurationValidationError(`${label} 必须是 YAML object`);
  }
  return structuredClone(value) as JsonObject;
}

function stripGuide(value: unknown, label: string): { semantic: JsonObject; guideHash: string | null } {
  const object = asObject(value, label);
  const type = object.type;
  if (type === "overview") {
    if ("guide" in object) throw new GuideRecurationValidationError(`${label} 的 overview 不得声明 guide`);
    return { semantic: object, guideHash: null };
  }
  if (type === "canvas-preset" || type === "method-chain") {
    const guide = object.guide;
    delete object.guide;
    return { semantic: object, guideHash: guide === undefined ? null : hashCanonical(guide) };
  }
  if (type === "local-bridges") {
    if ("guide" in object) throw new GuideRecurationValidationError(`${label} 的 local-bridges 根节点不得声明 guide`);
    if (!Array.isArray(object.bridges)) throw new GuideRecurationValidationError(`${label}.bridges 必须是数组`);
    const guideHashes: Array<string | null> = [];
    object.bridges = object.bridges.map((bridge, index) => {
      const parsedBridge = asObject(bridge, `${label}.bridges[${index}]`);
      const guide = parsedBridge.guide;
      delete parsedBridge.guide;
      guideHashes.push(guide === undefined ? null : hashCanonical(guide));
      return parsedBridge;
    });
    return { semantic: object, guideHash: hashCanonical(guideHashes) };
  }
  throw new GuideRecurationValidationError(`${label} 的 view type 不受 guide-only bootstrap reader 支持：${String(type)}`);
}

async function candidateViewFiles(candidateViewsRoot: string): Promise<string[]> {
  return (await readdir(candidateViewsRoot, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith(".yaml"))
    .map((entry) => entry.name)
    .sort();
}

/** Enforces that a guide recuration changed guide fields—and only guide fields—before publication. */
export async function assertGuideOnlyCandidateMutation(
  workspaceRoot: string,
  run: Extract<WorkflowRun, { status: "awaiting_curation" }>,
): Promise<void> {
  if (run.curationScope !== "view_guides") return;
  const root = resolve(workspaceRoot);
  const snapshot = guideRecurationAuthoritySnapshotSchema.parse(
    JSON.parse(
      await readFile(
        join(root, `.work/collections/${run.runId}/guide-recuration-authority-snapshot.json`),
        "utf8",
      ),
    ),
  );
  const authorityPrefix = `curation/collections/${run.targetRouteKey}/views/`;
  const authorityByName = new Map(
    snapshot.viewFiles.map((file) => [file.relativePath.slice(authorityPrefix.length), file] as const),
  );
  if ([...authorityByName.keys()].some((name) => name.includes("/") || name.length === 0)) {
    throw new GuideRecurationValidationError("authority snapshot 含有非法或嵌套的 view 路径");
  }
  const candidateViewsRoot = join(root, run.curationRoot, "collections", run.targetRouteKey, "views");
  const candidateNames = await candidateViewFiles(candidateViewsRoot);
  const authorityNames = [...authorityByName.keys()].sort();
  if (JSON.stringify(candidateNames) !== JSON.stringify(authorityNames)) {
    throw new GuideRecurationValidationError("guide-only recuration 不得新增、删除或重命名 view YAML 文件");
  }

  let guideChanged = false;
  for (const name of authorityNames) {
    const authorityFile = authorityByName.get(name)!;
    const candidateRaw = await readFile(join(candidateViewsRoot, name), "utf8");
    const authorityParsed = parseYaml(authorityFile.contentsUtf8);
    const candidateParsed = parseYaml(candidateRaw);
    viewCurationFileSchema.parse(candidateParsed);
    const authority = stripGuide(authorityParsed, `authority:${name}`);
    const candidate = stripGuide(candidateParsed, `candidate:${name}`);
    if (hashCanonical(authority.semantic) !== hashCanonical(candidate.semantic)) {
      throw new GuideRecurationValidationError(`guide-only recuration 修改了非 guide 语义：${name}`);
    }
    if (authority.guideHash !== candidate.guideHash) guideChanged = true;
  }
  if (!guideChanged) throw new GuideRecurationValidationError("guide-only recuration 必须至少修改一个 guide");
}
