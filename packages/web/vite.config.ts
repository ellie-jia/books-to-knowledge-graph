import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import sirv from "sirv";
import { defineConfig, type Plugin } from "vite";

/** 把仓库根 local-sources/ 只挂载到开发服务器；vite build 不复制该目录。 */
function localSourcesPlugin(): Plugin {
  return {
    name: "books-to-knowledge-graph-local-sources",
    apply: "serve",
    configureServer(server) {
      const root = fileURLToPath(new URL("../../local-sources/", import.meta.url));
      server.middlewares.use("/local-sources", sirv(root, { dev: true, etag: true }));
    },
  };
}

export default defineConfig({
  plugins: [react(), localSourcesPlugin()],
  test: { environment: "jsdom", setupFiles: ["./src/test-setup.ts"] },
});
