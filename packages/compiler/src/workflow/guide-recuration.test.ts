import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { bookMapSchema, collectionCurationSchema, type ConnectionDisposition } from "@bkg/schema";
import { buildCurationDescriptor, buildCurationLock } from "../agent-curation/descriptor.js";
import { buildConnectionClosureLock } from "../agent-curation/connection-closure-lock.js";
import { generateConnectionCandidates } from "../agent-curation/connection-candidates.js";
import { buildConnectionDispositionReceipt } from "../agent-curation/connection-disposition.js";
import { deriveThemeDocuments } from "../agent-curation/theme-documents.js";
import { canonicalJsonFile } from "../canonical-json.js";
import { createActiveCollectionFixture } from "../collection-storage/active-collection.test-support.js";
import { getCurrentAnchorResolverFingerprint } from "../curation/resolver-fingerprint.js";
import { hashCanonical } from "../fingerprint.js";
import {
  completeCurationHandoff,
  hashCurationTreeSnapshot,
  snapshotCurationTree,
} from "./curation-handoff.js";
import { prepareGuideRecuration, resolveGuideGenerationConfirmation } from "./guide-recuration.js";
import { presentConfirmation } from "./generation-request-cli.js";

const getRealAnchorResolverFingerprint = () => getCurrentAnchorResolverFingerprint("");

const ROUTE = "guide-recuration--f00001";
const COLLECTION_ID = "019d02d4-8a10-7a68-bc37-12825b7b3caa";
const FIXTURE_SOURCE_SHA256 = "sha256:f16d05ec6b29248d2c61adb1e9263f78e4f7bace1b955014a2d17872cfe4064d";
let workspaceRoot = "";

afterEach(async () => {
  if (workspaceRoot) await rm(workspaceRoot, { recursive: true, force: true });
  workspaceRoot = "";
});

async function freshFormalWorkspace(): Promise<string> {
  workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-guide-recuration-"));
  const authoritySeedRoot = join(workspaceRoot, ".fixture-authority");
  const sourcePackageRoot = join(workspaceRoot, ".fixture-package");
  const collectionRoot = join(authoritySeedRoot, "collections", ROUTE);
  const bookRoot = join(authoritySeedRoot, "books", "fixture-alpha");
  await Promise.all([
    cp("fixtures/ui/minimal/curation/books/fixture-alpha", bookRoot, { recursive: true }),
    cp("fixtures/ui/minimal/compiled/books/fixture-alpha", sourcePackageRoot, { recursive: true }),
    cp(".agents/skills/curate-book-collection", join(workspaceRoot, ".agents/skills/curate-book-collection"), {
      recursive: true,
    }),
  ]);

  const anchorIdMap = await makePackageAnchorsReproducible(sourcePackageRoot);
  const packageAnchors = JSON.parse(await readFile(join(sourcePackageRoot, "anchors.json"), "utf8")) as {
    anchors: Array<{
      anchorId: string;
      textHash: string;
      previousHash: string | null;
      nextHash: string | null;
    }>;
  };
  const packageAnchorById = new Map(packageAnchors.anchors.map((anchor) => [anchor.anchorId, anchor]));
  const anchorsPath = join(bookRoot, "anchors.lock.json");
  const anchors = JSON.parse(await readFile(anchorsPath, "utf8")) as Record<
    string,
    {
      confirmed: {
        sourceSha256: string;
        anchors: Array<{
          anchorId: string;
          textHash: string;
          previousHash: string | null;
          nextHash: string | null;
        }>;
      };
      migration: {
        sourceSha256: string;
        anchorResolverFingerprint: string;
        anchorOutcomes: Array<{ anchorId: string; candidateAnchorIds: string[] }>;
      };
    }
  >;
  const resolverFingerprint = await getRealAnchorResolverFingerprint();
  for (const lock of Object.values(anchors)) {
    lock.confirmed.sourceSha256 = FIXTURE_SOURCE_SHA256;
    lock.migration.sourceSha256 = FIXTURE_SOURCE_SHA256;
    lock.migration.anchorResolverFingerprint = resolverFingerprint;
    for (const anchor of lock.confirmed.anchors) {
      const newAnchorId = anchorIdMap.get(anchor.anchorId)!;
      const packageAnchor = packageAnchorById.get(newAnchorId)!;
      Object.assign(anchor, {
        anchorId: newAnchorId,
        textHash: packageAnchor.textHash,
        previousHash: packageAnchor.previousHash,
        nextHash: packageAnchor.nextHash,
      });
    }
    for (const outcome of lock.migration.anchorOutcomes) {
      const newAnchorId = anchorIdMap.get(outcome.anchorId)!;
      outcome.anchorId = newAnchorId;
      outcome.candidateAnchorIds = [newAnchorId];
    }
  }
  await writeFile(anchorsPath, canonicalJsonFile(anchors), "utf8");
  const secondBookRoot = join(authoritySeedRoot, "books", "fixture-beta");
  await cp(bookRoot, secondBookRoot, { recursive: true });
  const secondBookMapPath = join(secondBookRoot, "book-map.yaml");
  const secondBookMap = parseYaml(await readFile(secondBookMapPath, "utf8")) as Record<string, unknown>;
  secondBookMap.book = "fixture-beta";
  secondBookMap.short_title = "Fixture Beta";
  const secondBookMapRaw = stringifyYaml(secondBookMap);
  await writeFile(secondBookMapPath, secondBookMapRaw, "utf8");

  await mkdir(join(collectionRoot, "views"), { recursive: true });
  const connectionsRaw = "connections: []\n";
  await writeFile(join(collectionRoot, "connections.yaml"), connectionsRaw, "utf8");
  for (let priority = 1; priority <= 5; priority += 1) {
    const key = priority === 1 ? "common-question-stalemate" : `guide-fixture-${priority}`;
    await writeFile(
      join(collectionRoot, "views", `${key}.yaml`),
      stringifyYaml({
        type: "canvas-preset",
        key,
        kind: "layered",
        title: `导读测试 ${priority}`,
        reason: "验证 guide-only 更新只改变指定导读。",
        priority,
        requiredForRelease: false,
        subject: "僵局处理",
        grouping: {
          type: "custom",
          groups: [
            {
              key: "fixture",
              title: "测试知识点",
              order: 1,
              nodeKeys: ["fixture-alpha/suspend-core-dispute"],
            },
            {
              key: "follow-up",
              title: "后续知识点",
              order: 2,
              nodeKeys: ["fixture-alpha/confirm-shared-issue"],
            },
          ],
        },
        layout: "vertical-bands",
        highlightEdgeKeys: [],
        guide: {
          summary: "解释如何暂时搁置核心争议。",
          conclusion: "先恢复推进，再回到核心议题。",
          steps: [
            {
              key: "inspect",
              title: "检查僵局",
              explanation: "先确认核心争议是否仍可推进。",
              why: "避免在同一位置重复消耗。",
              how: ["读取知识点与证据"],
              nodeKeys: ["fixture-alpha/suspend-core-dispute"],
              edgeKeys: [],
              sourceRefs: ["fixture-alpha/deadlock-peripheral-issues"],
            },
          ],
          conditions: [
            { text: "核心争议暂时无法推进。", sourceRefs: ["fixture-alpha/deadlock-peripheral-issues"] },
          ],
          limitations: [
            { text: "搁置不等于放弃核心议题。", sourceRefs: ["fixture-alpha/deadlock-peripheral-issues"] },
          ],
        },
      }),
      "utf8",
    );
  }

  const collection = collectionCurationSchema.parse({
    id: COLLECTION_ID,
    name: "Fixture Collection",
    description: "用于 active Collection 测试的合成 fixture。",
    skill_name: "guide-recuration",
    slug: "guide-recuration",
    contentLocale: "zh-CN",
    bookKeys: ["fixture-alpha", "fixture-beta"],
    sourceInputs: ["data/books/fixture-alpha.epub", "data/books/fixture-beta.epub"],
    skillOutputPath: ".agents/skills/guide-recuration",
    purpose: "synthesis",
    depth: "study",
    curationProfile: "standard",
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: { minNodeCount: 0, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 },
  });
  const descriptor = buildCurationDescriptor({ workspaceRoot, collection, routeKey: ROUTE });
  const firstBookMapRaw = await readFile(join(bookRoot, "book-map.yaml"), "utf8");
  const bookMaps = [
    bookMapSchema.parse(parseYaml(firstBookMapRaw)),
    bookMapSchema.parse(parseYaml(secondBookMapRaw)),
  ];
  const candidateSet = generateConnectionCandidates({
    documents: deriveThemeDocuments(bookMaps),
    exhaustiveThemePairLimit: Number.MAX_SAFE_INTEGER,
  });
  const dispositions: ConnectionDisposition[] = candidateSet.candidates.map((candidate) => ({
    candidateKey: candidate.candidateKey,
    priorRef: null,
    supplementThemeRefs: null,
    disposition: "rejected",
    proposedConnection: null,
    reason: "Fixture does not publish a cross-book relation.",
  }));
  const priorAuthoritySnapshotHash = `sha256:${"b".repeat(64)}`;
  const receipt = buildConnectionDispositionReceipt({
    candidates: candidateSet.candidates,
    mode: candidateSet.mode,
    deterministicCandidateSetHash: hashCanonical(candidateSet.candidates.map((candidate) => candidate.candidateKey)),
    agentSupplementThemePairs: [],
    priorConnections: [],
    priorAuthoritySnapshotHash,
    dispositions,
    acceptedConnections: [],
  });
  const connectionLock = buildConnectionClosureLock({
    routeKey: ROUTE,
    collectionBookKeys: collection.bookKeys,
    bookMapSha256: {
      "fixture-alpha": `sha256:${createHash("sha256").update(firstBookMapRaw, "utf8").digest("hex")}`,
      "fixture-beta": `sha256:${createHash("sha256").update(secondBookMapRaw, "utf8").digest("hex")}`,
    },
    connectionsSha256: `sha256:${createHash("sha256").update(connectionsRaw, "utf8").digest("hex")}`,
    sourceRunId: `run_${"1".repeat(32)}`,
    receipt,
    candidates: candidateSet.candidates,
    priorConnections: [],
    acceptedConnections: [],
  });
  await writeFile(
    join(collectionRoot, "curation.lock.json"),
    canonicalJsonFile(buildCurationLock(descriptor)),
    "utf8",
  );
  await writeFile(
    join(collectionRoot, "connection-closure.lock.json"),
    canonicalJsonFile(connectionLock),
    "utf8",
  );
  await mkdir(join(workspaceRoot, "data/books"), { recursive: true });
  await Promise.all([
    writeFile(join(workspaceRoot, "data/books/fixture-alpha.epub"), "fixture", "utf8"),
    writeFile(join(workspaceRoot, "data/books/fixture-beta.epub"), "fixture", "utf8"),
  ]);
  await createActiveCollectionFixture({
    workspaceRoot,
    collectionId: COLLECTION_ID,
    routeKey: ROUTE,
    books: [
      {
        bookKey: "fixture-alpha",
        sourcePath: "data/books/fixture-alpha.epub",
        sourceSha256: FIXTURE_SOURCE_SHA256,
      },
      {
        bookKey: "fixture-beta",
        sourcePath: "data/books/fixture-beta.epub",
        sourceSha256: FIXTURE_SOURCE_SHA256,
      },
    ],
    authoritySeedRoot,
    sourcePackageRoot,
    skillName: "guide-recuration",
    skillOutputPath: ".agents/skills/guide-recuration",
  });
  return workspaceRoot;
}

async function makePackageAnchorsReproducible(packageRoot: string): Promise<Map<string, string>> {
  const paragraphsPath = join(packageRoot, "paragraphs.jsonl");
  const paragraphs = (await readFile(paragraphsPath, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { anchorId: string; text: string; [key: string]: unknown });
  const paragraphByAnchorId = new Map(paragraphs.map((paragraph) => [paragraph.anchorId, paragraph]));
  const anchorsPath = join(packageRoot, "anchors.json");
  const anchorFile = JSON.parse(await readFile(anchorsPath, "utf8")) as {
    bookKey: string;
    anchors: Array<{
      anchorId: string;
      documentRef: string;
      paragraphOrder: number;
      occurrenceIndexAmongSameHash: number;
      textHash: string;
      previousHash: string | null;
      nextHash: string | null;
      [key: string]: unknown;
    }>;
  };
  const ordered = [...anchorFile.anchors].sort((left, right) => left.paragraphOrder - right.paragraphOrder);
  const seen = new Map<string, number>();
  const anchorIdMap = new Map<string, string>();
  const textHashes = ordered.map((anchor) => {
    const text = paragraphByAnchorId.get(anchor.anchorId)!.text;
    return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
  });
  ordered.forEach((anchor, index) => {
    const textHash = textHashes[index]!;
    const occurrenceKey = `${anchor.documentRef}\0${textHash}`;
    const occurrenceIndex = seen.get(occurrenceKey) ?? 0;
    seen.set(occurrenceKey, occurrenceIndex + 1);
    const payload = [anchor.documentRef, textHash, String(occurrenceIndex)].join("\0");
    const newAnchorId = `pa_${createHash("sha256").update(payload, "utf8").digest("hex").slice(0, 12)}`;
    anchorIdMap.set(anchor.anchorId, newAnchorId);
    anchor.anchorId = newAnchorId;
    anchor.textHash = textHash;
    anchor.occurrenceIndexAmongSameHash = occurrenceIndex;
    anchor.previousHash = index > 0 && ordered[index - 1]!.documentRef === anchor.documentRef ? textHashes[index - 1]! : null;
    anchor.nextHash = index + 1 < ordered.length && ordered[index + 1]!.documentRef === anchor.documentRef ? textHashes[index + 1]! : null;
  });
  for (const paragraph of paragraphs) paragraph.anchorId = anchorIdMap.get(paragraph.anchorId)!;
  const chaptersPath = join(packageRoot, "chapters.json");
  const chapters = JSON.parse(await readFile(chaptersPath, "utf8")) as {
    chapters: Array<{ anchorIds: string[] }>;
  };
  for (const chapter of chapters.chapters) chapter.anchorIds = chapter.anchorIds.map((anchorId) => anchorIdMap.get(anchorId)!);
  await Promise.all([
    writeFile(anchorsPath, canonicalJsonFile(anchorFile), "utf8"),
    writeFile(chaptersPath, canonicalJsonFile(chapters), "utf8"),
    writeFile(paragraphsPath, `${paragraphs.map((paragraph) => JSON.stringify(paragraph)).join("\n")}\n`, "utf8"),
  ]);
  return anchorIdMap;
}

async function confirm(runId: string) {
  const request = JSON.parse(await readFile(join(workspaceRoot, `.work/collections/${runId}/generation-request.json`), "utf8")) as {
    requestHash: string;
    confirmationDefaults: { bookKeys: string[]; collectionName: string; skillName: string; skillOutputPath: string; purpose: string; depth: "reference" | "study" };
  };
  const presented = await presentConfirmation({ workspaceRoot, runId, executionMode: "local" });
  if (presented.run.status !== "awaiting_confirmation") throw new Error("guide presentation did not enter awaiting_confirmation");
  const result = await resolveGuideGenerationConfirmation({
    workspaceRoot,
    runId,
    generationDecision: {
      bookKeys: request.confirmationDefaults.bookKeys,
      collectionName: request.confirmationDefaults.collectionName,
      skillName: request.confirmationDefaults.skillName,
      skillOutputPath: request.confirmationDefaults.skillOutputPath,
      purpose: request.confirmationDefaults.purpose,
      depth: request.confirmationDefaults.depth,
      executionMode: "local",
      provider: null,
      remoteContentConsent: null,
      chapterTransferEstimate: null, curationTransferEstimate: null,
      requestHash: request.requestHash,
      presentationHash: presented.shown.shownHash,
      presentationRevision: presented.shown.revision,
    },
  });
  if (result.outcome !== "awaiting_curation") throw new Error("guide confirmation unexpectedly remained pending");
  return result.run;
}

async function changeCandidateSummary(runId: string, suffix: string): Promise<string> {
  const relativePath = `collections/${ROUTE}/views/common-question-stalemate.yaml`;
  const absolutePath = join(workspaceRoot, `.work/collections/${runId}/curation`, relativePath);
  const value = parseYaml(await readFile(absolutePath, "utf8")) as { guide: { summary: string } };
  value.guide.summary = `${value.guide.summary}${suffix}`;
  await writeFile(absolutePath, stringifyYaml(value), "utf8");
  return relativePath;
}

async function submit(runId: string, modifiedFiles: string[]) {
  const request = JSON.parse(
    await readFile(join(workspaceRoot, `.work/collections/${runId}/curation-request.json`), "utf8"),
  ) as { requestHash: string; requiredSelfChecks: string[] };
  const candidateCurationHash = hashCurationTreeSnapshot(
    await snapshotCurationTree(join(workspaceRoot, `.work/collections/${runId}/curation`)),
  );
  await writeFile(
    join(workspaceRoot, `.work/collections/${runId}/curation-complete.json`),
    `${JSON.stringify({
      requestHash: request.requestHash,
      executionMode: "local",
      provider: null,
      candidateCurationHash,
      modifiedFiles,
      selfCheckResults: request.requiredSelfChecks.map((checkId) => ({ checkId, passed: true, notes: "verified" })),
    })}\n`,
    "utf8",
  );
  return completeCurationHandoff(workspaceRoot, runId, { getAnchorResolverFingerprint: getRealAnchorResolverFingerprint });
}

describe("guide-only workflow integration", () => {
  it("binds a complete authority snapshot, accepts only a guide edit, and declares zero Book transaction targets", async () => {
    await freshFormalWorkspace();
    const prepared = await prepareGuideRecuration({ workspaceRoot, target: ROUTE, clock: () => "2026-08-06T00:00:00.000Z" });
    expect(prepared.curationScope).toBe("view_guides");
    expect(prepared.status).toBe("awaiting_generation_review");
    const snapshotPath = join(workspaceRoot, `.work/collections/${prepared.runId}/guide-recuration-authority-snapshot.json`);
    const snapshot = JSON.parse(await readFile(snapshotPath, "utf8")) as { snapshotHash: string; viewFiles: unknown[] };
    expect(snapshot.snapshotHash).toBe(prepared.guideRecurationAuthoritySnapshotHash);
    expect(snapshot.viewFiles).toHaveLength(5);

    const confirmed = await confirm(prepared.runId);
    expect(confirmed.affectedBookKeys).toEqual([]);
    const modified = await changeCandidateSummary(prepared.runId, "（集成测试）");
    const completed = await submit(prepared.runId, [modified]);
    expect(completed.status).toBe("completed");
  }, 60_000);

  it("rejects a lost update when another guide run's completion already changed authority", async () => {
    await freshFormalWorkspace();
    const first = await prepareGuideRecuration({ workspaceRoot, target: ROUTE });
    const second = await prepareGuideRecuration({ workspaceRoot, target: ROUTE });
    await confirm(first.runId);
    await confirm(second.runId);
    const firstModified = await changeCandidateSummary(first.runId, "（第一个 run）");
    const secondModified = await changeCandidateSummary(second.runId, "（第二个 run）");
    // completeCurationHandoff now promotes candidate curation into authority as part of the same
    // direct activation (ADR 0005) — first's own submit already changes what second's snapshot,
    // taken at prepare time, no longer matches; no separate authority mutation is needed to race it.
    await submit(first.runId, [firstModified]);
    await expect(submit(second.runId, [secondModified])).rejects.toThrow(
      /guide recuration authority snapshot|Collection 文件/,
    );
  }, 60_000);
});
