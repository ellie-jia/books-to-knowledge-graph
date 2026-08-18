import { spawn } from "node:child_process";
import { readFile, readdir, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WORKFLOW_RUN_SCHEMA_VERSION } from "@bkg/schema";

export type PublishedE2ECommandRunner = (
  command: string,
  args: readonly string[],
  options: { readonly cwd: string },
) => Promise<void>;

export const runPublishedE2ECommand: PublishedE2ECommandRunner = (command, args, options) =>
  new Promise((resolvePromise, reject) => {
    const child = spawn(command, [...args], { cwd: options.cwd, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`${command} ${args.join(" ")} exited with ${code ?? "signal"}`));
    });
  });

export async function discoverPublishedRouteKeys(projectRoot: string): Promise<string[]> {
  const collectionsRoot = join(projectRoot, "curation/collections");
  const entries = await readdir(collectionsRoot, { withFileTypes: true });
  const routes: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const collectionYaml = join(collectionsRoot, entry.name, "collection.yaml");
    try {
      if ((await stat(collectionYaml)).isFile()) routes.push(entry.name);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return routes.sort();
}

export async function discoverAgentCurationRunIds(projectRoot: string, routeKeys: readonly string[]): Promise<string[]> {
  const runsRoot = join(projectRoot, ".work/collections");
  let entries;
  try { entries = await readdir(runsRoot, { withFileTypes: true }); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const selected = new Map<string, { runId: string; updatedAt: string }>();
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith("run_")) continue;
    try {
      const run = JSON.parse(await readFile(join(runsRoot, entry.name, "workflow-run.json"), "utf8")) as { schemaVersion?: number; status?: string; targetRouteKey?: string; updatedAt?: string };
      if (run.schemaVersion !== WORKFLOW_RUN_SCHEMA_VERSION) continue;
      if (!routeKeys.includes(run.targetRouteKey ?? "") || (run.status !== "published" && run.status !== "ready_to_publish")) continue;
      if (typeof run.updatedAt !== "string") continue;
      if (!(await stat(join(runsRoot, entry.name, "agent-curation/progress.json"))).isFile()) continue;
      const previous = selected.get(run.targetRouteKey!);
      if (!previous || run.updatedAt > previous.updatedAt || (run.updatedAt === previous.updatedAt && entry.name > previous.runId)) {
        selected.set(run.targetRouteKey!, { runId: entry.name, updatedAt: run.updatedAt });
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return [...selected.values()].map((entry) => entry.runId).sort();
}

export async function preparePublishedE2E(
  projectRoot: string,
  runner: PublishedE2ECommandRunner = runPublishedE2ECommand,
): Promise<readonly string[]> {
  const root = resolve(projectRoot);
  const routeKeys = await discoverPublishedRouteKeys(root);
  const agentRunIds = await discoverAgentCurationRunIds(root, routeKeys);
  if (routeKeys.length === 0) throw new Error("published E2E requires at least one authority Collection route");
  await runner("npm", ["run", "build"], { cwd: root });
  await runner(
    "npm",
    ["run", "compile", "--", "publish", ...routeKeys.flatMap((routeKey) => ["--route", routeKey]), ...agentRunIds.flatMap((runId) => ["--agent-run", runId])],
    { cwd: root },
  );
  for (const runId of agentRunIds) {
    await runner(
      "npm",
      ["run", "compile", "--", "open-collection", "--workspace", root, "--run-id", runId, "--view", "full_graph"],
      { cwd: root },
    );
  }
  return routeKeys;
}

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await preparePublishedE2E(projectRoot);
}
