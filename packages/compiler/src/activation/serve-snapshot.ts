import { createServer, type Server } from "node:http";
import { extname } from "node:path";
import { resolvePublishedRoute } from "@bkg/schema/src/published-route.js";
import { loadVerifiedSnapshot, createSnapshotClosure, type SnapshotClosureOptions, type VerifiedSnapshot } from "./snapshot-closure.js";
import { withWorkspaceReadLock } from "../activation/workspace-lock.js";

export async function createVerifiedActiveSnapshot(options: SnapshotClosureOptions): Promise<{
  readonly snapshotPath: string;
  readonly manifest: Awaited<ReturnType<typeof createSnapshotClosure>>["manifest"];
}> {
  return withWorkspaceReadLock(options.workspaceRoot, () => createSnapshotClosure(options));
}

function contentType(path: string): string {
  switch (extname(path).toLowerCase()) {
    case ".html": return "text/html; charset=utf-8";
    case ".js": return "text/javascript; charset=utf-8";
    case ".css": return "text/css; charset=utf-8";
    case ".json": return "application/json; charset=utf-8";
    case ".md": return "text/markdown; charset=utf-8";
    default: return "application/octet-stream";
  }
}

function respondFile(snapshot: VerifiedSnapshot, requestMethod: string, response: import("node:http").ServerResponse, file: { readonly key: string; readonly path: string }): boolean {
  const bytes = snapshot.files.get(file.key);
  if (!bytes) return false;
  response.statusCode = 200;
  response.setHeader("content-type", contentType(file.path));
  response.setHeader("content-length", bytes.byteLength);
  response.end(requestMethod === "HEAD" ? undefined : bytes);
  return true;
}

function createSnapshotHandler(snapshot: VerifiedSnapshot) {
  return (request: import("node:http").IncomingMessage, response: import("node:http").ServerResponse): void => {
    const method = request.method ?? "GET";
    const route = resolvePublishedRoute(method, request.url ?? "/");
    if (route.kind === "invalid") {
      response.statusCode = 404;
      response.end();
      return;
    }
    if (route.kind === "static" && respondFile(snapshot, method, response, { key: `${route.root}/${route.path}`, path: route.path })) return;
    if (route.kind === "static") {
      response.statusCode = 404;
      response.end();
      return;
    }
    const shell = { key: "dist/index.html", path: "index.html" };
    if (!respondFile(snapshot, method, response, shell)) {
      response.statusCode = 404;
      response.end();
    }
  };
}

export async function serveActiveSnapshot(snapshotPath: string): Promise<{ readonly server: Server; readonly origin: string; readonly manifest: VerifiedSnapshot["manifest"] }> {
  const snapshot = await loadVerifiedSnapshot(snapshotPath);
  if (!snapshot.files.has("dist/index.html")) throw new Error("snapshot 缺少 dist/index.html");
  const server = createServer(createSnapshotHandler(snapshot));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("无法获取 launcher 端口");
  return { server, origin: `http://127.0.0.1:${address.port}`, manifest: snapshot.manifest };
}
