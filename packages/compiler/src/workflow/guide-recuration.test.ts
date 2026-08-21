import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { computeWorkflowTransactionTargets } from "../publication/build-candidate.js";
import {
  assertGuideAuthoritySnapshotUnchanged,
  completeCurationHandoff,
  hashCurationTreeSnapshot,
  snapshotCurationTree,
} from "./curation-handoff.js";
import { finalizeWorkflowRun } from "./finalize-run.js";
import { prepareGuideRecuration, resolveGuideGenerationConfirmation } from "./guide-recuration.js";
import { presentConfirmation } from "./generation-request-cli.js";

const ROUTE = "negotiation-strategy--a13f2c";
const COLLECTION_ID = "019d02d4-8a10-7a68-bc37-12825b7b3caa";
let workspaceRoot = "";

afterEach(async () => {
  if (workspaceRoot) await rm(workspaceRoot, { recursive: true, force: true });
  workspaceRoot = "";
});

async function freshFormalWorkspace(): Promise<string> {
  workspaceRoot = await mkdtemp(join(tmpdir(), "bkg-guide-recuration-"));
  await Promise.all([
    cp(`curation/collections/${ROUTE}`, join(workspaceRoot, `curation/collections/${ROUTE}`), { recursive: true }),
    cp("curation/books/advantage", join(workspaceRoot, "curation/books/advantage"), { recursive: true }),
    cp("curation/books/harvard", join(workspaceRoot, "curation/books/harvard"), { recursive: true }),
  ]);
  await Promise.all([
    seedCompiledBook("fixtures/ui/views/compiled/books/views-alpha", "advantage"),
    seedCompiledBook("fixtures/ui/views/compiled/books/views-beta", "harvard"),
  ]);
  const manifestRoot = join(workspaceRoot, `compiled/collections/${COLLECTION_ID}`);
  await mkdir(manifestRoot, { recursive: true });
  await writeFile(
    join(manifestRoot, "source-manifest.json"),
    `${JSON.stringify({
      collectionId: COLLECTION_ID,
      sourceInputs: ["data/books/优势谈判.epub", "data/books/哈佛商学院谈判课.epub"],
      parserVersion: "3.0.0",
      parserConfigHash: "cfg_guide_recuration_test",
      parserFingerprint: "parser_guide_recuration_test",
      anchorResolverFingerprint: "resolver_guide_recuration_test",
      scannedAt: "2026-08-06T00:00:00.000Z",
      files: [
        {
          sourceKey: "advantage-source",
          relativePath: "data/books/优势谈判.epub",
          format: "epub",
          size: 1,
          modifiedAt: "2026-08-06T00:00:00.000Z",
          sha256: `sha256:${"a".repeat(64)}`,
          bookKey: "advantage",
          sourceGranularity: "paragraph",
          traceabilityStatus: "ready",
        },
        {
          sourceKey: "harvard-source",
          relativePath: "data/books/哈佛商学院谈判课.epub",
          format: "epub",
          size: 1,
          modifiedAt: "2026-08-06T00:00:00.000Z",
          sha256: `sha256:${"b".repeat(64)}`,
          bookKey: "harvard",
          sourceGranularity: "paragraph",
          traceabilityStatus: "ready",
        },
      ],
    })}\n`,
    "utf8",
  );
  return workspaceRoot;
}

async function seedCompiledBook(fixtureRoot: string, bookKey: string): Promise<void> {
  const destination = join(workspaceRoot, "compiled/books", bookKey);
  await cp(fixtureRoot, destination, { recursive: true });
  for (const name of ["manifest.json", "chapters.json"]) {
    const path = join(destination, name);
    const parsed = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
    await writeFile(path, `${JSON.stringify({ ...parsed, bookKey })}\n`, "utf8");
  }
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
  return completeCurationHandoff(workspaceRoot, runId);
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
    const ready = await submit(prepared.runId, [modified]);
    expect(ready.status).toBe("ready_to_publish");

    const targets = computeWorkflowTransactionTargets(
      [{ routeKey: ROUTE, collectionId: COLLECTION_ID, bookKeys: ["advantage", "harvard"], skillRelativePath: ".agents/skills/negotiation-strategy" }],
      [],
    );
    expect(targets.map((target) => target.id).filter((id) => id.startsWith("compiled-book:") || id.startsWith("book-curation:"))).toEqual([]);
  });

  it("rejects a lost update when another guide run changes authority after prepare", async () => {
    await freshFormalWorkspace();
    const first = await prepareGuideRecuration({ workspaceRoot, target: ROUTE });
    const second = await prepareGuideRecuration({ workspaceRoot, target: ROUTE });
    await confirm(first.runId);
    await confirm(second.runId);
    const firstModified = await changeCandidateSummary(first.runId, "（第一个 run）");
    const secondModified = await changeCandidateSummary(second.runId, "（第二个 run）");
    await submit(first.runId, [firstModified]);
    await submit(second.runId, [secondModified]);
    const firstCandidate = join(
      workspaceRoot,
      `.work/collections/${first.runId}/curation/collections/${ROUTE}/views/common-question-stalemate.yaml`,
    );
    const authority = join(workspaceRoot, `curation/collections/${ROUTE}/views/common-question-stalemate.yaml`);
    await cp(firstCandidate, authority);
    const result = await finalizeWorkflowRun({
      workspaceRoot,
      runId: second.runId,
      nonReceiptTargets: [],
      changeSummary: { modifiedBookKeys: [], renamedBookKeys: [], addedBookKeys: [], removedBookKeys: [], rebuildRequiredBookKeys: [] },
      checkFresh: async (run) => {
        try {
          await assertGuideAuthoritySnapshotUnchanged(workspaceRoot, run);
          return null;
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      },
      checkNoChanges: async () => null,
      writeNonReceiptCandidateFiles: async () => {
        throw new Error("stale guide run must not write a transaction candidate");
      },
      buildReport: async () => {
        throw new Error("stale guide run must not build a report");
      },
    });
    expect(result.outcome).toBe("stale");
    expect(result.run.status).toBe("stale");
  });
});
