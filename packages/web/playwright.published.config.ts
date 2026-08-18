import { defineConfig, devices } from "@playwright/test";

/**
 * Gate 3b「真实发布产物」冒烟测试专用配置（规格 Task14）：webServer 起的不是 `vite dev`，
 * 而是 serve-published-dist.ts 包出来的生产型静态服务器，指向仓库根 `dist/`——`vite dev`
 * 从不读取那份产物，只有这个配置能验证真正发布出去的 shell/chunk/data/skills 组合能不能
 * 一起工作。除原有 shell smoke 外，只额外选择不做网络打桩的 Gate 5 正式导读 journey。
 * server 启动前会重建 Web 并一次发布全部 authority routes，避免读取陈旧根 dist/。
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: ["published-shell.spec.ts", "explore-surfaces-published.spec.ts", "explore-visual-convergence-published.spec.ts", "gate-5-published-reasoning.spec.ts", "chapter-digests-published.spec.ts", "gate-7-generic-curation.spec.ts", "theme-summaries-published.spec.ts", "collection-skill-architecture-published.spec.ts", "grounded-skill-sources-published.spec.ts", "skill-evaluation-contract-published.spec.ts", "guided-reading-surfaces-published.spec.ts", "collection-delivery-surfaces-published.spec.ts", "collection-overview-published.spec.ts", "book-map-node-detail-published.spec.ts"],
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: "list",
  use: {
    baseURL: `http://127.0.0.1:${process.env.PORT ?? "4173"}`,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run prepare:e2e:published && npm run serve:published",
    url: `http://127.0.0.1:${process.env.PORT ?? "4173"}`,
    // `sirv` snapshots the published file tree when the server starts. Reusing a process from an
    // earlier publish can therefore serve the new index.html while returning SPA fallbacks for
    // newly-hashed chunks, producing a blank page that does not exercise the current artifact.
    reuseExistingServer: false,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
