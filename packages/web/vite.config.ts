import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import sirv from "sirv";
import { defineConfig, type Plugin } from "vite";

/**
 * 仓库根三个只读运行时挂载点：`dist/data`（Compiler 已发布的静态合同）、
 * `local-sources`（完整原文，永不进入 build）与 `dist/skills`（Collection Skill 浏览文件）。
 * 只在开发服务器生效；`vite build` 绝不读取或复制这三个目录（Decision 1、规格 §8.7）。
 */
export function repositoryStaticRoots(): {
  readonly data: string;
  readonly localSources: string;
  readonly skills: string;
} {
  return {
    data: fileURLToPath(new URL("../../dist/data/", import.meta.url)),
    localSources: fileURLToPath(new URL("../../local-sources/", import.meta.url)),
    skills: fileURLToPath(new URL("../../dist/skills/", import.meta.url)),
  };
}

export type RepositoryStaticRoots = ReturnType<typeof repositoryStaticRoots>;

/**
 * `sirv` deliberately calls `next` for a miss. These repository roots must instead be terminal:
 * otherwise Vite's HTML fallback turns a missing JSON file into index.html with a misleading 200.
 */
function serveStaticRoot(root: string) {
  const serve = sirv(root, { dev: true, etag: true });
  return (request: Parameters<typeof serve>[0], response: Parameters<typeof serve>[1]) => {
    serve(request, response, () => {
      response.statusCode = 404;
      response.end();
    });
  };
}

/** `apply: "serve"` is what guarantees `vite build` never invokes configureServer. */
export function repositoryStaticRootsPlugin(roots: RepositoryStaticRoots = repositoryStaticRoots()): Plugin {
  return {
    name: "books-to-knowledge-graph-repository-static-roots",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/data", serveStaticRoot(roots.data));
      server.middlewares.use("/local-sources", serveStaticRoot(roots.localSources));
      server.middlewares.use("/skills", serveStaticRoot(roots.skills));
    },
  };
}

export default defineConfig({
  plugins: [react(), repositoryStaticRootsPlugin()],
  build: {
    // 保持 packages/web/dist：仓库根 dist/ 是 D3 publication transaction 的唯一原子 target，
    // Vite 绝不能直接写它。build.outDir 默认已经是这个值，这里显式声明避免以后被意外改动。
    outDir: "dist",
    manifest: true,
    sourcemap: false,
  },
  test: { environment: "jsdom", setupFiles: ["./src/test-setup.ts"] },
});
