import { lstat, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  collectionCurationSchema,
  semanticKeySchema,
  type SkillConflictChoiceKind,
  type SkillConflictChoice,
  type SkillConflictKind,
  type SkillConflictRequest,
} from "@bkg/schema";
import { CURATION_COLLECTIONS_DIR } from "../paths.js";
import { resolveSkillDestination, type ValidatedTarget } from "../skill/manifest.js";

/**
 * Detects whether a proposed Skill destination is already owned by some Collection, classifies
 * the conflict, and validates the choices product-spec.md §8.1 "同名 Skill 处理" allows for each
 * kind. `resolveSkillDestination` (from `skill/manifest.ts`) still owns path-shape and ancestor
 * symlink safety; this module only adds the ownership layer on top.
 */

export class SkillConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SkillConflictError";
  }
}

export type SkillOwner = { readonly collectionId: string; readonly routeKey: string };

/** `skillOutputPath → owner` — the authority index built from every route's `collection.yaml`. */
export type SkillOwnerIndex = ReadonlyMap<string, SkillOwner>;

/**
 * Scans every `curation/collections/<routeKey>/collection.yaml` and resolves each declared
 * `skillOutputPath` to its normalized, journal-safe relative path. Two different routes resolving
 * to the same path is an authority corruption, not a normal conflict case — it's rejected outright
 * rather than silently picking one.
 */
export async function buildSkillOwnerIndex(workspaceRoot: string): Promise<SkillOwnerIndex> {
  const root = resolve(workspaceRoot);
  const collectionsDir = join(root, CURATION_COLLECTIONS_DIR);
  let routeKeys: readonly string[];
  try {
    routeKeys = (await readdir(collectionsDir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") routeKeys = [];
    else throw error;
  }

  const index = new Map<string, SkillOwner>();
  for (const routeKey of routeKeys) {
    const collectionYamlPath = join(collectionsDir, routeKey, "collection.yaml");
    let raw: string;
    try {
      raw = await readFile(collectionYamlPath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    const collection = collectionCurationSchema.parse(parseYaml(raw));
    const target = await resolveSkillDestination(root, collection.skillOutputPath, collection.skill_name);
    const existing = index.get(target.relativePath);
    if (existing && existing.collectionId !== collection.id) {
      throw new SkillConflictError(
        `Skill 路径 ${target.relativePath} 同时被 ${existing.collectionId} 与 ${collection.id} 声明为 owner，authority 清单已损坏`,
      );
    }
    index.set(target.relativePath, { collectionId: collection.id, routeKey });
  }
  return index;
}

export type SkillConflictAssessment =
  | { readonly kind: "no_conflict"; readonly skillOutputPath: string }
  | { readonly kind: SkillConflictKind; readonly skillOutputPath: string; readonly owner: SkillOwner | null };

async function pathExists(absolutePath: string): Promise<boolean> {
  try {
    await lstat(absolutePath);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/**
 * `currentCollectionId` is `null` for a `build` run (a new Collection can never already own
 * anything) and the update's own Collection id for `update`. Owner-match against `null` therefore
 * naturally never produces `same_owner` for `build` — there is no "self" yet to match.
 */
export async function assessSkillConflict(
  workspaceRoot: string,
  target: ValidatedTarget,
  currentCollectionId: string | null,
  ownerIndex: SkillOwnerIndex,
): Promise<SkillConflictAssessment> {
  const owner = ownerIndex.get(target.relativePath) ?? null;
  if (owner) {
    const kind: SkillConflictKind = owner.collectionId === currentCollectionId ? "same_owner" : "cross_owner";
    return { kind, skillOutputPath: target.relativePath, owner };
  }
  const exists = await pathExists(join(resolve(workspaceRoot), target.relativePath));
  if (exists) {
    return { kind: "unowned_legacy", skillOutputPath: target.relativePath, owner: null };
  }
  return { kind: "no_conflict", skillOutputPath: target.relativePath };
}

/**
 * Projects an assessment onto the shape persisted on `awaiting_skill_conflict_choice` runs
 * (`workflowRunSchema`'s `skillConflictRequestSchema`) — `null` for `no_conflict`, since that
 * status is never reached for a run carrying a conflict request at all.
 */
export function toSkillConflictRequest(assessment: SkillConflictAssessment): SkillConflictRequest | null {
  if (assessment.kind === "no_conflict") return null;
  return {
    conflictKind: assessment.kind,
    skillOutputPath: assessment.skillOutputPath,
    ownerCollectionId: assessment.owner?.collectionId ?? null,
  };
}

/** product-spec.md §8.1: each conflict kind allows exactly this set of choices, never more. */
export function allowedSkillConflictChoices(kind: SkillConflictKind): readonly SkillConflictChoiceKind[] {
  switch (kind) {
    case "unowned_legacy":
      return ["overwrite", "rename"];
    case "same_owner":
      return ["update_fold_in", "overwrite", "rename"];
    case "cross_owner":
      return ["update_fold_in", "rename"];
    default: {
      const exhaustive: never = kind;
      throw new SkillConflictError(`未知的 SkillConflictKind：${String(exhaustive)}`);
    }
  }
}

export function assertValidSkillConflictChoice(kind: SkillConflictKind, choice: SkillConflictChoiceKind): void {
  const allowed = allowedSkillConflictChoices(kind);
  if (!allowed.includes(choice)) {
    throw new SkillConflictError(`${kind} 场景不允许选择 ${choice}；允许的选择是 ${allowed.join(" / ")}`);
  }
}

/**
 * Re-validates a Rename choice's new identity from scratch: `newSkillName` must be a valid slug,
 * its resolved destination must be journal-safe (via `resolveSkillDestination`), and that
 * destination must not already be owned by anyone or exist on disk — a rename can never silently
 * collide with another Collection's Skill or a legacy directory.
 */
export async function validateSkillRename(
  workspaceRoot: string,
  newSkillName: string,
  newSkillOutputPathTemplate: string,
  ownerIndex: SkillOwnerIndex,
): Promise<ValidatedTarget> {
  const slugResult = semanticKeySchema.safeParse(newSkillName);
  if (!slugResult.success) {
    throw new SkillConflictError(`Rename 的新 skill_name 必须是合法 slug：${newSkillName}`);
  }
  const target = await resolveSkillDestination(workspaceRoot, newSkillOutputPathTemplate, newSkillName);
  if (ownerIndex.has(target.relativePath)) {
    throw new SkillConflictError(`Rename 目标 ${target.relativePath} 已经被另一个 Collection 声明为 owner`);
  }
  if (await pathExists(join(resolve(workspaceRoot), target.relativePath))) {
    throw new SkillConflictError(`Rename 目标 ${target.relativePath} 已经存在，必须选择一个尚不存在的路径`);
  }
  return target;
}

/**
 * Re-assesses the destination carried by the final generation decision. Configuration may change
 * during confirmation, so authorization obtained for an earlier path must never be reused for a
 * different owner or legacy directory.
 */
export async function assertConfirmedSkillDestinationAuthorized(
  workspaceRoot: string,
  skillName: string,
  skillOutputPath: string,
  currentCollectionId: string | null,
  choice: SkillConflictChoice | null,
  options: { readonly allowImplicitSameOwner?: boolean } = {},
): Promise<void> {
  const ownerIndex = await buildSkillOwnerIndex(workspaceRoot);
  if (choice?.kind === "rename") {
    if (choice.renamedSkillName !== skillName) {
      throw new SkillConflictError(
        `Rename 选择的 skill_name（${choice.renamedSkillName}）与最终确认值（${skillName}）不一致`,
      );
    }
    await validateSkillRename(workspaceRoot, skillName, skillOutputPath, ownerIndex);
    return;
  }

  const target = await resolveSkillDestination(workspaceRoot, skillOutputPath, skillName);
  const assessment = await assessSkillConflict(workspaceRoot, target, currentCollectionId, ownerIndex);
  if (assessment.kind === "no_conflict") {
    if (choice !== null) {
      throw new SkillConflictError(
        `最终 Skill 目标 ${target.relativePath} 已不同于先前冲突选择所针对的目标；请重新生成冲突请求并确认`,
      );
    }
    return;
  }
  if (assessment.kind === "same_owner" && choice === null && options.allowImplicitSameOwner) return;
  if (choice === null) {
    throw new SkillConflictError(
      `最终 Skill 目标 ${target.relativePath} 新出现 ${assessment.kind} 冲突，必须先完成冲突选择`,
    );
  }
  assertValidSkillConflictChoice(assessment.kind, choice.kind);
}
