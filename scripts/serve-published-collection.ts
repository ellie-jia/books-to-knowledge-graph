import { resolve } from "node:path";
import { createVerifiedPublishedSnapshot, servePublishedSnapshot } from "../packages/compiler/src/publication/serve-snapshot.js";

const workspaceRoot = resolve(process.env.BKG_PUBLISHED_WORKSPACE ?? process.cwd());
const runId = process.env.BKG_PUBLISHED_RUN_ID ?? "run_snapshot";
const routeKey = process.env.BKG_PUBLISHED_ROUTE ?? "published--snapshot";

async function main(): Promise<void> {
  const result = await createVerifiedPublishedSnapshot({
    workspaceRoot,
    runId,
    routeKey,
    publicationFingerprint: process.env.BKG_PUBLISHED_FINGERPRINT ?? "pub_snapshot",
    actionHash: process.env.BKG_PUBLISHED_ACTION_HASH ?? "sha256:" + "0".repeat(64),
    outputManifestHash: process.env.BKG_PUBLISHED_OUTPUT_HASH ?? "sha256:" + "0".repeat(64),
    collectionBookKeys: (process.env.BKG_PUBLISHED_BOOK_KEYS ?? "").split(",").filter(Boolean),
    distFiles: ["index.html", "data/index.json"],
    localSourceFiles: ["index.json"],
  });
  const served = await servePublishedSnapshot(result.snapshotPath);
  console.log(JSON.stringify({ origin: served.origin, snapshotPath: result.snapshotPath, manifest: result.manifest }));
  const close = async () => {
    await new Promise<void>((resolveClose) => served.server.close(() => resolveClose()));
  };
  process.once("SIGINT", () => void close());
  process.once("SIGTERM", () => void close());
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
