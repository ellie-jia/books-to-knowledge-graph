import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import {
  bookManifestSchema,
  bookMapSchema,
  connectionsSchema,
  connectionClosureLockSchema,
  curationLockSchema,
  generationRequestSchema,
  publicationSourceManifestSchema,
  workflowRunSchema,
  workflowPublicationReceiptSchema,
  type BookKeyAssignment,
  type GenerationDecision,
  type RemovalDecisionSet,
} from "@bkg/schema";
import { runPublish, type RunPublishDeps } from "../publication/publish.js";
import { finalizeReadyWorkflowRun } from "../compile/cli.js";
import {
  applyRenameToCandidateCuration,
  bootstrapPublishedCollection,
  buildRealEpub,
  confirmCurationAndAdvanceToReadyToPublish,
  declareAddedBookInCandidateCuration,
  declareBookMapChangeInCandidateCuration,
  deriveRenameRouteKey,
  driveUpdateRenameToPublish,
  driveUpdateRunToPublish,
  finalizeReadyRun,
  readReadyToPublishRun,
  realAnchorResolverFingerprint,
  removeBookFromCandidateCuration,
  resolveUpdateRunToReadyToPublish,
  sha256OfFile,
  writeFixtureQualityReview,
  SOURCE_BOOKS_DIR,
} from "./gate-4-fixtures.js";
import {
  computeBookKeyAssignmentHash,
  computeRemovalDecisionHash,
  prepareUpdate,
  resolveGenerationConfirmation,
  resolveRemovalConfirmation,
  resolveUpdateBookKeyAssignment,
  resolveUpdateSkillConflictChoice,
} from "./update-coordinator.js";
import { presentConfirmation } from "./generation-request-cli.js";
import { currentParserFingerprintFor, runParserCapabilities } from "./parser-worker.js";
import {
  prepareBuild,
  resolveBookKeyAssignment as resolveBuildBookKeyAssignment,
  resolveSkillConflictChoice as resolveBuildSkillConflictChoice,
} from "./build-coordinator.js";
import { activateHandoffChild } from "./handoff.js";
import { replayConnectionClosureLock } from "../agent-curation/connection-closure-lock.js";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import {
  downgradePublishedCollectionToLegacyV3,
  writeLegacyV3AuthorityWorkspace,
} from "./legacy-v3-authority.test-support.js";
import { readLegacyBookAuthorityIdentity } from "./legacy-book-package-v3.js";
import { readAuthoritySourceInventoryForUpdate } from "./legacy-source-manifest.js";
import { captureTargetContentHashes } from "./publication-receipt.js";

/**
 * Gate 4 change matrix & fault-injection E2E — see docs/plans/2026-08-05-p0-f-end-to-end-build-
 * update-loop.md Task 18. Everything here drives real coordinator/publication code against real
 * EPUBs and real Parser/lock-internal subprocesses; see gate-4-fixtures.ts and
 * workflow/fixtures/README.md for the shared real-file-level fixtures and the design rationale.
 */

let root = "";

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

async function freshWorkspaceRoot(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), "bkg-gate-4-"));
  return root;
}

const noopGate1: RunPublishDeps["assertGate1PassedForPublish"] = async () => {};

function realPublishDeps(workspaceRoot: string): RunPublishDeps {
  return {
    workspaceRoot,
    getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
    assertGate1PassedForPublish: noopGate1,
    clock: () => "2026-01-01T00:00:00.000Z",
    runtimeVersions: () => ({ node: "test-node", icu: "test-icu", compiler: "test-compiler" }),
  };
}

/** Reads back the real, transaction-committed `workflow-receipt.json` — never a fabricated stand-in. */
async function readWorkflowReceipt(workspaceRoot: string, collectionId: string) {
  const raw = await readFile(join(workspaceRoot, "compiled/collections", collectionId, "workflow-receipt.json"), "utf8");
  return workflowPublicationReceiptSchema.parse(JSON.parse(raw));
}

async function makeAccidentBookMap(path: string): Promise<void> {
  const map = bookMapSchema.parse(parseYaml(await readFile(path, "utf8")));
  const template = map.items[0]!;
  const items = Array.from({ length: 8 }, (_, index) => ({
    ...template,
    key: index === 0 ? template.key : `accident-${index + 1}`,
    title: `事故节点 ${index + 1}`,
    summary: "完全雷同的模板化摘要，无法区分节点的检索意图与实际知识边界。",
  }));
  const risky = bookMapSchema.parse({
    ...map,
    items,
    themes: [{ ...map.themes[0]!, itemRefs: items.map((item) => item.key) }],
  });
  await writeFile(path, stringifyYaml(risky), "utf8");
}

async function bindRouteLockToExternalPrior(
  workspaceRoot: string,
  routeKey: string,
  externalRouteKey: string,
): Promise<void> {
  const lockPath = join(workspaceRoot, "curation/collections", routeKey, "connection-closure.lock.json");
  const lock = connectionClosureLockSchema.parse(JSON.parse(await readFile(lockPath, "utf8")));
  const externalConnections = connectionsSchema.parse(parseYaml(await readFile(
    join(workspaceRoot, "curation/collections", externalRouteKey, "connections.yaml"),
    "utf8",
  )));
  const external = externalConnections.connections[0]!;
  const prior = {
    ref: {
      routeKey: externalRouteKey,
      connectionKey: external.key,
      connectionHash: hashCanonical(external),
    },
    connection: external,
  };
  const disposition = {
    candidateKey: null,
    priorRef: { routeKey: externalRouteKey, connectionKey: external.key },
    supplementThemeRefs: null,
    disposition: "rejected" as const,
    proposedConnection: null,
  };
  const dispositionKey = (value: typeof disposition | typeof lock.dispositions[number]): string =>
    value.candidateKey !== null
      ? `candidate:${value.candidateKey}`
      : value.priorRef !== null
        ? `prior:${value.priorRef.routeKey}/${value.priorRef.connectionKey}`
        : `supplement:${value.supplementThemeRefs!.map((ref) => `${ref.bookKey}/${ref.themeKey}`).join("|")}`;
  const { lockHash: _lockHash, ...content } = lock;
  const rebound = {
    ...content,
    priorConnections: [...lock.priorConnections, prior].sort((left, right) =>
      `${left.ref.routeKey}/${left.ref.connectionKey}`.localeCompare(`${right.ref.routeKey}/${right.ref.connectionKey}`),
    ),
    dispositions: [...lock.dispositions, disposition].sort((left, right) =>
      dispositionKey(left).localeCompare(dispositionKey(right)),
    ),
  };
  await writeFile(lockPath, canonicalJsonFile(connectionClosureLockSchema.parse({
    ...rebound,
    lockHash: hashCanonical(rebound),
  })), "utf8");
}

async function prepareModifiedReady(input: {
  workspaceRoot: string;
  collectionId: string;
  skillName: string;
  mutateAuthorityBeforeUpdate?: (routeKey: string) => Promise<void>;
  onAwaitingCuration?: (curationRoot: string, compiledRoot: string) => Promise<void>;
  omitFixtureQualityReview?: boolean;
  afterFixturePromotionFinalizations?: (curationRoot: string) => Promise<void>;
}) {
  const bootstrap = await bootstrapPublishedCollection({
    workspaceRoot: input.workspaceRoot,
    collectionId: input.collectionId,
    skillName: input.skillName,
    bookLabels: ["alpha", "beta"],
    runPublishDeps: realPublishDeps(input.workspaceRoot),
  });
  await input.mutateAuthorityBeforeUpdate?.(bootstrap.routeKey);
  const alpha = bootstrap.books.find((book) => book.bookKey === "alpha")!;
  await buildRealEpub(join(input.workspaceRoot, alpha.relativePath), "alpha", `${input.skillName}-modified`);
  const prepared = await prepareUpdate({
    workspaceRoot: input.workspaceRoot,
    target: bootstrap.routeKey,
    getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
  });
  const ready = await resolveUpdateRunToReadyToPublish({
    workspaceRoot: input.workspaceRoot,
    runId: prepared.run.runId,
    collectionName: "占位 Collection（2 本书）",
    skillName: input.skillName,
    skillOutputPath: `.agents/skills/${input.skillName}`,
    deps: realPublishDeps(input.workspaceRoot),
    ...(input.onAwaitingCuration ? { onAwaitingCuration: input.onAwaitingCuration } : {}),
    ...(input.omitFixtureQualityReview ? { omitFixtureQualityReview: true } : {}),
    ...(input.afterFixturePromotionFinalizations
      ? { afterFixturePromotionFinalizations: input.afterFixturePromotionFinalizations }
      : {}),
  });
  return { bootstrap, ready };
}

describe("atomic publication curation gate attacks", () => {
  it("deleting progress cannot bypass an accidental Book Map", async () => {
    const workspaceRoot = await freshWorkspaceRoot();
    const { bootstrap, ready } = await prepareModifiedReady({
      workspaceRoot,
      collectionId: "019d1a00-0000-7000-8000-000000009001",
      skillName: "gate4-attack-map",
      omitFixtureQualityReview: true,
      mutateAuthorityBeforeUpdate: async (_routeKey) => makeAccidentBookMap(
        join(workspaceRoot, "curation/books/alpha/book-map.yaml"),
      ),
    });
    await rm(join(workspaceRoot, `.work/collections/${ready.runId}/agent-curation/progress.json`), { force: true });
    await expect(finalizeReadyRun({
      workspaceRoot,
      run: ready,
      allBookKeys: ["alpha", "beta"],
      rewrittenBookKeys: ["alpha"],
      sourceInputs: [SOURCE_BOOKS_DIR],
      deps: realPublishDeps(workspaceRoot),
    })).rejects.toThrow(/Book Map retrieval quality hard gate/);
    expect(bootstrap.routeKey).toBe(ready.targetRouteKey);
  }, 90_000);

  it("requires the schema-2 quality review even when progress is absent", async () => {
    const workspaceRoot = await freshWorkspaceRoot();
    const { ready } = await prepareModifiedReady({
      workspaceRoot,
      collectionId: "019d1a00-0000-7000-8000-000000009004",
      skillName: "gate4-attack-review",
      omitFixtureQualityReview: true,
    });
    await rm(join(workspaceRoot, `.work/collections/${ready.runId}/agent-curation/progress.json`), { force: true });
    await expect(finalizeReadyRun({
      workspaceRoot,
      run: ready,
      allBookKeys: ["alpha", "beta"],
      rewrittenBookKeys: ["alpha"],
      sourceInputs: [SOURCE_BOOKS_DIR],
      deps: realPublishDeps(workspaceRoot),
    })).rejects.toThrow(/mandatory quality-review/);
  }, 90_000);

  it("a forged view_guides curationScope remains fail-closed", async () => {
    const workspaceRoot = await freshWorkspaceRoot();
    const { ready } = await prepareModifiedReady({
      workspaceRoot,
      collectionId: "019d1a00-0000-7000-8000-000000009005",
      skillName: "gate4-attack-scope",
    });
    const buildReportBefore = await readFile(join(workspaceRoot, "build-report.json"), "utf8");
    const runPath = join(workspaceRoot, `.work/collections/${ready.runId}/workflow-run.json`);
    const forged = workflowRunSchema.parse({
      ...JSON.parse(await readFile(runPath, "utf8")),
      curationScope: "view_guides",
    });
    await writeFile(runPath, `${JSON.stringify(forged)}\n`, "utf8");
    const reread = await readReadyToPublishRun(workspaceRoot, ready.runId);
    const result = await finalizeReadyRun({
      workspaceRoot,
      run: reread,
      allBookKeys: ["alpha", "beta"],
      rewrittenBookKeys: ["alpha"],
      sourceInputs: [SOURCE_BOOKS_DIR],
      deps: realPublishDeps(workspaceRoot),
    });
    expect(result.outcome).toBe("stale");
    expect(await readFile(join(workspaceRoot, "build-report.json"), "utf8")).toBe(buildReportBefore);
  }, 90_000);

  it("a Book Map publication delta cannot publish with empty commitments", async () => {
    const workspaceRoot = await freshWorkspaceRoot();
    const { ready } = await prepareModifiedReady({
      workspaceRoot,
      collectionId: "019d1a00-0000-7000-8000-000000009002",
      skillName: "gate4-attack-promotion",
      omitFixtureQualityReview: true,
      onAwaitingCuration: async (curationRoot) => {
        const mapPath = join(curationRoot, "books/alpha/book-map.yaml");
        const map = bookMapSchema.parse(parseYaml(await readFile(mapPath, "utf8")));
        await writeFile(mapPath, stringifyYaml(bookMapSchema.parse({ ...map, focus_summary: `${map.focus_summary} changed` })), "utf8");
      },
      afterFixturePromotionFinalizations: async (curationRoot) => {
        const lockPath = join(curationRoot, "collections/gate4-attack-promotion--019d1a/curation.lock.json");
        const lock = curationLockSchema.parse(JSON.parse(await readFile(lockPath, "utf8")));
        await writeFile(lockPath, `${JSON.stringify(curationLockSchema.parse({ ...lock, promotionCommitments: [] }))}\n`, "utf8");
      },
    });
    await expect(finalizeReadyWorkflowRun(workspaceRoot, ready, realPublishDeps(workspaceRoot), {
      prepareWebAssets: async () => {},
    })).rejects.toThrow(/promotion commitment/);
  }, 90_000);

  it("deleting progress cannot hide a stale prior authority snapshot", async () => {
    const workspaceRoot = await freshWorkspaceRoot();
    const { bootstrap, ready } = await prepareModifiedReady({
      workspaceRoot,
      collectionId: "019d1a00-0000-7000-8000-000000009003",
      skillName: "gate4-attack-stale",
    });
    await rm(join(workspaceRoot, `.work/collections/${ready.runId}/agent-curation/progress.json`), { force: true });
    const path = join(workspaceRoot, `curation/collections/${bootstrap.routeKey}/connections.yaml`);
    const connections = connectionsSchema.parse(parseYaml(await readFile(path, "utf8")));
    await writeFile(path, stringifyYaml(connectionsSchema.parse({
      connections: connections.connections.map((connection) => ({ ...connection, explanation: `${connection.explanation} stale` })),
    })), "utf8");
    await expect(finalizeReadyWorkflowRun(workspaceRoot, ready, realPublishDeps(workspaceRoot), {
      prepareWebAssets: async () => {},
    })).rejects.toThrow(/prior|snapshot|stale|漂移|closure lock|SHA mismatch/i);
  }, 90_000);

  it("blocks a target workflow when a carried-through Collection has an accidental Book Map", async () => {
    const workspaceRoot = await freshWorkspaceRoot();
    const target = await bootstrapPublishedCollection({
      workspaceRoot,
      collectionId: "019d1a00-0000-7000-8000-000000009006",
      skillName: "gate4-all-route-target",
      bookLabels: ["alpha", "beta"],
      runPublishDeps: realPublishDeps(workspaceRoot),
    });
    await bootstrapPublishedCollection({
      workspaceRoot,
      collectionId: "019d1a00-0000-7000-8000-000000009007",
      skillName: "gate4-all-route-carried",
      bookLabels: ["gamma", "delta"],
      runPublishDeps: realPublishDeps(workspaceRoot),
    });
    await buildRealEpub(join(workspaceRoot, target.books[0]!.relativePath), "alpha", "all-route-modified");
    const prepared = await prepareUpdate({
      workspaceRoot,
      target: target.routeKey,
      inputExpressions: target.books.map((book) => book.relativePath),
      getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
    });
    const ready = await resolveUpdateRunToReadyToPublish({
      workspaceRoot,
      runId: prepared.run.runId,
      collectionName: "Target Collection",
      skillName: "gate4-all-route-target",
      skillOutputPath: ".agents/skills/gate4-all-route-target",
      deps: realPublishDeps(workspaceRoot),
    });
    await makeAccidentBookMap(join(workspaceRoot, "curation/books/gamma/book-map.yaml"));

    await expect(finalizeReadyRun({
      workspaceRoot,
      run: ready,
      allBookKeys: ["alpha", "beta"],
      rewrittenBookKeys: ["alpha"],
      sourceInputs: [SOURCE_BOOKS_DIR],
      deps: realPublishDeps(workspaceRoot),
    })).rejects.toThrow(/Book Map retrieval quality hard gate/);
  }, 120_000);

  it("publishes a v4 target while carrying legacy v3 authority without rewriting its durable bytes", async () => {
    const workspaceRoot = await freshWorkspaceRoot();
    const target = await bootstrapPublishedCollection({
      workspaceRoot,
      collectionId: "019d1a00-0000-7000-8000-00000000900a",
      skillName: "gate4-v4-target",
      bookLabels: ["alpha", "beta"],
      runPublishDeps: realPublishDeps(workspaceRoot),
    });
    const carried = await bootstrapPublishedCollection({
      workspaceRoot,
      collectionId: "019d1a00-0000-7000-8000-00000000900b",
      skillName: "gate4-v3-carried",
      bookLabels: ["gamma", "delta"],
      runPublishDeps: realPublishDeps(workspaceRoot),
    });
    await downgradePublishedCollectionToLegacyV3({
      workspaceRoot,
      collectionId: carried.collectionId,
      bookKeys: carried.books.map((book) => book.bookKey),
    });
    const carriedClosureLockPath = join(
      workspaceRoot,
      "curation/collections",
      carried.routeKey,
      "connection-closure.lock.json",
    );
    await rm(carriedClosureLockPath);

    const carriedSourcePath = join(
      workspaceRoot,
      "compiled/collections",
      carried.collectionId,
      "source-manifest.json",
    );
    const carriedManifestPath = join(workspaceRoot, "compiled/books/gamma/manifest.json");
    const carriedLockPath = join(workspaceRoot, "curation/books/gamma/anchors.lock.json");
    const carriedSourceBytes = await readFile(carriedSourcePath, "utf8");
    const carriedManifestBytes = await readFile(carriedManifestPath, "utf8");
    const carriedLockBytes = await readFile(carriedLockPath, "utf8");

    const prepared = await prepareUpdate({
      workspaceRoot,
      target: target.routeKey,
      inputExpressions: target.books.map((book) => book.relativePath),
      getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
    });
    const renamedSkillName = "gate4-v4-target-renamed";
    const renamedSkillOutputPath = `.agents/skills/${renamedSkillName}`;
    const renamedRouteKey = deriveRenameRouteKey(renamedSkillName, target.collectionId);
    const afterSkillChoice = await resolveUpdateSkillConflictChoice({
      workspaceRoot,
      runId: prepared.run.runId,
      choice: { kind: "rename", renamedSkillName },
      getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
    });
    expect(afterSkillChoice.run.status).toBe("awaiting_generation_review");
    const presented = await presentConfirmation({
      workspaceRoot,
      runId: prepared.run.runId,
      executionMode: "local",
    });
    if (presented.run.status !== "awaiting_confirmation") throw new Error("expected awaiting_confirmation");
    const request = generationRequestSchema.parse(
      JSON.parse(await readFile(join(workspaceRoot, presented.run.requestPath), "utf8")),
    );
    const decision: GenerationDecision = {
      bookKeys: request.candidateBooks.map((book) => book.bookKey),
      collectionName: "V4 Target Collection Renamed",
      skillName: renamedSkillName,
      skillOutputPath: renamedSkillOutputPath,
      purpose: "synthesis",
      depth: "study",
      executionMode: "local",
      provider: null,
      remoteContentConsent: null,
      chapterTransferEstimate: null,
      curationTransferEstimate: null,
      requestHash: request.requestHash,
      presentationHash: presented.shown.shownHash,
      presentationRevision: presented.shown.revision,
    };
    const confirmed = await resolveGenerationConfirmation({
      workspaceRoot,
      runId: prepared.run.runId,
      generationDecision: decision,
    });
    if (confirmed.run.status !== "ready_to_publish") throw new Error("pure rename must be ready_to_publish");
    await applyRenameToCandidateCuration(
      workspaceRoot,
      confirmed.run.runId,
      target.routeKey,
      renamedSkillName,
      renamedSkillOutputPath,
    );
    await writeFixtureQualityReview(workspaceRoot, confirmed.run);
    const ready = confirmed.run;

    await expect(finalizeReadyRun({
      workspaceRoot,
      run: ready,
      allBookKeys: ["alpha", "beta"],
      rewrittenBookKeys: [],
      sourceInputs: [SOURCE_BOOKS_DIR],
      deps: realPublishDeps(workspaceRoot),
      rename: { oldRouteKey: target.routeKey, newRouteKey: renamedRouteKey },
      onStep: async (step) => {
        if (step === "active_pointer_written") throw new Error("simulated post-restore transaction failure");
      },
    })).rejects.toThrow(/simulated post-restore transaction failure/);
    expect(await readFile(carriedSourcePath, "utf8")).toBe(carriedSourceBytes);
    expect(await readFile(carriedManifestPath, "utf8")).toBe(carriedManifestBytes);
    expect(await readFile(carriedLockPath, "utf8")).toBe(carriedLockBytes);
    await expect(stat(carriedClosureLockPath)).rejects.toMatchObject({ code: "ENOENT" });

    const resumed = await readReadyToPublishRun(workspaceRoot, ready.runId);
    await finalizeReadyRun({
      workspaceRoot,
      run: resumed,
      allBookKeys: ["alpha", "beta"],
      rewrittenBookKeys: [],
      sourceInputs: [SOURCE_BOOKS_DIR],
      deps: realPublishDeps(workspaceRoot),
      rename: { oldRouteKey: target.routeKey, newRouteKey: renamedRouteKey },
    });

    expect(await readFile(carriedSourcePath, "utf8")).toBe(carriedSourceBytes);
    expect(await readFile(carriedManifestPath, "utf8")).toBe(carriedManifestBytes);
    expect(await readFile(carriedLockPath, "utf8")).toBe(carriedLockBytes);
    await expect(stat(carriedClosureLockPath)).rejects.toMatchObject({ code: "ENOENT" });
    const receipt = await readWorkflowReceipt(workspaceRoot, target.collectionId);
    const [committedSourceHash] = await captureTargetContentHashes(workspaceRoot, [{
      id: `source-manifest:${carried.collectionId}`,
      relativePath: `compiled/collections/${carried.collectionId}/source-manifest.json`,
    }]);
    expect(receipt.nonReceiptTargetHashes.find(
      (entry) => entry.targetId === `source-manifest:${carried.collectionId}`,
    )).toEqual(committedSourceHash);
  }, 180_000);

  it("blocks a shared-book target update that would stale a carried route's external prior lock", async () => {
    const workspaceRoot = await freshWorkspaceRoot();
    const target = await bootstrapPublishedCollection({
      workspaceRoot,
      collectionId: "019d1a00-0000-7000-8000-000000009008",
      skillName: "gate4-shared-prior-target",
      bookLabels: ["alpha", "beta"],
      runPublishDeps: realPublishDeps(workspaceRoot),
    });
    const carriedId = "019d1a00-0000-7000-8000-000000009009";
    const carriedRouteKey = `gate4-shared-prior-carried--${carriedId.slice(0, 6)}`;
    await bootstrapPublishedCollection({
      workspaceRoot,
      collectionId: carriedId,
      skillName: "gate4-shared-prior-carried",
      bookLabels: ["alpha", "beta"],
      runPublishDeps: realPublishDeps(workspaceRoot),
      beforePublish: async (routeKey) => {
        await bindRouteLockToExternalPrior(workspaceRoot, target.routeKey, routeKey);
        await bindRouteLockToExternalPrior(workspaceRoot, routeKey, target.routeKey);
      },
    });

    await buildRealEpub(join(workspaceRoot, target.books[0]!.relativePath), "alpha", "shared-prior-modified");
    const prepared = await prepareUpdate({
      workspaceRoot,
      target: target.routeKey,
      inputExpressions: target.books.map((book) => book.relativePath),
      getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
    });
    const ready = await resolveUpdateRunToReadyToPublish({
      workspaceRoot,
      runId: prepared.run.runId,
      collectionName: "Shared Prior Target",
      skillName: "gate4-shared-prior-target",
      skillOutputPath: ".agents/skills/gate4-shared-prior-target",
      deps: realPublishDeps(workspaceRoot),
      onAwaitingCuration: async (curationRoot) => {
        const path = join(curationRoot, "collections", target.routeKey, "connections.yaml");
        const parsed = connectionsSchema.parse(parseYaml(await readFile(path, "utf8")));
        await writeFile(path, stringifyYaml(connectionsSchema.parse({
          connections: parsed.connections.map((connection) => ({
            ...connection,
            explanation: `${connection.explanation} changed by target update`,
          })),
        })), "utf8");
      },
    });

    await expect(finalizeReadyRun({
      workspaceRoot,
      run: ready,
      allBookKeys: ["alpha", "beta"],
      rewrittenBookKeys: ["alpha"],
      sourceInputs: [SOURCE_BOOKS_DIR],
      deps: realPublishDeps(workspaceRoot),
    })).rejects.toThrow(new RegExp(`prior freshness mismatch.*${carriedRouteKey}|carried source manifest.*alpha`, "i"));
  }, 120_000);
});

describe("bootstrapPublishedCollection — real EPUB/analyze/lock/publish smoke test", () => {
  it(
    "a single-book Collection reaches a genuine committed publish",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const collectionId = "019d1a00-0000-7000-8000-000000000001";
      const result = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId,
        skillName: "gate4-smoke-one",
        bookLabels: ["alpha"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });

      expect(result.routeKey).toBe(`gate4-smoke-one--${collectionId.slice(0, 6)}`);
      expect(result.books.map((book) => book.bookKey)).toEqual(["alpha"]);

      const buildReportRaw = await readFile(join(workspaceRoot, "build-report.json"), "utf8");
      const buildReport = JSON.parse(buildReportRaw) as { readonly status: string };
      expect(buildReport.status).not.toBe("blocked");

      const skillManifest = await stat(
        join(workspaceRoot, "dist/skills", result.routeKey, "SKILL.md"),
      );
      expect(skillManifest.isFile()).toBe(true);
    },
    60_000,
  );

  it(
    "a four-book Collection (never hard-coded to the 2-book demo shape) also reaches a real publish",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const collectionId = "019d1a00-0000-7000-8000-000000000002";
      const result = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId,
        skillName: "gate4-smoke-four",
        bookLabels: ["one", "two", "three", "four"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });

      expect(result.books.map((book) => book.bookKey)).toEqual(["one", "two", "three", "four"]);
      for (const bookKey of result.books.map((book) => book.bookKey)) {
        const manifest = await stat(join(workspaceRoot, "compiled/books", bookKey, "manifest.json"));
        expect(manifest.isFile()).toBe(true);
      }
    },
    120_000,
  );
});

describe("update-coordinator's full chain reaches a real publish", () => {
  it(
    "a modified book flows skill-conflict -> awaiting_curation -> ready_to_publish -> real publish",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const collectionId = "019d1a00-0000-7000-8000-000000000003";
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId,
        skillName: "gate4-smoke-update",
        bookLabels: ["alpha", "beta"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });

      // Same relativePath, same chapter identity, different paragraph content -> classifyChanges
      // buckets this as `modified` (the simplest real change-set entry, no added/removed involved)
      // while keeping the existing book-map.yaml's chapterHint still resolvable.
      const alpha = bootstrap.books.find((book) => book.bookKey === "alpha")!;
      const shaBefore = (
        JSON.parse(await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8")) as {
          sourceSha256: string;
        }
      ).sourceSha256;
      await buildRealEpub(join(workspaceRoot, alpha.relativePath), "alpha", "alpha-modified");
      const newSha = await sha256OfFile(join(workspaceRoot, alpha.relativePath));
      expect(newSha).not.toBe(shaBefore);

      const prepared = await prepareUpdate({
        workspaceRoot,
        target: bootstrap.routeKey,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      // update always self-conflicts on its own already-declared Skill destination — see
      // gate-4-fixtures.ts's driveUpdateRunToPublish doc comment.
      expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");

      await driveUpdateRunToPublish({
        workspaceRoot,
        runId: prepared.run.runId,
        collectionName: "占位 Collection（2 本书）",
        skillName: "gate4-smoke-update",
        skillOutputPath: ".agents/skills/gate4-smoke-update",
        allBookKeys: bootstrap.books.map((book) => book.bookKey),
        rewrittenBookKeys: ["alpha"],
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
      });

      const buildReportRaw = await readFile(join(workspaceRoot, "build-report.json"), "utf8");
      const buildReport = JSON.parse(buildReportRaw) as { readonly status: string };
      expect(buildReport.status).not.toBe("blocked");

      // The whole point of finalizeReadyRun (vs. the old runPublicationOverlayUnderLock-only
      // bridge, which only ever produced dist/): authority's own persistent compiled/books/alpha
      // must now reflect the new content, atomically with dist/, not just leave it stale.
      const manifestAfter = JSON.parse(
        await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8"),
      ) as { readonly sourceSha256: string };
      expect(manifestAfter.sourceSha256).toBe(newSha);

      // The receipt's changeSummary must name exactly the one bookKey this run actually rewrote —
      // never the always-empty placeholder finalizeReadyRun used to unconditionally emit.
      const receipt = await readWorkflowReceipt(workspaceRoot, collectionId);
      expect(receipt.changeSummary).toEqual({
        modifiedBookKeys: ["alpha"],
        renamedBookKeys: [],
        addedBookKeys: [],
        removedBookKeys: [],
        rebuildRequiredBookKeys: [],
      });
    },
    60_000,
  );
});

/**
 * Was a "should never be invoked" throwing stub before Task 8: `resolveUpdateBookKeyAssignment`
 * (and every other update resume step) now always queries this once per active bookKey to compute
 * `descriptorDriftBookKeys`, even for scenarios unrelated to reuse_active. Every book in this file
 * is genuinely analyzed by the real Parser subprocess, so its stored fingerprint always matches
 * whatever the real, current EPUB capability reports — mirroring production's own
 * `getCurrentParserFingerprint` in compile/cli.ts, not a fake/fixed value.
 */
const realUpdateParserFingerprint = async (sourceFormat: string, parserProfile: string): Promise<string | null> =>
  currentParserFingerprintFor(await runParserCapabilities(), sourceFormat, parserProfile);

/**
 * Forces every active bookKey into `descriptorDriftBookKeys` (Task 8) without touching any source
 * byte: a real, freshly-parsed book's recorded `parserFingerprint` never equals this fixed string,
 * so `computeDescriptorDriftBookKeys` always calls it a mismatch. Used by the Task 11 Step 2 closure
 * lock tests, which need a genuine rebuild-required classification with content held constant.
 */
const driftedParserFingerprint = async (): Promise<string | null> => "pf_task11_step2_forced_drift";

describe("change-set classification matrix", () => {
  it(
    "an added book is assigned a new_key, gets analyzed for real, and reaches a real publish",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const collectionId = "019d1a00-0000-7000-8000-000000000010";
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId,
        skillName: "gate4-added",
        bookLabels: ["alpha"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });

      const betaRelativePath = `${SOURCE_BOOKS_DIR}/beta.epub`;
      await buildRealEpub(join(workspaceRoot, betaRelativePath), "beta");
      const betaSha = await sha256OfFile(join(workspaceRoot, betaRelativePath));

      const prepared = await prepareUpdate({
        workspaceRoot,
        target: bootstrap.routeKey,
        // No inputExpressions override needed: the Collection's own sourceInputs is the whole
        // SOURCE_BOOKS_DIR directory, which already contains beta.epub.
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(prepared.outcome).toBe("awaiting_book_keys");
      if (prepared.run.status !== "awaiting_book_keys") throw new Error("unreachable");
      expect(prepared.run.pendingBookKeys.map((entry) => entry.relativePath)).toEqual([betaRelativePath]);
      expect(prepared.run.pendingBookKeys[0]!.sourceSha256).toBe(betaSha);

      const entries: BookKeyAssignment["entries"] = [
        { relativePath: betaRelativePath, sourceSha256: betaSha, bookKey: "beta", mode: "new_key" },
      ];
      const assigned = await resolveUpdateBookKeyAssignment({
        workspaceRoot,
        runId: prepared.run.runId,
        assignment: { entries, assignmentHash: computeBookKeyAssignmentHash(entries) },
        getCurrentParserFingerprint: realUpdateParserFingerprint,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(assigned.outcome).toBe("awaiting_skill_conflict_choice");

      await driveUpdateRunToPublish({
        workspaceRoot,
        runId: prepared.run.runId,
        collectionName: "占位 Collection（2 本书）",
        skillName: "gate4-added",
        skillOutputPath: ".agents/skills/gate4-added",
        allBookKeys: ["alpha", "beta"],
        rewrittenBookKeys: ["beta"],
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
        // A newly added bookKey must be declared in the Collection by the Agent during curation —
        // the coordinator never invents Collection membership on its own (see gate-4-fixtures.ts's
        // declareAddedBookInCandidateCuration doc comment).
        onAwaitingCuration: (curationRoot, candidateCompiledRoot) =>
          declareAddedBookInCandidateCuration(
            workspaceRoot,
            curationRoot,
            candidateCompiledRoot,
            bootstrap.routeKey,
            { bookKey: "beta", title: "占位书籍 beta", relativePath: betaRelativePath },
            () => realAnchorResolverFingerprint(),
          ),
      });

      const betaManifestRaw = await readFile(join(workspaceRoot, "compiled/books/beta/manifest.json"), "utf8");
      const betaManifest = JSON.parse(betaManifestRaw) as { readonly bookKey: string; readonly sourceSha256: string };
      expect(betaManifest.bookKey).toBe("beta");
      expect(betaManifest.sourceSha256).toBe(betaSha);
    },
    60_000,
  );

  it(
    "a byte-identical file rename is classified as renamed, never touches Parser, and skips curation entirely",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const collectionId = "019d1a00-0000-7000-8000-000000000011";
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId,
        skillName: "gate4-rename",
        bookLabels: ["alpha"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      const alpha = bootstrap.books[0]!;
      const oldAbsolutePath = join(workspaceRoot, alpha.relativePath);
      const newRelativePath = `${SOURCE_BOOKS_DIR}/alpha-renamed.epub`;
      const newAbsolutePath = join(workspaceRoot, newRelativePath);

      const shaBefore = await sha256OfFile(oldAbsolutePath);
      const manifestBefore = await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8");
      const lockBefore = await readFile(join(workspaceRoot, "curation/books/alpha/anchors.lock.json"), "utf8");

      await rename(oldAbsolutePath, newAbsolutePath);
      expect(await sha256OfFile(newAbsolutePath)).toBe(shaBefore);

      const prepared = await prepareUpdate({
        workspaceRoot,
        target: bootstrap.routeKey,
        // No inputExpressions override needed: the rename happened inside SOURCE_BOOKS_DIR, which
        // is already the Collection's own declared sourceInputs.
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      // A pure rename has an empty affectedBookKeys (change-set.ts's computeAffectedBookKeys never
      // includes `renamed`) -> update still self-conflicts on its Skill (universal), but generation
      // confirmation skips awaiting_curation entirely and lands straight at ready_to_publish.
      expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");

      await driveUpdateRunToPublish({
        workspaceRoot,
        runId: prepared.run.runId,
        collectionName: "占位 Collection（1 本书）",
        skillName: "gate4-rename",
        skillOutputPath: ".agents/skills/gate4-rename",
        allBookKeys: ["alpha"],
        rewrittenBookKeys: [],
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
      });

      // Parser never ran again and the lock never migrated: both are byte-identical to before.
      const manifestAfter = await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8");
      const lockAfter = await readFile(join(workspaceRoot, "curation/books/alpha/anchors.lock.json"), "utf8");
      expect(manifestAfter).toBe(manifestBefore);
      expect(lockAfter).toBe(lockBefore);
    },
    60_000,
  );

  it(
    "removing a book's only source file, confirmed as remove, drops it from the Collection but preserves its Book Package/curation as an active orphan",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const collectionId = "019d1a00-0000-7000-8000-000000000012";
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId,
        skillName: "gate4-removed",
        bookLabels: ["alpha", "beta"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      const alpha = bootstrap.books.find((book) => book.bookKey === "alpha")!;
      const alphaManifestBefore = await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8");
      const alphaLockBefore = await readFile(join(workspaceRoot, "curation/books/alpha/anchors.lock.json"), "utf8");

      await rm(join(workspaceRoot, alpha.relativePath));

      const prepared = await prepareUpdate({
        workspaceRoot,
        target: bootstrap.routeKey,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(prepared.outcome).toBe("awaiting_removal_confirmation");
      if (prepared.run.status !== "awaiting_removal_confirmation") throw new Error("unreachable");
      expect(prepared.run.pendingRemovals).toEqual([{ relativePath: alpha.relativePath, bookKey: "alpha" }]);

      const entries: RemovalDecisionSet["entries"] = [
        { relativePath: alpha.relativePath, bookKey: "alpha", decision: "remove" },
      ];
      const removalDecision: RemovalDecisionSet = { entries, decisionHash: computeRemovalDecisionHash(entries) };
      const afterRemoval = await resolveRemovalConfirmation({
        workspaceRoot,
        runId: prepared.run.runId,
        removalDecision,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(afterRemoval.outcome).toBe("awaiting_skill_conflict_choice");

      await driveUpdateRunToPublish({
        workspaceRoot,
        runId: prepared.run.runId,
        collectionName: "占位 Collection（1 本书）",
        skillName: "gate4-removed",
        skillOutputPath: ".agents/skills/gate4-removed",
        allBookKeys: ["beta"],
        rewrittenBookKeys: [],
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
        // Dropping a bookKey from the Collection is real curation work too — the coordinator only
        // classifies the source as removed, it never edits collection.yaml itself.
        onAwaitingCuration: (curationRoot) =>
          removeBookFromCandidateCuration(curationRoot, bootstrap.routeKey, "alpha"),
      });

      const buildReportRaw = await readFile(join(workspaceRoot, "build-report.json"), "utf8");
      const buildReport = JSON.parse(buildReportRaw) as { readonly status: string };
      expect(buildReport.status).not.toBe("blocked");

      // Active orphan: alpha's own Book Package and curation are untouched, byte-for-byte, even
      // though no published Collection references it anymore.
      const alphaManifestAfter = await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8");
      const alphaLockAfter = await readFile(join(workspaceRoot, "curation/books/alpha/anchors.lock.json"), "utf8");
      expect(alphaManifestAfter).toBe(alphaManifestBefore);
      expect(alphaLockAfter).toBe(alphaLockBefore);

      const collectionYamlAfter = await readFile(
        join(workspaceRoot, "curation/collections", bootstrap.routeKey, "collection.yaml"),
        "utf8",
      );
      expect(collectionYamlAfter).not.toContain("alpha");
    },
    60_000,
  );

  it(
    "keep_previous re-verifies the source is readable again and reclassifies it out of removed, skipping curation entirely",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const collectionId = "019d1a00-0000-7000-8000-000000000013";
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId,
        skillName: "gate4-keep-previous",
        bookLabels: ["alpha", "beta"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      const alpha = bootstrap.books.find((book) => book.bookKey === "alpha")!;
      const alphaAbsolutePath = join(workspaceRoot, alpha.relativePath);
      const manifestBefore = await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8");
      const lockBefore = await readFile(join(workspaceRoot, "curation/books/alpha/anchors.lock.json"), "utf8");

      // Briefly absent from the scan window (e.g. a transient mount/permissions hiccup), classified
      // as removed at prepare time -> restored to its exact original bytes (buildRealEpub is
      // deterministic: fixed zip timestamps, same bookKey/variant) before the decision is resolved.
      await rm(alphaAbsolutePath);
      const prepared = await prepareUpdate({
        workspaceRoot,
        target: bootstrap.routeKey,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(prepared.outcome).toBe("awaiting_removal_confirmation");
      if (prepared.run.status !== "awaiting_removal_confirmation") throw new Error("unreachable");
      expect(prepared.run.pendingRemovals).toEqual([{ relativePath: alpha.relativePath, bookKey: "alpha" }]);

      await buildRealEpub(alphaAbsolutePath, "alpha");

      const entries: RemovalDecisionSet["entries"] = [
        { relativePath: alpha.relativePath, bookKey: "alpha", decision: "keep_previous" },
      ];
      const removalDecision: RemovalDecisionSet = { entries, decisionHash: computeRemovalDecisionHash(entries) };
      const afterRemoval = await resolveRemovalConfirmation({
        workspaceRoot,
        runId: prepared.run.runId,
        removalDecision,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      // Reclassified back to unchanged before the next outcome is computed -> update still
      // self-conflicts on its Skill (universal), but nothing is actually affected.
      expect(afterRemoval.outcome).toBe("awaiting_skill_conflict_choice");

      await driveUpdateRunToPublish({
        workspaceRoot,
        runId: prepared.run.runId,
        collectionName: "占位 Collection（2 本书）",
        skillName: "gate4-keep-previous",
        skillOutputPath: ".agents/skills/gate4-keep-previous",
        allBookKeys: ["alpha", "beta"],
        rewrittenBookKeys: [],
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
      });

      const manifestAfter = await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8");
      const lockAfter = await readFile(join(workspaceRoot, "curation/books/alpha/anchors.lock.json"), "utf8");
      expect(manifestAfter).toBe(manifestBefore);
      expect(lockAfter).toBe(lockBefore);

      const collectionYamlAfter = await readFile(
        join(workspaceRoot, "curation/collections", bootstrap.routeKey, "collection.yaml"),
        "utf8",
      );
      expect(collectionYamlAfter).toContain("alpha");
    },
    60_000,
  );

  it(
    "an explicit --rebuild on an unchanged source still runs Parser and advances the transaction",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const collectionId = "019d1a00-0000-7000-8000-000000000014";
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId,
        skillName: "gate4-rebuild",
        bookLabels: ["alpha", "beta"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      const alpha = bootstrap.books.find((book) => book.bookKey === "alpha")!;
      const shaBefore = await sha256OfFile(join(workspaceRoot, alpha.relativePath));

      // Content is byte-for-byte untouched; only --rebuild forces reclassification.
      const prepared = await prepareUpdate({
        workspaceRoot,
        target: bootstrap.routeKey,
        rebuildBookKeys: ["alpha"],
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");

      await driveUpdateRunToPublish({
        workspaceRoot,
        runId: prepared.run.runId,
        collectionName: "占位 Collection（2 本书）",
        skillName: "gate4-rebuild",
        skillOutputPath: ".agents/skills/gate4-rebuild",
        allBookKeys: ["alpha", "beta"],
        rewrittenBookKeys: ["alpha"],
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
      });

      const buildReportRaw = await readFile(join(workspaceRoot, "build-report.json"), "utf8");
      const buildReport = JSON.parse(buildReportRaw) as { readonly status: string };
      expect(buildReport.status).not.toBe("blocked");

      // The real analyze subprocess ran again (rebuild-required always analyzes) and reproduced
      // byte-identical facts, since the source itself never changed.
      const manifestAfter = JSON.parse(
        await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8"),
      ) as { readonly sourceSha256: string };
      expect(manifestAfter.sourceSha256).toBe(shaBefore);
    },
    60_000,
  );

  it(
    "a duplicated hash is classified as removed+added, never as a unique rename (ambiguous rename)",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const collectionId = "019d1a00-0000-7000-8000-000000000015";
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId,
        skillName: "gate4-ambiguous-rename",
        bookLabels: ["alpha"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      const alpha = bootstrap.books[0]!;
      const shaBefore = await sha256OfFile(join(workspaceRoot, alpha.relativePath));

      // Two new files with alpha's exact original bytes (buildRealEpub is deterministic for the
      // same bookKey/variant) -> the old path's content hash now matches two current locations,
      // not one, so classifyChanges (change-set.ts) cannot treat this as a unique rename.
      const dup1 = `${SOURCE_BOOKS_DIR}/alpha-dup1.epub`;
      const dup2 = `${SOURCE_BOOKS_DIR}/alpha-dup2.epub`;
      await buildRealEpub(join(workspaceRoot, dup1), "alpha");
      await buildRealEpub(join(workspaceRoot, dup2), "alpha");
      expect(await sha256OfFile(join(workspaceRoot, dup1))).toBe(shaBefore);
      expect(await sha256OfFile(join(workspaceRoot, dup2))).toBe(shaBefore);
      await rm(join(workspaceRoot, alpha.relativePath));

      const prepared = await prepareUpdate({
        workspaceRoot,
        target: bootstrap.routeKey,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      // Ambiguous duplicate-hash resolution takes the removed+added path (change-set.ts's
      // classifyChanges priority order), never `renamed` -> removal confirmation comes first,
      // exactly like a genuine deletion, not a silent single-target rename.
      expect(prepared.outcome).toBe("awaiting_removal_confirmation");
      if (prepared.run.status !== "awaiting_removal_confirmation") throw new Error("unreachable");
      expect(prepared.run.pendingRemovals).toEqual([{ relativePath: alpha.relativePath, bookKey: "alpha" }]);
    },
    30_000,
  );
});

const neverCalledParserFingerprintForBuild = async (): Promise<string> => {
  throw new Error("getCurrentParserFingerprint: only consumed for reuse_active identity checks, never for a fresh new_key build");
};

describe("build-coordinator's owner-less vs owner-exists branch", () => {
  it(
    "a fresh build in an owner-less workspace generates a new UUID/route with no Skill conflict",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const relativePath = `${SOURCE_BOOKS_DIR}/fresh.epub`;
      await buildRealEpub(join(workspaceRoot, relativePath), "fresh");

      const prepared = await prepareBuild({
        workspaceRoot,
        inputExpressions: [relativePath],
        proposedSkillName: "gate4-fresh-build",
      });
      expect(prepared.run.status).toBe("awaiting_book_keys");
      // A UUIDv7-shaped id, freshly generated for this build — never reused from anywhere.
      expect(prepared.run.targetCollectionId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      expect(prepared.run.targetRouteKey).toMatch(/^gate4-fresh-build--[0-9a-f]{6}$/);

      if (prepared.run.status !== "awaiting_book_keys") throw new Error("unreachable");
      const sha = prepared.run.pendingBookKeys[0]!.sourceSha256;
      const entries: BookKeyAssignment["entries"] = [{ relativePath, sourceSha256: sha, bookKey: "fresh", mode: "new_key" }];
      const resolved = await resolveBuildBookKeyAssignment({
        workspaceRoot,
        runId: prepared.run.runId,
        assignment: { entries, assignmentHash: computeBookKeyAssignmentHash(entries) },
        getCurrentParserFingerprint: neverCalledParserFingerprintForBuild,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      // No prior owner of this Skill name anywhere in the workspace -> straight to confirmation,
      // never a conflict choice.
      expect(resolved.outcome).toBe("awaiting_generation_review");
    },
    30_000,
  );

  it(
    "the same Skill name in a workspace with an existing owner goes into the conflict branch instead",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      // A real, already-published Collection establishes a genuine Skill owner — never faked by
      // deleting curation/Skill from some other workspace.
      await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId: "019d1a00-0000-7000-8000-0000000000a0",
        skillName: "gate4-existing-owner",
        bookLabels: ["owner-book"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });

      const relativePath = `${SOURCE_BOOKS_DIR}/second.epub`;
      await buildRealEpub(join(workspaceRoot, relativePath), "second");
      const prepared = await prepareBuild({
        workspaceRoot,
        inputExpressions: [relativePath],
        // Same proposed Skill name as the already-published Collection above -> a real collision.
        proposedSkillName: "gate4-existing-owner",
      });
      if (prepared.run.status !== "awaiting_book_keys") throw new Error("unreachable");
      const sha = prepared.run.pendingBookKeys[0]!.sourceSha256;
      const entries: BookKeyAssignment["entries"] = [{ relativePath, sourceSha256: sha, bookKey: "second", mode: "new_key" }];
      const resolved = await resolveBuildBookKeyAssignment({
        workspaceRoot,
        runId: prepared.run.runId,
        assignment: { entries, assignmentHash: computeBookKeyAssignmentHash(entries) },
        getCurrentParserFingerprint: neverCalledParserFingerprintForBuild,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(resolved.outcome).toBe("awaiting_skill_conflict_choice");
    },
    30_000,
  );
});

describe("active-identity toolchain matrix", () => {
  it(
    "reuse_active never touches the Parser at all; reuse_identity_rebuild re-analyzes but keeps the same bookKey",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      // Collection A: the real, original analyze of "shared" — this is the one and only time this
      // test lets the Parser see real bytes for reuse_active to later prove it never needs again.
      const collectionA = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId: "019d1a00-0000-7000-8000-0000000000b0",
        skillName: "gate4-toolchain-a",
        bookLabels: ["shared"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      const sharedManifestRawBefore = await readFile(join(workspaceRoot, "compiled/books/shared/manifest.json"), "utf8");
      const sharedManifestBefore = JSON.parse(sharedManifestRawBefore) as {
        readonly sourceSha256: string;
        readonly parserFingerprint: string;
      };

      // --- reuse_active: Collection B's own input copy is deleted immediately after prepareBuild's
      // scan captured its (already-known-to-match) sha256 -> if resolveBookKeyAssignment's
      // reuse_active path ever tried to re-read a source file, this would throw ENOENT.
      const reuseActivePath = `${SOURCE_BOOKS_DIR}/shared-copy-b.epub`;
      await buildRealEpub(join(workspaceRoot, reuseActivePath), "shared");
      expect(await sha256OfFile(join(workspaceRoot, reuseActivePath))).toBe(sharedManifestBefore.sourceSha256);
      const preparedB = await prepareBuild({
        workspaceRoot,
        inputExpressions: [reuseActivePath],
        proposedSkillName: "gate4-toolchain-b",
      });
      if (preparedB.run.status !== "awaiting_book_keys") throw new Error("unreachable");
      await rm(join(workspaceRoot, reuseActivePath));

      const reuseActiveEntries: BookKeyAssignment["entries"] = [
        {
          relativePath: reuseActivePath,
          sourceSha256: sharedManifestBefore.sourceSha256,
          bookKey: "shared",
          mode: "reuse_active",
        },
      ];
      const resolvedB = await resolveBuildBookKeyAssignment({
        workspaceRoot,
        runId: preparedB.run.runId,
        assignment: { entries: reuseActiveEntries, assignmentHash: computeBookKeyAssignmentHash(reuseActiveEntries) },
        // A fully compatible toolchain: the current fingerprint the coordinator checks against is
        // exactly what "shared" was already analyzed with.
        getCurrentParserFingerprint: async () => sharedManifestBefore.parserFingerprint,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(resolvedB.outcome).toBe("awaiting_generation_review");
      // reuse_active copies straight from authority; the source file being long gone didn't matter.
      const sharedViaReuseActive = JSON.parse(
        await readFile(
          join(workspaceRoot, `.work/collections/${preparedB.run.runId}/compiled/books/shared/manifest.json`),
          "utf8",
        ),
      ) as { readonly sourceSha256: string };
      expect(sharedViaReuseActive.sourceSha256).toBe(sharedManifestBefore.sourceSha256);

      // --- reuse_identity_rebuild: a real, second analyze of the same content, bookKey preserved.
      const rebuildPath = `${SOURCE_BOOKS_DIR}/shared-copy-c.epub`;
      await buildRealEpub(join(workspaceRoot, rebuildPath), "shared");
      const preparedC = await prepareBuild({
        workspaceRoot,
        inputExpressions: [rebuildPath],
        proposedSkillName: "gate4-toolchain-c",
      });
      if (preparedC.run.status !== "awaiting_book_keys") throw new Error("unreachable");
      const rebuildEntries: BookKeyAssignment["entries"] = [
        {
          relativePath: rebuildPath,
          sourceSha256: sharedManifestBefore.sourceSha256,
          bookKey: "shared",
          mode: "reuse_identity_rebuild",
        },
      ];
      const resolvedC = await resolveBuildBookKeyAssignment({
        workspaceRoot,
        runId: preparedC.run.runId,
        assignment: { entries: rebuildEntries, assignmentHash: computeBookKeyAssignmentHash(rebuildEntries) },
        getCurrentParserFingerprint: neverCalledParserFingerprintForBuild,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(resolvedC.outcome).toBe("awaiting_generation_review");
      // A real analyze ran again (parse-report.json only exists when runAnalyzeForBook actually
      // spawned the subprocess) and the bookKey is exactly what was requested — never renamed.
      const parseReportPath = join(
        workspaceRoot,
        `.work/collections/${preparedC.run.runId}/compiled/books/shared/parse-report.json`,
      );
      const parseReport = JSON.parse(await readFile(parseReportPath, "utf8")) as { readonly bookKey: string };
      expect(parseReport.bookKey).toBe("shared");
      const sharedViaRebuild = JSON.parse(
        await readFile(
          join(workspaceRoot, `.work/collections/${preparedC.run.runId}/compiled/books/shared/manifest.json`),
          "utf8",
        ),
      ) as { readonly bookKey: string; readonly sourceSha256: string };
      expect(sharedViaRebuild.bookKey).toBe("shared");
      expect(sharedViaRebuild.sourceSha256).toBe(sharedManifestBefore.sourceSha256);

      // Never touched: Collection A's own authoritative "shared" is untouched by either B or C —
      // neither ever reached a real publish (both stopped at awaiting_generation_review), and
      // finalizeReadyRun is the only thing that ever promotes candidate content into authority.
      const sharedManifestRawAfter = await readFile(join(workspaceRoot, "compiled/books/shared/manifest.json"), "utf8");
      expect(sharedManifestRawAfter).toBe(sharedManifestRawBefore);
      expect(collectionA.books.map((book) => book.bookKey)).toEqual(["shared"]);
    },
    30_000,
  );
});

describe("shared-reference vs last-reference book removal", () => {
  it(
    "removing a shared book from one Collection preserves it for the other Collection still referencing it",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const collectionA = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId: "019d1a00-0000-7000-8000-0000000000c0",
        skillName: "gate4-shared-a",
        bookLabels: ["shared", "only-in-a"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      const sharedManifestOriginal = await readFile(join(workspaceRoot, "compiled/books/shared/manifest.json"), "utf8");
      const sharedSha = (JSON.parse(sharedManifestOriginal) as { readonly sourceSha256: string }).sourceSha256;

      const collectionB = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId: "019d1a00-0000-7000-8000-0000000000c1",
        skillName: "gate4-shared-b",
        bookLabels: ["only-in-b"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });

      // Collection B adopts the same "shared" bookKey via reuse_active -> both Collections now
      // genuinely reference the one Book Package.
      const sharedCopyForB = `${SOURCE_BOOKS_DIR}/shared-for-b.epub`;
      await buildRealEpub(join(workspaceRoot, sharedCopyForB), "shared");
      const preparedB = await prepareUpdate({
        workspaceRoot,
        target: collectionB.routeKey,
        inputExpressions: [`${SOURCE_BOOKS_DIR}/only-in-b.epub`, sharedCopyForB],
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(preparedB.outcome).toBe("awaiting_book_keys");
      if (preparedB.run.status !== "awaiting_book_keys") throw new Error("unreachable");
      const addSharedEntries: BookKeyAssignment["entries"] = [
        { relativePath: sharedCopyForB, sourceSha256: sharedSha, bookKey: "shared", mode: "reuse_active" },
      ];
      const assignedB = await resolveUpdateBookKeyAssignment({
        workspaceRoot,
        runId: preparedB.run.runId,
        assignment: { entries: addSharedEntries, assignmentHash: computeBookKeyAssignmentHash(addSharedEntries) },
        getCurrentParserFingerprint: realUpdateParserFingerprint,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(assignedB.outcome).toBe("awaiting_skill_conflict_choice");
      await driveUpdateRunToPublish({
        workspaceRoot,
        runId: preparedB.run.runId,
        collectionName: "占位 Collection（2 本书）",
        skillName: "gate4-shared-b",
        skillOutputPath: ".agents/skills/gate4-shared-b",
        allBookKeys: ["only-in-b", "shared"],
        rewrittenBookKeys: ["shared"],
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
        onAwaitingCuration: (curationRoot) =>
          declareAddedBookInCandidateCuration(
            workspaceRoot,
            curationRoot,
            join(workspaceRoot, `.work/collections/${preparedB.run.runId}/compiled`),
            collectionB.routeKey,
            { bookKey: "shared", title: "占位书籍 shared", relativePath: sharedCopyForB },
            () => realAnchorResolverFingerprint(),
          ),
      });
      const dataAfterBAdopts = await readFile(
        join(workspaceRoot, "dist/data/collections", collectionB.routeKey, "collection.json"),
        "utf8",
      );
      expect(dataAfterBAdopts).toContain("shared");

      // Now remove "shared" from Collection A -> B still references it, so it must survive intact.
      // Explicit inputExpressions scoped to what actually belongs to A: the shared SOURCE_BOOKS_DIR
      // directory now also holds Collection B's own only-in-b.epub and shared-for-b.epub, which are
      // no part of A's own sourceInputs and must not be swept in as spurious "added" entries.
      const alphaShared = collectionA.books.find((book) => book.bookKey === "shared")!;
      await rm(join(workspaceRoot, alphaShared.relativePath));
      const preparedRemoveFromA = await prepareUpdate({
        workspaceRoot,
        target: collectionA.routeKey,
        inputExpressions: [`${SOURCE_BOOKS_DIR}/only-in-a.epub`],
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(preparedRemoveFromA.outcome).toBe("awaiting_removal_confirmation");
      if (preparedRemoveFromA.run.status !== "awaiting_removal_confirmation") throw new Error("unreachable");
      const removeEntries: RemovalDecisionSet["entries"] = [
        { relativePath: alphaShared.relativePath, bookKey: "shared", decision: "remove" },
      ];
      const afterRemovalFromA = await resolveRemovalConfirmation({
        workspaceRoot,
        runId: preparedRemoveFromA.run.runId,
        removalDecision: { entries: removeEntries, decisionHash: computeRemovalDecisionHash(removeEntries) },
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(afterRemovalFromA.outcome).toBe("awaiting_skill_conflict_choice");
      await driveUpdateRunToPublish({
        workspaceRoot,
        runId: preparedRemoveFromA.run.runId,
        collectionName: "占位 Collection（1 本书）",
        skillName: "gate4-shared-a",
        skillOutputPath: ".agents/skills/gate4-shared-a",
        allBookKeys: ["only-in-a"],
        rewrittenBookKeys: [],
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
        onAwaitingCuration: (curationRoot) =>
          removeBookFromCandidateCuration(curationRoot, collectionA.routeKey, "shared"),
      });

      // "shared" is fully intact -> Book Package, curation, and (since B still references it) its
      // presence in B's own published dist/ data.
      const sharedManifestAfterAllOf = await readFile(join(workspaceRoot, "compiled/books/shared/manifest.json"), "utf8");
      expect(sharedManifestAfterAllOf).toBe(sharedManifestOriginal);
      const sharedLockAfter = await stat(join(workspaceRoot, "curation/books/shared/anchors.lock.json"));
      expect(sharedLockAfter.isFile()).toBe(true);
      const bDataAfterARemoval = await readFile(
        join(workspaceRoot, "dist/data/collections", collectionB.routeKey, "collection.json"),
        "utf8",
      );
      expect(bDataAfterARemoval).toContain("shared");
      const aCollectionYamlAfterRemoval = parseYaml(
        await readFile(join(workspaceRoot, "curation/collections", collectionA.routeKey, "collection.yaml"), "utf8"),
      ) as { readonly bookKeys: readonly string[] };
      expect(aCollectionYamlAfterRemoval.bookKeys).toEqual(["only-in-a"]);
    },
    60_000,
  );
});

describe("Skill conflict choice matrix (Update/Fold-in, Overwrite, Rename) and ownership", () => {
  it(
    "same-owner Overwrite succeeds (update's universal self-conflict, choosing overwrite instead of update_fold_in)",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId: "019d1a00-0000-7000-8000-0000000000d0",
        skillName: "gate4-overwrite-same",
        bookLabels: ["alpha"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      await buildRealEpub(join(workspaceRoot, bootstrap.books[0]!.relativePath), "alpha", "alpha-overwrite-same");
      const prepared = await prepareUpdate({
        workspaceRoot,
        target: bootstrap.routeKey,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");
      const resolved = await resolveUpdateSkillConflictChoice({
        workspaceRoot,
        runId: prepared.run.runId,
        choice: { kind: "overwrite", renamedSkillName: null },
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(resolved.outcome).toBe("awaiting_generation_review");
    },
    30_000,
  );

  it(
    "unowned-legacy Overwrite succeeds (a real directory sits at the Skill path but no Collection claims it)",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      // A pre-existing directory at the exact resolved Skill destination, with no collection.yaml
      // anywhere declaring it -> assessSkillConflict (skill-conflict.ts) classifies this as
      // unowned_legacy, not cross_owner: it checks the owner index first (empty, no Collections
      // exist yet in this fresh workspace), then falls back to a plain path-exists check.
      await mkdir(join(workspaceRoot, ".agents/skills/gate4-legacy/"), { recursive: true });
      await writeFile(join(workspaceRoot, ".agents/skills/gate4-legacy/SKILL.md"), "# legacy\n", "utf8");

      const relativePath = `${SOURCE_BOOKS_DIR}/legacy-book.epub`;
      await buildRealEpub(join(workspaceRoot, relativePath), "legacy-book");
      const prepared = await prepareBuild({
        workspaceRoot,
        inputExpressions: [relativePath],
        proposedSkillName: "gate4-legacy",
      });
      if (prepared.run.status !== "awaiting_book_keys") throw new Error("unreachable");
      const sha = prepared.run.pendingBookKeys[0]!.sourceSha256;
      const entries: BookKeyAssignment["entries"] = [
        { relativePath, sourceSha256: sha, bookKey: "legacy-book", mode: "new_key" },
      ];
      const assigned = await resolveBuildBookKeyAssignment({
        workspaceRoot,
        runId: prepared.run.runId,
        assignment: { entries, assignmentHash: computeBookKeyAssignmentHash(entries) },
        getCurrentParserFingerprint: neverCalledParserFingerprintForBuild,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(assigned.outcome).toBe("awaiting_skill_conflict_choice");
      if (assigned.run.status !== "awaiting_skill_conflict_choice") throw new Error("unreachable");
      expect(assigned.run.skillConflictRequest.conflictKind).toBe("unowned_legacy");

      const resolved = await resolveBuildSkillConflictChoice({
        workspaceRoot,
        runId: prepared.run.runId,
        choice: { kind: "overwrite", renamedSkillName: null },
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(resolved.outcome).toBe("awaiting_generation_review");
    },
    30_000,
  );

  it(
    "cross-Collection Overwrite is rejected outright; Rename is accepted instead",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId: "019d1a00-0000-7000-8000-0000000000d1",
        skillName: "gate4-cross-owner",
        bookLabels: ["owner-book"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });

      const relativePath = `${SOURCE_BOOKS_DIR}/challenger.epub`;
      await buildRealEpub(join(workspaceRoot, relativePath), "challenger");
      const prepared = await prepareBuild({
        workspaceRoot,
        inputExpressions: [relativePath],
        // Same proposed Skill name as the already-published Collection above -> cross_owner.
        proposedSkillName: "gate4-cross-owner",
      });
      if (prepared.run.status !== "awaiting_book_keys") throw new Error("unreachable");
      const sha = prepared.run.pendingBookKeys[0]!.sourceSha256;
      const entries: BookKeyAssignment["entries"] = [
        { relativePath, sourceSha256: sha, bookKey: "challenger", mode: "new_key" },
      ];
      const assigned = await resolveBuildBookKeyAssignment({
        workspaceRoot,
        runId: prepared.run.runId,
        assignment: { entries, assignmentHash: computeBookKeyAssignmentHash(entries) },
        getCurrentParserFingerprint: neverCalledParserFingerprintForBuild,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      if (assigned.run.status !== "awaiting_skill_conflict_choice") throw new Error("unreachable");
      expect(assigned.run.skillConflictRequest.conflictKind).toBe("cross_owner");

      // "cross_owner" never allows "overwrite" at all (skill-conflict.ts's allowedSkillConflictChoices)
      // — a different Collection's own Skill can never be silently overwritten from the outside.
      await expect(
        resolveBuildSkillConflictChoice({
          workspaceRoot,
          runId: prepared.run.runId,
          choice: { kind: "overwrite", renamedSkillName: null },
          getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
        }),
      ).rejects.toThrow(/cross_owner/);

      const renamed = await resolveBuildSkillConflictChoice({
        workspaceRoot,
        runId: prepared.run.runId,
        choice: { kind: "rename", renamedSkillName: "gate4-cross-owner-renamed" },
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(renamed.outcome).toBe("awaiting_generation_review");
    },
    30_000,
  );
});

describe("Rename an existing, already-published Collection", () => {
  it(
    "pure-renames a multi-book Collection by replaying and resealing its durable closure without a run receipt",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const collectionId = "019d1a00-0000-7000-8000-000000002000";
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId,
        skillName: "gate4-rename-existing",
        bookLabels: ["alpha", "beta"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      const oldRouteKey = bootstrap.routeKey;
      const oldSkillDir = join(workspaceRoot, ".agents/skills/gate4-rename-existing");

      // First run a genuine semantic update. Its current-run closure receipt replays the route's
      // own published relation as a scoped prior, creating the self-prior shape a later pure rename
      // must migrate rather than leaving bound to the tombstoned route.
      const alpha = bootstrap.books.find((book) => book.bookKey === "alpha")!;
      await buildRealEpub(join(workspaceRoot, alpha.relativePath), "alpha", "self-prior-update");
      const semanticUpdate = await prepareUpdate({
        workspaceRoot,
        target: oldRouteKey,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      await driveUpdateRunToPublish({
        workspaceRoot,
        runId: semanticUpdate.run.runId,
        collectionName: "占位 Collection（2 本书）",
        skillName: "gate4-rename-existing",
        skillOutputPath: ".agents/skills/gate4-rename-existing",
        allBookKeys: ["alpha", "beta"],
        rewrittenBookKeys: ["alpha"],
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
        onAwaitingCuration: async (curationRoot) => {
          const path = join(curationRoot, "collections", oldRouteKey, "connections.yaml");
          const parsed = connectionsSchema.parse(parseYaml(await readFile(path, "utf8")));
          await writeFile(path, stringifyYaml(connectionsSchema.parse({
            connections: parsed.connections.map((connection) => ({
              ...connection,
              explanation: `${connection.explanation} self-prior update`,
            })),
          })), "utf8");
        },
      });
      const alphaManifestBefore = await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8");
      const alphaLockBefore = await readFile(join(workspaceRoot, "curation/books/alpha/anchors.lock.json"), "utf8");
      const oldClosure = connectionClosureLockSchema.parse(JSON.parse(await readFile(
        join(workspaceRoot, "curation/collections", oldRouteKey, "connection-closure.lock.json"),
        "utf8",
      )));
      expect(oldClosure.priorConnections.some((prior) => prior.ref.routeKey === oldRouteKey)).toBe(true);
      expect(oldClosure.dispositions.some((disposition) => disposition.priorRef?.routeKey === oldRouteKey)).toBe(true);

      // Nothing about the source itself changes — a Rename is exercised in complete isolation from
      // any added/modified/removed/renamed source, proving the mechanism works on its own (and,
      // incidentally, this is also this suite's only fully "unchanged" change-set scenario: prepare
      // still universally self-conflicts on update's own Skill even when literally nothing else
      // changed — see change-set classification matrix's "keep_previous" test for the same fact
      // observed mid-run instead of from a clean prepare).
      const prepared = await prepareUpdate({
        workspaceRoot,
        target: oldRouteKey,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");

      const { newRouteKey, result } = await driveUpdateRenameToPublish({
        workspaceRoot,
        runId: prepared.run.runId,
        oldRouteKey,
        collectionId,
        collectionName: "占位 Collection（1 本书，已改名）",
        newSkillName: "gate4-rename-existing-v2",
        newSkillOutputPath: ".agents/skills/gate4-rename-existing-v2",
        allBookKeys: ["alpha", "beta"],
        rewrittenBookKeys: [],
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
      });
      expect(result.outcome).toBe("published");
      expect(newRouteKey).toBe(deriveRenameRouteKey("gate4-rename-existing-v2", collectionId));
      expect(newRouteKey).not.toBe(oldRouteKey);

      // The UUID survives the Rename — only the human-facing slug/route/Skill name changed.
      const newCollectionYaml = parseYaml(
        await readFile(join(workspaceRoot, "curation/collections", newRouteKey, "collection.yaml"), "utf8"),
      ) as { readonly id: string; readonly skill_name: string; readonly slug: string };
      expect(newCollectionYaml.id).toBe(collectionId);
      expect(newCollectionYaml.skill_name).toBe("gate4-rename-existing-v2");
      expect(newCollectionYaml.slug).toBe("gate4-rename-existing-v2");
      const renamedClosure = connectionClosureLockSchema.parse(JSON.parse(await readFile(
        join(workspaceRoot, "curation/collections", newRouteKey, "connection-closure.lock.json"),
        "utf8",
      )));
      expect(renamedClosure.routeKey).toBe(newRouteKey);
      expect(renamedClosure.sourceRunId).toBe(oldClosure.sourceRunId);
      expect(renamedClosure.priorConnections.some((prior) => prior.ref.routeKey === oldRouteKey)).toBe(false);
      expect(renamedClosure.priorConnections.some((prior) => prior.ref.routeKey === newRouteKey)).toBe(true);
      expect(renamedClosure.dispositions.some((disposition) => disposition.priorRef?.routeKey === oldRouteKey)).toBe(false);
      expect(renamedClosure.dispositions.some((disposition) => disposition.priorRef?.routeKey === newRouteKey)).toBe(true);
      await replayConnectionClosureLock({ root: workspaceRoot, routeKey: newRouteKey, lock: renamedClosure });
      await runPublish(
        { routeKeys: [newRouteKey], allowFixture: false, dryRun: false },
        realPublishDeps(workspaceRoot),
      );

      // The old route's authoritative curation and Skill directory are gone — tombstoned in the
      // very same transaction that promoted the new ones, never a separate `rm`.
      await expect(stat(join(workspaceRoot, "curation/collections", oldRouteKey))).rejects.toThrow();
      await expect(stat(oldSkillDir)).rejects.toThrow();

      // The new Skill directory and dist route are genuinely present and published.
      const newSkillManifest = await stat(
        join(workspaceRoot, ".agents/skills/gate4-rename-existing-v2/SKILL.md"),
      );
      expect(newSkillManifest.isFile()).toBe(true);
      const newDistCollection = await stat(
        join(workspaceRoot, "dist/data/collections", newRouteKey, "collection.json"),
      );
      expect(newDistCollection.isFile()).toBe(true);
      await expect(stat(join(workspaceRoot, "dist/data/collections", oldRouteKey))).rejects.toThrow();

      // Book Package/curation for the one untouched book are byte-for-byte unaffected by the Rename.
      const alphaManifestAfter = await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8");
      const alphaLockAfter = await readFile(join(workspaceRoot, "curation/books/alpha/anchors.lock.json"), "utf8");
      expect(alphaManifestAfter).toBe(alphaManifestBefore);
      expect(alphaLockAfter).toBe(alphaLockBefore);
    },
    30_000,
  );
});

describe("fault injection: Web build, artifact scan, candidate seal, target promote, cleanup", () => {
  it(
    "a crash mid candidate assembly (Web build) or mid artifact scan leaves authority and dist byte-for-byte untouched; the next resume republishes cleanly",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const collectionId = "019d1a00-0000-7000-8000-000000003000";
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId,
        skillName: "gate4-fault-webbuild",
        bookLabels: ["alpha", "beta", "gamma"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      const shaBefore = await sha256OfFile(join(workspaceRoot, bootstrap.books[0]!.relativePath));
      await buildRealEpub(join(workspaceRoot, bootstrap.books[0]!.relativePath), "alpha", "alpha-fault-webbuild");
      const newSha = await sha256OfFile(join(workspaceRoot, bootstrap.books[0]!.relativePath));
      expect(newSha).not.toBe(shaBefore);

      const alphaManifestBefore = await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8");
      const betaManifestBefore = await readFile(join(workspaceRoot, "compiled/books/beta/manifest.json"), "utf8");
      const gammaManifestBefore = await readFile(join(workspaceRoot, "compiled/books/gamma/manifest.json"), "utf8");
      const buildReportBefore = await readFile(join(workspaceRoot, "build-report.json"), "utf8");

      const prepared = await prepareUpdate({
        workspaceRoot,
        target: bootstrap.routeKey,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");

      const readyRun = await resolveUpdateRunToReadyToPublish({
        workspaceRoot,
        runId: prepared.run.runId,
        collectionName: "占位 Collection（3 本书，Web build 故障注入）",
        skillName: "gate4-fault-webbuild",
        skillOutputPath: ".agents/skills/gate4-fault-webbuild",
        deps: realPublishDeps(workspaceRoot),
      });

      const finalizeOnce = (onStep: (label: string) => void) =>
        finalizeReadyRun({
          workspaceRoot,
          run: readyRun,
          allBookKeys: ["alpha", "beta", "gamma"],
          rewrittenBookKeys: ["alpha"],
          sourceInputs: [SOURCE_BOOKS_DIR],
          deps: realPublishDeps(workspaceRoot),
          onStep,
        });

      // First fault: the fixture's own stand-in for "the process died right after candidate
      // content was assembled, before the Web build's own asset inventory was even scanned" — the
      // transaction has barely begun (still `beginPublicationTransaction`'s own private candidate
      // dir, never sealed, never promoted) so authority must be provably untouched.
      await expect(finalizeOnce((label) => {
        if (label === "candidate-content-assembled") throw new Error("injected: crash mid Web build");
      })).rejects.toThrow("injected: crash mid Web build");
      expect((await readReadyToPublishRun(workspaceRoot, prepared.run.runId)).status).toBe("ready_to_publish");
      expect(await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8")).toBe(alphaManifestBefore);
      expect(await readFile(join(workspaceRoot, "compiled/books/beta/manifest.json"), "utf8")).toBe(betaManifestBefore);
      expect(await readFile(join(workspaceRoot, "compiled/books/gamma/manifest.json"), "utf8")).toBe(gammaManifestBefore);
      expect(await readFile(join(workspaceRoot, "build-report.json"), "utf8")).toBe(buildReportBefore);

      // Second fault: crash right after the Web build's asset inventory was scanned — still
      // strictly before any transaction machinery (backup/promote/commit) has run at all.
      await expect(finalizeOnce((label) => {
        if (label === "web-assets-scanned") throw new Error("injected: crash mid artifact scan");
      })).rejects.toThrow("injected: crash mid artifact scan");
      expect(await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8")).toBe(alphaManifestBefore);
      expect(await readFile(join(workspaceRoot, "build-report.json"), "utf8")).toBe(buildReportBefore);

      // Resume: the very next attempt against the same run (recoverPublication first discards
      // both never-activated candidates from the two faults above) republishes cleanly.
      const finalResult = await finalizeOnce(() => {});
      expect(finalResult.outcome).toBe("published");
      const alphaManifestAfter = JSON.parse(
        await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8"),
      ) as { readonly sourceSha256: string };
      expect(alphaManifestAfter.sourceSha256).toBe(newSha);
      expect(await readFile(join(workspaceRoot, "compiled/books/beta/manifest.json"), "utf8")).toBe(betaManifestBefore);
      expect(await readFile(join(workspaceRoot, "compiled/books/gamma/manifest.json"), "utf8")).toBe(gammaManifestBefore);
    },
    60_000,
  );

  it(
    "a crash right after candidate seal leaves authority byte-for-byte untouched; the next resume republishes the exact same candidate",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const collectionId = "019d1a00-0000-7000-8000-000000003001";
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId,
        skillName: "gate4-fault-seal",
        bookLabels: ["alpha", "beta"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      await buildRealEpub(join(workspaceRoot, bootstrap.books[0]!.relativePath), "alpha", "alpha-fault-seal");
      const newSha = await sha256OfFile(join(workspaceRoot, bootstrap.books[0]!.relativePath));

      const alphaManifestBefore = await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8");
      const distBefore = await readFile(
        join(workspaceRoot, "dist/data/collections", bootstrap.routeKey, "collection.json"),
        "utf8",
      );

      const prepared = await prepareUpdate({
        workspaceRoot,
        target: bootstrap.routeKey,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");
      const readyRun = await resolveUpdateRunToReadyToPublish({
        workspaceRoot,
        runId: prepared.run.runId,
        collectionName: "占位 Collection（2 本书，seal 故障注入）",
        skillName: "gate4-fault-seal",
        skillOutputPath: ".agents/skills/gate4-fault-seal",
        deps: realPublishDeps(workspaceRoot),
      });

      // "sealed" fires after the precommit intent is already durably persisted to the run-store,
      // but strictly before any backup/promote of a single real transaction target has happened —
      // authority must still be exactly the previous, already-published version.
      await expect(
        finalizeReadyRun({
          workspaceRoot,
          run: readyRun,
          allBookKeys: ["alpha", "beta"],
          rewrittenBookKeys: ["alpha"],
          sourceInputs: [SOURCE_BOOKS_DIR],
          deps: realPublishDeps(workspaceRoot),
          onStep: (label) => {
            if (label === "sealed") throw new Error("injected: crash right after candidate seal");
          },
        }),
      ).rejects.toThrow("injected: crash right after candidate seal");

      const midRun = await readReadyToPublishRun(workspaceRoot, prepared.run.runId);
      expect(midRun.precommitIntent).not.toBeNull();
      expect(await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8")).toBe(alphaManifestBefore);
      expect(
        await readFile(join(workspaceRoot, "dist/data/collections", bootstrap.routeKey, "collection.json"), "utf8"),
      ).toBe(distBefore);

      const finalResult = await finalizeReadyRun({
        workspaceRoot,
        run: midRun,
        allBookKeys: ["alpha", "beta"],
        rewrittenBookKeys: ["alpha"],
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
      });
      expect(finalResult.outcome === "published" || finalResult.outcome === "already_committed").toBe(true);
      const alphaManifestAfter = JSON.parse(
        await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8"),
      ) as { readonly sourceSha256: string };
      expect(alphaManifestAfter.sourceSha256).toBe(newSha);
    },
    60_000,
  );

  it(
    "a crash mid target-promote (some targets already promoted, none committed) rolls every target back to its previous version on recovery; the next resume republishes all of them together",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const collectionId = "019d1a00-0000-7000-8000-000000003002";
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId,
        skillName: "gate4-fault-promote",
        bookLabels: ["alpha", "beta"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      await buildRealEpub(join(workspaceRoot, bootstrap.books[0]!.relativePath), "alpha", "alpha-fault-promote");
      const newSha = await sha256OfFile(join(workspaceRoot, bootstrap.books[0]!.relativePath));

      const alphaManifestBefore = await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8");
      const alphaLockBefore = await readFile(join(workspaceRoot, "curation/books/alpha/anchors.lock.json"), "utf8");
      const distBefore = await readFile(
        join(workspaceRoot, "dist/data/collections", bootstrap.routeKey, "collection.json"),
        "utf8",
      );

      const prepared = await prepareUpdate({
        workspaceRoot,
        target: bootstrap.routeKey,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");
      const readyRun = await resolveUpdateRunToReadyToPublish({
        workspaceRoot,
        runId: prepared.run.runId,
        collectionName: "占位 Collection（2 本书，target promote 故障注入）",
        skillName: "gate4-fault-promote",
        skillOutputPath: ".agents/skills/gate4-fault-promote",
        deps: realPublishDeps(workspaceRoot),
      });

      // `computeWorkflowTransactionTargets` always orders `dist`/`local-sources` first, then each
      // rewritten bookKey's `compiled-book`/`book-curation`, then each Collection's own
      // `collection-curation`/`source-manifest`/`skill` — by the time `collection-curation` starts
      // promoting, `dist`, `local-sources`, `compiled-book:alpha`, and `book-curation:alpha` have
      // already advanced to `promoted` in this attempt, none of it committed yet.
      await expect(
        finalizeReadyRun({
          workspaceRoot,
          run: readyRun,
          allBookKeys: ["alpha", "beta"],
          rewrittenBookKeys: ["alpha"],
          sourceInputs: [SOURCE_BOOKS_DIR],
          deps: realPublishDeps(workspaceRoot),
          onStep: (label) => {
            if (label === `target:collection-curation:${bootstrap.routeKey}:promote_rename`) {
              throw new Error("injected: crash mid target promote");
            }
          },
        }),
      ).rejects.toThrow("injected: crash mid target promote");

      // `commitPublicationTransactionSafely` self-heals inline before ever rethrowing: since
      // `ACTIVE.json` is already durable but `COMMITTED` never became durable, its own catch block
      // already called `recoverPublication` (rolling every promoted target back) *before* the
      // rejection above ever resolved — never a separately-observable "still broken" moment.
      // `compiled/books/alpha`, `curation/books/alpha`, and `dist` are all back to their exact
      // previous bytes, even though `compiled-book:alpha`/`book-curation:alpha`/`dist` had all
      // individually reached `promoted` in this very attempt.
      expect(await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8")).toBe(alphaManifestBefore);
      expect(await readFile(join(workspaceRoot, "curation/books/alpha/anchors.lock.json"), "utf8")).toBe(alphaLockBefore);
      expect(
        await readFile(join(workspaceRoot, "dist/data/collections", bootstrap.routeKey, "collection.json"), "utf8"),
      ).toBe(distBefore);
      expect((await readReadyToPublishRun(workspaceRoot, prepared.run.runId)).status).toBe("ready_to_publish");

      const finalResult = await finalizeReadyRun({
        workspaceRoot,
        run: await readReadyToPublishRun(workspaceRoot, prepared.run.runId),
        allBookKeys: ["alpha", "beta"],
        rewrittenBookKeys: ["alpha"],
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
      });
      expect(finalResult.outcome).toBe("published");
      const alphaManifestAfter = JSON.parse(
        await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8"),
      ) as { readonly sourceSha256: string };
      expect(alphaManifestAfter.sourceSha256).toBe(newSha);
    },
    60_000,
  );

  it(
    "a fault mid cleanup, strictly after commit already succeeded, self-heals inline within the same call — the new version is already live and no separate resume is ever needed",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const collectionId = "019d1a00-0000-7000-8000-000000003003";
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId,
        skillName: "gate4-fault-cleanup",
        bookLabels: ["alpha", "beta"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      await buildRealEpub(join(workspaceRoot, bootstrap.books[0]!.relativePath), "alpha", "alpha-fault-cleanup");
      const newSha = await sha256OfFile(join(workspaceRoot, bootstrap.books[0]!.relativePath));

      const prepared = await prepareUpdate({
        workspaceRoot,
        target: bootstrap.routeKey,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");
      const readyRun = await resolveUpdateRunToReadyToPublish({
        workspaceRoot,
        runId: prepared.run.runId,
        collectionName: "占位 Collection（2 本书，cleanup 故障注入）",
        skillName: "gate4-fault-cleanup",
        skillOutputPath: ".agents/skills/gate4-fault-cleanup",
        deps: realPublishDeps(workspaceRoot),
      });

      // "cleanup_intent" fires strictly after the active pointer and COMMITTED marker are already
      // durable (see transaction.ts's commit sequence) — `commitPublicationTransactionSafely`'s own
      // catch block sees `committedWasDurable`, re-runs `recoverPublication` right there to finish
      // the very cleanup this fault interrupted, and then swallows the fault entirely instead of
      // rethrowing it: a fault this late is provably harmless (the new content was already durably
      // promoted), so it never needs a second, separate resume call the way an earlier-stage fault
      // (candidate seal, target promote) does above.
      const result = await finalizeReadyRun({
        workspaceRoot,
        run: readyRun,
        allBookKeys: ["alpha", "beta"],
        rewrittenBookKeys: ["alpha"],
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
        onStep: (label) => {
          if (label === "cleanup_intent") throw new Error("injected: fault mid cleanup");
        },
      });
      expect(result.outcome).toBe("published");

      const alphaManifestAfter = JSON.parse(
        await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8"),
      ) as { readonly sourceSha256: string };
      expect(alphaManifestAfter.sourceSha256).toBe(newSha);
      // Cleanup genuinely finished despite the fault: no leftover active transaction.
      await expect(stat(join(workspaceRoot, ".work/releases/ACTIVE.json"))).rejects.toThrow();
    },
    60_000,
  );
});

describe("anchor migration isolation matrix", () => {
  it(
    "breaking a confirmed anchor classifies the migration as isolated (changed/ambiguous/missing), never silently as unchanged",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId: "019d1a00-0000-7000-8000-0000000000e0",
        skillName: "gate4-isolate-status",
        bookLabels: ["alpha"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      const alpha = bootstrap.books[0]!;
      const lockBefore = JSON.parse(await readFile(join(workspaceRoot, "curation/books/alpha/anchors.lock.json"), "utf8")) as {
        readonly "some-source": { readonly migration: { readonly status: string } };
      };
      expect(lockBefore["some-source"].migration.status).toBe("unchanged");

      // A genuinely different variant that also rewrites the one confirmed anchor
      // (bookMapYaml's rangeHint: "p001-p001") -> the resolver can find no unchanged/exact match.
      await buildRealEpub(join(workspaceRoot, alpha.relativePath), "alpha", "alpha-totally-different", {
        breakConfirmedAnchor: true,
      });

      const prepared = await prepareUpdate({
        workspaceRoot,
        target: bootstrap.routeKey,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");

      // processConditionalAnalyze (update-coordinator.ts) already migrated a fresh candidate lock
      // for "alpha" (a modified bookKey) during prepareUpdate itself, before this stage was even
      // reached — real anchor migration classified it as isolated, never silently as unchanged.
      const candidateLock = JSON.parse(
        await readFile(
          join(workspaceRoot, `.work/collections/${prepared.run.runId}/curation/books/alpha/anchors.lock.json`),
          "utf8",
        ),
      ) as { readonly "some-source": { readonly migration: { readonly status: string } } };
      expect(["changed", "ambiguous", "missing"]).toContain(candidateLock["some-source"].migration.status);
    },
    60_000,
  );

  it(
    "breaking the one confirmed anchor a Collection's sole cross-book connection depends on blocks the publish and preserves the previous authoritative version byte-for-byte",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId: "019d1a00-0000-7000-8000-0000000000e1",
        skillName: "gate4-isolate-blocked",
        bookLabels: ["alpha", "beta"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      const alpha = bootstrap.books.find((book) => book.bookKey === "alpha")!;

      const buildReportBefore = await readFile(join(workspaceRoot, "build-report.json"), "utf8");
      const alphaManifestBefore = await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8");
      const alphaLockBefore = await readFile(join(workspaceRoot, "curation/books/alpha/anchors.lock.json"), "utf8");
      const collectionYamlBefore = await readFile(
        join(workspaceRoot, "curation/collections", bootstrap.routeKey, "collection.yaml"),
        "utf8",
      );

      // Breaks the exact anchor the alpha<->beta connection's own evidence depends on -> isolating
      // it eliminates the Collection's *only* cross-book edge (release-gate.ts's
      // cross_book_edges_eliminated), a blocking reason, never merely a degraded/optional one.
      await buildRealEpub(join(workspaceRoot, alpha.relativePath), "alpha", "alpha-totally-different", {
        breakConfirmedAnchor: true,
      });

      const prepared = await prepareUpdate({
        workspaceRoot,
        target: bootstrap.routeKey,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");

      const result = await driveUpdateRunToPublish({
        workspaceRoot,
        runId: prepared.run.runId,
        collectionName: "占位 Collection（2 本书）",
        skillName: "gate4-isolate-blocked",
        skillOutputPath: ".agents/skills/gate4-isolate-blocked",
        allBookKeys: ["alpha", "beta"],
        rewrittenBookKeys: ["alpha"],
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
      });
      expect(result.outcome).toBe("blocked");

      // Every authority partition this attempt touched stays byte-for-byte at its previous version
      // — the whole point of the transaction never committing past sealing on a blocked candidate.
      const buildReportAfter = await readFile(join(workspaceRoot, "build-report.json"), "utf8");
      const alphaManifestAfter = await readFile(join(workspaceRoot, "compiled/books/alpha/manifest.json"), "utf8");
      const alphaLockAfter = await readFile(join(workspaceRoot, "curation/books/alpha/anchors.lock.json"), "utf8");
      const collectionYamlAfter = await readFile(
        join(workspaceRoot, "curation/collections", bootstrap.routeKey, "collection.yaml"),
        "utf8",
      );
      expect(buildReportAfter).toBe(buildReportBefore);
      expect(alphaManifestAfter).toBe(alphaManifestBefore);
      expect(alphaLockAfter).toBe(alphaLockBefore);
      expect(collectionYamlAfter).toBe(collectionYamlBefore);
    },
    60_000,
  );
});

describe("combined added+removed+modified+Skill-conflict E2E", () => {
  it(
    "enforces the unique sequential stop order removal -> book-keys -> Skill-choice -> generation-confirmation -> curation, rejecting any decision submitted early",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId: "019d1a00-0000-7000-8000-0000000000f0",
        skillName: "gate4-combined",
        // "gamma" stays completely untouched throughout -> proves the combined run doesn't
        // needlessly disturb bookKeys the change-set never actually classified.
        bookLabels: ["alpha", "beta", "gamma"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      const gammaManifestBefore = await readFile(join(workspaceRoot, "compiled/books/gamma/manifest.json"), "utf8");

      const alpha = bootstrap.books.find((book) => book.bookKey === "alpha")!;
      await buildRealEpub(join(workspaceRoot, alpha.relativePath), "alpha", "alpha-combined-modified");
      const beta = bootstrap.books.find((book) => book.bookKey === "beta")!;
      await rm(join(workspaceRoot, beta.relativePath));
      const deltaRelativePath = `${SOURCE_BOOKS_DIR}/delta.epub`;
      await buildRealEpub(join(workspaceRoot, deltaRelativePath), "delta");
      const deltaSha = await sha256OfFile(join(workspaceRoot, deltaRelativePath));

      const prepared = await prepareUpdate({
        workspaceRoot,
        target: bootstrap.routeKey,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      // removed always comes first, even with added/modified also pending.
      expect(prepared.outcome).toBe("awaiting_removal_confirmation");
      if (prepared.run.status !== "awaiting_removal_confirmation") throw new Error("unreachable");
      const runId = prepared.run.runId;

      // Submitting a book-key assignment before the pending removal is resolved must be rejected —
      // the run is still awaiting_removal_confirmation, not awaiting_book_keys.
      const prematureBookKeyEntries: BookKeyAssignment["entries"] = [
        { relativePath: deltaRelativePath, sourceSha256: deltaSha, bookKey: "delta", mode: "new_key" },
      ];
      await expect(
        resolveUpdateBookKeyAssignment({
          workspaceRoot,
          runId,
          assignment: { entries: prematureBookKeyEntries, assignmentHash: computeBookKeyAssignmentHash(prematureBookKeyEntries) },
          getCurrentParserFingerprint: realUpdateParserFingerprint,
          getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
        }),
      ).rejects.toThrow(/awaiting_book_keys/);

      const removeEntries: RemovalDecisionSet["entries"] = [{ relativePath: beta.relativePath, bookKey: "beta", decision: "remove" }];
      const afterRemoval = await resolveRemovalConfirmation({
        workspaceRoot,
        runId,
        removalDecision: { entries: removeEntries, decisionHash: computeRemovalDecisionHash(removeEntries) },
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(afterRemoval.outcome).toBe("awaiting_book_keys");

      // Submitting a Skill-conflict choice before book-key assignment is resolved must be rejected.
      await expect(
        resolveUpdateSkillConflictChoice({
          workspaceRoot,
          runId,
          choice: { kind: "update_fold_in", renamedSkillName: null },
          getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
        }),
      ).rejects.toThrow(/awaiting_skill_conflict_choice/);

      const assigned = await resolveUpdateBookKeyAssignment({
        workspaceRoot,
        runId,
        assignment: { entries: prematureBookKeyEntries, assignmentHash: computeBookKeyAssignmentHash(prematureBookKeyEntries) },
        getCurrentParserFingerprint: realUpdateParserFingerprint,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(assigned.outcome).toBe("awaiting_skill_conflict_choice");

      // Submitting a generation confirmation before the Skill conflict is resolved must be rejected.
      await expect(
        resolveGenerationConfirmation({
          workspaceRoot,
          runId,
          generationDecision: {
            bookKeys: ["alpha"],
            collectionName: "x",
            skillName: "gate4-combined",
            skillOutputPath: ".agents/skills/gate4-combined",
            purpose: "synthesis",
            depth: "study",
            executionMode: "local",
            provider: null,
            remoteContentConsent: null,
            chapterTransferEstimate: null, curationTransferEstimate: null,
            requestHash: `sha256:${"0".repeat(64)}`,
            presentationHash: `sha256:${"0".repeat(64)}`, presentationRevision: 0,
          },
        }),
      ).rejects.toThrow(/awaiting_confirmation/);

      // The rest of the tail (Skill-choice -> confirmation -> curation -> ready_to_publish -> real
      // publish) is exactly driveUpdateRunToPublish's own job, already proven stage-by-stage above.
      const finalResult = await driveUpdateRunToPublish({
        workspaceRoot,
        runId,
        collectionName: "占位 Collection（3 本书）",
        skillName: "gate4-combined",
        skillOutputPath: ".agents/skills/gate4-combined",
        allBookKeys: ["alpha", "gamma", "delta"],
        rewrittenBookKeys: ["alpha", "delta"],
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
        onAwaitingCuration: async (curationRoot, candidateCompiledRoot) => {
          // Sequential, not Promise.all: both helpers read-modify-write the same collection.yaml
          // (bookKeys), and running them concurrently would race — whichever writes last would
          // silently discard the other's change.
          await declareAddedBookInCandidateCuration(
            workspaceRoot,
            curationRoot,
            candidateCompiledRoot,
            bootstrap.routeKey,
            { bookKey: "delta", title: "占位书籍 delta", relativePath: deltaRelativePath },
            () => realAnchorResolverFingerprint(),
          );
          await removeBookFromCandidateCuration(curationRoot, bootstrap.routeKey, "beta");
          const connectionsPath = join(curationRoot, "collections", bootstrap.routeKey, "connections.yaml");
          const connections = connectionsSchema.parse(parseYaml(await readFile(connectionsPath, "utf8")));
          await writeFile(connectionsPath, stringifyYaml(connectionsSchema.parse({
            connections: [...connections.connections, {
              key: "alpha-links-delta",
              title: "alpha 与 delta 的占位跨书关系",
              from: "alpha/alpha-item",
              to: "delta/delta-item",
              type: "shared_domain",
              explanation: "两本书在测试主题域内形成可追溯的补充关系。",
              evidenceSourceRefs: ["alpha/some-source", "delta/some-source"],
              recommendedPresetKey: "full-graph",
            }],
          })), "utf8");
        },
      });
      expect(finalResult.outcome).toBe("published");

      const collectionYamlAfter = parseYaml(
        await readFile(join(workspaceRoot, "curation/collections", bootstrap.routeKey, "collection.yaml"), "utf8"),
      ) as { readonly bookKeys: readonly string[] };
      expect([...collectionYamlAfter.bookKeys].sort()).toEqual(["alpha", "delta", "gamma"]);

      // "gamma" was never classified as added/removed/modified/rebuild-required by this run's own
      // change-set -> its authoritative Book Package must stay byte-for-byte exactly as it was.
      const gammaManifestAfter = await readFile(join(workspaceRoot, "compiled/books/gamma/manifest.json"), "utf8");
      expect(gammaManifestAfter).toBe(gammaManifestBefore);

      // Every bucket this run actually touched shows up in the receipt's changeSummary — "gamma"
      // (never classified as anything) appears nowhere in it, matching the manifest check above.
      const receipt = await readWorkflowReceipt(workspaceRoot, bootstrap.collectionId);
      expect(receipt.changeSummary).toEqual({
        modifiedBookKeys: ["alpha"],
        renamedBookKeys: [],
        addedBookKeys: ["delta"],
        removedBookKeys: ["beta"],
        rebuildRequiredBookKeys: [],
      });
    },
    60_000,
  );
});

describe("build->owner-update handoff", () => {
  it(
    "a build choosing Update/Fold-in on an owned Skill hands off to a unique child update run that reaches a real publish",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const owner = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId: "019d1a00-0000-7000-8000-000000001000",
        skillName: "gate4-handoff-owner",
        bookLabels: ["existing"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });

      const newBookPath = `${SOURCE_BOOKS_DIR}/joining.epub`;
      await buildRealEpub(join(workspaceRoot, newBookPath), "joining");
      const preparedBuild = await prepareBuild({
        workspaceRoot,
        inputExpressions: [newBookPath],
        // Same proposed Skill name as the already-published owner -> cross_owner conflict.
        proposedSkillName: "gate4-handoff-owner",
      });
      if (preparedBuild.run.status !== "awaiting_book_keys") throw new Error("unreachable");
      const parentRunId = preparedBuild.run.runId;
      const sha = preparedBuild.run.pendingBookKeys[0]!.sourceSha256;
      const entries: BookKeyAssignment["entries"] = [
        { relativePath: newBookPath, sourceSha256: sha, bookKey: "joining", mode: "new_key" },
      ];
      const assigned = await resolveBuildBookKeyAssignment({
        workspaceRoot,
        runId: parentRunId,
        assignment: { entries, assignmentHash: computeBookKeyAssignmentHash(entries) },
        getCurrentParserFingerprint: neverCalledParserFingerprintForBuild,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      if (assigned.run.status !== "awaiting_skill_conflict_choice") throw new Error("unreachable");
      expect(assigned.run.skillConflictRequest.conflictKind).toBe("cross_owner");

      const handoffResolution = await resolveBuildSkillConflictChoice({
        workspaceRoot,
        runId: parentRunId,
        choice: { kind: "update_fold_in", renamedSkillName: null },
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(handoffResolution.outcome).toBe("handed_off");
      if (handoffResolution.outcome !== "handed_off") throw new Error("unreachable");

      // Parent is terminal; child is a genuinely different, unique run with no inherited hash or
      // candidate root pointing back at the parent's own .work/collections/<parentRunId>/.
      expect(handoffResolution.parentRun.status).toBe("handed_off");
      expect(handoffResolution.parentRun.nextAction).toBeNull();
      const childRun = handoffResolution.childRun;
      expect(childRun.status).toBe("awaiting_handoff_activation");
      expect(childRun.operation).toBe("update");
      expect(childRun.runId).not.toBe(parentRunId);
      expect(childRun.candidateRoot).toBe(`.work/collections/${childRun.runId}/compiled`);
      expect(childRun.targetCollectionId).toBe(owner.collectionId);
      expect(childRun.targetRouteKey).toBe(owner.routeKey);

      const activated = await activateHandoffChild({
        workspaceRoot,
        childRunId: childRun.runId,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(activated.outcome).toBe("activated");
      if (activated.run.status !== "awaiting_book_keys") throw new Error("unreachable");
      expect(activated.run.pendingBookKeys.map((entry) => entry.relativePath)).toEqual([newBookPath]);

      const childEntries: BookKeyAssignment["entries"] = [
        { relativePath: newBookPath, sourceSha256: sha, bookKey: "joining", mode: "new_key" },
      ];
      const childAssigned = await resolveUpdateBookKeyAssignment({
        workspaceRoot,
        runId: childRun.runId,
        assignment: { entries: childEntries, assignmentHash: computeBookKeyAssignmentHash(childEntries) },
        getCurrentParserFingerprint: realUpdateParserFingerprint,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(childAssigned.outcome).toBe("awaiting_skill_conflict_choice");

      const finalResult = await driveUpdateRunToPublish({
        workspaceRoot,
        runId: childRun.runId,
        collectionName: "占位 Collection（2 本书）",
        skillName: "gate4-handoff-owner",
        skillOutputPath: ".agents/skills/gate4-handoff-owner",
        allBookKeys: ["existing", "joining"],
        rewrittenBookKeys: ["joining"],
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
        onAwaitingCuration: (curationRoot, candidateCompiledRoot) =>
          declareAddedBookInCandidateCuration(
            workspaceRoot,
            curationRoot,
            candidateCompiledRoot,
            owner.routeKey,
            { bookKey: "joining", title: "占位书籍 joining", relativePath: newBookPath },
            () => realAnchorResolverFingerprint(),
          ),
      });
      // Publishes at most once: a single real commit for the whole handoff, driven entirely by the
      // child — the parent run itself never touches the publication transaction at all.
      expect(finalResult.outcome).toBe("published");

      const collectionYamlAfter = parseYaml(
        await readFile(join(workspaceRoot, "curation/collections", owner.routeKey, "collection.yaml"), "utf8"),
      ) as { readonly bookKeys: readonly string[] };
      expect([...collectionYamlAfter.bookKeys].sort()).toEqual(["existing", "joining"]);
    },
    60_000,
  );

  it(
    "a fold-in with no added source at all (only a renamed owner book) reaches Skill-choice instead of throwing",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const owner = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId: "019d1a00-0000-7000-8000-000000001100",
        skillName: "gate4-handoff-fallthrough",
        bookLabels: ["existing"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      const existing = owner.books.find((book) => book.bookKey === "existing")!;

      // The owner's only book moves to a new byte-identical path *before* a same-named build
      // proposes the very same directory as its own input -> the fold-in union re-scans to a
      // renamed entry, never modified (computeFoldIn's own drift guard hard-blocks a genuine
      // content change to a path the owner already tracks — see its doc comment — so `renamed` is
      // the only way to reach this fork without also adding or removing anything). Neither added
      // nor removed -> activateHandoffChild's old code threw unconditionally here regardless.
      const oldAbsolutePath = join(workspaceRoot, existing.relativePath);
      const newRelativePath = `${SOURCE_BOOKS_DIR}/existing-renamed.epub`;
      await rename(oldAbsolutePath, join(workspaceRoot, newRelativePath));

      const preparedBuild = await prepareBuild({
        workspaceRoot,
        inputExpressions: [SOURCE_BOOKS_DIR],
        // Same proposed Skill name as the already-published owner -> cross_owner conflict, exactly
        // like the sibling test above; the build's own (soon-discarded) bookKey assignment for
        // this path never survives into the child — see runBuildToUpdateHandoff's own contract.
        proposedSkillName: "gate4-handoff-fallthrough",
      });
      if (preparedBuild.run.status !== "awaiting_book_keys") throw new Error("unreachable");
      const parentRunId = preparedBuild.run.runId;
      const sha = preparedBuild.run.pendingBookKeys[0]!.sourceSha256;
      const entries: BookKeyAssignment["entries"] = [
        { relativePath: newRelativePath, sourceSha256: sha, bookKey: "placeholder-key", mode: "new_key" },
      ];
      const assigned = await resolveBuildBookKeyAssignment({
        workspaceRoot,
        runId: parentRunId,
        assignment: { entries, assignmentHash: computeBookKeyAssignmentHash(entries) },
        getCurrentParserFingerprint: neverCalledParserFingerprintForBuild,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      if (assigned.run.status !== "awaiting_skill_conflict_choice") throw new Error("unreachable");
      expect(assigned.run.skillConflictRequest.conflictKind).toBe("cross_owner");

      const handoffResolution = await resolveBuildSkillConflictChoice({
        workspaceRoot,
        runId: parentRunId,
        choice: { kind: "update_fold_in", renamedSkillName: null },
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      if (handoffResolution.outcome !== "handed_off") throw new Error("unreachable");
      const childRun = handoffResolution.childRun;
      expect(childRun.status).toBe("awaiting_handoff_activation");

      const activated = await activateHandoffChild({
        workspaceRoot,
        childRunId: childRun.runId,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(activated.outcome).toBe("activated");
      // The whole point of this test: neither added nor removed, so the old code's unconditional
      // throw is gone and the child reaches update's own universal Skill self-conflict instead.
      expect(activated.run.status).toBe("awaiting_skill_conflict_choice");

      const finalResult = await driveUpdateRunToPublish({
        workspaceRoot,
        runId: childRun.runId,
        collectionName: "占位 Collection（fold-in 无新增）",
        skillName: "gate4-handoff-fallthrough",
        skillOutputPath: ".agents/skills/gate4-handoff-fallthrough",
        allBookKeys: ["existing"],
        rewrittenBookKeys: [],
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
      });
      expect(finalResult.outcome).toBe("published");

      // Parser never ran again: a rename is byte-identical, exactly like the standalone rename
      // scenario in "change-set classification matrix" above.
      const manifestAfter = JSON.parse(
        await readFile(join(workspaceRoot, "compiled/books/existing/manifest.json"), "utf8"),
      ) as { readonly sourceSha256: string };
      expect(manifestAfter.sourceSha256).toBe(sha);

      const receipt = await readWorkflowReceipt(workspaceRoot, owner.collectionId);
      expect(receipt.changeSummary).toEqual({
        modifiedBookKeys: [],
        renamedBookKeys: ["existing"],
        addedBookKeys: [],
        removedBookKeys: [],
        rebuildRequiredBookKeys: [],
      });
    },
    60_000,
  );
});

describe("formal CLI's finalizeReadyWorkflowRun — real Rename derivation + bookKeys binding (P1 #1 + #2)", () => {
  it(
    "derives and applies a Rename on the real CLI resume path, never just the test-only fixture",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const collectionId = "019d1a00-0000-7000-8000-000000001300";
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId,
        skillName: "gate4-cli-rename",
        bookLabels: ["alpha"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      const oldRouteKey = bootstrap.routeKey;
      const oldSkillDir = join(workspaceRoot, ".agents/skills/gate4-cli-rename");

      const prepared = await prepareUpdate({
        workspaceRoot,
        target: oldRouteKey,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");
      if (prepared.run.status !== "awaiting_skill_conflict_choice") throw new Error("unreachable");

      const afterChoice = await resolveUpdateSkillConflictChoice({
        workspaceRoot,
        runId: prepared.run.runId,
        choice: { kind: "rename", renamedSkillName: "gate4-cli-rename-v2" },
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(afterChoice.run.status).toBe("awaiting_generation_review");
      if (afterChoice.run.status !== "awaiting_generation_review") throw new Error("unreachable");

      const presented = await presentConfirmation({ workspaceRoot, runId: afterChoice.run.runId, executionMode: "local" });
      if (presented.run.status !== "awaiting_confirmation") throw new Error("unreachable");
      const requestRaw = await readFile(join(workspaceRoot, presented.run.requestPath), "utf8");
      const request = generationRequestSchema.parse(JSON.parse(requestRaw));
      const generationDecision: GenerationDecision = {
        bookKeys: request.candidateBooks.map((book) => book.bookKey),
        collectionName: "占位 Collection（CLI Rename）",
        skillName: "gate4-cli-rename-v2",
        skillOutputPath: ".agents/skills/gate4-cli-rename-v2",
        purpose: "synthesis",
        depth: "study",
        executionMode: "local",
        provider: null,
        remoteContentConsent: null,
        chapterTransferEstimate: null, curationTransferEstimate: null,
        requestHash: request.requestHash,
        presentationHash: presented.shown.shownHash, presentationRevision: presented.shown.revision,
      };
      const afterConfirmation = await resolveGenerationConfirmation({
        workspaceRoot,
        runId: prepared.run.runId,
        generationDecision,
      });
      expect(afterConfirmation.outcome).toBe("ready_to_publish");
      if (afterConfirmation.run.status !== "ready_to_publish") throw new Error("unreachable");
      const newRouteKey = deriveRenameRouteKey("gate4-cli-rename-v2", collectionId);
      await applyRenameToCandidateCuration(
        workspaceRoot,
        afterConfirmation.run.runId,
        oldRouteKey,
        "gate4-cli-rename-v2",
        ".agents/skills/gate4-cli-rename-v2",
        { collectionName: generationDecision.collectionName, purpose: generationDecision.purpose, depth: generationDecision.depth },
      );
      await writeFixtureQualityReview(workspaceRoot, afterConfirmation.run);

      // The real CLI function — never driveUpdateRenameToPublish's own manual rename derivation.
      // prepareWebAssets stands in for the real `npm run build`: bootstrapPublishedCollection's own
      // stub dist is already valid, and rebuilding the real Web app is orthogonal to what this test
      // verifies (see finalizeReadyWorkflowRun's own doc comment).
      const publishedRun = await finalizeReadyWorkflowRun(workspaceRoot, afterConfirmation.run, realPublishDeps(workspaceRoot), {
        prepareWebAssets: async () => {},
      });
      expect(publishedRun.status).toBe("published");

      const newCollectionYaml = parseYaml(
        await readFile(join(workspaceRoot, "curation/collections", newRouteKey, "collection.yaml"), "utf8"),
      ) as { readonly id: string; readonly skill_name: string; readonly slug: string };
      expect(newCollectionYaml.id).toBe(collectionId);
      expect(newCollectionYaml.skill_name).toBe("gate4-cli-rename-v2");
      expect(newCollectionYaml.slug).toBe("gate4-cli-rename-v2");

      // Old route/Skill are gone — tombstoned in the same transaction, never a separate rm.
      await expect(stat(join(workspaceRoot, "curation/collections", oldRouteKey))).rejects.toThrow();
      await expect(stat(oldSkillDir)).rejects.toThrow();

      const newSkillManifest = await stat(join(workspaceRoot, ".agents/skills/gate4-cli-rename-v2/SKILL.md"));
      expect(newSkillManifest.isFile()).toBe(true);
      expect((await readWorkflowReceipt(workspaceRoot, collectionId)).routeKey).toBe(newRouteKey);
    },
    30_000,
  );

  it(
    "rejects a publish where curation silently narrowed bookKeys without a matching removalDecision",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const collectionId = "019d1a00-0000-7000-8000-000000001301";
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId,
        skillName: "gate4-cli-bookkeys-tamper",
        bookLabels: ["alpha", "beta"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });

      const alpha = bootstrap.books.find((book) => book.bookKey === "alpha")!;
      await buildRealEpub(join(workspaceRoot, alpha.relativePath), "alpha", "alpha-tamper-test");

      const prepared = await prepareUpdate({
        workspaceRoot,
        target: bootstrap.routeKey,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");
      if (prepared.run.status !== "awaiting_skill_conflict_choice") throw new Error("unreachable");

      const afterChoice = await resolveUpdateSkillConflictChoice({
        workspaceRoot,
        runId: prepared.run.runId,
        choice: { kind: "update_fold_in", renamedSkillName: null },
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
      });
      if (afterChoice.run.status !== "awaiting_generation_review") throw new Error("unreachable");

      const presented = await presentConfirmation({ workspaceRoot, runId: afterChoice.run.runId, executionMode: "local" });
      if (presented.run.status !== "awaiting_confirmation") throw new Error("unreachable");
      const requestRaw = await readFile(join(workspaceRoot, presented.run.requestPath), "utf8");
      const request = generationRequestSchema.parse(JSON.parse(requestRaw));
      const afterConfirmation = await resolveGenerationConfirmation({
        workspaceRoot,
        runId: prepared.run.runId,
        generationDecision: {
          bookKeys: request.candidateBooks.map((book) => book.bookKey),
          collectionName: "占位 Collection（bookKeys 篡改测试）",
          skillName: "gate4-cli-bookkeys-tamper",
          skillOutputPath: ".agents/skills/gate4-cli-bookkeys-tamper",
          purpose: "synthesis",
          depth: "study",
          executionMode: "local",
          provider: null,
          remoteContentConsent: null,
          chapterTransferEstimate: null, curationTransferEstimate: null,
          requestHash: request.requestHash,
          presentationHash: presented.shown.shownHash, presentationRevision: presented.shown.revision,
        },
      });
      expect(afterConfirmation.outcome).toBe("awaiting_curation");
      if (afterConfirmation.run.status !== "awaiting_curation") throw new Error("unreachable");

      // A compliant Agent edit here would leave bookKeys untouched (nothing was added/removed) —
      // simulate a buggy/malicious one silently dropping "beta" instead. Still fully within the
      // declared curation scope (collections/<routeKey>/), so completeCurationHandoff's own
      // contract checks (self-checks, real diff) have no reason to reject it.
      const candidateCollectionPath = join(
        workspaceRoot,
        afterConfirmation.run.curationRoot,
        "collections",
        bootstrap.routeKey,
        "collection.yaml",
      );
      const candidateCollection = parseYaml(await readFile(candidateCollectionPath, "utf8")) as Record<string, unknown>;
      await writeFile(candidateCollectionPath, stringifyYaml({ ...candidateCollection, bookKeys: ["alpha"] }), "utf8");

      const readyRun = await confirmCurationAndAdvanceToReadyToPublish(workspaceRoot, afterConfirmation.run);
      expect(readyRun.status).toBe("ready_to_publish");
      if (readyRun.status !== "ready_to_publish") throw new Error("unreachable");

      // The tampering only shows up here — finalizeReadyWorkflowRun cross-checks bookKeys against
      // the state machine's own authorized set, never just trusts the (Agent-editable) YAML.
      await expect(finalizeReadyWorkflowRun(workspaceRoot, readyRun, realPublishDeps(workspaceRoot))).rejects.toThrow(
        /bookKeys/,
      );

      // Untouched: no partial/incorrect publish happened.
      const authorityCollectionYaml = parseYaml(
        await readFile(join(workspaceRoot, "curation/collections", bootstrap.routeKey, "collection.yaml"), "utf8"),
      ) as { readonly bookKeys: readonly string[] };
      expect([...authorityCollectionYaml.bookKeys].sort()).toEqual(["alpha", "beta"]);
    },
    30_000,
  );
});

describe("legacy v3 authority → v4 migration (Task 11)", () => {
  it(
    "migrates a real legacy v3 EPUB Collection to v4 through a real update, keeping old authority frozen until publish",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const collectionId = "019d1a00-0000-7000-8000-0000000000c0";
      const legacy = await writeLegacyV3AuthorityWorkspace({
        workspaceRoot,
        collectionId,
        skillName: "gate4-legacy-v3",
        bookLabels: ["legacy-alpha", "legacy-beta"],
      });

      // The legacy readers recognize this real on-disk shape and form migration input from it.
      for (const book of legacy.books) {
        const identity = await readLegacyBookAuthorityIdentity(workspaceRoot, book.bookKey);
        expect(identity.sourceFormat).toBe("epub");
        expect(identity.parserProfile).toBe("epub-v3-legacy");
        expect(identity.anchorMigrationInputs.length).toBeGreaterThan(0);
      }
      const legacyInventory = await readAuthoritySourceInventoryForUpdate(workspaceRoot, collectionId);
      expect(legacyInventory.requiresSchemaMigration).toBe(true);
      expect(legacyInventory.files.map((file) => file.parserProfile)).toEqual(["epub-v3-legacy", "epub-v3-legacy"]);

      const oldManifestRaw = await readFile(join(workspaceRoot, "compiled/books", legacy.books[0]!.bookKey, "manifest.json"), "utf8");
      const oldSourceManifestRaw = await readFile(join(workspaceRoot, "compiled/collections", collectionId, "source-manifest.json"), "utf8");

      // Real drift detection: today's Parser never reports the synthetic "epub-v3-legacy" profile,
      // so every book in this Collection is classified as needing a rebuild — a real, current parse.
      const prepared = await prepareUpdate({
        workspaceRoot,
        target: collectionId,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
        getCurrentParserFingerprint: realUpdateParserFingerprint,
      });
      expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");
      // Nothing written to authority yet — merely detecting drift never touches it.
      expect(await readFile(join(workspaceRoot, "compiled/books", legacy.books[0]!.bookKey, "manifest.json"), "utf8")).toBe(oldManifestRaw);
      expect(await readFile(join(workspaceRoot, "compiled/collections", collectionId, "source-manifest.json"), "utf8")).toBe(oldSourceManifestRaw);

      const readyRun = await resolveUpdateRunToReadyToPublish({
        workspaceRoot,
        runId: prepared.run.runId,
        collectionName: "Legacy v3 Migration Test",
        skillName: "gate4-legacy-v3",
        skillOutputPath: ".agents/skills/gate4-legacy-v3",
        deps: realPublishDeps(workspaceRoot),
        getCurrentParserFingerprint: realUpdateParserFingerprint,
      });
      await finalizeReadyRun({
        workspaceRoot,
        run: readyRun,
        allBookKeys: legacy.books.map((book) => book.bookKey),
        sourceInputs: ["data/books"],
        deps: realPublishDeps(workspaceRoot),
        getCurrentParserFingerprint: realUpdateParserFingerprint,
      });
      await runPublish({ routeKeys: [legacy.routeKey], allowFixture: false, dryRun: false }, realPublishDeps(workspaceRoot));

      // Authority is now strictly v4 — the normal, non-legacy loaders accept it outright.
      for (const book of legacy.books) {
        const manifestRaw = JSON.parse(await readFile(join(workspaceRoot, "compiled/books", book.bookKey, "manifest.json"), "utf8"));
        const manifest = bookManifestSchema.parse(manifestRaw);
        expect(manifest.sourceFormat).toBe("epub");
        expect(manifest.parserProfile).not.toBe("epub-v3-legacy");
        expect(manifest.bookPackageSchemaVersion).toBe(4);
      }
      const newSourceManifestRaw = JSON.parse(await readFile(join(workspaceRoot, "compiled/collections", collectionId, "source-manifest.json"), "utf8"));
      const newSourceManifest = publicationSourceManifestSchema.parse(newSourceManifestRaw);
      expect(newSourceManifest.files).toHaveLength(2);
      expect(newSourceManifest.files.every((file) => file.parserProfile !== "epub-v3-legacy")).toBe(true);

      // The old v3/v1 shapes are truly gone — a real cutover, never a permanent dual-read shim.
      await expect(readLegacyBookAuthorityIdentity(workspaceRoot, legacy.books[0]!.bookKey)).rejects.toThrow();
    },
    60_000,
  );
});

describe("closure-lock durability under parser drift (Task 11 Step 2)", () => {
  it(
    "a drift-only rebuild with byte-identical candidate Book Maps inherits the exact same closure lock",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId: "019d1a00-0000-7000-8000-0000000000d2",
        skillName: "gate4-drift-inherit",
        bookLabels: ["alpha", "beta"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      const lockPath = join(workspaceRoot, "curation/collections", bootstrap.routeKey, "connection-closure.lock.json");
      const oldLock = connectionClosureLockSchema.parse(JSON.parse(await readFile(lockPath, "utf8")));
      const bookMapBytesBefore = new Map(await Promise.all(bootstrap.books.map(async (book) =>
        [book.bookKey, await readFile(join(workspaceRoot, "curation/books", book.bookKey, "book-map.yaml"), "utf8")] as const,
      )));

      // Real drift detection: force both books' recorded parser fingerprint to mismatch, with
      // nothing about their source bytes or candidate Book Maps ever touched.
      const prepared = await prepareUpdate({
        workspaceRoot,
        target: bootstrap.routeKey,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
        getCurrentParserFingerprint: driftedParserFingerprint,
      });
      expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");

      const readyRun = await resolveUpdateRunToReadyToPublish({
        workspaceRoot,
        runId: prepared.run.runId,
        collectionName: "占位 Collection（2 本书）",
        skillName: "gate4-drift-inherit",
        skillOutputPath: ".agents/skills/gate4-drift-inherit",
        deps: realPublishDeps(workspaceRoot),
        getCurrentParserFingerprint: driftedParserFingerprint,
      });

      await finalizeReadyRun({
        workspaceRoot,
        run: readyRun,
        allBookKeys: bootstrap.books.map((book) => book.bookKey),
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
        getCurrentParserFingerprint: driftedParserFingerprint,
      });
      await runPublish({ routeKeys: [bootstrap.routeKey], allowFixture: false, dryRun: false }, realPublishDeps(workspaceRoot));

      // Book Package v4 was genuinely regenerated (a real drift-required rebuild), but neither
      // candidate Book Map was ever touched — seedCandidateCurationForUpdate only ever mirrors
      // existing authority content unless something explicitly edits it.
      for (const book of bootstrap.books) {
        const raw = await readFile(join(workspaceRoot, "curation/books", book.bookKey, "book-map.yaml"), "utf8");
        expect(raw).toBe(bookMapBytesBefore.get(book.bookKey));
      }

      const newLock = connectionClosureLockSchema.parse(JSON.parse(await readFile(lockPath, "utf8")));
      expect(newLock.bookMapSha256).toEqual(oldLock.bookMapSha256);
      expect(newLock.lockHash).toBe(oldLock.lockHash);
      await replayConnectionClosureLock({ root: workspaceRoot, routeKey: bootstrap.routeKey, lock: newLock });
    },
    60_000,
  );

  it(
    "a candidate Book Map change under drift forces a fresh, receipt-bound closure lock; a missing current receipt fails closed first",
    async () => {
      const workspaceRoot = await freshWorkspaceRoot();
      const bootstrap = await bootstrapPublishedCollection({
        workspaceRoot,
        collectionId: "019d1a00-0000-7000-8000-0000000000d3",
        skillName: "gate4-drift-regenerate",
        bookLabels: ["alpha", "beta"],
        runPublishDeps: realPublishDeps(workspaceRoot),
      });
      const routeKey = bootstrap.routeKey;
      const collectionYamlPath = join(workspaceRoot, "curation/collections", routeKey, "collection.yaml");
      const lockPath = join(workspaceRoot, "curation/collections", routeKey, "connection-closure.lock.json");
      const alphaBookMapPath = join(workspaceRoot, "curation/books/alpha/book-map.yaml");
      const collectionYamlBefore = await readFile(collectionYamlPath, "utf8");
      const lockBefore = await readFile(lockPath, "utf8");
      const alphaBookMapBefore = await readFile(alphaBookMapPath, "utf8");

      const prepared = await prepareUpdate({
        workspaceRoot,
        target: routeKey,
        getAnchorResolverFingerprint: () => realAnchorResolverFingerprint(),
        getCurrentParserFingerprint: driftedParserFingerprint,
      });
      expect(prepared.outcome).toBe("awaiting_skill_conflict_choice");

      const readyRun = await resolveUpdateRunToReadyToPublish({
        workspaceRoot,
        runId: prepared.run.runId,
        collectionName: "占位 Collection（2 本书）",
        skillName: "gate4-drift-regenerate",
        skillOutputPath: ".agents/skills/gate4-drift-regenerate",
        deps: realPublishDeps(workspaceRoot),
        getCurrentParserFingerprint: driftedParserFingerprint,
        onAwaitingCuration: (curationRoot) =>
          declareBookMapChangeInCandidateCuration(curationRoot, routeKey, "alpha", (map) => ({
            ...map,
            items: map.items.map((item) => ({ ...item, summary: `${item.summary}（drift rebuild candidate edit）` })),
          })),
      });
      const runId = readyRun.runId;
      const receiptPath = join(
        workspaceRoot,
        ".work/collections",
        runId,
        "agent-curation/candidates/connection-disposition-receipt.json",
      );
      const correctReceiptRaw = await readFile(receiptPath, "utf8");

      // Attack: the current run's disposition receipt goes missing right before finalize. The
      // candidate's inherited closure lock no longer binds alpha's changed Book Map (its SHA moved),
      // so this must fall through to requiring a fresh, receipt-bound lock — never silently fall
      // back to replaying the now-stale inherited one.
      await rm(receiptPath);
      await expect(
        finalizeReadyRun({
          workspaceRoot,
          run: readyRun,
          allBookKeys: bootstrap.books.map((book) => book.bookKey),
          sourceInputs: [SOURCE_BOOKS_DIR],
          deps: realPublishDeps(workspaceRoot),
          getCurrentParserFingerprint: driftedParserFingerprint,
        }),
      ).rejects.toThrow();

      // Authority was never touched by the failed attempt.
      expect(await readFile(collectionYamlPath, "utf8")).toBe(collectionYamlBefore);
      expect(await readFile(lockPath, "utf8")).toBe(lockBefore);
      expect(await readFile(alphaBookMapPath, "utf8")).toBe(alphaBookMapBefore);

      // Restore the correct receipt — still genuinely bound to this exact candidate set, since
      // nothing about the candidate changed between the failed attempt and this retry — and finalize
      // the same still-ready_to_publish run again.
      const stillReady = await readReadyToPublishRun(workspaceRoot, runId);
      await writeFile(receiptPath, correctReceiptRaw, "utf8");
      await finalizeReadyRun({
        workspaceRoot,
        run: stillReady,
        allBookKeys: bootstrap.books.map((book) => book.bookKey),
        sourceInputs: [SOURCE_BOOKS_DIR],
        deps: realPublishDeps(workspaceRoot),
        getCurrentParserFingerprint: driftedParserFingerprint,
      });
      await runPublish({ routeKeys: [routeKey], allowFixture: false, dryRun: false }, realPublishDeps(workspaceRoot));

      const newLock = connectionClosureLockSchema.parse(JSON.parse(await readFile(lockPath, "utf8")));
      expect(newLock.sourceRunId).toBe(runId);
      const finalBookMapSha256 = Object.fromEntries(await Promise.all(bootstrap.books.map(async (book) =>
        [book.bookKey, await sha256OfFile(join(workspaceRoot, "curation/books", book.bookKey, "book-map.yaml"))] as const,
      )));
      expect(newLock.bookMapSha256).toEqual(finalBookMapSha256);
      await replayConnectionClosureLock({ root: workspaceRoot, routeKey, lock: newLock });
    },
    60_000,
  );
});
