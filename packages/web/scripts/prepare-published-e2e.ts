import { spawn } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectionCurrentPointerSchema, WORKFLOW_RUN_SCHEMA_VERSION } from "@bkg/schema";
import { verifyActiveBuild } from "../../../packages/compiler/src/collection-storage/active-build.js";

export type PublishedE2ECommandRunner = (
  command: string,
  args: readonly string[],
  options: { readonly cwd: string },
) => Promise<void>;

export const runPublishedE2ECommand: PublishedE2ECommandRunner = (command, args, options) =>
  new Promise((resolvePromise, reject) => {
    const child = spawn(command, [...args], { cwd: options.cwd, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolvePromise() : reject(new Error(`${command} ${args.join(" ")} exited with ${code ?? "signal"}`)));
  });

export async function discoverActivatedRouteKeys(projectRoot: string): Promise<string[]> {
  const root = join(projectRoot, "collections");
  let entries;
  try { entries = await readdir(root, { withFileTypes: true }); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const routes: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    try {
      const pointer = collectionCurrentPointerSchema.parse(JSON.parse(await readFile(join(root, entry.name, "current.json"), "utf8")));
      if (pointer.routeKey !== entry.name) throw new Error(`current pointer route mismatch: ${entry.name}`);
      await verifyActiveBuild(projectRoot, { collectionId: pointer.collectionId, routeKey: pointer.routeKey });
      routes.push(entry.name);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return routes.sort();
}

export async function discoverCompletedRunIds(projectRoot: string, routeKeys: readonly string[]): Promise<string[]> {
  const runsRoot = join(projectRoot, ".work/collections");
  let entries;
  try { entries = await readdir(runsRoot, { withFileTypes: true }); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const latest = new Map<string, { runId: string; updatedAt: string }>();
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith("run_")) continue;
    try {
      const run = JSON.parse(await readFile(join(runsRoot, entry.name, "workflow-run.json"), "utf8")) as {
        schemaVersion?: number; status?: string; updatedAt?: string; completedBuild?: { routeKey?: string; buildId?: string };
      };
      const routeKey = run.completedBuild?.routeKey;
      if (run.schemaVersion !== WORKFLOW_RUN_SCHEMA_VERSION || run.status !== "completed" || !routeKey || !routeKeys.includes(routeKey) || typeof run.updatedAt !== "string") continue;
      const pointer = collectionCurrentPointerSchema.parse(JSON.parse(await readFile(join(projectRoot, "collections", routeKey, "current.json"), "utf8")));
      if (pointer.buildId !== run.completedBuild?.buildId) continue;
      const previous = latest.get(routeKey);
      if (!previous || run.updatedAt > previous.updatedAt || (run.updatedAt === previous.updatedAt && entry.name > previous.runId)) latest.set(routeKey, { runId: entry.name, updatedAt: run.updatedAt });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return [...latest.values()].map((entry) => entry.runId).sort();
}

/** Build the Web shell around already-active mirrors; no publish or authority mutation exists. */
export async function preparePublishedE2E(projectRoot: string, runner: PublishedE2ECommandRunner = runPublishedE2ECommand): Promise<readonly string[]> {
  const root = resolve(projectRoot);
  const routes = await discoverActivatedRouteKeys(root);
  if (routes.length === 0) throw new Error("active-build E2E requires at least one current Collection route");
  const runIds = await discoverCompletedRunIds(root, routes);
  await runner("npm", ["run", "build"], { cwd: root });
  for (const runId of runIds) {
    await runner("npm", ["run", "compile", "--", "open-collection", "--workspace", root, "--run-id", runId, "--view", "full_graph"], { cwd: root });
  }
  return routes;
}

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await preparePublishedE2E(projectRoot);
