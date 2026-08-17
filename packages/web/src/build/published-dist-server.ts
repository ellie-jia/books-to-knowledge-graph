import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import sirv from "sirv";
import { resolvePublishedRoute } from "@bkg/schema/src/published-route.js";

export type PublishedDistServerOptions = {
  /** Repository-root `dist/` — the Web shell, `/data`, and `/skills` all live under here together. */
  readonly distRoot: string;
  /** Repository-root `local-sources/` — a sibling of `dist/`, never copied into it. */
  readonly localSourcesRoot: string;
};

/** `sirv` calls `next()` on a miss; wrap it so a miss under this root is a terminal 404 instead. */
function terminalStaticRoot(root: string) {
  const serve = sirv(root, { dev: false, etag: true });
  return (request: IncomingMessage, response: ServerResponse): void => {
    serve(request, response, () => {
      response.statusCode = 404;
      response.end();
    });
  };
}

/**
 * 只用于验收的生产型静态服务器（规格 §Task14）：仓库根 `dist/` 原样服务 shell、assets、
 * data、skills；仓库根 `local-sources/` 独立挂到 `/local-sources`。这四类前缀 miss 必须
 * terminal 404——不能让 SPA fallback 把一个缺失的数据文件伪装成 200 的 index.html。其余
 * 无扩展名的 GET/HEAD 深层路由才回退到根 `index.html`，把控制权交给客户端路由。
 */
export function createPublishedDistHandler({
  distRoot,
  localSourcesRoot,
}: PublishedDistServerOptions): (request: IncomingMessage, response: ServerResponse) => void {
  const serveDist = terminalStaticRoot(distRoot);
  const serveLocalSources = terminalStaticRoot(localSourcesRoot);
  const serveShell = sirv(distRoot, { single: "index.html", dev: false });

  return function handleRequest(request: IncomingMessage, response: ServerResponse): void {
    const method = request.method ?? "GET";
    if (method !== "GET" && method !== "HEAD") {
      response.statusCode = 404;
      response.end();
      return;
    }

    const originalUrl = request.url ?? "/";
    const route = resolvePublishedRoute(method, originalUrl);
    if (route.kind === "invalid") {
      response.statusCode = 404;
      response.end();
      return;
    }
    if (route.kind === "static" && route.root === "local-sources") {
      request.url = `/${route.path}`;
      serveLocalSources(request, response);
      return;
    }
    if (route.kind === "static") {
      serveDist(request, response);
      return;
    }
    serveShell(request, response, () => {
      response.statusCode = 404;
      response.end();
    });
  };
}

export function createPublishedDistServer(options: PublishedDistServerOptions): Server {
  return createServer(createPublishedDistHandler(options));
}
