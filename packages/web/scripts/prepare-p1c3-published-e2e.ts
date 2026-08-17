import { randomBytes } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { compile } from "../../../packages/compiler/src/cli.js";
import { canonicalJsonFile } from "../../../packages/compiler/src/canonical-json.js";
import { hashCanonical } from "../../../packages/compiler/src/fingerprint.js";

const repoRoot = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const seedPath = join(repoRoot, "fixtures/p1c3/published-workspace.seed.json");

const seedSchema = z.object({
  schemaVersion: z.literal(1),
  fixtureBound: z.literal(true),
  humanAcceptance: z.literal("NOT RUN"),
  fixtureRoot: z.string().trim().min(1),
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

type PublishedWorkspaceSeed = z.infer<typeof seedSchema>;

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

async function addUnrelatedFixtureArtifacts(workspaceRoot: string, seed: PublishedWorkspaceSeed): Promise<void> {
  const unrelatedName = "P1-C3 unrelated fixture collection";
  const unrelatedDescription = "A fixture-bound unrelated route used only to prove manifest exclusion.";
  const targetRouteRoot = join(workspaceRoot, `dist/data/collections/${seed.target.routeKey}`);
  const targetCollection = JSON.parse(await readFile(join(targetRouteRoot, "collection.json"), "utf8")) as Record<string, unknown>;
  const unrelatedCollection = {
    ...targetCollection,
    id: "019d3a10-0000-7000-8000-000000000099",
    name: unrelatedName,
    description: unrelatedDescription,
    slug: "p1c3-unrelated",
    routeKey: seed.unrelated.routeKey,
    skillName: "p1c3-unrelated",
    skillBrowsePath: `dist/skills/${seed.unrelated.routeKey}`,
    bookKeys: [seed.unrelated.bookKey],
  };
  const unrelatedRouteRoot = join(workspaceRoot, `dist/data/collections/${seed.unrelated.routeKey}`);
  await mkdir(unrelatedRouteRoot, { recursive: true });
  await writeFile(join(unrelatedRouteRoot, "collection.json"), canonicalJsonFile(unrelatedCollection), "utf8");

  const targetBook = JSON.parse(await readFile(join(workspaceRoot, `dist/data/books/${seed.target.bookKeys[0]}.json`), "utf8")) as Record<string, unknown>;
  await writeFile(join(workspaceRoot, `dist/data/books/${seed.unrelated.bookKey}.json`), canonicalJsonFile({
    ...targetBook,
    key: seed.unrelated.bookKey,
    title: seed.unrelated.title,
    displayIndex: 1,
    localSourceFingerprint: "lsrc_p1c3unrelated",
  }), "utf8");

  const targetLocalBookRoot = join(workspaceRoot, `local-sources/books/${seed.target.bookKeys[0]}`);
  const unrelatedLocalBookRoot = join(workspaceRoot, `local-sources/books/${seed.unrelated.bookKey}`);
  await cp(targetLocalBookRoot, unrelatedLocalBookRoot, { recursive: true });
  const unrelatedLocalIndexPath = join(unrelatedLocalBookRoot, "index.json");
  const unrelatedLocalIndex = JSON.parse(await readFile(unrelatedLocalIndexPath, "utf8")) as Record<string, unknown>;
  await writeFile(unrelatedLocalIndexPath, canonicalJsonFile({
    ...unrelatedLocalIndex,
    bookKey: seed.unrelated.bookKey,
    localSourceFingerprint: "lsrc_p1c3unrelated",
  }), "utf8");

  const distIndexPath = join(workspaceRoot, "dist/data/index.json");
  const distIndex = JSON.parse(await readFile(distIndexPath, "utf8")) as { schemaVersion: number; collections: Array<Record<string, unknown>> };
  const targetIndex = distIndex.collections.find((entry) => entry.routeKey === seed.target.routeKey);
  if (!targetIndex) throw new Error(`seed target route missing from dist index: ${seed.target.routeKey}`);
  distIndex.collections = [...distIndex.collections, {
    ...targetIndex,
    collectionId: "019d3a10-0000-7000-8000-000000000099",
    routeKey: seed.unrelated.routeKey,
    name: unrelatedName,
    description: unrelatedDescription,
    books: [{ bookKey: seed.unrelated.bookKey, title: seed.unrelated.title }],
    bookCount: 1,
    presentationCount: 0,
    crossBookEdgeCount: 0,
    hasSkill: false,
  }].sort((left, right) => String(left.routeKey).localeCompare(String(right.routeKey)));
  await writeFile(distIndexPath, canonicalJsonFile(distIndex), "utf8");

  const localIndexPath = join(workspaceRoot, "local-sources/index.json");
  const localIndex = JSON.parse(await readFile(localIndexPath, "utf8")) as { books: Array<Record<string, unknown>> };
  localIndex.books = [...localIndex.books, { bookKey: seed.unrelated.bookKey, path: `books/${seed.unrelated.bookKey}/index.json` }]
    .sort((left, right) => String(left.bookKey).localeCompare(String(right.bookKey)));
  await writeFile(localIndexPath, canonicalJsonFile(localIndex), "utf8");
}

export async function prepareP1C3PublishedE2E(): Promise<P1C3PublishedPreparation> {
  const seed = await readSeed();
  const seedHash = hashCanonical(seed);
  const fixtureRoot = join(repoRoot, seed.fixtureRoot);
  const routeKey = seed.target.routeKey;
  const workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-p1c3-published-e2e-"));
  await cp(fixtureRoot, workspaceRoot, { recursive: true });
  await cp(join(repoRoot, ".gitignore"), join(workspaceRoot, ".gitignore"));
  await compile({ fixtureRoot, outRoot: workspaceRoot });
  await cp(join(repoRoot, "packages/web/dist"), join(workspaceRoot, "dist"), { recursive: true });

  const collection = JSON.parse(await readFile(join(workspaceRoot, `dist/data/collections/${routeKey}/collection.json`), "utf8")) as { id: string };
  const distIndex = JSON.parse(await readFile(join(workspaceRoot, "dist/data/index.json"), "utf8")) as {
    collections: Array<{ collectionId: string; routeKey: string; crossBookEdgeCount: number; presentationCount: number }>;
  };
  const targetIndex = distIndex.collections.find((entry) => entry.routeKey === routeKey);
  if (!targetIndex) throw new Error(`seed target route missing from compiled dist index: ${routeKey}`);
  const skill = JSON.parse(await readFile(join(workspaceRoot, `dist/data/collections/${routeKey}/skill.json`), "utf8")) as unknown;
  const publicationFingerprint = "pub_p1c3fixture";
  const outputManifestHash = hashCanonical({ fixtureBound: true, seedHash, routeKey, outputs: ["dist", "local-sources"] });
  await writeFile(join(workspaceRoot, "build-report.json"), canonicalJsonFile({
    schemaVersion: 1,
    generatedAt: "2026-08-17T00:00:00.000Z",
    status: "published",
    publicationFingerprint,
    inputSnapshotHash: seedHash,
    outputManifestHash,
    collections: [{
      collectionId: targetIndex.collectionId,
      routeKey,
      isolatedSourceCount: 0,
      isolatedNodeCount: 0,
      isolatedEdgeCount: 0,
      nodeCount: 0,
      crossBookEdgeCount: targetIndex.crossBookEdgeCount,
      presentationCount: targetIndex.presentationCount,
      skillManifestHash: hashCanonical(skill),
    }],
    excerptBudget: { bookCount: seed.target.bookKeys.length, usedGraphemes: 0, maxGraphemes: 200000 },
    securityScan: { rulesVersion: "scan-rules-1", blockingFindingCount: 0, findingCount: 0, findings: [] },
    versions: { node: process.versions.node, icu: process.versions.icu ?? "unknown", compiler: "fixture-bound-p1c3" },
  }), "utf8");
  await addUnrelatedFixtureArtifacts(workspaceRoot, seed);

  const runId = `run_${randomBytes(16).toString("hex")}`;
  const requestHash = hashCanonical({ fixtureBound: true, seedHash, routeKey, runId });
  const now = new Date().toISOString();
  const run = {
    schemaVersion: 5,
    runId,
    operation: "build",
    revision: 0,
    previousHash: null,
    createdAt: now,
    updatedAt: now,
    targetCollectionId: collection.id,
    targetRouteKey: routeKey,
    candidateRoot: `.work/collections/${runId}/candidate`,
    inputSnapshot: { sourceInputs: [seed.fixtureRoot], files: [] },
    changeSetHash: requestHash,
    curationScope: "source_changes",
    guideRecurationAuthoritySnapshotHash: null,
    status: "published",
    nextAction: null,
    requestPath: null,
    bookKeyAssignment: null,
    removalDecision: null,
    skillConflictChoice: null,
    generationDecision: null,
  } as const;
  const nonReceiptTargetHashes = [{ targetId: "dist", hash: hashCanonical({ fixtureBound: true, routeKey }) }];
  const receipt = {
    schemaVersion: 1,
    runId,
    requestHash,
    operation: "build",
    collectionId: collection.id,
    routeKey,
    publicationFingerprint,
    changeSummary: { modifiedBookKeys: [], renamedBookKeys: [], addedBookKeys: [...seed.target.bookKeys].sort(), removedBookKeys: [], rebuildRequiredBookKeys: [] },
    nonReceiptTargetHashes,
    authorityTargetSetHash: hashCanonical(nonReceiptTargetHashes),
  } as const;
  await mkdir(join(workspaceRoot, `.work/collections/${runId}`), { recursive: true });
  await mkdir(join(workspaceRoot, `compiled/collections/${collection.id}`), { recursive: true });
  await writeFile(join(workspaceRoot, `.work/collections/${runId}/workflow-run.json`), canonicalJsonFile(run), "utf8");
  await writeFile(join(workspaceRoot, `compiled/collections/${collection.id}/workflow-receipt.json`), canonicalJsonFile(receipt), "utf8");
  const launchPath = join(workspaceRoot, ".work/e2e/p1c3-launch.json");
  await mkdir(join(workspaceRoot, ".work/e2e"), { recursive: true });
  await writeFile(launchPath, canonicalJsonFile({
    schemaVersion: 1,
    fixtureBound: true,
    humanAcceptance: "NOT RUN",
    seed: { relativePath: "fixtures/p1c3/published-workspace.seed.json", canonicalHash: seedHash },
    run: { runId, status: "published", authorityKind: "synthetic_fixture", requestHash },
    target: {
      routeKey,
      collectionId: collection.id,
      bookKeys: [...seed.target.bookKeys],
      acceptedRelationKeys: [...seed.target.acceptedRelationKeys],
    },
    excluded: { routeKeys: [seed.unrelated.routeKey], bookKeys: [seed.unrelated.bookKey] },
    artifacts: {
      workflowRun: `.work/collections/${runId}/workflow-run.json`,
      workflowReceipt: `compiled/collections/${collection.id}/workflow-receipt.json`,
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
