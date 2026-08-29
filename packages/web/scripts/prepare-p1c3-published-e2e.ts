import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { canonicalJsonFile } from "../../../packages/compiler/src/canonical-json.js";
import { hashCanonical } from "../../../packages/compiler/src/fingerprint.js";
import { readCurrent } from "../../../packages/compiler/src/activation/transaction.js";
import { verifyActiveBuild } from "../../../packages/compiler/src/collection-storage/active-build.js";
import { buildAndActivateFixtureCollection } from "../../../packages/compiler/src/workflow/direct-activation-e2e-support.js";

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

function assertExactStrings(label: string, actual: readonly string[], expected: readonly string[]): void {
  const actualSorted = [...actual].sort();
  const expectedSorted = [...expected].sort();
  if (JSON.stringify(actualSorted) !== JSON.stringify(expectedSorted)) {
    throw new Error(`${label} 与 seed 不一致：actual=${JSON.stringify(actualSorted)} expected=${JSON.stringify(expectedSorted)}`);
  }
}

/** Proves the launch metadata's seed claims against bytes produced by real direct activation. */
export async function assertPublishedSeedBindings(
  workspaceRoot: string,
  seed: PublishedWorkspaceSeed,
  routes: { readonly target: string; readonly unrelated: string },
): Promise<{ readonly targetCollectionId: string }> {
  const targetCollection = JSON.parse(await readFile(
    join(workspaceRoot, `dist/data/collections/${routes.target}/collection.json`),
    "utf8",
  )) as { id: string; routeKey: string; bookKeys: string[] };
  if (targetCollection.routeKey !== routes.target) throw new Error("target Collection route 与 active build 不一致");
  assertExactStrings("target Collection book closure", targetCollection.bookKeys, seed.target.bookKeys);

  const targetOverview = JSON.parse(await readFile(
    join(workspaceRoot, `dist/data/collections/${routes.target}/views/overview.json`),
    "utf8",
  )) as { connections: Array<{ connectionKey: string }> };
  assertExactStrings(
    "target accepted relation closure",
    targetOverview.connections.map((connection) => connection.connectionKey),
    seed.target.acceptedRelationKeys,
  );

  const unrelatedCollection = JSON.parse(await readFile(
    join(workspaceRoot, `dist/data/collections/${routes.unrelated}/collection.json`),
    "utf8",
  )) as { routeKey: string; bookKeys: string[] };
  if (unrelatedCollection.routeKey !== routes.unrelated) throw new Error("unrelated Collection route 与 active build 不一致");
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
    "active route inventory",
    distIndex.collections.map((entry) => entry.routeKey),
    [routes.target, routes.unrelated],
  );
  const targetIndex = distIndex.collections.find((entry) => entry.routeKey === routes.target);
  if (!targetIndex || targetIndex.collectionId !== targetCollection.id) {
    throw new Error("target Collection index identity 与激活产物不一致");
  }
  return { targetCollectionId: targetCollection.id };
}

export async function prepareP1C3PublishedE2E(): Promise<P1C3PublishedPreparation> {
  const seed = await readSeed();
  const seedHash = hashCanonical(seed);
  const targetSkillName = seed.target.routeKey.split("--")[0]!;
  const unrelatedSkillName = seed.unrelated.routeKey.split("--")[0]!;
  const workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-p1c3-published-e2e-"));
  await cp(join(repoRoot, "packages/web/dist"), join(workspaceRoot, "packages/web/dist"), { recursive: true });
  const target = await buildAndActivateFixtureCollection({
    workspaceRoot,
    skillName: targetSkillName,
    books: seed.target.bookKeys.map((bookKey) => ({ bookKey, title: `占位书籍 ${bookKey}`, relativePath: `data/books/${bookKey}.epub` })),
    connections: [{
      key: seed.target.acceptedRelationKeys[0]!,
      title: "占位跨书关系",
      fromBookKey: seed.target.bookKeys[0]!,
      toBookKey: seed.target.bookKeys[1]!,
    }],
  });
  const unrelated = await buildAndActivateFixtureCollection({
    workspaceRoot,
    skillName: unrelatedSkillName,
    books: [{ bookKey: seed.unrelated.bookKey, title: seed.unrelated.title, relativePath: `data/books/${seed.unrelated.bookKey}.epub` }],
  });
  if (!target.routeKey.startsWith(`${targetSkillName}--`) || !unrelated.routeKey.startsWith(`${unrelatedSkillName}--`)) throw new Error("direct build route slug 与 seed 不一致");
  const routeKey = target.routeKey;
  const { targetCollectionId } = await assertPublishedSeedBindings(workspaceRoot, seed, { target: routeKey, unrelated: unrelated.routeKey });
  const runId = target.runId;
  const completedRun = JSON.parse(await readFile(join(workspaceRoot, `.work/collections/${runId}/workflow-run.json`), "utf8")) as { status: string; completedBuild?: { buildId: string; routeKey: string } };
  if (completedRun.status !== "completed" || completedRun.completedBuild?.buildId !== target.buildId) throw new Error("P1-C3 workflow did not complete direct activation");
  const current = await readCurrent(workspaceRoot, routeKey);
  if (!current || current.buildId !== target.buildId) throw new Error("P1-C3 current pointer is not bound to completed build");
  await verifyActiveBuild(workspaceRoot, { collectionId: current.collectionId, routeKey });
  const launchPath = join(workspaceRoot, ".work/e2e/p1c3-launch.json");
  await mkdir(join(workspaceRoot, ".work/e2e"), { recursive: true });
  await writeFile(launchPath, canonicalJsonFile({
    schemaVersion: 1,
    fixtureBound: true,
    humanAcceptance: "NOT RUN",
    seed: { relativePath: "fixtures/p1c3/published-workspace.seed.json", canonicalHash: seedHash },
    run: { runId, status: "completed", authorityKind: "direct_activation", buildId: target.buildId },
    target: {
      routeKey,
      collectionId: targetCollectionId,
      bookKeys: [...seed.target.bookKeys],
      acceptedRelationKeys: [...seed.target.acceptedRelationKeys],
    },
    excluded: { routeKeys: [unrelated.routeKey], bookKeys: [seed.unrelated.bookKey] },
    artifacts: {
      workflowRun: `.work/collections/${runId}/workflow-run.json`,
      currentPointer: `collections/${routeKey}/current.json`,
      buildManifest: `compiled/collections/${targetCollectionId}/builds/${target.buildId}/build-manifest.json`,
      manifestHash: current.manifestHash,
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
    unrelatedRouteKey: unrelated.routeKey,
    unrelatedBookKey: seed.unrelated.bookKey,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await prepareP1C3PublishedE2E()));
}
