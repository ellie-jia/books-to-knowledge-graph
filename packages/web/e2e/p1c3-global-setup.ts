import { spawn, type ChildProcess } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareP1C3PublishedE2E } from "../scripts/prepare-p1c3-published-e2e.js";

const launcher = resolve(fileURLToPath(new URL("../../../scripts/serve-published-collection.ts", import.meta.url)));
const views = ["overview", "full_graph", "sources", "skill"] as const;

export default async function globalSetup(): Promise<() => Promise<void>> {
  const prepared = await prepareP1C3PublishedE2E();
  const children: ChildProcess[] = [];
  const urls: Record<string, string> = {};
  for (const view of views) {
    const child = spawn(process.execPath, ["--import", "tsx", launcher, "--workspace", prepared.workspaceRoot, "--run", prepared.runId, "--view", view], {
      stdio: ["ignore", "pipe", "inherit"],
      env: { ...process.env, UV_CACHE_DIR: process.env.UV_CACHE_DIR ?? "/private/tmp/bkg-p1c3-uv-cache" },
    });
    children.push(child);
    const ready = await new Promise<{ url: string }>((resolveReady, reject) => {
      let output = "";
      child.stdout?.on("data", (chunk: Buffer) => {
        output += chunk.toString();
        for (const line of output.split("\n")) {
          if (!line.trim().startsWith("{")) continue;
          try { resolveReady(JSON.parse(line) as { url: string }); } catch { /* wait for complete JSON line */ }
        }
      });
      child.once("exit", (code) => reject(new Error(`P1-C3 launcher exited before ready (${code ?? "signal"})`)));
    });
    urls[view] = ready.url;
  }
  process.env.BKG_P1C3_READY_URLS = JSON.stringify(urls);
  return async () => {
    for (const child of children) child.kill("SIGTERM");
    await Promise.all(children.map((child) => new Promise<void>((resolveClose) => child.once("exit", () => resolveClose()))));
  };
}
