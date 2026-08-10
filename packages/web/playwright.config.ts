import { defineConfig, devices } from "@playwright/test";

/**
 * 只覆盖 jsdom 测不到的东西：真实 Chromium 里的 scrollWidth、触控目标包围盒、
 * prefers-reduced-motion/forced-colors 媒体特性。语义、axe 和交互仍然是 vitest 的职责
 * （见 e1-accessibility.test.tsx），这里不重复。
 *
 * `published-shell.spec.ts` 排除在外：它只用 page.route() 打桩之外的真实仓库根 dist/ 跑，
 * 需要 Task 15 发布过一次才有数据；跑在这份用 `npm run dev` 起服务器的默认配置下只会对着
 * 不存在的 /data、/skills、/local-sources 404，见 playwright.published.config.ts。
 */
export default defineConfig({
  testDir: "./e2e",
  testIgnore: ["published-shell.spec.ts", "gate-5-published-reasoning.spec.ts", "chapter-digests-published.spec.ts", "gate-7-generic-curation.spec.ts"],
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: "list",
  use: {
    baseURL: "http://localhost:5173",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run dev",
    url: "http://localhost:5173",
    reuseExistingServer: !process.env.CI,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
