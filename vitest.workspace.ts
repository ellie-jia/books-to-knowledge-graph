import react from "@vitejs/plugin-react";
import { defineWorkspace } from "vitest/config";

export default defineWorkspace([
  {
    test: {
      name: "node",
      include: ["packages/{schema,compiler}/src/**/*.test.ts", "scripts/serve-published-collection.test.ts", "scripts/validate-p1c3-host-acceptance.test.ts", "packages/web/scripts/prepare-p1c3-published-e2e.test.ts"],
      environment: "node",
      // workflow/gate-4.test.ts (P0-F Task 18) chains several real subprocess calls per test —
      // EPUB build, `analyze`, `curate lock-internal`, and a full publish — comfortably past the
      // 5000ms default even for a single-book scenario. Heavier scenarios (4-book, multi-stage
      // update chains) still set their own explicit per-test timeout on top of this default.
      testTimeout: 20_000,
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
