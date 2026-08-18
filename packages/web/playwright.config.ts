import { defineConfig, devices } from "@playwright/test";

const port = process.env.PORT ?? "5173";

/**
 * 只覆盖 jsdom 测不到的东西：真实 Chromium 里的 scrollWidth、触控目标包围盒、
 * prefers-reduced-motion/forced-colors 媒体特性。语义、axe 和交互仍然是 vitest 的职责
 * （见 e1-accessibility.test.tsx），这里不重复。
 *
 * 所有 `*-published.spec.ts` 和 published-shell 都排除在外：它们需要发布后的真实仓库根
 * dist/ 数据；跑在这份用 `npm run dev` 起服务器的默认配置下只会对着不存在的 /data、/skills、
 * /local-sources 404，见 playwright.published.config.ts。
 */
export default defineConfig({
  testDir: "./e2e",
  testIgnore: [
    "published-shell.spec.ts",
    "gate-9-trustworthy-journey.spec.ts",
    "explore-surfaces-published.spec.ts",
    "explore-visual-convergence-published.spec.ts",
    "gate-5-published-reasoning.spec.ts",
    "chapter-digests-published.spec.ts",
    "gate-7-generic-curation.spec.ts",
    "theme-summaries-published.spec.ts",
    "collection-skill-architecture-published.spec.ts",
    "grounded-skill-sources-published.spec.ts",
    "skill-evaluation-contract-published.spec.ts",
    "guided-reading-surfaces-published.spec.ts",
    "collection-delivery-surfaces-published.spec.ts",
    "collection-overview-published.spec.ts",
    "book-map-node-detail-published.spec.ts",
  ],
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: "list",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "retain-on-failure",
  },
  webServer: {
    command: `npm run dev -- --host 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: !process.env.CI,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
