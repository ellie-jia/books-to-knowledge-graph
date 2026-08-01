import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Gate1Assessment } from "@bkg/schema";
import { afterEach, describe, expect, it } from "vitest";
import { stringify as stringifyYaml } from "yaml";
import { canonicalJsonFile } from "../canonical-json.js";
import { curationToCompileInput } from "../compile-input.js";
import {
  COLLECTION_ID,
  ROUTE_KEY,
  RESOLVER_FINGERPRINT,
  writeFormalWorkspace,
} from "../curation/formal-workspace.test-support.js";
import { Gate1InputError, computeGate1SemanticFingerprint, evaluateGate1 } from "../curation/gate-1.js";
import { loadCuration, type LoadedCuration } from "../curation/load-curation.js";
import type { AuthorityReader } from "../publication/authority-inventory.js";
import { assertCurrentGate1Passed, assertCurrentGate1PassedForPublish } from "./gate-1-binding.js";

let root = "";

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

describe("assertCurrentGate1Passed", () => {
  it("refuses formal compilation when the current Gate 1 artifacts are absent", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-gate-binding-"));
    const loaded = {
      collection: { id: "019d02d4-8a10-7a68-bc37-12825b7b3caa" },
    } as LoadedCuration;

    await expect(assertCurrentGate1Passed(root, loaded)).rejects.toThrow(
      /Gate 1 assessment 与 report/,
    );
  });
});

async function freshWorkspace(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), "bkg-gate-binding-publish-"));
  await writeFormalWorkspace(root);
  return root;
}

async function loadOriginal(workspaceRoot: string): Promise<LoadedCuration> {
  return loadCuration(workspaceRoot, ROUTE_KEY, { anchorResolverFingerprint: RESOLVER_FINGERPRINT });
}

function baseAssessment(loaded: LoadedCuration, overrides: Partial<Gate1Assessment> = {}): Gate1Assessment {
  return {
    schemaVersion: 1,
    gateProfile: "negotiation-demo-v1",
    collectionId: COLLECTION_ID,
    routeKey: ROUTE_KEY,
    curationFingerprint: loaded.curationFingerprint,
    gate1SemanticFingerprint: computeGate1SemanticFingerprint(loaded),
    attempt: 1,
    connections: loaded.connections.connections.map((connection) => ({
      connectionKey: connection.key,
      relationTypeSupportedBySources: true,
      endpointMeaningVerified: { from: true, to: true },
      incrementalContribution: { verified: true, kinds: ["mechanism"], explanation: "占位增量说明。" },
      explanationStatesIncrement: true,
    })),
    executablePath: null,
    ...overrides,
  };
}

async function writeWorkArtifacts(
  workspaceRoot: string,
  assessment: Gate1Assessment,
  report: unknown,
): Promise<void> {
  const workDir = join(workspaceRoot, ".work", "collections", COLLECTION_ID);
  await mkdir(workDir, { recursive: true });
  await writeFile(join(workDir, "gate-1-assessment.yaml"), stringifyYaml(assessment), "utf8");
  await writeFile(join(workDir, "gate-1-report.json"), canonicalJsonFile(report), "utf8");
}

describe("assertCurrentGate1PassedForPublish", () => {
  it("refuses publication when the current Gate 1 artifacts are absent", async () => {
    const workspaceRoot = await freshWorkspace();
    const loaded = await loadOriginal(workspaceRoot);
    const projected = curationToCompileInput(loaded);

    await expect(
      assertCurrentGate1PassedForPublish(workspaceRoot, loaded, projected, "normal"),
    ).rejects.toThrow(/Gate 1 assessment 与 report/);
  });

  it("uses the exact-fingerprint fast path when it matches, and surfaces its own failures", async () => {
    const workspaceRoot = await freshWorkspace();
    const loaded = await loadOriginal(workspaceRoot);
    const projected = curationToCompileInput(loaded);
    const assessment = baseAssessment(loaded);
    const report = evaluateGate1(loaded, assessment);
    await writeWorkArtifacts(workspaceRoot, assessment, report);

    // writeFormalWorkspace's fixture only has 2 items / 1 connection, so it can never clear the
    // negotiation-demo-v1 floor (12 nodes / 3 cross-book edges) — a deliberate, always-available
    // failure signal that proves *this* function's own report-comparison path ran, not the
    // drift-aware fallback (whose error text is worded differently, asserted below).
    await expect(
      assertCurrentGate1PassedForPublish(workspaceRoot, loaded, projected, "normal"),
    ).rejects.toThrow(/^Gate 1 未通过：.*demo_release_floor|negotiation-demo-v1/s);
  });

  it("rejects a stale report even when curationFingerprint still matches (fast path integrity)", async () => {
    const workspaceRoot = await freshWorkspace();
    const loaded = await loadOriginal(workspaceRoot);
    const projected = curationToCompileInput(loaded);
    const assessment = baseAssessment(loaded);
    await writeWorkArtifacts(workspaceRoot, assessment, { stale: true });

    await expect(
      assertCurrentGate1PassedForPublish(workspaceRoot, loaded, projected, "normal"),
    ).rejects.toThrow(/report 与当前 assessment/);
  });

  it("uses the supplied immutable reader instead of re-reading changed Gate 1 files from disk", async () => {
    const workspaceRoot = await freshWorkspace();
    const loaded = await loadOriginal(workspaceRoot);
    const projected = curationToCompileInput(loaded);
    const assessment = baseAssessment(loaded);
    const report = evaluateGate1(loaded, assessment);
    const workPrefix = `.work/collections/${COLLECTION_ID}`;
    const snapshot = new Map<string, string>([
      [`${workPrefix}/gate-1-assessment.yaml`, stringifyYaml(assessment)],
      [`${workPrefix}/gate-1-report.json`, canonicalJsonFile(report)],
    ]);
    const reader: AuthorityReader = {
      async readText(path) {
        const value = snapshot.get(path);
        if (value === undefined) throw new Error(`unexpected read: ${path}`);
        return value;
      },
      async list() {
        return [];
      },
    };
    await writeWorkArtifacts(workspaceRoot, assessment, { stale: true });

    await expect(
      assertCurrentGate1PassedForPublish(workspaceRoot, loaded, projected, "normal", reader),
    ).rejects.toThrow(/^Gate 1 未通过：/);
  });

  it("falls back to the drift-aware adapter when curationFingerprint no longer matches but the semantic fingerprint still does", async () => {
    const workspaceRoot = await freshWorkspace();
    const loaded = await loadOriginal(workspaceRoot);
    const projected = curationToCompileInput(loaded);
    // A deliberately wrong curationFingerprint is the simplest way to force evaluateGate1's exact
    // match to fail without hand-constructing a real anchor migration on disk; the semantic
    // fingerprint (computed for real from `loaded`) still matches, so the fallback should engage.
    const assessment = baseAssessment(loaded, { curationFingerprint: `sha256:${"9".repeat(64)}` });
    await writeWorkArtifacts(workspaceRoot, assessment, { irrelevant: "the fallback path never reads this" });

    await expect(
      assertCurrentGate1PassedForPublish(workspaceRoot, loaded, projected, "normal"),
    ).rejects.toThrow(/^Gate 1（漂移感知绑定）未通过：/);
  });

  it("propagates Gate1InputError uncaught when the semantic fingerprint also fails to match", async () => {
    const workspaceRoot = await freshWorkspace();
    const loaded = await loadOriginal(workspaceRoot);
    const projected = curationToCompileInput(loaded);
    const assessment = baseAssessment(loaded, {
      curationFingerprint: `sha256:${"9".repeat(64)}`,
      gate1SemanticFingerprint: `sha256:${"8".repeat(64)}`,
    });
    await writeWorkArtifacts(workspaceRoot, assessment, {});

    await expect(
      assertCurrentGate1PassedForPublish(workspaceRoot, loaded, projected, "normal"),
    ).rejects.toThrow(Gate1InputError);
  });

  it("propagates Gate1InputError when mode=degraded is claimed but nothing was actually isolated", async () => {
    const workspaceRoot = await freshWorkspace();
    const loaded = await loadOriginal(workspaceRoot);
    const projected = curationToCompileInput(loaded);
    const assessment = baseAssessment(loaded, { curationFingerprint: `sha256:${"9".repeat(64)}` });
    await writeWorkArtifacts(workspaceRoot, assessment, {});

    await expect(
      assertCurrentGate1PassedForPublish(workspaceRoot, loaded, projected, "degraded"),
    ).rejects.toThrow(Gate1InputError);
  });
});
