import { spawn, type ChildProcess } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { P1C3LaunchMetadata } from "./p1c3-fixtures.js";

const launcher = resolve(fileURLToPath(new URL("../../../scripts/serve-published-collection.ts", import.meta.url)));
const preparer = resolve(fileURLToPath(new URL("../scripts/prepare-p1c3-published-e2e.ts", import.meta.url)));
const views = ["overview", "full_graph", "sources", "skill"] as const;
type OpenCollectionView = (typeof views)[number];

type PreparedWorkspace = Omit<P1C3LaunchMetadata, "origin" | "snapshotId" | "snapshotPath">;

type ReadyRecord = {
  readonly status: "ready";
  readonly origin: string;
  readonly url: string;
  readonly snapshotPath: string;
  readonly snapshotId: string;
};

async function waitForExit(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolveExit) => child.once("exit", () => resolveExit()));
}

async function waitForReady(child: ChildProcess): Promise<ReadyRecord> {
  return new Promise<ReadyRecord>((resolveReady, reject) => {
    let output = "";
    const onData = (chunk: Buffer): void => {
      output += chunk.toString();
      for (const line of output.split("\n")) {
        if (!line.trim().startsWith("{")) continue;
        try {
          const ready = JSON.parse(line) as ReadyRecord;
          if (ready.status === "ready") {
            child.stdout?.off("data", onData);
            resolveReady(ready);
            return;
          }
        } catch {
          // Wait for the complete JSON line.
        }
      }
    };
    child.stdout?.on("data", onData);
    child.once("exit", (code, signal) => reject(new Error(`P1-C3 launcher exited before ready (${code ?? signal ?? "unknown"})`)));
    child.once("error", reject);
  });
}

async function runJsonProcess<T>(command: string, args: readonly string[], label: string): Promise<T> {
  const child = spawn(process.execPath, ["--import", "tsx", command, ...args], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, UV_CACHE_DIR: process.env.UV_CACHE_DIR ?? "/private/tmp/bkg-p1c3-uv-cache" },
  });
  return new Promise<T>((resolveJson, reject) => {
    let output = "";
    const onData = (chunk: Buffer): void => {
      output += chunk.toString();
      for (const line of output.split("\n")) {
        if (!line.trim().startsWith("{")) continue;
        try {
          const parsed = JSON.parse(line) as T;
          child.stdout?.off("data", onData);
          resolveJson(parsed);
          return;
        } catch {
          // Wait for the complete JSON line.
        }
      }
    };
    child.stdout?.on("data", onData);
    child.once("error", reject);
    child.once("exit", (code, signal) => reject(new Error(`${label} exited before JSON (${code ?? signal ?? "unknown"})`)));
  });
}

function openCollectionPath(routeKey: string, view: OpenCollectionView): string {
  const encodedRouteKey = encodeURIComponent(routeKey);
  switch (view) {
    case "overview": return `/collections/${encodedRouteKey}`;
    case "full_graph": return `/collections/${encodedRouteKey}/explore/knowledge-canvas?preset=full-graph`;
    case "sources": return `/collections/${encodedRouteKey}/sources`;
    case "skill": return `/collections/${encodedRouteKey}/skill`;
  }
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  const prepared = await runJsonProcess<PreparedWorkspace>(preparer, [], "P1-C3 preparation");
  const child = spawn(process.execPath, ["--import", "tsx", launcher, "--workspace", prepared.workspaceRoot, "--run", prepared.runId, "--view", "overview"], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, UV_CACHE_DIR: process.env.UV_CACHE_DIR ?? "/private/tmp/bkg-p1c3-uv-cache" },
  });
  const ready = await waitForReady(child);
  const urls = Object.fromEntries(views.map((view) => [view, new URL(openCollectionPath(prepared.routeKey, view), ready.origin).toString()]));
  process.env.BKG_P1C3_READY_URLS = JSON.stringify(urls);
  process.env.BKG_P1C3_READY_METADATA = JSON.stringify({ ...prepared, ...ready });
  return async () => {
    child.kill("SIGTERM");
    await waitForExit(child);
    await expectPortClosed(ready.origin);
    await expectMissing(ready.snapshotPath);
    const launch = JSON.parse(await readFile(prepared.launchPath, "utf8")) as { fixtureBound?: unknown; humanAcceptance?: unknown };
    if (launch.fixtureBound !== true || launch.humanAcceptance !== "NOT RUN") {
      throw new Error("P1-C3 teardown found a non-fixture-bound or human-accepted launch receipt");
    }
  };
}

async function expectMissing(path: string): Promise<void> {
  await access(path).then(
    () => { throw new Error(`P1-C3 teardown expected path to be removed: ${path}`); },
    (error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    },
  );
}

async function expectPortClosed(origin: string): Promise<void> {
  await fetch(origin).then(
    () => { throw new Error(`P1-C3 teardown expected launcher port to be closed: ${origin}`); },
    () => undefined,
  );
}
