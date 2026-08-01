import { createHash } from "node:crypto";
import { lstat } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import type { ArtifactManifest } from "@bkg/schema";
import { canonicalJson } from "../canonical-json.js";

/** Skill 只能发布到这些工作区托管根目录下的一个叶目录。 */
export const APPROVED_SKILL_ROOTS = [
  ".agents/skills",
  ".claude/skills",
  ".github/skills",
  ".copilot/skills",
] as const;

/**
 * A publication target deliberately contains no filesystem location or filesystem capability.
 * Validation authorizes only the logical target; a publisher must not use this value to perform a
 * path-based mutation.  That layer must hold its own no-follow/descriptor-relative capability for
 * the whole mutation (or use an atomic replacement whose parent it has safely acquired).
 */
export type ValidatedTarget = {
  readonly logicalId: string;
  readonly relativePath: string;
};

export type ArtifactFile = {
  readonly path: string;
  readonly contents: string;
};

function normalizePosixSlashes(path: string): string {
  return path.replace(/\/{2,}/g, "/").replace(/\/+$/, "");
}

export function assertSafeRelativePath(path: string, subject: string): void {
  if (
    path.length === 0 ||
    path.includes("\0") ||
    path.includes("\\") ||
    isAbsolute(path) ||
    /^[A-Za-z]:\//.test(path) ||
    path === "." ||
    path.split("/").some((part) => part.length === 0 || part === "." || part === "..")
  ) {
    throw new Error(`${subject} 必须是安全的相对 POSIX 路径：${path}`);
  }
}

function assertSkillName(skillName: string): void {
  if (
    skillName.length === 0 ||
    skillName.includes("/") ||
    skillName.includes("\\") ||
    skillName === "." ||
    skillName === ".."
  ) {
    throw new Error(`skillName 必须是单个非空目录名：${skillName}`);
  }
}

/**
 * Preflight-inspects the workspace and every existing component with `lstat`.  This deliberately
 * does not claim TOCTOU safety: a pathname can be swapped after inspection.  It is valid for
 * accepting configuration only; a future transaction must acquire a no-follow or descriptor-
 * relative filesystem capability before it mutates a validated logical target.
 */
export async function validateTargetAncestors(
  workspaceRoot: string,
  relativePath: string,
): Promise<void> {
  assertSafeRelativePath(relativePath, "目标路径");
  let current = resolve(workspaceRoot);
  const components = relativePath.split("/");

  for (const component of ["", ...components]) {
    if (component) current = join(current, component);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) {
        throw new Error(`目标路径的现有祖先不得是 symbolic link：${current}`);
      }
      if (!info.isDirectory()) {
        throw new Error(`目标路径的现有祖先必须是目录：${current}`);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
  }
}

/**
 * Normalizes repeated POSIX slashes and accepts exactly one Skill leaf below an approved root.
 * The returned value is journal-safe: it has no absolute path or OS-specific separator.
 */
export async function resolveSkillDestination(
  workspaceRoot: string,
  configured: string,
  skillName: string,
): Promise<ValidatedTarget> {
  assertSkillName(skillName);
  if (configured.includes("\\")) {
    throw new Error("skillOutputPath 必须使用 POSIX / 分隔符");
  }
  const normalized = normalizePosixSlashes(configured);
  if (isAbsolute(configured) || isAbsolute(normalized) || /^[A-Za-z]:\//.test(normalized)) {
    throw new Error("skillOutputPath 必须是工作区内相对路径");
  }

  const expectedPaths = APPROVED_SKILL_ROOTS.map((root) => `${root}/${skillName}`);
  if (!expectedPaths.includes(normalized as (typeof expectedPaths)[number])) {
    throw new Error("skillOutputPath 必须是已批准 Skill root 下的 skillName 叶目录");
  }

  await validateTargetAncestors(workspaceRoot, normalized);
  return { logicalId: skillName, relativePath: normalized };
}

/** Reject identical targets and parent/child collisions before a publication transaction starts. */
export function assertNoTargetOverlaps(targets: readonly ValidatedTarget[]): void {
  for (let index = 0; index < targets.length; index += 1) {
    const left = targets[index]!;
    assertSafeRelativePath(left.relativePath, `目标 ${left.logicalId}`);
    for (let otherIndex = index + 1; otherIndex < targets.length; otherIndex += 1) {
      const right = targets[otherIndex]!;
      assertSafeRelativePath(right.relativePath, `目标 ${right.logicalId}`);
      if (
        left.relativePath === right.relativePath ||
        left.relativePath.startsWith(`${right.relativePath}/`) ||
        right.relativePath.startsWith(`${left.relativePath}/`)
      ) {
        throw new Error(
          `发布目标 overlap：${left.logicalId} (${left.relativePath}) 与 ` +
            `${right.logicalId} (${right.relativePath})`,
        );
      }
    }
  }
}

function compareCodePoints(left: string, right: string): number {
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    const leftPoint = left.codePointAt(leftIndex)!;
    const rightPoint = right.codePointAt(rightIndex)!;
    if (leftPoint !== rightPoint) return leftPoint < rightPoint ? -1 : 1;
    leftIndex += leftPoint > 0xffff ? 2 : 1;
    rightIndex += rightPoint > 0xffff ? 2 : 1;
  }
  return leftIndex === left.length ? (rightIndex === right.length ? 0 : -1) : 1;
}

function sha256Utf8(value: string): string {
  return `sha256:${createHash("sha256").update(value, "utf8").digest("hex")}`;
}

/**
 * Produces a reproducible, schema-compatible manifest for a file set.  Equal duplicate paths with
 * equal bytes collapse to one entry; bytes that differ for a normalized path are an error.
 */
export function buildArtifactManifest(files: readonly ArtifactFile[]): ArtifactManifest {
  const contentsByPath = new Map<string, string>();
  for (const file of files) {
    const path = normalizePosixSlashes(file.path);
    assertSafeRelativePath(path, "产物路径");
    const existing = contentsByPath.get(path);
    if (existing !== undefined && existing !== file.contents) {
      throw new Error(`产物路径有不同 contents：${path}`);
    }
    contentsByPath.set(path, file.contents);
  }

  const manifestFiles = [...contentsByPath]
    .sort(([left], [right]) => compareCodePoints(left, right))
    .map(([path, contents]) => ({
      path,
      bytes: Buffer.byteLength(contents, "utf8"),
      sha256: sha256Utf8(contents),
    }));
  const schemaVersion = 1 as const;
  return {
    schemaVersion,
    files: manifestFiles,
    manifestHash: sha256Utf8(canonicalJson({ schemaVersion, files: manifestFiles })),
  };
}
