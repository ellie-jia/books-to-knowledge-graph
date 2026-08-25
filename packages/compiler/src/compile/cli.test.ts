import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BOOK_A_ANCHORS,
  BOOK_B_ANCHORS,
  RESOLVER_FINGERPRINT,
  ROUTE_KEY,
  buildAnchors,
  rewriteFormalCurationLockIdentity,
  writeFormalWorkspace,
  type BuiltAnchor,
  type WorkspaceOptions,
} from "../curation/formal-workspace.test-support.js";
import { DIST_DATA_DIR, DIST_SKILLS_DIR } from "../paths.js";
import { canonicalJsonFile } from "../canonical-json.js";
import { buildGenerationRequest } from "../workflow/generation-request.js";
import { createRun, generateRunId, runDirectoryRelativePath } from "../workflow/run-store.js";
import { withPublicationWriteLock } from "../publication/publication-lock.js";
import { deriveRewrittenBookKeys, main, parseBookQualifiedAnchorConfirmations, parseWorkflowInvocation, renderWorkflowResponse, type CompileCliDeps, type WorkflowCliResponse } from "./cli.js";

/**
 * BOOK_A_ANCHORS/BOOK_B_ANCHORS 各只有 2 段极短占位正文，真实 2% 可携带引文预算下
 * 会被自己的唯一 source label 整段引用超支（Task 8 起 buildDistData 会为此拒绝编译）。
 * 附加几段不被任何 source label 引用的填充正文，让书的体量贴近真实书籍比例——
 * 只在追加后重新计算哈希链，不改动原本两段的 anchorId/textHash。
 */
function withFiller(anchors: readonly BuiltAnchor[], letter: string): BuiltAnchor[] {
  const base = anchors.map((anchor) => ({
    documentRef: anchor.documentRef,
    chapterKey: anchor.chapterKey,
    text: anchor.text,
  }));
  const filler = Array.from({ length: 4 }, (_, index) => ({
    documentRef: anchors[0]!.documentRef,
    chapterKey: anchors[0]!.chapterKey,
    text: `占位填充段落 ${letter}${index + 1}：本段仅用于撑起正文规模，使可携带引文预算的比例换算贴近真实书籍量级，不属于任何策展来源，也不会被任何 source label 引用。`.repeat(3),
  }));
  return buildAnchors([...base, ...filler]);
}

const WORKSPACE_WITH_BUDGET_HEADROOM: WorkspaceOptions = {
  bookAAnchors: withFiller(BOOK_A_ANCHORS, "A"),
  bookBAnchors: withFiller(BOOK_B_ANCHORS, "B"),
};

const FIXTURE_WORKSPACE = "fixtures/ui/minimal";
const FIXTURE_ROUTE = "fixture-collection--f00001";
/** build/update read --workspace from argv directly (product-spec §8.1); no filesystem access happens in this task's tests, so any absolute path is fine. */
const ABS_WORKSPACE = "/tmp/bkg-cli-grammar-fixture-workspace";
const RUN_ID = `run_${"1".repeat(32)}`;

let root = "";
let staging = "";

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  if (staging) await rm(staging, { recursive: true, force: true });
  root = "";
  staging = "";
});

async function freshRoot(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), "bkg-compile-e1-root-"));
  return root;
}

async function freshStaging(): Promise<string> {
  staging = await mkdtemp(join(tmpdir(), "bkg-compile-e1-staging-"));
  return staging;
}

const fakeResolverFingerprint = async (): Promise<string> => RESOLVER_FINGERPRINT;
const fakeGate1Passed: CompileCliDeps["assertGate1Passed"] = async () => {};
const fakeGate1PassedForPublish: CompileCliDeps["assertGate1PassedForPublish"] = async () => {};

function compileDeps(
  workspaceRoot: string,
  overrides: Partial<CompileCliDeps> = {},
): CompileCliDeps {
  return {
    workspaceRoot,
    getAnchorResolverFingerprint: fakeResolverFingerprint,
    assertGate1Passed: fakeGate1Passed,
    assertGate1PassedForPublish: fakeGate1PassedForPublish,
    ...overrides,
  };
}

/** main() 只用 console.log/console.error 通信；测试用 spy 把它们捕获成字符串。 */
async function run(
  argv: readonly string[],
  deps: CompileCliDeps,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const code = await main(argv, deps);
    return {
      code,
      stdout: logSpy.mock.calls.map((call) => call.join(" ")).join("\n"),
      stderr: errorSpy.mock.calls.map((call) => call.join(" ")).join("\n"),
    };
  } finally {
    logSpy.mockRestore();
    errorSpy.mockRestore();
  }
}

describe("deriveRewrittenBookKeys", () => {
  it("includes Book curation changed only by semantic recuration", () => {
    expect(deriveRewrittenBookKeys(
      [],
      [
        "books/advantage/book-map.yaml",
        "books/harvard/chapter-digests/ch01.yaml",
        "collections/negotiation/connections.yaml",
      ],
      ["advantage", "harvard"],
    )).toEqual(["advantage", "harvard"]);
  });

  it("unions source rebuilds with curation changes and ignores books outside the run", () => {
    expect(deriveRewrittenBookKeys(
      ["advantage"],
      ["books/harvard/book-map.yaml", "books/unrelated/book-map.yaml"],
      ["advantage", "harvard"],
    )).toEqual(["advantage", "harvard"]);
  });

  it("does not turn Collection-only curation into Book transaction targets", () => {
    expect(deriveRewrittenBookKeys(
      [],
      ["collections/negotiation/views/overview.yaml"],
      ["advantage", "harvard"],
    )).toEqual([]);
  });
});

describe("book-qualified anchor confirmations", () => {
  it("keeps different and same-named labels isolated by book", () => {
    const parsed = parseBookQualifiedAnchorConfirmations([
      "advantage:opening-price",
      "harvard:opening-price",
      "harvard:audience-effect",
    ]);
    expect([...parsed.entries()]).toEqual([
      ["advantage", ["opening-price"]],
      ["harvard", ["opening-price", "audience-effect"]],
    ]);
  });

  it("rejects unqualified and duplicate confirmations", () => {
    expect(() => parseBookQualifiedAnchorConfirmations(["opening-price"])).toThrow(/<bookKey>:<sourceLabel>/);
    expect(() => parseBookQualifiedAnchorConfirmations(["advantage:opening-price", "advantage:opening-price"])).toThrow(/不得重复/);
  });
});

describe("skill-eval argv grammar", () => {
  it("rejects unknown args, relative workspaces, and missing --json", async () => {
    const deps = compileDeps(ABS_WORKSPACE);
    const unknown = await run(["skill-eval", "inspect", "--workspace", ABS_WORKSPACE, "--run", RUN_ID, "--wat", "x", "--json"], deps);
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain("未知参数 --wat");

    const relative = await run(["skill-eval", "inspect", "--workspace", ".", "--run", RUN_ID, "--json"], deps);
    expect(relative.code).toBe(1);
    expect(relative.stderr).toContain("必须是绝对路径");

    const missingJson = await run(["skill-eval", "inspect", "--workspace", ABS_WORKSPACE, "--run", RUN_ID], deps);
    expect(missingJson.code).toBe(1);
    expect(missingJson.stderr).toContain("必须显式传入 --json");
  });

  it("accepts the required run/case/attempt/phase flags for attest-isolation", async () => {
    const deps = compileDeps(ABS_WORKSPACE);
    const result = await run(["skill-eval", "attest-isolation", "--workspace", ABS_WORKSPACE, "--run", RUN_ID, "--case", "case-a", "--attempt", "1", "--phase", "producer", "--json"], deps);
    expect(result.code).toBe(1);
    expect(result.stderr).not.toContain("不允许 --run");
    expect(result.stderr).toContain("缺失");
  });

  it("keeps inspect/validate/complete strict while allowing their --run", async () => {
    const deps = compileDeps(ABS_WORKSPACE);
    for (const command of ["inspect", "validate", "complete"] as const) {
      const result = await run(["skill-eval", command, "--workspace", ABS_WORKSPACE, "--run", RUN_ID, "--json", "--extra"], deps);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("未知参数 --extra");
    }
  });
});

describe("compile staging", () => {
  it("compiles the formal route into a staging directory", async () => {
    const workspaceRoot = await freshRoot();
    await writeFormalWorkspace(workspaceRoot, WORKSPACE_WITH_BUDGET_HEADROOM);
    const stagingDir = await freshStaging();
    const deps = compileDeps(workspaceRoot);

    const { code } = await run(["staging", "--route", ROUTE_KEY, "--staging", stagingDir], deps);
    expect(code).toBe(0);
    await expect(
      stat(join(stagingDir, DIST_DATA_DIR, "collections", ROUTE_KEY, "nodes.json")),
    ).resolves.toBeTruthy();
    for (const relativePath of [
      "knowledge-canvas.json",
      "views/index.json",
      "views/overview.json",
    ]) {
      await expect(
        stat(join(stagingDir, DIST_DATA_DIR, "collections", ROUTE_KEY, relativePath)),
      ).resolves.toBeTruthy();
    }
  });

  it("writes Skill outputs and their logical outlets into the emitted registry", async () => {
    const workspaceRoot = await freshRoot();
    await writeFormalWorkspace(workspaceRoot, WORKSPACE_WITH_BUDGET_HEADROOM);
    const stagingDir = await freshStaging();
    expect(
      await main(
        ["staging", "--route", ROUTE_KEY, "--staging", stagingDir],
        compileDeps(workspaceRoot),
      ),
    ).toBe(0);
    await expect(
      stat(join(stagingDir, DIST_SKILLS_DIR, ROUTE_KEY, "references/index.json")),
    ).resolves.toBeTruthy();
    const registry = JSON.parse(
      await readFile(
        join(stagingDir, DIST_DATA_DIR, "collections", ROUTE_KEY, "excerpt-registry.json"),
        "utf8",
      ),
    ) as { books: Array<{ entries: Array<{ usedBy: string[] }> }> };
    const usedBy = registry.books.flatMap((book) => book.entries).flatMap((entry) => entry.usedBy);
    expect(usedBy).toContain(`dist/skills/${ROUTE_KEY}/references/index.json`);
    expect(usedBy.some((usage) => usage.startsWith("agent-skill:") && usage.endsWith("/references/index.json"))).toBe(true);
  });

  it("does not keep the old e1 command as an alias", async () => {
    const workspaceRoot = await freshRoot();
    await writeFormalWorkspace(workspaceRoot, WORKSPACE_WITH_BUDGET_HEADROOM);
    const stagingDir = await freshStaging();
    const { code, stderr } = await run(
      ["e1", "--route", ROUTE_KEY, "--staging", stagingDir],
      compileDeps(workspaceRoot),
    );
    expect(code).toBe(1);
    expect(stderr).toContain("未知命令");
  });

  it("resolves a relative staging path from the workspace, never process cwd", async () => {
    const workspaceRoot = await freshRoot();
    await writeFormalWorkspace(workspaceRoot, WORKSPACE_WITH_BUDGET_HEADROOM);

    expect(
      await main(
        ["staging", "--route", ROUTE_KEY, "--staging", ".work/staging/e1"],
        compileDeps(workspaceRoot),
      ),
    ).toBe(0);
    await expect(
      stat(
        join(
          workspaceRoot,
          ".work/staging/e1",
          DIST_DATA_DIR,
          "collections",
          ROUTE_KEY,
          "nodes.json",
        ),
      ),
    ).resolves.toBeTruthy();
  });

  it("preserves declared book order as the stable visual identity", async () => {
    const workspaceRoot = await freshRoot();
    await writeFormalWorkspace(workspaceRoot, {
      ...WORKSPACE_WITH_BUDGET_HEADROOM,
      collectionBookKeys: ["book-b", "book-a"],
    });
    const stagingDir = await freshStaging();

    expect(
      await main(
        ["staging", "--route", ROUTE_KEY, "--staging", stagingDir],
        compileDeps(workspaceRoot),
      ),
    ).toBe(0);
    const bookA = JSON.parse(
      await readFile(join(stagingDir, DIST_DATA_DIR, "books/book-a.json"), "utf8"),
    ) as { displayIndex: number; colorToken: string };
    const bookB = JSON.parse(
      await readFile(join(stagingDir, DIST_DATA_DIR, "books/book-b.json"), "utf8"),
    ) as { displayIndex: number; colorToken: string };
    expect(bookB).toMatchObject({ displayIndex: 1, colorToken: "book-1" });
    expect(bookA).toMatchObject({ displayIndex: 2, colorToken: "book-2" });
  });

  it("rejects duplicate route arguments instead of overwriting the same Collection", async () => {
    const workspaceRoot = await freshRoot();
    await writeFormalWorkspace(workspaceRoot, WORKSPACE_WITH_BUDGET_HEADROOM);
    const stagingDir = await freshStaging();
    const { code, stderr } = await run(
      [
        "staging",
        "--route",
        ROUTE_KEY,
        "--route",
        ROUTE_KEY,
        "--staging",
        stagingDir,
      ],
      compileDeps(workspaceRoot),
    );
    expect(code).toBe(1);
    expect(stderr).toContain("--route 不得重复");
  });

  it("builds every requested Collection into one complete index", async () => {
    const workspaceRoot = await freshRoot();
    await writeFormalWorkspace(workspaceRoot, WORKSPACE_WITH_BUDGET_HEADROOM);
    const secondRoute = "curation-test-two--a00002";
    const firstDir = join(workspaceRoot, "curation/collections", ROUTE_KEY);
    const secondDir = join(workspaceRoot, "curation/collections", secondRoute);
    await cp(firstDir, secondDir, { recursive: true });
    const collectionPath = join(secondDir, "collection.yaml");
    const secondCollection = (await readFile(collectionPath, "utf8"))
      .replace(
        /^id: .+$/m,
        "id: 019c1e7a-4db2-7a68-bc37-12825b7b3c9b",
      )
      .replace(/^name: .+$/m, "name: Curation Test Collection Two");
    await writeFile(collectionPath, secondCollection, "utf8");
    await rewriteFormalCurationLockIdentity(
      workspaceRoot,
      secondRoute,
      "019c1e7a-4db2-7a68-bc37-12825b7b3c9b",
    );
    const stagingDir = await freshStaging();

    const incomplete = await run(
      ["staging", "--route", ROUTE_KEY, "--staging", stagingDir],
      compileDeps(workspaceRoot),
    );
    expect(incomplete.code).toBe(1);
    expect(incomplete.stderr).toContain("全部 Collection");

    expect(
      await main(
        [
          "staging",
          "--route",
          ROUTE_KEY,
          "--route",
          secondRoute,
          "--staging",
          stagingDir,
        ],
        compileDeps(workspaceRoot),
      ),
    ).toBe(0);
    const index = JSON.parse(
      await readFile(join(stagingDir, DIST_DATA_DIR, "index.json"), "utf8"),
    ) as { collections: Array<{ routeKey: string }> };
    expect(index.collections.map((entry) => entry.routeKey).sort()).toEqual(
      [ROUTE_KEY, secondRoute].sort(),
    );
    await expect(
      stat(join(stagingDir, DIST_DATA_DIR, "collections", ROUTE_KEY, "nodes.json")),
    ).resolves.toBeTruthy();
    await expect(
      stat(join(stagingDir, DIST_DATA_DIR, "collections", secondRoute, "nodes.json")),
    ).resolves.toBeTruthy();
  });

  it("passes the live resolver fingerprint into loadCuration", async () => {
    /** 缺了它 loadCuration 会拿 undefined 去比对 lock 的 anchorResolverFingerprint，
        于是每条来源都被判成"已过期"。 */
    const workspaceRoot = await freshRoot();
    await writeFormalWorkspace(workspaceRoot, WORKSPACE_WITH_BUDGET_HEADROOM);
    const stagingDir = await freshStaging();
    const seen: string[] = [];
    const deps = compileDeps(workspaceRoot, {
      getAnchorResolverFingerprint: async () => {
        seen.push("called");
        return RESOLVER_FINGERPRINT;
      },
    });
    await main(["staging", "--route", ROUTE_KEY, "--staging", stagingDir], deps);
    expect(seen).toEqual(["called"]);
  });

  it("requires the current formal curation to pass Gate 1 before compiling", async () => {
    const workspaceRoot = await freshRoot();
    await writeFormalWorkspace(workspaceRoot, WORKSPACE_WITH_BUDGET_HEADROOM);
    const stagingDir = await freshStaging();
    const seen: string[] = [];
    const deps = compileDeps(workspaceRoot, {
      assertGate1Passed: async (_root, loaded) => {
        seen.push(loaded.curationFingerprint);
        throw new Error("stale Gate 1 report");
      },
    });

    const { code, stderr } = await run(
      ["staging", "--route", ROUTE_KEY, "--staging", stagingDir],
      deps,
    );
    expect(code).toBe(1);
    expect(stderr).toContain("stale Gate 1 report");
    expect(seen).toHaveLength(1);
  });

  it("uses authoritative identity ledgers as the candidate baseline", async () => {
    const workspaceRoot = await freshRoot();
    await writeFormalWorkspace(workspaceRoot, WORKSPACE_WITH_BUDGET_HEADROOM);
    const pinned = `sha256:${"9".repeat(64)}`;
    await writeFile(
      join(workspaceRoot, "curation/books/book-a/identity.lock.json"),
      `${JSON.stringify({
        schemaVersion: 1,
        publishedKeys: {
          items: {
            "core-concept-item": {
              status: "active",
              firstPublishedManifestHash: pinned,
            },
          },
          relations: {},
          sources: {},
          presentations: {},
        },
      })}\n`,
      "utf8",
    );
    const stagingDir = await freshStaging();
    const deps = compileDeps(workspaceRoot);

    expect(await main(["staging", "--route", ROUTE_KEY, "--staging", stagingDir], deps)).toBe(0);
    const candidate = JSON.parse(
      await readFile(
        join(stagingDir, "identity-next/books/book-a/identity.lock.next.json"),
        "utf8",
      ),
    ) as {
      publishedKeys: {
        items: Record<string, { firstPublishedManifestHash: string }>;
      };
    };
    expect(
      candidate.publishedKeys.items["core-concept-item"]!.firstPublishedManifestHash,
    ).toBe(pinned);
  });

  it("fails when the lock was migrated under a different resolver fingerprint", async () => {
    const workspaceRoot = await freshRoot();
    await writeFormalWorkspace(workspaceRoot);
    const stagingDir = await freshStaging();
    const deps = compileDeps(workspaceRoot, {
      getAnchorResolverFingerprint: async () => "resolver_000000000000",
    });
    const code = await main(["staging", "--route", ROUTE_KEY, "--staging", stagingDir], deps);
    expect(code).toBe(1);
  });

  it("refuses a synthetic fixture on the formal route without --allow-fixture", async () => {
    const stagingDir = await freshStaging();
    const deps = compileDeps(FIXTURE_WORKSPACE);
    expect(await main(["staging", "--route", FIXTURE_ROUTE, "--staging", stagingDir], deps)).toBe(1);
  });

  it("says clearly that staging is not a publish", async () => {
    const workspaceRoot = await freshRoot();
    await writeFormalWorkspace(workspaceRoot, WORKSPACE_WITH_BUDGET_HEADROOM);
    const stagingDir = await freshStaging();
    const deps = compileDeps(workspaceRoot);
    const { stdout } = await run(["staging", "--route", ROUTE_KEY, "--staging", stagingDir], deps);
    expect(stdout).toContain("staging");
    expect(stdout).not.toContain("published");
  });

  it("fails loudly when a source label is isolated, and names D3 as the owner", async () => {
    const workspaceRoot = await freshRoot();
    await writeFormalWorkspace(workspaceRoot, { bookALockOverrides: { status: "changed" } });
    const stagingDir = await freshStaging();
    const deps = compileDeps(workspaceRoot);
    const { code, stderr } = await run(["staging", "--route", ROUTE_KEY, "--staging", stagingDir], deps);
    expect(code).toBe(1);
    expect(stderr).toContain("P0-D3");
  });

  it("prepares a real build run instead of returning the former placeholder", async () => {
    const workspaceRoot = await freshRoot();
    await mkdir(join(workspaceRoot, "data/books"), { recursive: true });
    await writeFile(join(workspaceRoot, "data/books/x.epub"), "epub-candidate", "utf8");
    expect(
      await main(
        ["build", "--input", "data/books/x.epub", "--skill-name", "test-skill", "--workspace", workspaceRoot],
        compileDeps(workspaceRoot),
      ),
    ).toBe(0);
  });

  it("cannot read while an exclusive publication lock is held, and succeeds once it is released", async () => {
    const workspaceRoot = await freshRoot();
    await writeFormalWorkspace(workspaceRoot, WORKSPACE_WITH_BUDGET_HEADROOM);
    const stagingDir = await freshStaging();
    const deps = compileDeps(workspaceRoot);

    let signalHeld!: () => void;
    const held = new Promise<void>((resolvePromise) => {
      signalHeld = resolvePromise;
    });
    let releaseHold!: () => void;
    const canRelease = new Promise<void>((resolvePromise) => {
      releaseHold = resolvePromise;
    });

    const publish = withPublicationWriteLock(workspaceRoot, async () => {
      signalHeld();
      await canRelease;
    });
    await held;

    const blocked = await run(["staging", "--route", ROUTE_KEY, "--staging", stagingDir], deps);
    expect(blocked.code).toBe(1);
    expect(blocked.stderr).toMatch(/publication/i);

    releaseHold();
    await publish;

    const succeeded = await run(["staging", "--route", ROUTE_KEY, "--staging", stagingDir], deps);
    expect(succeeded.code).toBe(0);
  });
});

describe("parseWorkflowInvocation — the four legal forms (product-spec §8.1)", () => {
  it("build prepare: a single --input", () => {
    const invocation = parseWorkflowInvocation("build", ["--input", "data/books/x.epub", "--skill-name", "test-skill", "--workspace", ABS_WORKSPACE]);
    expect(invocation).toEqual({
      mode: "prepare",
      operation: "build",
      inputs: ["data/books/x.epub"],
      skillName: "test-skill",
      candidateSeedRoot: null,
      workspaceRoot: ABS_WORKSPACE,
      json: false,
    });
  });

  it("build prepare: repeated --input", () => {
    const invocation = parseWorkflowInvocation("build", [
      "--input",
      "data/books/a.epub",
      "--input",
      "data/books/b.epub",
      "--skill-name",
      "test-skill",
      "--workspace",
      ABS_WORKSPACE,
      "--json",
    ]);
    expect(invocation).toEqual({
      mode: "prepare",
      operation: "build",
      inputs: ["data/books/a.epub", "data/books/b.epub"],
      skillName: "test-skill",
      candidateSeedRoot: null,
      workspaceRoot: ABS_WORKSPACE,
      json: true,
    });
  });

  it("build resume", () => {
    const invocation = parseWorkflowInvocation("build", ["--resume", RUN_ID, "--workspace", ABS_WORKSPACE]);
    expect(invocation).toEqual({ mode: "resume", operation: "build", runId: RUN_ID, workspaceRoot: ABS_WORKSPACE, json: false });
  });

  it("update prepare: --target alone (sourceInputs reused from the authoritative SourceManifest)", () => {
    const invocation = parseWorkflowInvocation("update", ["--target", "negotiation-strategy--a13f2c", "--workspace", ABS_WORKSPACE]);
    expect(invocation).toEqual({
      mode: "prepare",
      operation: "update",
      target: "negotiation-strategy--a13f2c",
      inputs: [],
      rebuildBookKeys: [],
      recurateGuides: false,
      workspaceRoot: ABS_WORKSPACE,
      json: false,
    });
  });

  it("update prepare: --target with --input and repeated --rebuild", () => {
    const invocation = parseWorkflowInvocation("update", [
      "--target",
      "negotiation-strategy--a13f2c",
      "--input",
      "data/books/negotiation",
      "--rebuild",
      "advantage",
      "--rebuild",
      "harvard",
      "--workspace",
      ABS_WORKSPACE,
    ]);
    expect(invocation).toEqual({
      mode: "prepare",
      operation: "update",
      target: "negotiation-strategy--a13f2c",
      inputs: ["data/books/negotiation"],
      rebuildBookKeys: ["advantage", "harvard"],
      recurateGuides: false,
      workspaceRoot: ABS_WORKSPACE,
      json: false,
    });
  });

  it("update resume", () => {
    const invocation = parseWorkflowInvocation("update", ["--resume", RUN_ID, "--workspace", ABS_WORKSPACE, "--json"]);
    expect(invocation).toEqual({ mode: "resume", operation: "update", runId: RUN_ID, workspaceRoot: ABS_WORKSPACE, json: true });
  });
});

describe("parseWorkflowInvocation — illegal forms all reject, none create a run", () => {
  it.each<[string, readonly string[], RegExp]>([
    [
      "build: --input and --resume together (prepare/resume mutually exclusive)",
      ["build", "--input", "x", "--skill-name", "test-skill", "--resume", RUN_ID, "--workspace", ABS_WORKSPACE],
      /互斥/,
    ],
    [
      "update: --target and --resume together (prepare/resume mutually exclusive)",
      ["update", "--target", "t", "--resume", RUN_ID, "--workspace", ABS_WORKSPACE],
      /互斥/,
    ],
    [
      "build: --rebuild is not a build flag at all",
      ["build", "--input", "x", "--rebuild", "k", "--workspace", ABS_WORKSPACE],
      /未知参数/,
    ],
    [
      "update: --resume and --rebuild together",
      ["update", "--resume", RUN_ID, "--rebuild", "k", "--workspace", ABS_WORKSPACE],
      /互斥/,
    ],
    [
      "update: duplicate --rebuild value",
      ["update", "--target", "t", "--rebuild", "k", "--rebuild", "k", "--workspace", ABS_WORKSPACE],
      /重复值/,
    ],
    ["build: relative --workspace", ["build", "--input", "x", "--skill-name", "test-skill", "--workspace", "relative/path"], /绝对路径/],
    ["build: missing --input and --resume both", ["build", "--workspace", ABS_WORKSPACE], /--input.*--resume/],
    ["update: missing --target and --resume both", ["update", "--workspace", ABS_WORKSPACE], /--target/],
    [
      "build: --resume with no run id value",
      ["build", "--resume", "--workspace", ABS_WORKSPACE],
      /缺少参数值/,
    ],
    [
      "build: unknown flag",
      ["build", "--input", "x", "--skill-name", "test-skill", "--foo", "bar", "--workspace", ABS_WORKSPACE],
      /未知参数/,
    ],
    [
      "build: duplicate --workspace (singleton)",
      ["build", "--input", "x", "--skill-name", "test-skill", "--workspace", ABS_WORKSPACE, "--workspace", ABS_WORKSPACE],
      /不得重复/,
    ],
    [
      "update: duplicate --target (singleton)",
      ["update", "--target", "t", "--target", "t", "--workspace", ABS_WORKSPACE],
      /不得重复/,
    ],
    ["build: missing --workspace entirely", ["build", "--input", "x"], /--workspace/],
  ])("%s", async (_label, argv, messagePattern) => {
    const { code, stdout, stderr } = await run(argv, compileDeps(ABS_WORKSPACE));
    expect(code).not.toBe(0);
    expect(stdout + stderr).toMatch(messagePattern);
  });
});

describe("compile build/update — --json only switches the renderer, never state or exit code", () => {
  async function buildWorkspace(json: boolean) {
    const workspaceRoot = await freshRoot();
    await mkdir(join(workspaceRoot, "data/books"), { recursive: true });
    await writeFile(join(workspaceRoot, "data/books/x.epub"), "epub-candidate", "utf8");
    return run(
      ["build", "--input", "data/books/x.epub", "--skill-name", "test-skill", "--workspace", workspaceRoot, ...(json ? ["--json"] : [])],
      compileDeps(workspaceRoot),
    );
  }

  it("returns a successful waiting state in both render modes", async () => {
    const plain = await buildWorkspace(false);
    const json = await buildWorkspace(true);
    expect(json.code).toBe(plain.code);
    expect(json.code).toBe(0);
  });

  it("--json stdout is exactly one canonical JSON object with the expected shape", async () => {
    const { code, stdout } = await buildWorkspace(true);
    expect(code).toBe(0);
    const parsed = JSON.parse(stdout) as {
      runId: string | null;
      operation: string;
      status: string;
      nextAction: string | null;
      requestPath: string | null;
      revision: number;
    };
    expect(parsed).toEqual({
      runId: expect.stringMatching(/^run_/),
      operation: "build",
      status: "awaiting_book_keys",
      nextAction: "assign_book_keys",
      requestPath: expect.stringContaining("book-key-request.json"),
      revision: 0,
      targetCollectionId: expect.any(String),
      targetRouteKey: expect.stringMatching(/^test-skill--/),
    });
  });

  it("without --json, stdout is a human summary, not JSON", async () => {
    const { stdout } = await buildWorkspace(false);
    expect(() => JSON.parse(stdout)).toThrow();
    expect(stdout).toContain("status=awaiting_book_keys");
  });

  it("golden: renders Chinese, emoji, null, numbers, and arrays identically to canonical JSON — no key escaping, no ASCII-escaping of non-ASCII content", () => {
    const response: WorkflowCliResponse = {
      runId: null,
      operation: "build",
      status: "blocked",
      nextAction: null,
      requestPath: null,
      collectionName: "谈判策略 🤝",
      count: 42,
      tags: ["a", "b", "c"],
      note: null,
    };
    const rendered = renderWorkflowResponse(response, true);
    expect(rendered).toBe(
      '{"collectionName":"谈判策略 🤝","count":42,"nextAction":null,"note":null,"operation":"build","requestPath":null,"runId":null,"status":"blocked","tags":["a","b","c"]}',
    );
    expect(rendered.endsWith("\n")).toBe(false); // console.log supplies the single trailing newline
  });
});

/** `compile publish` now requires a real, captureable `packages/web/dist` Web shell (Task 3). */
async function writeMinimalWebDist(workspaceRoot: string): Promise<void> {
  const distRoot = join(workspaceRoot, "packages/web/dist");
  await mkdir(join(distRoot, ".vite"), { recursive: true });
  await mkdir(join(distRoot, "assets"), { recursive: true });
  await writeFile(
    join(distRoot, "index.html"),
    '<!doctype html><html><body><div id="root"></div>' +
      '<script type="module" crossorigin src="/assets/index-cli.js"></script></body></html>',
    "utf8",
  );
  await writeFile(
    join(distRoot, ".vite/manifest.json"),
    JSON.stringify({ "src/main.tsx": { file: "assets/index-cli.js", isEntry: true } }),
    "utf8",
  );
  await writeFile(join(distRoot, "assets/index-cli.js"), "console.log('cli test build');", "utf8");
}

describe("compile publish — argv parsing", () => {
  it("dispatches to runPublish and succeeds for a well-formed invocation", async () => {
    const workspaceRoot = await freshRoot();
    await writeFormalWorkspace(workspaceRoot, { ...WORKSPACE_WITH_BUDGET_HEADROOM, writeSourceFiles: true });
    await writeMinimalWebDist(workspaceRoot);
    const { code } = await run(["publish", "--route", ROUTE_KEY], compileDeps(workspaceRoot));
    expect(code).toBe(0);
  });

  it("accepts --allow-fixture and --dry-run as known boolean flags", async () => {
    const workspaceRoot = await freshRoot();
    await writeFormalWorkspace(workspaceRoot, { ...WORKSPACE_WITH_BUDGET_HEADROOM, writeSourceFiles: true });
    await writeMinimalWebDist(workspaceRoot);
    const { code } = await run(["publish", "--route", ROUTE_KEY, "--dry-run"], compileDeps(workspaceRoot));
    expect(code).toBe(0);
  });

  it("rejects an unknown flag before touching the workspace", async () => {
    const workspaceRoot = await freshRoot();
    const { code, stderr } = await run(
      ["publish", "--route", ROUTE_KEY, "--bogus-flag"],
      compileDeps(workspaceRoot),
    );
    expect(code).toBe(1);
    expect(stderr).toContain("未知参数");
  });

  it("rejects --dry-run=false (this project never supports the --flag=value form)", async () => {
    const workspaceRoot = await freshRoot();
    const { code, stderr } = await run(
      ["publish", "--route", ROUTE_KEY, "--dry-run=false"],
      compileDeps(workspaceRoot),
    );
    expect(code).toBe(1);
    expect(stderr).toContain("未知参数");
  });

  it("rejects a misspelled flag", async () => {
    const workspaceRoot = await freshRoot();
    const { code, stderr } = await run(["publish", "--rotue", ROUTE_KEY], compileDeps(workspaceRoot));
    expect(code).toBe(1);
    expect(stderr).toContain("未知参数");
  });

  it("rejects --staging, since it is not a publish flag (unlike staging)", async () => {
    const workspaceRoot = await freshRoot();
    const { code, stderr } = await run(
      ["publish", "--route", ROUTE_KEY, "--staging", "some-dir"],
      compileDeps(workspaceRoot),
    );
    expect(code).toBe(1);
    expect(stderr).toContain("未知参数");
  });

  it("rejects a repeated singleton flag", async () => {
    const workspaceRoot = await freshRoot();
    const { code, stderr } = await run(
      ["publish", "--route", ROUTE_KEY, "--workspace", workspaceRoot, "--workspace", workspaceRoot],
      compileDeps(workspaceRoot),
    );
    expect(code).toBe(1);
    expect(stderr).toContain("不得重复");
  });

  it("rejects a missing --route", async () => {
    const workspaceRoot = await freshRoot();
    const { code, stderr } = await run(["publish"], compileDeps(workspaceRoot));
    expect(code).toBe(1);
    expect(stderr).toContain("--route");
  });

  it("rejects a duplicated --route", async () => {
    const workspaceRoot = await freshRoot();
    const { code, stderr } = await run(
      ["publish", "--route", ROUTE_KEY, "--route", ROUTE_KEY],
      compileDeps(workspaceRoot),
    );
    expect(code).toBe(1);
    expect(stderr).toContain("不得重复");
  });
});

describe("compile open-collections", () => {
  it("prints exactly the canonical open_collections action and exits 0", async () => {
    const workspaceRoot = await freshRoot();
    const { code, stdout, stderr } = await run(["open-collections"], compileDeps(workspaceRoot));
    expect(code).toBe(0);
    expect(stdout).toBe('{"action":"open_collections","path":"/collections"}');
    expect(stderr).toBe("");
  });

  it("never starts a Web server, guesses a port, or touches the filesystem — workspaceRoot is irrelevant", async () => {
    // A workspaceRoot that doesn't even exist on disk still succeeds — this command reads/writes nothing.
    const { code, stdout } = await run(["open-collections"], compileDeps("/nonexistent/workspace/for/this/test"));
    expect(code).toBe(0);
    expect(stdout).toBe('{"action":"open_collections","path":"/collections"}');
  });

  it("rejects any extra flag — no Collection, preset, node, or query parameter is ever accepted", async () => {
    const workspaceRoot = await freshRoot();
    const { code, stderr } = await run(["open-collections", "--preset", "full-graph"], compileDeps(workspaceRoot));
    expect(code).toBe(1);
    expect(stderr).toContain("未知参数");
  });

  it("rejects a stray positional argument", async () => {
    const workspaceRoot = await freshRoot();
    const { code, stderr } = await run(["open-collections", "negotiation-strategy--a13f2c"], compileDeps(workspaceRoot));
    expect(code).toBe(1);
    expect(stderr).toContain("无法识别的参数");
  });
});

describe("compile open-collection", () => {
  it("requires the run-bound workspace, view and run id flags", async () => {
    const workspaceRoot = await freshRoot();
    const deps = compileDeps(workspaceRoot);
    const missingView = await run(["open-collection", "--workspace", workspaceRoot, "--run-id", RUN_ID], deps);
    expect(missingView.code).toBe(1);
    expect(missingView.stderr).toContain("--view");
    const unknown = await run(["open-collection", "--workspace", workspaceRoot, "--run-id", RUN_ID, "--view", "full_graph", "--url", "https://evil.example"], deps);
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain("未知参数");
  });

  it("rejects relative workspaces and duplicate binding flags before reading a run", async () => {
    const workspaceRoot = await freshRoot();
    const deps = compileDeps(workspaceRoot);
    const relative = await run(["open-collection", "--workspace", "relative", "--run-id", RUN_ID, "--view", "full_graph"], deps);
    expect(relative.code).toBe(1);
    expect(relative.stderr).toContain("必须是绝对路径");
    const duplicate = await run(["open-collection", "--workspace", workspaceRoot, "--run-id", RUN_ID, "--run-id", RUN_ID, "--view", "full_graph"], deps);
    expect(duplicate.code).toBe(1);
    expect(duplicate.stderr).toContain("不得重复");
  });
});

describe("build/update resume at awaiting_confirmation", () => {
  async function setupAwaitingConfirmation(workspaceRoot: string, decisionBytes?: string, operation: "build" | "update" = "build") {
    const runId = generateRunId();
    const request = buildGenerationRequest({
      candidateBooks: [{
        bookKey: "advantage",
        title: "优势谈判",
        chapterCount: 1,
        paragraphCount: 1,
        sourceGranularity: "paragraph",
        traceabilityStatus: "ready",
        parserFingerprint: "parser_test000001",
        sourceFormat: "epub",
        parserProfile: "epub-v1",
        physicalUnitCount: 1,
        structureSource: "nav",
      }],
      recurationContext: null,
      anchorResolverFingerprint: "resolver_aaaaaaaaaaaa",
      inputSnapshot: {
        sourceInputs: ["data/books/advantage.epub"],
        files: [{ relativePath: "data/books/advantage.epub", sha256: `sha256:${"a".repeat(64)}`, size: 1, mtimeMs: 0, bookKey: "advantage" }],
      },
      confirmationDefaults: {
        bookKeys: ["advantage"],
        collectionName: "谈判策略",
        skillName: "negotiation-strategy",
        skillOutputPath: ".agents/skills/negotiation-strategy",
        purpose: "synthesis",
        depth: "study",
        curationProfile: "standard",
      },
      chapterTransferManifest: null,
      curationTransferManifest: null,
      skillConflict: null,
      skillConflictChoice: null,
    });
    const runRelative = runDirectoryRelativePath(runId);
    await mkdir(join(workspaceRoot, runRelative, "decisions"), { recursive: true });
    const requestPath = `${runRelative}/generation-request.json`;
    await writeFile(join(workspaceRoot, requestPath), canonicalJsonFile(request), "utf8");
    await createRun(workspaceRoot, {
      schemaVersion: 5,
      runId,
      operation,
      revision: 0,
      previousHash: null,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      targetCollectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
      targetRouteKey: "negotiation-strategy--a13f2c",
      candidateRoot: `${runRelative}/compiled`,
      changeSetHash: `sha256:${"b".repeat(64)}`,
      curationScope: "source_changes",
      guideRecurationAuthoritySnapshotHash: null,
      inputSnapshot: request.inputSnapshot,
      status: "awaiting_confirmation",
      nextAction: "confirm_generation",
      requestPath,
      generationRequestHash: request.requestHash,
      presentationHash: `sha256:${"c".repeat(64)}`,
      presentationRevision: 0,
      presentationRelativePath: `${runRelative}/confirmations/generation-presentation-0000.json`,
      bookKeyAssignment: null,
      removalDecision: null,
      skillConflictChoice: null,
      generationDecision: null,
    });
    if (decisionBytes !== undefined) await writeFile(join(workspaceRoot, runRelative, "decisions/generation-decision.json"), decisionBytes, "utf8");
    return { runId, request };
  }

  it("returns the structured confirmation wait when the decision file is missing", async () => {
    const workspaceRoot = await freshRoot();
    const { runId } = await setupAwaitingConfirmation(workspaceRoot);
    const result = await run(["build", "--resume", runId, "--workspace", workspaceRoot, "--json"], compileDeps(workspaceRoot));
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ status: "awaiting_confirmation", nextAction: "confirm_generation" });
  });

  it("returns the structured confirmation wait when the decision file is invalid", async () => {
    const workspaceRoot = await freshRoot();
    const { runId } = await setupAwaitingConfirmation(workspaceRoot, "not-json", "update");
    const result = await run(["update", "--resume", runId, "--workspace", workspaceRoot, "--json"], compileDeps(workspaceRoot));
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ status: "awaiting_confirmation", nextAction: "confirm_generation" });
  });

  it("returns the structured confirmation wait when a valid decision points to a missing presentation", async () => {
    const workspaceRoot = await freshRoot();
    const { runId, request } = await setupAwaitingConfirmation(workspaceRoot);
    await writeFile(join(workspaceRoot, runDirectoryRelativePath(runId), "decisions/generation-decision.json"), canonicalJsonFile({
      bookKeys: ["advantage"],
      collectionName: "谈判策略",
      skillName: "negotiation-strategy",
      skillOutputPath: ".agents/skills/negotiation-strategy",
      purpose: "synthesis",
      depth: "study",
      executionMode: "local",
      provider: null,
      remoteContentConsent: null,
      chapterTransferEstimate: null,
      curationTransferEstimate: null,
      requestHash: request.requestHash,
      presentationHash: `sha256:${"c".repeat(64)}`,
      presentationRevision: 0,
    }), "utf8");
    const result = await run(["build", "--resume", runId, "--workspace", workspaceRoot, "--json"], compileDeps(workspaceRoot));
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ status: "awaiting_confirmation", nextAction: "confirm_generation" });
  });
});
