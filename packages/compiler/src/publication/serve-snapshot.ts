import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { withPublicationReadLock } from "./publication-lock.js";
import { createSnapshotClosure, type SnapshotClosureOptions } from "./snapshot-closure.js";

export async function createVerifiedPublishedSnapshot(options: SnapshotClosureOptions): Promise<{
  readonly snapshotPath: string;
  readonly manifest: Awaited<ReturnType<typeof createSnapshotClosure>>["manifest"];
}> {
  return withPublicationReadLock(options.workspaceRoot, () => createSnapshotClosure(options));
}

export async function servePublishedSnapshot(snapshotPath: string): Promise<{ readonly server: Server; readonly origin: string }> {
  const server = createServer(async (request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.statusCode = 404;
      response.end();
      return;
    }
    const pathname = decodeURIComponent((request.url ?? "/").split("?", 1)[0] ?? "/");
    if (pathname.includes("..") || pathname.includes("\\") || !pathname.startsWith("/")) {
      response.statusCode = 404;
      response.end();
      return;
    }
    const local = pathname === "/local-sources" || pathname.startsWith("/local-sources/");
    const relativePath = local ? pathname.slice("/local-sources/".length) || "index.json" : pathname.slice(1) || "index.html";
    const file = join(snapshotPath, local ? "local-sources" : "dist", ...relativePath.split("/"));
    try {
      response.statusCode = 200;
      response.end(request.method === "HEAD" ? undefined : await readFile(file));
    } catch {
      if (!local && !relativePath.includes(".")) {
        try {
          response.statusCode = 200;
          response.end(request.method === "HEAD" ? undefined : await readFile(join(snapshotPath, "dist", "index.html")));
          return;
        } catch {
          // fall through to terminal 404
        }
      }
      response.statusCode = 404;
      response.end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("无法获取 launcher 端口");
  return { server, origin: "http://127.0.0.1:" + address.port };
}
