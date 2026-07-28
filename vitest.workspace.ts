import react from "@vitejs/plugin-react";
import { defineWorkspace } from "vitest/config";

export default defineWorkspace([
  {
    test: {
      name: "node",
      include: ["packages/{schema,compiler}/src/**/*.test.ts"],
      environment: "node",
    },
  },
  {
    plugins: [react()],
    test: {
      name: "web",
      include: ["packages/web/src/**/*.test.{ts,tsx}"],
      // 包了一层的 jsdom：见 packages/web/test-env/fixed-jsdom.ts 顶部注释，
      // 修复 jsdom 自带 AbortController 与 Node 原生 fetch/Request 的 instanceof 不一致，
      // 否则 react-router-dom v7 的数据路由器在任何导航（含 index redirect）时会抛错。
      environment: "./packages/web/test-env/fixed-jsdom.ts",
      setupFiles: ["./packages/web/src/test-setup.ts"],
    },
  },
]);
