import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WORKFLOW_RUN_SCHEMA_VERSION, type WorkflowRun } from "@bkg/schema";
import { COLLECTION_ID, ROUTE_KEY, writeFormalWorkspace } from "../curation/formal-workspace.test-support.js";
import { hashCanonical } from "../fingerprint.js";
import { createActiveCollectionFixture } from "../collection-storage/active-collection.test-support.js";
import { loadActiveCollectionContext } from "../collection-storage/active-collection.js";
import {
  CurationHandoffError,
  allowedCurationScope,
  assertCurationCompleteMatchesCandidateDiff,
  assertReadyCurationCandidateUnchanged,
  assertSubmissionMatchesRequest,
  assertSubmissionMatchesGenerationDecision,
  buildCurationRequest,
  diffCurationSnapshots,
  hashCurationTreeSnapshot,
  parseAndVerifyCurationBaseline,
  parseAndVerifyCurationRequest,
  seedCandidateCurationForUpdate,
  snapshotCurationTree,
  type CurationRequestInput,
} from "./curation-handoff.js";

let tempRoot = "";

describe("workflow v5 cutover", () => {
  it("keeps curation handoff fixtures on the active run schema", () => {
    expect(WORKFLOW_RUN_SCHEMA_VERSION).toBe(5);
  });
});

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function freshDir(prefix: string): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix));
}

async function freshWorkspace(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-curation-handoff-"));
  await writeFormalWorkspace(tempRoot);
  return tempRoot;
}

function baseRequestInput(overrides: Partial<CurationRequestInput> = {}): CurationRequestInput {
  return {
    operation: "update",
    curationScope: "source_changes",
    authoritySnapshotHash: null,
    curationProfile: "standard",
    curationDescriptorFingerprint: `sha256:${"b".repeat(64)}`,
    requiredStages: ["book-maps", "connections", "presentations", "guides", "quality-review"],
    routeKey: ROUTE_KEY,
    candidateBookPackages: [{ bookKey: "book-a", candidatePackageDir: ".work/collections/run_x/compiled/books/book-a" }],
    changedSources: { modified: ["book-a"], renamed: [], added: [], removed: [], rebuildRequired: [] },
    affectedBookKeys: ["book-a"],
    affectedChapters: [],
    chapterAnalysisRoot: null,
    previousAuthorityInventoryHash: `sha256:${"a".repeat(64)}`,
    gateProfile: "normal",
    candidateCurationRoot: ".work/collections/run_x/curation",
    requiredSelfChecks: ["connections_resolve", "no_isolated_left_unreviewed"],
    ...overrides,
  };
}

describe("buildCurationRequest", () => {
  it("requires at least one affected bookKey", () => {
    expect(() => buildCurationRequest(baseRequestInput({ affectedBookKeys: [] }))).toThrow(CurationHandoffError);
  });

  it("computes a real hash that changes when the input changes", () => {
    const requestA = buildCurationRequest(baseRequestInput());
    const requestB = buildCurationRequest(baseRequestInput({ affectedBookKeys: ["book-a", "book-b"] }));
    expect(requestA.requestHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(requestA.requestHash).not.toBe(requestB.requestHash);
  });
});

describe("assertSubmissionMatchesRequest", () => {
  const request = buildCurationRequest(baseRequestInput());

  it("accepts a submission that references the request and completes every required self-check", () => {
    expect(() =>
      assertSubmissionMatchesRequest(request, {
        requestHash: request.requestHash,
        executionMode: "local",
        provider: null,
        candidateCurationHash: `sha256:${"a".repeat(64)}`,
        modifiedFiles: [],
        selfCheckResults: [
          { checkId: "connections_resolve", passed: true, notes: "ok" },
          { checkId: "no_isolated_left_unreviewed", passed: true, notes: "ok" },
        ],
      }),
    ).not.toThrow();
  });

  it("rejects a submission referencing a stale request hash", () => {
    expect(() =>
      assertSubmissionMatchesRequest(request, {
        requestHash: `sha256:${"0".repeat(64)}`,
        executionMode: "local",
        provider: null,
        candidateCurationHash: `sha256:${"a".repeat(64)}`,
        modifiedFiles: [],
        selfCheckResults: [
          { checkId: "connections_resolve", passed: true, notes: "ok" },
          { checkId: "no_isolated_left_unreviewed", passed: true, notes: "ok" },
        ],
      }),
    ).toThrow(CurationHandoffError);
  });

  it("rejects a submission missing a required self-check", () => {
    expect(() =>
      assertSubmissionMatchesRequest(request, {
        requestHash: request.requestHash,
        executionMode: "local",
        provider: null,
        candidateCurationHash: `sha256:${"a".repeat(64)}`,
        modifiedFiles: [],
        selfCheckResults: [{ checkId: "connections_resolve", passed: true, notes: "ok" }],
      }),
    ).toThrow(/no_isolated_left_unreviewed/);
  });

  it("rejects a submission where a required self-check failed", () => {
    expect(() =>
      assertSubmissionMatchesRequest(request, {
        requestHash: request.requestHash,
        executionMode: "local",
        provider: null,
        candidateCurationHash: `sha256:${"a".repeat(64)}`,
        modifiedFiles: [],
        selfCheckResults: [
          { checkId: "connections_resolve", passed: true, notes: "ok" },
          { checkId: "no_isolated_left_unreviewed", passed: false, notes: "still isolated" },
        ],
      }),
    ).toThrow(/no_isolated_left_unreviewed/);
  });
});

describe("assertSubmissionMatchesGenerationDecision", () => {
  const run = {
    generationDecision: {
      executionMode: "local",
      provider: null,
    },
  } as Extract<WorkflowRun, { status: "awaiting_curation" }>;

  it("accepts the exact confirmed execution mode and provider", () => {
    expect(() =>
      assertSubmissionMatchesGenerationDecision(run, {
        requestHash: `sha256:${"a".repeat(64)}`,
        executionMode: "local",
        provider: null,
        candidateCurationHash: `sha256:${"a".repeat(64)}`,
        modifiedFiles: [],
        selfCheckResults: [],
      }),
    ).not.toThrow();
  });

  it("rejects remote execution after local execution was confirmed", () => {
    expect(() =>
      assertSubmissionMatchesGenerationDecision(run, {
        requestHash: `sha256:${"a".repeat(64)}`,
        executionMode: "remote",
        provider: "remote-provider",
        candidateCurationHash: `sha256:${"a".repeat(64)}`,
        modifiedFiles: [],
        selfCheckResults: [],
      }),
    ).toThrow(/已确认配置/);
  });
});

describe("parseAndVerifyCurationRequest", () => {
  it("accepts a request whose requestHash matches both its own content and the bound hash", () => {
    const request = buildCurationRequest(baseRequestInput());
    const raw = JSON.stringify(request);
    expect(parseAndVerifyCurationRequest(raw, request.requestHash)).toEqual(request);
  });

  it("rejects a request edited in place while its requestHash was left untouched", () => {
    const request = buildCurationRequest(baseRequestInput());
    const tampered = { ...request, requiredSelfChecks: [] };
    const raw = JSON.stringify(tampered);
    expect(() => parseAndVerifyCurationRequest(raw, request.requestHash)).toThrow(CurationHandoffError);
  });

  it("rejects a wholesale-replaced request that is internally consistent but doesn't match the run-bound hash", () => {
    const original = buildCurationRequest(baseRequestInput());
    const replacement = buildCurationRequest(baseRequestInput({ requiredSelfChecks: ["connections_resolve"] }));
    const raw = JSON.stringify(replacement);
    expect(() => parseAndVerifyCurationRequest(raw, original.requestHash)).toThrow(CurationHandoffError);
  });

  it("rejects malformed JSON", () => {
    expect(() => parseAndVerifyCurationRequest("not json", `sha256:${"0".repeat(64)}`)).toThrow(CurationHandoffError);
  });

  it("rejects a request that doesn't match the schema", () => {
    const raw = JSON.stringify({ not: "a curation request" });
    expect(() => parseAndVerifyCurationRequest(raw, `sha256:${"0".repeat(64)}`)).toThrow();
  });
});

describe("parseAndVerifyCurationBaseline", () => {
  const baseline = { "collections/x/connections.yaml": `sha256:${"c".repeat(64)}` };

  it("accepts a baseline whose content hash matches the bound hash", () => {
    const boundHash = hashCanonical(baseline);
    expect(parseAndVerifyCurationBaseline(JSON.stringify(baseline), boundHash)).toEqual(baseline);
  });

  it("rejects a baseline swapped for a different one after the bound hash was captured", () => {
    const boundHash = hashCanonical(baseline);
    const swapped = { "collections/x/connections.yaml": `sha256:${"d".repeat(64)}` };
    expect(() => parseAndVerifyCurationBaseline(JSON.stringify(swapped), boundHash)).toThrow(CurationHandoffError);
  });

  it("rejects malformed JSON", () => {
    expect(() => parseAndVerifyCurationBaseline("not json", `sha256:${"0".repeat(64)}`)).toThrow(CurationHandoffError);
  });

  it("rejects a baseline whose values aren't valid sha256 hashes", () => {
    const raw = JSON.stringify({ "collections/x/connections.yaml": "not-a-hash" });
    expect(() => parseAndVerifyCurationBaseline(raw, `sha256:${"0".repeat(64)}`)).toThrow();
  });
});

describe("assertReadyCurationCandidateUnchanged", () => {
  it("rejects a candidate changed after the Agent submitted its completion receipt", async () => {
    const root = await freshDir("bkg-ready-candidate-");
    tempRoot = root;
    const runId = "run_ready_candidate";
    const curationRoot = join(root, `.work/collections/${runId}/curation`);
    await mkdir(curationRoot, { recursive: true });
    await writeFile(join(curationRoot, "collection.yaml"), "name: original\n", "utf8");
    const candidateCurationHash = hashCurationTreeSnapshot(await snapshotCurationTree(curationRoot));
    await writeFile(
      join(root, `.work/collections/${runId}/curation-complete.json`),
      `${JSON.stringify({
        requestHash: `sha256:${"a".repeat(64)}`,
        executionMode: "local",
        provider: null,
        candidateCurationHash,
        modifiedFiles: ["collection.yaml"],
        selfCheckResults: [],
      })}\n`,
      "utf8",
    );

    await expect(assertReadyCurationCandidateUnchanged(root, runId)).resolves.toBeUndefined();
    await writeFile(join(curationRoot, "collection.yaml"), "name: changed after review\n", "utf8");
    await expect(assertReadyCurationCandidateUnchanged(root, runId)).rejects.toThrow(/完成验收后发生了变化/);
  });
});

describe("seedCandidateCurationForUpdate", () => {
  it("copies the Collection directory and every listed book's curation into the candidate root", async () => {
    const root = await freshWorkspace();
    await createActiveCollectionFixture({
      workspaceRoot: root,
      collectionId: COLLECTION_ID,
      routeKey: ROUTE_KEY,
      bookKey: "book-a",
      sourcePath: "data/books/book-a.epub",
      authoritySeedRoot: join(root, "curation"),
    });
    const candidateRoot = await freshDir("bkg-curation-handoff-candidate-");
    try {
      await seedCandidateCurationForUpdate(root, ROUTE_KEY, candidateRoot, ["book-a"]);

      const seededCollectionYaml = await readFile(
        join(candidateRoot, "collections", ROUTE_KEY, "collection.yaml"),
        "utf8",
      );
      const authoritativeCollectionYaml = await readFile(
        join((await loadActiveCollectionContext(root, ROUTE_KEY)).build.authorityRoot, "collections", ROUTE_KEY, "collection.yaml"),
        "utf8",
      );
      expect(seededCollectionYaml).toBe(authoritativeCollectionYaml);

      const seededBookMap = await readFile(join(candidateRoot, "books/book-a/book-map.yaml"), "utf8");
      const authoritativeBookMap = await readFile(join(root, "curation/books/book-a/book-map.yaml"), "utf8");
      expect(seededBookMap).toBe(authoritativeBookMap);
    } finally {
      await rm(candidateRoot, { recursive: true, force: true });
    }
  });
});

describe("snapshotCurationTree / diffCurationSnapshots", () => {
  it("detects added, changed, and removed files between two snapshots", async () => {
    const root = await freshDir("bkg-curation-handoff-tree-");
    try {
      await mkdir(join(root, "books/book-a"), { recursive: true });
      await writeFile(join(root, "books/book-a/book-map.yaml"), "book: a\n", "utf8");
      await writeFile(join(root, "books/book-a/keep.yaml"), "unchanged: true\n", "utf8");
      const before = await snapshotCurationTree(root);

      await writeFile(join(root, "books/book-a/book-map.yaml"), "book: a\nchanged: true\n", "utf8");
      await rm(join(root, "books/book-a/keep.yaml"));
      await writeFile(join(root, "books/book-a/new.yaml"), "brand: new\n", "utf8");
      const after = await snapshotCurationTree(root);

      const diff = diffCurationSnapshots(before, after);
      expect(diff.changed).toEqual(["books/book-a/book-map.yaml"]);
      expect(diff.added).toEqual(["books/book-a/new.yaml"]);
      expect(diff.removed).toEqual(["books/book-a/keep.yaml"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects a symlink anywhere in the candidate curation tree", async () => {
    const root = await freshDir("bkg-curation-handoff-tree-");
    try {
      await mkdir(join(root, "books/book-a"), { recursive: true });
      await writeFile(join(root, "real.yaml"), "x: 1\n", "utf8");
      const linked = await symlink(join(root, "real.yaml"), join(root, "books/book-a/link.yaml")).then(
        () => true,
        () => false,
      );
      if (!linked) return; // platform without symlink permission
      await expect(snapshotCurationTree(root)).rejects.toThrow(/symbolic link/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("allowedCurationScope", () => {
  it("scopes to the Collection directory and each affected book's directory", () => {
    expect(allowedCurationScope(ROUTE_KEY, ["book-a", "book-b"])).toEqual([
      `collections/${ROUTE_KEY}/`,
      "books/book-a/",
      "books/book-b/",
    ]);
  });
});

describe("assertCurationCompleteMatchesCandidateDiff", () => {
  const scope = allowedCurationScope(ROUTE_KEY, ["book-a"]);

  it("accepts a diff that is fully declared and within scope", () => {
    const diff = { changed: [`collections/${ROUTE_KEY}/connections.yaml`], added: [], removed: [] };
    expect(() =>
      assertCurationCompleteMatchesCandidateDiff(diff, [`collections/${ROUTE_KEY}/connections.yaml`], scope),
    ).not.toThrow();
  });

  it("rejects when a real change was not declared in modifiedFiles", () => {
    const diff = { changed: [`collections/${ROUTE_KEY}/connections.yaml`], added: [], removed: [] };
    expect(() => assertCurationCompleteMatchesCandidateDiff(diff, [], scope)).toThrow(CurationHandoffError);
  });

  it("rejects a change outside the declared Collection/Book scope even if it was declared", () => {
    const diff = { changed: ["books/book-b/book-map.yaml"], added: [], removed: [] };
    expect(() =>
      assertCurationCompleteMatchesCandidateDiff(diff, ["books/book-b/book-map.yaml"], scope),
    ).toThrow(/超出/);
  });

  it("does not complain about a declared file that turned out unchanged", () => {
    const diff = { changed: [], added: [], removed: [] };
    expect(() =>
      assertCurationCompleteMatchesCandidateDiff(diff, [`collections/${ROUTE_KEY}/connections.yaml`], scope),
    ).not.toThrow();
  });
});
