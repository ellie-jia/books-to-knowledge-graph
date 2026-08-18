import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { agentCurationProgressSchema } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import { hashCanonical } from "../fingerprint.js";
import { connectionDispositionRelativePath } from "../agent-curation/connection-disposition.js";
import { assertConnectionDispositionAuthoritySnapshot } from "./workflow-publication.js";

let root = "";

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

async function writeJson(relativePath: string, value: unknown): Promise<void> {
  const absolutePath = join(root, ...relativePath.split("/"));
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, canonicalJsonFile(value), "utf8");
}

describe("workflow publication connection receipt path", () => {
  it("reads the receipt from the workspace-rooted canonical path", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-workflow-publication-"));
    const runId = `run_${"a".repeat(32)}`;
    const sha = `sha256:${"b".repeat(64)}`;
    const progress = agentCurationProgressSchema.parse({
      schemaVersion: 1,
      runId,
      requestHash: sha,
      profile: "standard",
      requiredStages: ["book-maps", "connections", "presentations", "guides", "quality-review"],
      currentStageIndex: 0,
      completedStageHashes: [],
      revision: 0,
      previousHash: null,
    });
    const receiptContent = {
      schemaVersion: 2 as const,
      mode: "exhaustive" as const,
      deterministicCandidateSetHash: sha,
      finalCandidateSetHash: sha,
      agentSupplementThemePairs: [],
      priorAuthoritySnapshotHash: hashCanonical([]),
      dispositions: [],
      acceptedRelations: [],
    };

    await writeJson(`.work/collections/${runId}/agent-curation/progress.json`, progress);
    await writeJson(connectionDispositionRelativePath(runId), {
      ...receiptContent,
      receiptHash: hashCanonical(receiptContent),
    });

    await expect(
      assertConnectionDispositionAuthoritySnapshot(root, { runId }, []),
    ).resolves.toBeUndefined();

    await expect(
      readFile(join(root, connectionDispositionRelativePath(runId)), "utf8"),
    ).resolves.toContain('"receiptHash"');
  });
});
