import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { collectionCurationSchema, type GenerationDecision } from "@bkg/schema";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { canonicalJsonFile } from "../canonical-json.js";
import { buildCurationDescriptor, buildCurationLock, parseCurationLock } from "../agent-curation/descriptor.js";

/**
 * Rename support: renaming a Collection's Skill/route while keeping its identity (product-spec
 * §8.1's "Rename 保留现有 Collection UUID"). Direct activation swaps the complete route-pointer
 * roster and materialized mirrors in one transaction, so the same helper serves first activation,
 * semantic update completion, and the no-semantic fast path.
 */

async function writeJson(absolutePath: string, value: unknown): Promise<void> {
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, canonicalJsonFile(value), "utf8");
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
 * run's own candidate curation before `completeDirectBuild` reads it. Missing candidate bytes are
 * corruption and fail closed; this helper never repairs them from a global authority tree.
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
  const collectionYamlPath = join(candidateCollectionDir, "collection.yaml");
  const currentCollection = parseYaml(await readFile(collectionYamlPath, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") {
      throw new Error(`Rename candidate 缺少 run-private collection.yaml：${oldRouteKey}`);
    }
    throw error;
  })) as Record<string, unknown>;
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
