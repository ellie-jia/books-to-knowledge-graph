import { test as base, expect } from "@playwright/test";

export type P1C3LaunchMetadata = {
  readonly origin: string;
  readonly snapshotId: string;
  readonly snapshotPath: string;
  readonly workspaceRoot: string;
  readonly launchPath: string;
  readonly runId: string;
  readonly routeKey: string;
  readonly seedHash: string;
  readonly targetBookKeys: readonly string[];
  readonly acceptedRelationKeys: readonly string[];
  readonly unrelatedRouteKey: string;
  readonly unrelatedBookKey: string;
};

export const test = base.extend<{ publishedUrls: Record<string, string>; publishedLaunch: P1C3LaunchMetadata }>({
  publishedUrls: async ({ browserName: _browserName }, use) => {
    const raw = process.env.BKG_P1C3_READY_URLS;
    if (!raw) throw new Error("BKG_P1C3_READY_URLS is required; run the P1-C3 dynamic launcher setup");
    await use(JSON.parse(raw) as Record<string, string>);
  },
  publishedLaunch: async ({ browserName: _browserName }, use) => {
    const raw = process.env.BKG_P1C3_READY_METADATA;
    if (!raw) throw new Error("BKG_P1C3_READY_METADATA is required; run the P1-C3 dynamic launcher setup");
    const metadata = JSON.parse(raw) as P1C3LaunchMetadata;
    await use(metadata);
  },
});

export { expect };
