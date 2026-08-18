import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { canonicalJsonFile } from "../../../packages/compiler/src/canonical-json.js";
import { hashCanonical } from "../../../packages/compiler/src/fingerprint.js";
import type { RunPublishDeps } from "../../../packages/compiler/src/publication/publish.js";
import {
  bootstrapPublishedCollection,
  buildRealEpub,
  driveUpdateRunToPublish,
  realAnchorResolverFingerprint,
} from "../../../packages/compiler/src/workflow/gate-4-fixtures.js";
import { prepareUpdate } from "../../../packages/compiler/src/workflow/update-coordinator.js";

const repoRoot = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const seedPath = join(repoRoot, "fixtures/p1c3/published-workspace.seed.json");

const seedSchema = z.object({
  schemaVersion: z.literal(1),
  fixtureBound: z.literal(true),
  humanAcceptance: z.literal("NOT RUN"),
  target: z.object({
    routeKey: z.string().trim().min(1),
    bookKeys: z.array(z.string().trim().min(1)).min(1),
    acceptedRelationKeys: z.array(z.string().trim().min(1)),
  }).strict(),
  unrelated: z.object({
    routeKey: z.string().trim().min(1),
    bookKey: z.string().trim().min(1),
    title: z.string().trim().min(1),
  }).strict(),
}).strict();

export type PublishedWorkspaceSeed = z.infer<typeof seedSchema>;

async function readSeed(): Promise<PublishedWorkspaceSeed> {
  return seedSchema.parse(JSON.parse(await readFile(seedPath, "utf8")));
}

export type P1C3PublishedPreparation = {
  readonly workspaceRoot: string;
  readonly runId: string;
  readonly routeKey: string;
  readonly launchPath: string;
  readonly seedHash: string;
  readonly targetBookKeys: readonly string[];
  readonly acceptedRelationKeys: readonly string[];
  readonly unrelatedRouteKey: string;
  readonly unrelatedBookKey: string;
};

function publishDeps(workspaceRoot: string): RunPublishDeps {
  return {
    workspaceRoot,
    getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
    assertGate1PassedForPublish: async () => undefined,
    clock: () => "2026-08-17T00:00:00.000Z",
    runtimeVersions: () => ({ node: "p1c3-e2e", icu: "p1c3-e2e", compiler: "p1c3-e2e" }),
  };
}

function assertExactStrings(label: string, actual: readonly string[], expected: readonly string[]): void {
  const actualSorted = [...actual].sort();
  const expectedSorted = [...expected].sort();
  if (JSON.stringify(actualSorted) !== JSON.stringify(expectedSorted)) {
    throw new Error(`${label} 与 seed 不一致：actual=${JSON.stringify(actualSorted)} expected=${JSON.stringify(expectedSorted)}`);
  }
}

/** Proves the launch receipt's seed claims against the bytes produced by the real publication. */
export async function assertPublishedSeedBindings(
  workspaceRoot: string,
  seed: PublishedWorkspaceSeed,
): Promise<{ readonly targetCollectionId: string }> {
  const targetCollection = JSON.parse(await readFile(
    join(workspaceRoot, `dist/data/collections/${seed.target.routeKey}/collection.json`),
    "utf8",
  )) as { id: string; routeKey: string; bookKeys: string[] };
  if (targetCollection.routeKey !== seed.target.routeKey) throw new Error("target Collection route 与 seed 不一致");
  assertExactStrings("target Collection book closure", targetCollection.bookKeys, seed.target.bookKeys);

  const targetOverview = JSON.parse(await readFile(
    join(workspaceRoot, `dist/data/collections/${seed.target.routeKey}/views/overview.json`),
    "utf8",
  )) as { connections: Array<{ connectionKey: string }> };
  assertExactStrings(
    "target accepted relation closure",
    targetOverview.connections.map((connection) => connection.connectionKey),
    seed.target.acceptedRelationKeys,
  );

  const unrelatedCollection = JSON.parse(await readFile(
    join(workspaceRoot, `dist/data/collections/${seed.unrelated.routeKey}/collection.json`),
    "utf8",
  )) as { routeKey: string; bookKeys: string[] };
  if (unrelatedCollection.routeKey !== seed.unrelated.routeKey) throw new Error("unrelated Collection route 与 seed 不一致");
  assertExactStrings("unrelated Collection book closure", unrelatedCollection.bookKeys, [seed.unrelated.bookKey]);
  const unrelatedBook = JSON.parse(await readFile(
    join(workspaceRoot, `dist/data/books/${seed.unrelated.bookKey}.json`),
    "utf8",
  )) as { key: string; title: string };
  if (unrelatedBook.key !== seed.unrelated.bookKey || unrelatedBook.title !== seed.unrelated.title) {
    throw new Error("unrelated book identity 与 seed 不一致");
  }

  const distIndex = JSON.parse(await readFile(join(workspaceRoot, "dist/data/index.json"), "utf8")) as {
    collections: Array<{ collectionId: string; routeKey: string }>;
  };
  assertExactStrings(
    "published route inventory",
    distIndex.collections.map((entry) => entry.routeKey),
    [seed.target.routeKey, seed.unrelated.routeKey],
  );
  const targetIndex = distIndex.collections.find((entry) => entry.routeKey === seed.target.routeKey);
  if (!targetIndex || targetIndex.collectionId !== targetCollection.id) {
    throw new Error("target Collection index identity 与发布物不一致");
  }
  return { targetCollectionId: targetCollection.id };
}

export async function prepareP1C3PublishedE2E(): Promise<P1C3PublishedPreparation> {
  const seed = await readSeed();
  const seedHash = hashCanonical(seed);
  const routeKey = seed.target.routeKey;
  const workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-p1c3-published-e2e-"));
  const targetCollectionId = "f0000100-0000-7000-8000-000000000001";
  const unrelatedCollectionId = "e0000100-0000-7000-8000-000000000001";
  const deps = publishDeps(workspaceRoot);
  const target = await bootstrapPublishedCollection({
    workspaceRoot,
    collectionId: targetCollectionId,
    skillName: "fixture-collection",
    bookLabels: [...seed.target.bookKeys],
    runPublishDeps: deps,
  });
  const unrelated = await bootstrapPublishedCollection({
    workspaceRoot,
    collectionId: unrelatedCollectionId,
    skillName: "p1c3-unrelated",
    bookLabels: [seed.unrelated.bookKey],
    runPublishDeps: deps,
  });
  if (target.routeKey !== routeKey || unrelated.routeKey !== seed.unrelated.routeKey) throw new Error("seed route 与真实 bootstrap identity 不一致");
  await rm(join(workspaceRoot, "packages/web/dist"), { recursive: true, force: true });
  await cp(join(repoRoot, "packages/web/dist"), join(workspaceRoot, "packages/web/dist"), { recursive: true });
  const changedBook = target.books[0]!;
  const targetSourceInputs = target.books.map((book) => book.relativePath);
  await buildRealEpub(join(workspaceRoot, changedBook.relativePath), changedBook.bookKey, "p1c3-workflow-publication");
  const prepared = await prepareUpdate({
    workspaceRoot,
    target: routeKey,
    inputExpressions: targetSourceInputs,
    getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
  });
  if (prepared.outcome !== "awaiting_skill_conflict_choice") throw new Error(`P1-C3 real update stopped at ${prepared.outcome}`);
  await driveUpdateRunToPublish({
    workspaceRoot,
    runId: prepared.run.runId,
    collectionName: `占位 Collection（${seed.target.bookKeys.length} 本书）`,
    skillName: "fixture-collection",
    skillOutputPath: ".agents/skills/fixture-collection",
    allBookKeys: [...seed.target.bookKeys],
    rewrittenBookKeys: [changedBook.bookKey],
    sourceInputs: targetSourceInputs,
    deps,
  });

  const { targetCollectionId: publishedCollectionId } = await assertPublishedSeedBindings(workspaceRoot, seed);
  const runId = prepared.run.runId;
  const publishedRun = JSON.parse(await readFile(join(workspaceRoot, `.work/collections/${runId}/workflow-run.json`), "utf8")) as { status: string; generationDecision: { requestHash: string } | null };
  if (publishedRun.status !== "published" || publishedRun.generationDecision === null) throw new Error("P1-C3 workflow 未真实发布");
  const requestHash = publishedRun.generationDecision.requestHash;
  const launchPath = join(workspaceRoot, ".work/e2e/p1c3-launch.json");
  await mkdir(join(workspaceRoot, ".work/e2e"), { recursive: true });
  await writeFile(launchPath, canonicalJsonFile({
    schemaVersion: 1,
    fixtureBound: true,
    humanAcceptance: "NOT RUN",
    seed: { relativePath: "fixtures/p1c3/published-workspace.seed.json", canonicalHash: seedHash },
    run: { runId, status: "published", authorityKind: "workflow_publication", requestHash },
    target: {
      routeKey,
      collectionId: publishedCollectionId,
      bookKeys: [...seed.target.bookKeys],
      acceptedRelationKeys: [...seed.target.acceptedRelationKeys],
    },
    excluded: { routeKeys: [seed.unrelated.routeKey], bookKeys: [seed.unrelated.bookKey] },
    artifacts: {
      workflowRun: `.work/collections/${runId}/workflow-run.json`,
      workflowReceipt: `compiled/collections/${publishedCollectionId}/workflow-receipt.json`,
    },
  }), "utf8");
  return {
    workspaceRoot,
    runId,
    routeKey,
    launchPath,
    seedHash,
    targetBookKeys: [...seed.target.bookKeys],
    acceptedRelationKeys: [...seed.target.acceptedRelationKeys],
    unrelatedRouteKey: seed.unrelated.routeKey,
    unrelatedBookKey: seed.unrelated.bookKey,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await prepareP1C3PublishedE2E()));
}
