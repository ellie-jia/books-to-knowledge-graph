import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { collectionBuildManifestSchema, type CollectionBuildManifest } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { listActiveCollectionContexts } from "../collection-storage/active-collection.js";
import { verifySealedBuild } from "../collection-storage/sealed-build.js";
import { operationLivenessSchema, type OperationLiveness } from "../workflow/operation-liveness.js";
import { applyGc, describeSealedBuildForRetention, gcDryRun } from "./gc.js";
import {
  computeRetentionRoots,
  selectPrunableBuilds,
  type BuildRetentionCandidate,
  type RetainedBuildDescriptor,
} from "./retention.js";

/**
 * CLI-layer glue for `prune-builds` and `gc-library`: enumerate what actually exists on disk, then
 * hand it to the already-tested pure/thin functions in `retention.ts`/`gc.ts`. Deliberately does
 * not enumerate legacy `WorkflowRun`s — no listing capability exists for them today, and adding
 * one is out of this task's scope — so a legacy in-progress run is not yet reflected as a live
 * operation here. Every discovered build is still retained by default regardless (the plan's own
 * default policy), so this gap can only ever make GC *more* conservative, never less.
 */

async function listDirNames(path: string): Promise<string[]> {
  const entries = await readdir(path, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
}

type DiscoveredBuild = { readonly collectionId: string; readonly buildId: string; readonly manifest: CollectionBuildManifest };

async function discoverAllBuilds(workspaceRoot: string): Promise<readonly DiscoveredBuild[]> {
  const collectionIds = await listDirNames(join(workspaceRoot, "compiled/collections"));
  const builds: DiscoveredBuild[] = [];
  for (const collectionId of collectionIds) {
    const buildIds = await listDirNames(join(workspaceRoot, "compiled/collections", collectionId, "builds"));
    for (const buildId of buildIds) {
      const manifestPath = join(workspaceRoot, "compiled/collections", collectionId, "builds", buildId, "build-manifest.json");
      const manifest = collectionBuildManifestSchema.parse(JSON.parse(await readFile(manifestPath, "utf8")) as unknown);
      builds.push({ collectionId, buildId, manifest });
    }
  }
  return builds;
}

/**
 * Every Plan B rebuild-experiment candidate this workspace has ever prepared. Task 9's CLI names
 * each handoff file exactly `<candidateBuildId>.json` (see `rebuild-experiment-cli.ts`'s
 * `preparedFilePath`), so the file name doubles as the build it targets — used here to keep
 * `prune-builds` from ever accepting an explicit request to prune a candidate still awaiting
 * review, on top of `gc-library` treating it as a live `needs_input` operation. A prepared-but-
 * unaccepted candidate has no lease: Task 9's mechanism only ever exits via explicit accept, never
 * a timeout.
 */
async function discoverRebuildExperimentCandidates(
  workspaceRoot: string,
): Promise<readonly { readonly buildId: string; readonly operation: OperationLiveness }[]> {
  const dir = join(workspaceRoot, ".work/rebuild-experiments");
  const files = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  return files
    .filter((name) => name.endsWith(".json"))
    .map((name) => {
      const buildId = name.replace(/\.json$/, "");
      return {
        buildId,
        operation: operationLivenessSchema.parse({
          operationId: `rebuild_experiment_${buildId}`,
          workflowStatus: "needs_input",
          disposition: "active",
          leaseExpiresAt: null,
          updatedAt: new Date(0).toISOString(),
        }),
      };
    });
}

async function retainedBuildDescriptors(
  workspaceRoot: string,
  builds: readonly DiscoveredBuild[],
): Promise<RetainedBuildDescriptor[]> {
  return Promise.all(
    builds.map(async ({ collectionId, buildId, manifest }) => {
      const verified = await verifySealedBuild({ workspaceRoot, collectionId, buildId, routeKey: manifest.routeKey });
      return describeSealedBuildForRetention(verified);
    }),
  );
}

function readFlags(args: readonly string[], name: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === `--${name}`) values.push(args[index + 1]!);
  }
  return values;
}

async function writeManifest(workspaceRoot: string, command: string, manifest: unknown): Promise<void> {
  const dir = join(workspaceRoot, ".work/gc-reports");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${command}-${Date.now()}.json`), canonicalJsonFile(manifest), "utf8");
}

/**
 * `prune-builds`: dry-run by default (reports what *would* prune); `--apply` actually removes the
 * requested builds' sealed directories, after `selectPrunableBuilds` has refused any current/
 * pinned/in-progress one. Returns a machine-readable manifest of exactly what was (or would be)
 * removed, per plan Step 2.
 */
export async function runPruneBuildsCommand(workspaceRoot: string, args: readonly string[]): Promise<Record<string, unknown>> {
  const apply = args.includes("--apply");
  const requestedPruneBuildIds = new Set(readFlags(args, "prune"));
  const pinnedBuildIds = new Set(readFlags(args, "pin"));

  const active = await listActiveCollectionContexts(workspaceRoot);
  const currentBuildIds = new Set(active.map((context) => context.build.buildId));
  const builds = await discoverAllBuilds(workspaceRoot);
  const candidates: BuildRetentionCandidate[] = builds.map(({ collectionId, buildId }) => ({
    collectionId,
    buildId,
    isCurrent: currentBuildIds.has(buildId),
  }));
  const rebuildExperimentCandidates = await discoverRebuildExperimentCandidates(workspaceRoot);
  const inProgressBuildIds = new Set(rebuildExperimentCandidates.map((candidate) => candidate.buildId));

  const prunable = selectPrunableBuilds(candidates, requestedPruneBuildIds, pinnedBuildIds, inProgressBuildIds);
  if (apply) {
    for (const build of builds) {
      if (!prunable.includes(build.buildId)) continue;
      await rm(join(workspaceRoot, "compiled/collections", build.collectionId, "builds", build.buildId), {
        recursive: true,
        force: true,
      });
    }
  }
  const manifest = { dryRun: !apply, prunedBuildIds: prunable };
  await writeManifest(workspaceRoot, "prune-builds", manifest);
  return manifest;
}

/**
 * `gc-library --dry-run` (default) reports; a second, explicit `--apply` invocation deletes.
 * Retention roots come from *every* build `discoverAllBuilds` finds — the plan's default policy is
 * to keep everything, so only a build `prune-builds` has already removed is ever excluded, and
 * that happens automatically since a pruned build's directory is simply gone by the time this runs.
 */
export async function runGcLibraryCommand(workspaceRoot: string, args: readonly string[]): Promise<Record<string, unknown>> {
  const apply = args.includes("--apply");
  const builds = await discoverAllBuilds(workspaceRoot);
  const descriptors = await retainedBuildDescriptors(workspaceRoot, builds);
  const operations = (await discoverRebuildExperimentCandidates(workspaceRoot)).map((candidate) => candidate.operation);
  const roots = computeRetentionRoots(descriptors, operations);
  const report = await gcDryRun(workspaceRoot, roots, operations);
  if (apply) await applyGc(workspaceRoot, report);
  const manifest = { dryRun: !apply, ...report };
  await writeManifest(workspaceRoot, "gc-library", manifest);
  return manifest;
}
