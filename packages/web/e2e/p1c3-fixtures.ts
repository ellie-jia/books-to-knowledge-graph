import { test as base, expect } from "@playwright/test";

export const test = base.extend<{ publishedUrls: Record<string, string> }>({
  publishedUrls: async ({ browserName: _browserName }, use) => {
    const raw = process.env.BKG_P1C3_READY_URLS;
    if (!raw) throw new Error("BKG_P1C3_READY_URLS is required; run the P1-C3 dynamic launcher setup");
    await use(JSON.parse(raw) as Record<string, string>);
  },
});

export { expect };
