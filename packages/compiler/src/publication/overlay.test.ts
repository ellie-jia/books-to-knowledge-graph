import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BOOK_A_ANCHORS,
  BOOK_B_ANCHORS,
  COLLECTION_ID,
  RESOLVER_FINGERPRINT,
  ROUTE_KEY,
  TEST_PARSER_DESCRIPTOR,
  TEST_PARSER_FINGERPRINT,
  buildAnchors,
  rewriteFormalCurationLockIdentity,
  writeFormalWorkspace as writeFormalWorkspaceRaw,
  type BuiltAnchor,
  type WorkspaceOptions,
} from "../curation/formal-workspace.test-support.js";
import { hashCanonical } from "../fingerprint.js";
import { OverlayError, runPublicationOverlayUnderLock, type RunPublicationOverlayOptions } from "./overlay.js";
import { withPublicationWriteLock } from "./publication-lock.js";
import type { RunPublishDeps } from "./publish.js";
import { recoverPublication } from "./transaction.js";

/**
 * `finishPublish` always captures `packages/web/dist` before it will build a candidate at all —
 * every authority workspace this file scaffolds needs one, exactly like publish.test.ts's copy.
 */
async function writeMinimalWebDist(workspaceRoot: string): Promise<void> {
  const distRoot = join(workspaceRoot, "packages/web/dist");
  await mkdir(join(distRoot, ".vite"), { recursive: true });
  await mkdir(join(distRoot, "assets"), { recursive: true });
  await writeFile(
    join(distRoot, "index.html"),
    '<!doctype html><html><body><div id="root"></div>' +
      '<script type="module" crossorigin src="/assets/index-test.js"></script></body></html>',
    "utf8",
  );
  await writeFile(
    join(distRoot, ".vite/manifest.json"),
    JSON.stringify({ "src/main.tsx": { file: "assets/index-test.js", isEntry: true } }),
    "utf8",
  );
  await writeFile(join(distRoot, "assets/index-test.js"), "console.log('test build');", "utf8");
}

async function writeAuthorityWorkspace(root: string, options: WorkspaceOptions = {}): Promise<void> {
  await writeFormalWorkspaceRaw(root, { ...WORKSPACE_WITH_BUDGET_HEADROOM, ...options, writeSourceFiles: true });
  await writeMinimalWebDist(root);
}

/** 与 publish.test.ts 的 withFiller 同一手法：撑起正文规模，避开与本文件测试目标无关的引文预算超支。 */
function withFiller(anchors: readonly BuiltAnchor[], letter: string): BuiltAnchor[] {
  const base = anchors.map((anchor) => ({ documentRef: anchor.documentRef, chapterKey: anchor.chapterKey, text: anchor.text }));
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

let root = "";
let extraTempDirs: string[] = [];

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
  for (const dir of extraTempDirs) await rm(dir, { recursive: true, force: true });
  extraTempDirs = [];
});

async function freshRoot(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), "bkg-overlay-"));
  return root;
}

/**
 * A real candidate root always lives nested under the workspace (`.work/collections/<runId>/`
 * mirrors curation/+compiled/, per `loadCandidateCuration`'s docs); `assertCandidateRootSafe`
 * enforces exactly this containment. Cleaned up automatically with the workspace root itself.
 */
async function candidateRootUnder(workspaceRoot: string, name: string): Promise<string> {
  const dir = join(workspaceRoot, ".work/candidates", name);
  await mkdir(dir, { recursive: true });
  return dir;
}

/** Only for the "candidate root escapes the workspace" negative test — never a realistic shape. */
async function outsideCandidateRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bkg-overlay-outside-candidate-"));
  extraTempDirs.push(dir);
  return dir;
}

const fakeResolverFingerprint = async (): Promise<string> => RESOLVER_FINGERPRINT;
const noopGate1 = async (): Promise<void> => {};

function deps(workspaceRoot: string, overrides: Partial<RunPublishDeps> = {}): RunPublishDeps {
  return {
    workspaceRoot,
    getAnchorResolverFingerprint: fakeResolverFingerprint,
    assertGate1PassedForPublish: noopGate1,
    clock: () => "2026-01-01T00:00:00.000Z",
    runtimeVersions: () => ({ node: "test-node", icu: "test-icu", compiler: "test-compiler" }),
    ...overrides,
  };
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await readFile(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EISDIR") return true;
    return false;
  }
}

/**
 * Writes a fresh, independently-identified Collection into `candidateRoot` for a *candidate*
 * route: a full `writeFormalWorkspaceRaw` scaffold (book-a/book-b compiled + curation, real
 * cross-consistent anchors/locks) at `routeKey`, then rewrites the identity fields that scaffold
 * hardcodes (`id`/`skill_name`/`slug`/`skillOutputPath`) so two candidate collections — or a
 * candidate and an authority collection — never collide. Also writes the pre-staged
 * `compiled/collections/<collectionId>/source-manifest.json` a real Build/Update workflow step
 * would already have produced before an overlay publish ever runs.
 */
async function writeCandidateCollection(
  candidateRoot: string,
  options: {
    readonly routeKey: string;
    readonly collectionId?: string;
    readonly skillName?: string;
    readonly workspaceOptions?: WorkspaceOptions;
    readonly sourceManifestParserFingerprintMarker?: string;
  },
): Promise<{ readonly collectionId: string }> {
  // writeSourceFiles: true——即便 candidate 侧从不读取这些原始文件——只是为了让
  // compiled/books/*/manifest.json 的 sourceSha256 用和权威侧同一种方式（真实文件字节哈希）
  // 推导；两侧独立 scaffold 出的 book-a/book-b 才会有一致的 LocalSources fingerprint，
  // 不会在"权威侧未受影响 route + candidate route 一起发布"场景里被误判为同名不同书。
  await writeFormalWorkspaceRaw(candidateRoot, {
    ...WORKSPACE_WITH_BUDGET_HEADROOM,
    ...options.workspaceOptions,
    routeKey: options.routeKey,
    writeSourceFiles: true,
  });
  const collectionId = options.collectionId ?? COLLECTION_ID;
  const skillName = options.skillName ?? "curation-test";
  const collectionYamlPath = join(candidateRoot, `curation/collections/${options.routeKey}/collection.yaml`);
  let text = await readFile(collectionYamlPath, "utf8");
  text = text.replace(/^id: .*/m, `id: ${collectionId}`);
  text = text.replace(/^skill_name: .*/m, `skill_name: ${skillName}`);
  text = text.replace(/^slug: .*/m, `slug: ${skillName}`);
  text = text.replace(/^skillOutputPath: .*/m, `skillOutputPath: .agents/skills/${skillName}/`);
  await writeFile(collectionYamlPath, text, "utf8");
  await rewriteFormalCurationLockIdentity(candidateRoot, options.routeKey, collectionId);
  await writeCandidateSourceManifest(candidateRoot, collectionId, ["book-a", "book-b"], {
    ...(options.sourceManifestParserFingerprintMarker
      ? { parserFingerprintMarker: options.sourceManifestParserFingerprintMarker }
      : {}),
  });
  return { collectionId };
}

async function writeCandidateSourceManifest(
  candidateRoot: string,
  collectionId: string,
  bookKeys: readonly string[],
  options: { readonly parserFingerprintMarker?: string } = {},
): Promise<void> {
  const manifest = {
    schemaVersion: 2,
    collectionId,
    sourceInputs: bookKeys.map((bookKey) => `data/books/${bookKey}.epub`),
    anchorResolverFingerprint: RESOLVER_FINGERPRINT,
    scannedAt: "2026-01-01T00:00:00.000Z",
    files: bookKeys.map((bookKey) => ({
      sourceKey: bookKey,
      relativePath: `data/books/${bookKey}.epub`,
      format: "epub",
      parserProfile: "epub-v1",
      // 每本书本该各自携带自己的 fingerprint；options.parserFingerprintMarker 只用于测试证明
      // "发布提交的确实是 candidate root 里预先构建好的这份文件"，不是从权威 inventory 重新
      // 计算出来的一份——不代表真实场景里所有书会共用同一个 marker 值。
      parserFingerprint: options.parserFingerprintMarker ?? TEST_PARSER_FINGERPRINT,
      parserDescriptorHash: hashCanonical(TEST_PARSER_DESCRIPTOR),
      size: 10,
      modifiedAt: "2026-01-01T00:00:00.000Z",
      sha256: `sha256:${"1".repeat(64)}`,
      bookKey,
      sourceGranularity: "paragraph",
      traceabilityStatus: "ready",
    })),
  };
  const path = join(candidateRoot, "compiled/collections", collectionId, "source-manifest.json");
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, JSON.stringify(manifest), "utf8");
}

/** Runs the overlay function under a real exclusive lock + recovery, exactly like runPublish's wrapper always does. */
async function runOverlay(
  workspaceRoot: string,
  overrides: Partial<RunPublicationOverlayOptions> = {},
): Promise<void> {
  await withPublicationWriteLock(workspaceRoot, async (lockContext) => {
    await recoverPublication(workspaceRoot);
    await runPublicationOverlayUnderLock({
      workspaceRoot,
      lockContext,
      authorityRouteKeys: [],
      candidateRoutes: new Map(),
      replacedRouteKeys: [],
      removedRouteKeys: [],
      dryRun: false,
      deps: deps(workspaceRoot),
      ...overrides,
    });
  });
}

describe("runPublicationOverlayUnderLock — new build candidate route", () => {
  it("publishes a brand-new candidate route with no authority counterpart at all", async () => {
    const workspaceRoot = await freshRoot();
    await writeMinimalWebDist(workspaceRoot);
    await mkdir(join(workspaceRoot, "curation/collections"), { recursive: true });
    const candidateRoot = await candidateRootUnder(workspaceRoot, "new-build");
    const { collectionId } = await writeCandidateCollection(candidateRoot, { routeKey: ROUTE_KEY });

    await runOverlay(workspaceRoot, { candidateRoutes: new Map([[ROUTE_KEY, candidateRoot]]) });

    expect(await fileExists(join(workspaceRoot, `dist/data/collections/${ROUTE_KEY}/nodes.json`))).toBe(true);
    expect(await fileExists(join(workspaceRoot, `dist/skills/${ROUTE_KEY}/SKILL.md`))).toBe(true);
    expect(await fileExists(join(workspaceRoot, ".agents/skills/curation-test/SKILL.md"))).toBe(true);
    expect(await fileExists(join(workspaceRoot, `compiled/collections/${collectionId}/source-manifest.json`))).toBe(
      true,
    );
    // 发布的既有职责（identity ledger）照常推进——即便这个 route 的 curation 从未在权威侧存在过。
    expect(await fileExists(join(workspaceRoot, "curation/books/book-a/identity.lock.json"))).toBe(true);
  });
});

describe("runPublicationOverlayUnderLock — updated route (same routeKey on both sides)", () => {
  it("loads the replaced route from the candidate root, not from authority, and advances authority afterward", async () => {
    const workspaceRoot = await freshRoot();
    await writeAuthorityWorkspace(workspaceRoot);
    const candidateRoot = await candidateRootUnder(workspaceRoot, "updated");
    // 用一个独有的 parserFingerprint 标记候选侧预先构建的 source-manifest.json——如果发布最终
    // 提交的 source-manifest.json 带着这个标记，就证明它确实来自 candidate root 的预构建文件，
    // 而不是 buildPublicationSourceManifest 从权威 inventory 重新计算出来的一份。
    const { collectionId } = await writeCandidateCollection(candidateRoot, {
      routeKey: ROUTE_KEY,
      sourceManifestParserFingerprintMarker: "parser_candidate9999",
    });

    await runOverlay(workspaceRoot, {
      authorityRouteKeys: [ROUTE_KEY],
      candidateRoutes: new Map([[ROUTE_KEY, candidateRoot]]),
      replacedRouteKeys: [ROUTE_KEY],
    });

    const committedManifest = JSON.parse(
      await readFile(join(workspaceRoot, `compiled/collections/${collectionId}/source-manifest.json`), "utf8"),
    ) as { readonly files: readonly { readonly parserFingerprint: string }[] };
    expect(committedManifest.files.every((file) => file.parserFingerprint === "parser_candidate9999")).toBe(true);
    // 发布之后，权威 curation 也随之推进（identity ledger 是发布的既有职责，不因来源是 candidate 而改变）。
    expect(await fileExists(join(workspaceRoot, "curation/books/book-a/identity.lock.json"))).toBe(true);
  });
});

describe("runPublicationOverlayUnderLock — renamed route (old routeKey replaced, new routeKey is the candidate)", () => {
  it("publishes only under the new routeKey; the old routeKey never appears in the final output", async () => {
    const workspaceRoot = await freshRoot();
    await writeAuthorityWorkspace(workspaceRoot);
    const NEW_ROUTE_KEY = "curation-test-renamed--a00002";
    const candidateRoot = await candidateRootUnder(workspaceRoot, "renamed");
    await writeCandidateCollection(candidateRoot, { routeKey: NEW_ROUTE_KEY });

    await runOverlay(workspaceRoot, {
      authorityRouteKeys: [ROUTE_KEY],
      candidateRoutes: new Map([[NEW_ROUTE_KEY, candidateRoot]]),
      replacedRouteKeys: [ROUTE_KEY],
    });

    expect(await fileExists(join(workspaceRoot, `dist/data/collections/${NEW_ROUTE_KEY}/nodes.json`))).toBe(true);
    expect(await fileExists(join(workspaceRoot, `dist/data/collections/${ROUTE_KEY}/nodes.json`))).toBe(false);
  });
});

describe("runPublicationOverlayUnderLock — removed route", () => {
  it("drops a removed route from the final output while an unrelated candidate route still publishes", async () => {
    const workspaceRoot = await freshRoot();
    await writeAuthorityWorkspace(workspaceRoot);
    const NEW_ROUTE_KEY = "curation-test-new--b00003";
    const candidateRoot = await candidateRootUnder(workspaceRoot, "removed");
    const { collectionId } = await writeCandidateCollection(candidateRoot, {
      routeKey: NEW_ROUTE_KEY,
      collectionId: "019d02d4-8a10-7a68-bc37-12825b7bd001",
      skillName: "new-collection",
    });

    await runOverlay(workspaceRoot, {
      authorityRouteKeys: [ROUTE_KEY],
      candidateRoutes: new Map([[NEW_ROUTE_KEY, candidateRoot]]),
      removedRouteKeys: [ROUTE_KEY],
    });

    expect(await fileExists(join(workspaceRoot, `dist/data/collections/${ROUTE_KEY}/nodes.json`))).toBe(false);
    expect(await fileExists(join(workspaceRoot, `dist/data/collections/${NEW_ROUTE_KEY}/nodes.json`))).toBe(true);
    expect(await fileExists(join(workspaceRoot, `compiled/collections/${collectionId}/source-manifest.json`))).toBe(
      true,
    );
    // P0-F：移除只影响当前引用；book-a/book-b 的 Book Package 与 curation 从未被删除（active orphan）。
    expect(await fileExists(join(workspaceRoot, "curation/books/book-a/book-map.yaml"))).toBe(true);
    expect(await fileExists(join(workspaceRoot, "compiled/books/book-a/manifest.json"))).toBe(true);
  });
});

describe("runPublicationOverlayUnderLock — unaffected authority routes stay fully published", () => {
  it("publishes an untouched authority route unchanged, alongside an unrelated candidate route", async () => {
    const workspaceRoot = await freshRoot();
    await writeAuthorityWorkspace(workspaceRoot);
    const NEW_ROUTE_KEY = "curation-test-second--c00004";
    const candidateRoot = await candidateRootUnder(workspaceRoot, "second");
    await writeCandidateCollection(candidateRoot, {
      routeKey: NEW_ROUTE_KEY,
      collectionId: "019d02d4-8a10-7a68-bc37-12825b7bd002",
      skillName: "second-collection",
    });

    await runOverlay(workspaceRoot, {
      authorityRouteKeys: [ROUTE_KEY],
      candidateRoutes: new Map([[NEW_ROUTE_KEY, candidateRoot]]),
    });

    // 未受影响的 authority route 完整发布（两个 Collection 的 dist 数据都存在）。
    expect(await fileExists(join(workspaceRoot, `dist/data/collections/${ROUTE_KEY}/nodes.json`))).toBe(true);
    expect(await fileExists(join(workspaceRoot, `dist/skills/${ROUTE_KEY}/SKILL.md`))).toBe(true);
    expect(await fileExists(join(workspaceRoot, ".agents/skills/curation-test/SKILL.md"))).toBe(true);
    expect(await fileExists(join(workspaceRoot, `dist/data/collections/${NEW_ROUTE_KEY}/nodes.json`))).toBe(true);
    expect(await fileExists(join(workspaceRoot, `dist/skills/${NEW_ROUTE_KEY}/SKILL.md`))).toBe(true);
    expect(await fileExists(join(workspaceRoot, ".agents/skills/second-collection/SKILL.md"))).toBe(true);
  });
});

describe("runPublicationOverlayUnderLock — input validation", () => {
  it("rejects a candidate root that escapes the workspace", async () => {
    const workspaceRoot = await freshRoot();
    await writeAuthorityWorkspace(workspaceRoot);
    const outsideRoot = await outsideCandidateRoot();
    await writeCandidateCollection(outsideRoot, { routeKey: ROUTE_KEY });

    await expect(
      runOverlay(workspaceRoot, {
        authorityRouteKeys: [ROUTE_KEY],
        candidateRoutes: new Map([[ROUTE_KEY, outsideRoot]]),
        replacedRouteKeys: [ROUTE_KEY],
      }),
    ).rejects.toThrow(/候选根越界/);
  });

  it("rejects a candidate root that is a symbolic link", async () => {
    const workspaceRoot = await freshRoot();
    await writeAuthorityWorkspace(workspaceRoot);
    const realCandidateRoot = await outsideCandidateRoot();
    await writeCandidateCollection(realCandidateRoot, { routeKey: ROUTE_KEY });
    const linkPath = join(workspaceRoot, ".work/candidate-link");
    const linked = await symlink(realCandidateRoot, linkPath).then(
      () => true,
      () => false,
    );
    if (!linked) return; // platform without symlink permission: nothing to assert

    await expect(
      runOverlay(workspaceRoot, {
        authorityRouteKeys: [ROUTE_KEY],
        candidateRoutes: new Map([[ROUTE_KEY, linkPath]]),
        replacedRouteKeys: [ROUTE_KEY],
      }),
    ).rejects.toThrow(/symbolic link/);
  });

  it("rejects a candidate route colliding with an authority route that was not declared replaced", async () => {
    const workspaceRoot = await freshRoot();
    await writeAuthorityWorkspace(workspaceRoot);
    const candidateRoot = await candidateRootUnder(workspaceRoot, "collide-unreplaced");
    await writeCandidateCollection(candidateRoot, { routeKey: ROUTE_KEY });

    await expect(
      runOverlay(workspaceRoot, {
        authorityRouteKeys: [ROUTE_KEY],
        candidateRoutes: new Map([[ROUTE_KEY, candidateRoot]]),
        // replacedRouteKeys 故意留空——调用方忘记声明替换。
      }),
    ).rejects.toThrow(OverlayError);
  });

  it("rejects a Skill target overlap introduced by the overlay (candidate route reuses an authority route's Skill path)", async () => {
    const workspaceRoot = await freshRoot();
    await writeAuthorityWorkspace(workspaceRoot);
    const NEW_ROUTE_KEY = "curation-test-collide--d00005";
    const candidateRoot = await candidateRootUnder(workspaceRoot, "skill-collide");
    // 故意不改写 skillOutputPath/skill_name/id——与 authority 的 ROUTE_KEY 共用同一个 Skill 目录与
    // collectionId，制造 overlay 之后的 Skill target 重叠（同一 collectionId 也会撞 source-manifest 目标，
    // beginPublicationTransaction 的 target-id 去重先于 Skill 路径重叠触发，两者都属于同一类"重叠"错误）。
    await writeFormalWorkspaceRaw(candidateRoot, { ...WORKSPACE_WITH_BUDGET_HEADROOM, routeKey: NEW_ROUTE_KEY });
    await writeCandidateSourceManifest(candidateRoot, COLLECTION_ID, ["book-a", "book-b"]);

    await expect(
      runOverlay(workspaceRoot, {
        authorityRouteKeys: [ROUTE_KEY],
        candidateRoutes: new Map([[NEW_ROUTE_KEY, candidateRoot]]),
      }),
    ).rejects.toThrow(/overlap|重叠|重复/);
  });

  it("rejects replacedRouteKeys referencing a route outside authorityRouteKeys", async () => {
    const workspaceRoot = await freshRoot();
    await writeAuthorityWorkspace(workspaceRoot);

    await expect(
      runOverlay(workspaceRoot, {
        authorityRouteKeys: [ROUTE_KEY],
        replacedRouteKeys: ["not-an-authority-route--000000"],
      }),
    ).rejects.toThrow(OverlayError);
  });

  it("rejects removedRouteKeys referencing a route outside authorityRouteKeys", async () => {
    const workspaceRoot = await freshRoot();
    await writeAuthorityWorkspace(workspaceRoot);

    await expect(
      runOverlay(workspaceRoot, {
        authorityRouteKeys: [ROUTE_KEY],
        removedRouteKeys: ["not-an-authority-route--000000"],
      }),
    ).rejects.toThrow(OverlayError);
  });

  it("rejects a route listed in both replacedRouteKeys and removedRouteKeys", async () => {
    const workspaceRoot = await freshRoot();
    await writeAuthorityWorkspace(workspaceRoot);
    const candidateRoot = await candidateRootUnder(workspaceRoot, "replaced-and-removed");
    await writeCandidateCollection(candidateRoot, { routeKey: ROUTE_KEY });

    await expect(
      runOverlay(workspaceRoot, {
        authorityRouteKeys: [ROUTE_KEY],
        candidateRoutes: new Map([[ROUTE_KEY, candidateRoot]]),
        replacedRouteKeys: [ROUTE_KEY],
        removedRouteKeys: [ROUTE_KEY],
      }),
    ).rejects.toThrow(OverlayError);
  });
});
