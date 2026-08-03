// @vitest-environment node
//
// This file imports `vite.config.ts`, which imports the `vite` package itself; loading that
// package's esbuild dependency inside jsdom (this project's default test environment) trips a
// known esbuild/jsdom TextEncoder invariant failure. Nothing here touches the DOM, so plain node
// is both correct and sidesteps the incompatibility.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { afterEach, describe, expect, it } from "vitest";
import type { Plugin, ViteDevServer } from "vite";
import { repositoryStaticRoots, repositoryStaticRootsPlugin } from "../vite.config.js";

describe("repositoryStaticRoots", () => {
  it("resolves all three roots to absolute filesystem paths", () => {
    const roots = repositoryStaticRoots();
    expect(roots.data.startsWith("/")).toBe(true);
    expect(roots.localSources.startsWith("/")).toBe(true);
    expect(roots.skills.startsWith("/")).toBe(true);
  });

  it("resolves data to the repository root's dist/data directory, not packages/web/dist", () => {
    const roots = repositoryStaticRoots();
    expect(roots.data.replace(/\/$/, "")).toMatch(/\/dist\/data$/);
    expect(roots.data).not.toContain("packages/web/dist");
  });

  it("resolves localSources to the repository root's local-sources directory", () => {
    const roots = repositoryStaticRoots();
    expect(roots.localSources.replace(/\/$/, "")).toMatch(/\/local-sources$/);
  });

  it("resolves skills to the repository root's dist/skills directory, not packages/web/dist", () => {
    const roots = repositoryStaticRoots();
    expect(roots.skills.replace(/\/$/, "")).toMatch(/\/dist\/skills$/);
    expect(roots.skills).not.toContain("packages/web/dist");
  });

  it("keeps data, local-sources, and skills as siblings under the same repository root", () => {
    const roots = repositoryStaticRoots();
    const repoRootFromData = roots.data.replace(/\/dist\/data\/?$/, "");
    const repoRootFromLocalSources = roots.localSources.replace(/\/local-sources\/?$/, "");
    const repoRootFromSkills = roots.skills.replace(/\/dist\/skills\/?$/, "");
    expect(repoRootFromData).toBe(repoRootFromLocalSources);
    expect(repoRootFromData).toBe(repoRootFromSkills);
  });
});

function callConfigureServer(plugin: Plugin, server: Pick<ViteDevServer, "middlewares">): void {
  const hook = plugin.configureServer;
  if (typeof hook !== "function") throw new Error("expected configureServer to be a plain function");
  hook(server as ViteDevServer);
}

describe("repositoryStaticRootsPlugin", () => {
  it("only applies during `vite dev`/`vite preview`, never during `vite build`", () => {
    // Vite's own `apply: "serve"` contract is what guarantees `vite build` never invokes
    // configureServer and therefore never copies dist/data or local-sources into packages/web/dist.
    const plugin = repositoryStaticRootsPlugin();
    expect(plugin.apply).toBe("serve");
  });

  it("mounts /data, /local-sources, and /skills as separate middleware routes", () => {
    const plugin = repositoryStaticRootsPlugin();
    const used: string[] = [];
    const fakeMiddlewares = { use: (route: string) => used.push(route) };
    callConfigureServer(plugin, { middlewares: fakeMiddlewares as unknown as ViteDevServer["middlewares"] });
    expect(used).toEqual(["/data", "/local-sources", "/skills"]);
  });
});

type Middleware = (request: IncomingMessage, response: ServerResponse, next: () => void) => void;
type MiddlewareLayer = { readonly route: string; readonly middleware: Middleware };

/**
 * A minimal HTTP-backed Connect chain. It preserves the mounted route's URL trimming and, unlike
 * a registration spy, exercises sirv's real asynchronous response behavior and `next` calls.
 */
function createMiddlewareApp() {
  const layers: MiddlewareLayer[] = [];
  let spaCalls = 0;

  const middlewares = {
    use(routeOrMiddleware: string | Middleware, maybeMiddleware?: Middleware) {
      const route = typeof routeOrMiddleware === "string" ? routeOrMiddleware : "/";
      const middleware = typeof routeOrMiddleware === "string" ? maybeMiddleware : routeOrMiddleware;
      if (!middleware) throw new Error("middleware is required");
      layers.push({ route, middleware });
    },
  };

  const handler = (request: IncomingMessage, response: ServerResponse) => {
    let position = 0;
    const dispatch = (): void => {
      const layer = layers[position++];
      if (!layer) {
        response.statusCode = 404;
        response.end();
        return;
      }

      const originalUrl = request.url ?? "/";
      const pathname = originalUrl.split("?", 1)[0] ?? "/";
      const matches = layer.route === "/" || pathname === layer.route || pathname.startsWith(`${layer.route}/`);
      if (!matches) return dispatch();

      if (layer.route !== "/") request.url = originalUrl.slice(layer.route.length) || "/";
      layer.middleware(request, response, () => {
        request.url = originalUrl;
        dispatch();
      });
    };
    dispatch();
  };

  const addSpaFallback = () => {
    middlewares.use((_request, response) => {
      spaCalls += 1;
      response.statusCode = 200;
      response.setHeader("content-type", "text/html");
      response.end("<main>SPA fallback</main>");
    });
  };

  return { addSpaFallback, handler, middlewares, spaCalls: () => spaCalls };
}

describe("repositoryStaticRootsPlugin static middleware integration", () => {
  const cleanup: string[] = [];

  afterEach(async () => {
    await Promise.all(cleanup.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
  });

  it("serves existing files but turns missing /local-sources, /data, and /skills files into terminal 404s", async () => {
    const fixtureRoot = await mkdtemp(join(tmpdir(), "bkg-vite-static-roots-"));
    cleanup.push(fixtureRoot);
    const data = join(fixtureRoot, "data");
    const localSources = join(fixtureRoot, "local-sources");
    const skills = join(fixtureRoot, "skills");
    await Promise.all([mkdir(data), mkdir(localSources), mkdir(skills)]);
    await writeFile(join(localSources, "present.json"), '{"source":"local"}');
    await writeFile(join(skills, "SKILL.md"), "# Skill");

    const app = createMiddlewareApp();
    const plugin = repositoryStaticRootsPlugin({ data, localSources, skills });
    callConfigureServer(plugin, { middlewares: app.middlewares as unknown as ViteDevServer["middlewares"] });
    app.addSpaFallback();

    const server = createServer(app.handler);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("expected TCP test server");
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      const present = await fetch(`${baseUrl}/local-sources/present.json`);
      expect(present.status).toBe(200);
      await expect(present.text()).resolves.toBe('{"source":"local"}');

      const skillFile = await fetch(`${baseUrl}/skills/SKILL.md`);
      expect(skillFile.status).toBe(200);
      await expect(skillFile.text()).resolves.toBe("# Skill");

      const missingLocalSource = await fetch(`${baseUrl}/local-sources/missing.json`);
      expect(missingLocalSource.status).toBe(404);

      const missingData = await fetch(`${baseUrl}/data/missing.json`);
      expect(missingData.status).toBe(404);

      const missingSkill = await fetch(`${baseUrl}/skills/missing.md`);
      expect(missingSkill.status).toBe(404);

      expect(app.spaCalls()).toBe(0);
    } finally {
      server.close();
      await once(server, "close");
    }
  });
});
