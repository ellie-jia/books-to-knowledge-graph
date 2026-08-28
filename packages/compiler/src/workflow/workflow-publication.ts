import { cp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { collectionCurationSchema, type GenerationDecision } from "@bkg/schema";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { canonicalJsonFile } from "../canonical-json.js";
import { CURATION_COLLECTIONS_DIR } from "../paths.js";
import { buildCurationDescriptor, buildCurationLock, parseCurationLock } from "../agent-curation/descriptor.js";

/**
 * Rename support: renaming a Collection's Skill/route while keeping its identity (product-spec
 * §8.1's "Rename 保留现有 Collection UUID"). Only reachable for a first activation — an already-
 * active Collection's own rename choice is rejected earlier, at `resolveUpdateSkillConflictChoice`
 * (`update-coordinator.ts`): direct activation has no rollback-safe way yet to retire an old
 * route's `dist`/index entry and installed Skill mirror atomically with promoting a new one
 * (`activation/transaction.ts` deliberately dropped the old publication flow's generic tombstone
 * mechanism). `workflow/curation-handoff.ts`'s `completeCurationHandoff` is this pair's only
 * caller.
 */

async function writeJson(absolutePath: string, value: unknown): Promise<void> {
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, canonicalJsonFile(value), "utf8");
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function writeYamlFile(absolutePath: string, value: unknown): Promise<void> {
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, stringifyYaml(value), "utf8");
}

/**
 * `<newSkillName>--<same collectionId prefix>` — deterministic, never a fresh random suffix like a
 * brand-new build's own `deriveRouteKey` (`build-coordinator.ts`) would use: a Rename's route key
 * must be *reconstructible* the same way on every finalize attempt (a crash-then-resume calls this
 * again from the same `run.skillConflictChoice`/`run.targetCollectionId`, never re-derives from
 * scratch), and "Rename 保留现有 Collection UUID" (product-spec §8.1) means the identity survives a
 * Rename — only the human-facing slug changes, so keying the new route off the UUID that never
 * changes is what keeps it stable.
 */
export function deriveRenameRouteKey(newSkillName: string, collectionId: string): string {
  return `${newSkillName}--${collectionId.slice(0, 6)}`;
}

/**
 * Ensures a Rename's confirmed new `skill_name`/`slug`/`skillOutputPath` actually lands in this
 * run's own candidate curation before `completeDirectBuild` reads it. For the one path that still
 * reaches this (a first-activation build whose proposed name collided and was disambiguated via
 * `resolveSkillConflictChoice`), the Agent has already written a real candidate `collection.yaml`
 * during `awaiting_curation` — the "seed from authority" fallback below exists only for a caller
 * driving this against a run that skipped curation, and would throw for a genuinely first-ever
 * Collection (there is no authority copy yet); it is not reachable via the current build path.
 * Must be called with the *old* route key: this run's own candidate curation is always keyed by
 * `run.targetRouteKey`, never by the not-yet-realized new route — the directory itself is never
 * renamed, only its content.
 */
export async function applyRenameToCandidateCuration(
  workspaceRoot: string,
  runId: string,
  oldRouteKey: string,
  newSkillName: string,
  newSkillOutputPath: string,
  confirmedConfig?: Pick<GenerationDecision, "collectionName" | "purpose" | "depth">,
): Promise<void> {
  const candidateCollectionDir = join(
    resolve(workspaceRoot),
    `.work/collections/${runId}/curation/collections/${oldRouteKey}`,
  );
  if (!(await pathExists(join(candidateCollectionDir, "collection.yaml")))) {
    await cp(join(resolve(workspaceRoot), CURATION_COLLECTIONS_DIR, oldRouteKey), candidateCollectionDir, {
      recursive: true,
    });
  }
  const collectionYamlPath = join(candidateCollectionDir, "collection.yaml");
  const currentCollection = parseYaml(await readFile(collectionYamlPath, "utf8")) as Record<string, unknown>;
  const collection = collectionCurationSchema.parse({
    ...currentCollection,
    skill_name: newSkillName,
    slug: newSkillName,
    skillOutputPath: newSkillOutputPath,
    ...(confirmedConfig
      ? {
          name: confirmedConfig.collectionName,
          purpose: confirmedConfig.purpose,
          depth: confirmedConfig.depth,
        }
      : {}),
  });
  await writeYamlFile(collectionYamlPath, collection);
  const lockPath = join(candidateCollectionDir, "curation.lock.json");
  const currentLock = parseCurationLock(await readFile(lockPath, "utf8"));
  const descriptor = buildCurationDescriptor({
    workspaceRoot: resolve(workspaceRoot),
    collection,
    routeKey: deriveRenameRouteKey(newSkillName, collection.id),
  });
  await writeJson(lockPath, buildCurationLock(descriptor, currentLock.promotionCommitments));
}
