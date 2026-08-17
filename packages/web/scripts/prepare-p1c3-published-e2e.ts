import { randomBytes } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJsonFile } from "../../../packages/compiler/src/canonical-json.js";
import { hashCanonical } from "../../../packages/compiler/src/fingerprint.js";

const repoRoot = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const fixtureRoot = join(repoRoot, "fixtures/ui/minimal");
const routeKey = "fixture-collection--f00001";

async function command(command: string, args: readonly string[], cwd: string): Promise<void> {
  const { spawn } = await import("node:child_process");
  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn(command, [...args], {
      cwd,
      stdio: "inherit",
      env: { ...process.env, UV_CACHE_DIR: process.env.UV_CACHE_DIR ?? "/private/tmp/bkg-p1c3-uv-cache" },
    });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolvePromise() : reject(new Error(`${command} exited with ${code ?? "signal"}`)));
  });
}

export type P1C3PublishedPreparation = {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly routeKey: string;
};

export async function prepareP1C3PublishedE2E(): Promise<P1C3PublishedPreparation> {
  const workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-p1c3-published-e2e-"));
  await cp(fixtureRoot, workspaceRoot, { recursive: true });
  await cp(join(repoRoot, ".gitignore"), join(workspaceRoot, ".gitignore"));
  await command("git", ["init", "--quiet"], workspaceRoot);
  await command("npm", ["run", "build"], repoRoot);
  await mkdir(join(workspaceRoot, "packages/web"), { recursive: true });
  await cp(join(repoRoot, "packages/web/dist"), join(workspaceRoot, "packages/web/dist"), { recursive: true });
  await command("npm", ["run", "compile", "--", "publish", "--workspace", workspaceRoot, "--route", routeKey, "--allow-fixture"], repoRoot);
  await mkdir(join(workspaceRoot, "dist/.vite"), { recursive: true });
  await cp(join(workspaceRoot, "packages/web/dist/.vite/manifest.json"), join(workspaceRoot, "dist/.vite/manifest.json"));

  const collection = JSON.parse(await readFile(join(workspaceRoot, `dist/data/collections/${routeKey}/collection.json`), "utf8")) as { id: string };
  const runId = `run_${randomBytes(16).toString("hex")}`;
  const requestHash = hashCanonical({ fixture: true, routeKey, runId });
  const now = new Date().toISOString();
  const run = {
    schemaVersion: 5,
    runId,
    operation: "build",
    revision: 0,
    previousHash: null,
    createdAt: now,
    updatedAt: now,
    targetCollectionId: collection.id,
    targetRouteKey: routeKey,
    candidateRoot: `.work/collections/${runId}/candidate`,
    inputSnapshot: { sourceInputs: ["fixtures/ui/minimal"], files: [] },
    changeSetHash: requestHash,
    curationScope: "source_changes",
    guideRecurationAuthoritySnapshotHash: null,
    status: "published",
    nextAction: null,
    requestPath: null,
    bookKeyAssignment: null,
    removalDecision: null,
    skillConflictChoice: null,
    generationDecision: null,
  } as const;
  const receipt = {
    schemaVersion: 1,
    runId,
    requestHash,
    operation: "build",
    collectionId: collection.id,
    routeKey,
    publicationFingerprint: (JSON.parse(await readFile(join(workspaceRoot, "build-report.json"), "utf8")) as { publicationFingerprint: string }).publicationFingerprint,
    changeSummary: { modifiedBookKeys: [], renamedBookKeys: [], addedBookKeys: ["fixture-alpha", "fixture-beta"], removedBookKeys: [], rebuildRequiredBookKeys: [] },
    nonReceiptTargetHashes: [{ targetId: "dist", hash: hashCanonical({ routeKey }) }],
    authorityTargetSetHash: hashCanonical({ routeKey, target: "dist" }),
  } as const;
  await mkdir(join(workspaceRoot, `.work/collections/${runId}`), { recursive: true });
  await mkdir(join(workspaceRoot, `compiled/collections/${collection.id}`), { recursive: true });
  await writeFile(join(workspaceRoot, `.work/collections/${runId}/workflow-run.json`), canonicalJsonFile(run), "utf8");
  await writeFile(join(workspaceRoot, `compiled/collections/${collection.id}/workflow-receipt.json`), canonicalJsonFile(receipt), "utf8");
  return { workspaceRoot, runId, routeKey };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await prepareP1C3PublishedE2E()));
}
