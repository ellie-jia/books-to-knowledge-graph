import { spawn } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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

export async function preparePublishedE2E(
  projectRoot: string,
  runner: PublishedE2ECommandRunner = runPublishedE2ECommand,
): Promise<readonly string[]> {
  const root = resolve(projectRoot);
  const routeKeys = await discoverPublishedRouteKeys(root);
  if (routeKeys.length === 0) throw new Error("published E2E requires at least one authority Collection route");
  await runner("npm", ["run", "build"], { cwd: root });
  await runner(
    "npm",
    ["run", "compile", "--", "publish", ...routeKeys.flatMap((routeKey) => ["--route", routeKey])],
    { cwd: root },
  );
  return routeKeys;
}

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await preparePublishedE2E(projectRoot);
}
