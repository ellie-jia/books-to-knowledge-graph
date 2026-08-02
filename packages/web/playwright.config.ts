import { defineConfig, devices } from "@playwright/test";

/**
 * 只覆盖 jsdom 测不到的东西：真实 Chromium 里的 scrollWidth、触控目标包围盒、
 * prefers-reduced-motion/forced-colors 媒体特性。语义、axe 和交互仍然是 vitest 的职责
 * （见 e1-accessibility.test.tsx），这里不重复。
 */
export default defineConfig({
  testDir: "./e2e",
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
