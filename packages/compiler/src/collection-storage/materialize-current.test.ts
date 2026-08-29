import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { materializeActivationCandidate, MaterializeCandidateError } from "./materialize-current.js";
import { CANONICAL_PACKAGE_BOOK_KEY, CANONICAL_PACKAGE_SOURCE_FILE, treeHash } from "./source-library.js";
import { libraryBookPackageRoot } from "./paths.js";

const ROUTE = "negotiation-strategy--a13f2c";
const BOOK = "fixture-alpha";
const PACKAGE_ID = "pkg_" + "a".repeat(64);
const FIXTURE_PACKAGE_DIR = resolve("fixtures/ui/minimal/compiled/books/fixture-alpha");
const FULL_PARAGRAPH_TEXT = "占位段落 A1：当主要议题无法推进时，先转向外围议题。";

let tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs = [];
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function pinnedBook(workspaceRoot: string, bookKey = BOOK, packageId = PACKAGE_ID) {
  return { bookKey, packageId, packageTreeHash: await treeHash(libraryBookPackageRoot(workspaceRoot, packageId)) };
}

async function exists(path: string): Promise<boolean> {
  try {
    await readFile(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EISDIR") return true;
    return false;
  }
}

async function containsSymlink(root: string): Promise<boolean> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isSymbolicLink()) return true;
    if (entry.isDirectory() && (await containsSymlink(join(root, entry.name)))) return true;
  }
  return false;
}

async function containsText(root: string, needle: string): Promise<boolean> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      if (await containsText(path, needle)) return true;
    } else if (entry.isFile()) {
      if ((await readFile(path, "utf8")).includes(needle)) return true;
    }
  }
  return false;
}

/**
 * Seeds a library package the way `ingestSourcePackage` actually leaves one: stored under the
 * canonical placeholder bookKey, never the real `BOOK`. `materializeActivationCandidate` must
 * project it back to `BOOK` on read — this fixture would otherwise silently stop exercising that.
 */
async function seedLibraryPackage(workspaceRoot: string): Promise<void> {
  const packageDir = libraryBookPackageRoot(workspaceRoot, PACKAGE_ID);
  await mkdir(packageDir, { recursive: true });
  await cp(FIXTURE_PACKAGE_DIR, packageDir, { recursive: true });
  for (const fileName of ["manifest.json", "anchors.json", "chapters.json"]) {
    const filePath = join(packageDir, fileName);
    const parsed = JSON.parse(await readFile(filePath, "utf8")) as Record<string, unknown>;
    await writeFile(
      filePath,
      JSON.stringify({
        ...parsed,
        bookKey: CANONICAL_PACKAGE_BOOK_KEY,
        ...(fileName === "manifest.json" ? { sourceFile: CANONICAL_PACKAGE_SOURCE_FILE } : {}),
      }),
      "utf8",
    );
  }
}

async function seedSealedBuild(routeKey: string = ROUTE): Promise<{ readonly runtimeRoot: string; readonly skillRoot: string }> {
  const buildRoot = await tempDir("bkg-materialize-sealed-build-");
  const runtimeRoot = join(buildRoot, "runtime");
  await mkdir(join(runtimeRoot, "data", "collections", routeKey), { recursive: true });
  await writeFile(
    join(runtimeRoot, "data", "collections", routeKey, "collection.json"),
    JSON.stringify({ routeKey, name: "Fixture Collection" }),
    "utf8",
  );
  await mkdir(join(runtimeRoot, "data", "collections", routeKey, "books"), { recursive: true });
  await writeFile(join(runtimeRoot, "data", "collections", routeKey, "books", `${BOOK}.json`), JSON.stringify({ key: BOOK }), "utf8");
  await mkdir(join(runtimeRoot, "assets"), { recursive: true });
  await writeFile(join(runtimeRoot, "assets", "app.js"), "console.log('shell');", "utf8");

  const skillRoot = join(buildRoot, "skill");
  await mkdir(skillRoot, { recursive: true });
  await writeFile(join(skillRoot, "SKILL.md"), "# Fixture Skill\n", "utf8");

  return { runtimeRoot, skillRoot };
}

function summaryFor(bookCount: number) {
  return {
    collectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
    routeKey: ROUTE,
    name: "Fixture Collection",
    description: "A fixture collection.",
    books: [],
    bookCount,
    presentationCount: 0,
    crossBookEdgeCount: 0,
    hasSkill: true,
  };
}

describe("materializeActivationCandidate", () => {
  it("copies deployable runtime and keeps full text local", async () => {
    const workspaceRoot = await tempDir("bkg-materialize-workspace-");
    await seedLibraryPackage(workspaceRoot);
    const { runtimeRoot, skillRoot } = await seedSealedBuild();
    const candidateRoot = await tempDir("bkg-materialize-candidate-");

    await materializeActivationCandidate({
      workspaceRoot,
      candidateRoot,
      routeKey: ROUTE,
      sealedRuntimeRoot: runtimeRoot,
      sealedRuntimeTreeHash: await treeHash(runtimeRoot),
      sealedSkillRoot: skillRoot,
      sealedSkillTreeHash: await treeHash(skillRoot),
      skillTargetRelativePath: ".agents/skills/fixture-skill",
      books: [await pinnedBook(workspaceRoot)],
      distIndexSummaries: [summaryFor(1)],
    });

    const candidateDist = join(candidateRoot, "dist");
    const candidateLocalSources = join(candidateRoot, "local-sources");

    expect(await containsSymlink(candidateDist)).toBe(false);
    expect(await exists(join(candidateDist, "data", "collections", ROUTE, "collection.json"))).toBe(true);
    expect(await exists(join(candidateLocalSources, "books", BOOK, "chapters", "ch01.json"))).toBe(true);
    expect(await exists(join(candidateRoot, ".agents/skills/fixture-skill", "SKILL.md"))).toBe(true);
    expect(await containsText(candidateDist, FULL_PARAGRAPH_TEXT)).toBe(false);
    expect(await containsText(candidateLocalSources, FULL_PARAGRAPH_TEXT)).toBe(true);
  });

  it("writes a real dist/data/index.json aggregating the given summaries, not a symlink", async () => {
    const workspaceRoot = await tempDir("bkg-materialize-workspace-");
    await seedLibraryPackage(workspaceRoot);
    const { runtimeRoot, skillRoot } = await seedSealedBuild();
    const candidateRoot = await tempDir("bkg-materialize-candidate-");

    await materializeActivationCandidate({
      workspaceRoot,
      candidateRoot,
      sealedRuntimeRoot: runtimeRoot,
      sealedRuntimeTreeHash: await treeHash(runtimeRoot),
      routeKey: ROUTE,
      sealedSkillRoot: skillRoot,
      sealedSkillTreeHash: await treeHash(skillRoot),
      skillTargetRelativePath: ".agents/skills/fixture-skill",
      books: [await pinnedBook(workspaceRoot)],
      distIndexSummaries: [summaryFor(1)],
    });

    const index = JSON.parse(await readFile(join(candidateRoot, "dist", "data", "index.json"), "utf8"));
    expect(index).toEqual({ schemaVersion: 1, collections: [summaryFor(1)] });
  });

  it("rejects a symlink inside the sealed build instead of dereferencing it", async () => {
    const workspaceRoot = await tempDir("bkg-materialize-workspace-");
    await seedLibraryPackage(workspaceRoot);
    const { runtimeRoot, skillRoot } = await seedSealedBuild();
    const runtimeTreeHash = await treeHash(runtimeRoot);
    const outside = await tempDir("bkg-materialize-outside-");
    await writeFile(join(outside, "linked.txt"), "real content", "utf8");
    const linked = await symlink(join(outside, "linked.txt"), join(runtimeRoot, "linked.txt")).then(
      () => true,
      () => false,
    );
    if (!linked) return; // platform without symlink privileges

    const candidateRoot = await tempDir("bkg-materialize-candidate-");
    await expect(materializeActivationCandidate({
      workspaceRoot,
      candidateRoot,
      sealedRuntimeRoot: runtimeRoot,
      sealedRuntimeTreeHash: runtimeTreeHash,
      sealedSkillRoot: skillRoot,
      sealedSkillTreeHash: await treeHash(skillRoot),
      routeKey: ROUTE,
      skillTargetRelativePath: ".agents/skills/fixture-skill",
      books: [await pinnedBook(workspaceRoot)],
      distIndexSummaries: [summaryFor(1)],
    })).rejects.toThrow(/symbolic link|非常规/);
    await expect(readFile(join(candidateRoot, "dist", "linked.txt"), "utf8")).rejects.toThrow();
  });

  it("reuses the same local-sources bytes for two Collections pinning the same packageId", async () => {
    const workspaceRoot = await tempDir("bkg-materialize-workspace-");
    await seedLibraryPackage(workspaceRoot);
    const sealedA = await seedSealedBuild();
    const sealedB = await seedSealedBuild();
    const candidateA = await tempDir("bkg-materialize-candidate-a-");
    const candidateB = await tempDir("bkg-materialize-candidate-b-");

    for (const [candidateRoot, sealed] of [
      [candidateA, sealedA],
      [candidateB, sealedB],
    ] as const) {
      await materializeActivationCandidate({
        workspaceRoot,
        candidateRoot,
        sealedRuntimeRoot: sealed.runtimeRoot,
        sealedRuntimeTreeHash: await treeHash(sealed.runtimeRoot),
        sealedSkillRoot: sealed.skillRoot,
        sealedSkillTreeHash: await treeHash(sealed.skillRoot),
        skillTargetRelativePath: ".agents/skills/fixture-skill",
        books: [await pinnedBook(workspaceRoot)],
        routeKey: ROUTE,
        distIndexSummaries: [summaryFor(1)],
      });
    }

    const chapterA = await readFile(join(candidateA, "local-sources", "books", BOOK, "chapters", "ch01.json"), "utf8");
    const chapterB = await readFile(join(candidateB, "local-sources", "books", BOOK, "chapters", "ch01.json"), "utf8");
    expect(chapterA).toBe(chapterB);
  });

  const ROUTE_B = "other-collection--b13f2c";

  it("preserves another already-live Collection's dist and local-sources output", async () => {
    const workspaceRoot = await tempDir("bkg-materialize-workspace-");
    await seedLibraryPackage(workspaceRoot);

    // Simulate route A (a different Collection, with a different book) already being live at
    // workspaceRoot, exactly as a prior activation's promote step would leave it.
    await mkdir(join(workspaceRoot, "dist", "data", "collections", ROUTE), { recursive: true });
    await writeFile(
      join(workspaceRoot, "dist", "data", "collections", ROUTE, "collection.json"),
      JSON.stringify({ routeKey: ROUTE, name: "Collection A" }),
      "utf8",
    );
    await mkdir(join(workspaceRoot, "dist", "skills", ROUTE), { recursive: true });
    await writeFile(join(workspaceRoot, "dist", "skills", ROUTE, "SKILL.md"), "# Collection A skill\n", "utf8");
    await mkdir(join(workspaceRoot, "local-sources", "books", "other-book"), { recursive: true });
    await writeFile(join(workspaceRoot, "local-sources", "books", "other-book", "index.json"), "{}", "utf8");

    const { runtimeRoot, skillRoot } = await seedSealedBuild(ROUTE_B);
    const candidateRoot = await tempDir("bkg-materialize-candidate-");
    await materializeActivationCandidate({
      workspaceRoot,
      candidateRoot,
      routeKey: ROUTE_B,
      sealedRuntimeRoot: runtimeRoot,
      sealedRuntimeTreeHash: await treeHash(runtimeRoot),
      sealedSkillRoot: skillRoot,
      sealedSkillTreeHash: await treeHash(skillRoot),
      skillTargetRelativePath: ".agents/skills/fixture-skill-b",
      books: [await pinnedBook(workspaceRoot)],
      distIndexSummaries: [
        summaryFor(1),
        { ...summaryFor(1), collectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3c9b", routeKey: ROUTE_B },
      ],
    });

    const candidateDist = join(candidateRoot, "dist");
    // Route A's previously-live output survived untouched, alongside the freshly built route B.
    expect(await exists(join(candidateDist, "data", "collections", ROUTE, "collection.json"))).toBe(true);
    expect(await exists(join(candidateDist, "skills", ROUTE, "SKILL.md"))).toBe(true);
    expect(await exists(join(candidateDist, "data", "collections", ROUTE_B, "collection.json"))).toBe(true);

    const localSourcesIndex = JSON.parse(
      await readFile(join(candidateRoot, "local-sources", "index.json"), "utf8"),
    ) as { books: readonly { bookKey: string }[] };
    expect(localSourcesIndex.books.map((book) => book.bookKey).sort()).toEqual([BOOK, "other-book"]);
    expect(await exists(join(candidateRoot, "local-sources", "books", "other-book", "index.json"))).toBe(true);
  });

  it("removes this build's own stale files that the new build no longer produces", async () => {
    const workspaceRoot = await tempDir("bkg-materialize-workspace-");
    await seedLibraryPackage(workspaceRoot);

    await mkdir(join(workspaceRoot, "dist", "data", "collections", ROUTE, "views"), { recursive: true });
    await writeFile(
      join(workspaceRoot, "dist", "data", "collections", ROUTE, "views", "retired-method-chain.json"),
      "{}",
      "utf8",
    );

    const { runtimeRoot, skillRoot } = await seedSealedBuild();
    const candidateRoot = await tempDir("bkg-materialize-candidate-");
    await materializeActivationCandidate({
      workspaceRoot,
      candidateRoot,
      routeKey: ROUTE,
      sealedRuntimeRoot: runtimeRoot,
      sealedRuntimeTreeHash: await treeHash(runtimeRoot),
      sealedSkillRoot: skillRoot,
      sealedSkillTreeHash: await treeHash(skillRoot),
      skillTargetRelativePath: ".agents/skills/fixture-skill",
      books: [await pinnedBook(workspaceRoot)],
      distIndexSummaries: [summaryFor(1)],
    });

    expect(
      await exists(join(candidateRoot, "dist", "data", "collections", ROUTE, "views", "retired-method-chain.json")),
    ).toBe(false);
    expect(await exists(join(candidateRoot, "dist", "data", "collections", ROUTE, "collection.json"))).toBe(true);
  });

  it("keeps same-bookKey mirrors route-scoped and omits ambiguous legacy aliases", async () => {
    const workspaceRoot = await tempDir("bkg-materialize-workspace-");
    await seedLibraryPackage(workspaceRoot);
    const sealedA = await seedSealedBuild(ROUTE);
    const sealedB = await seedSealedBuild(ROUTE_B);
    const candidateRoot = await tempDir("bkg-materialize-candidate-");
    const books = [await pinnedBook(workspaceRoot)];
    await materializeActivationCandidate({
      workspaceRoot,
      candidateRoot,
      routeKey: ROUTE_B,
      sealedRuntimeRoot: sealedB.runtimeRoot,
      sealedRuntimeTreeHash: await treeHash(sealedB.runtimeRoot),
      sealedSkillRoot: sealedB.skillRoot,
      sealedSkillTreeHash: await treeHash(sealedB.skillRoot),
      skillTargetRelativePath: ".agents/skills/fixture-skill-b",
      books,
      collectionProjections: [
        { routeKey: ROUTE, sealedRuntimeRoot: sealedA.runtimeRoot, sealedRuntimeTreeHash: await treeHash(sealedA.runtimeRoot), books },
        { routeKey: ROUTE_B, sealedRuntimeRoot: sealedB.runtimeRoot, sealedRuntimeTreeHash: await treeHash(sealedB.runtimeRoot), books },
      ],
      distIndexSummaries: [summaryFor(1), { ...summaryFor(1), routeKey: ROUTE_B, collectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3c9b" }],
    });

    for (const routeKey of [ROUTE, ROUTE_B]) {
      expect(await exists(join(candidateRoot, "dist/data/collections", routeKey, "books", `${BOOK}.json`))).toBe(true);
      expect(await exists(join(candidateRoot, "local-sources/collections", routeKey, "books", BOOK, "index.json"))).toBe(true);
    }
    expect(await exists(join(candidateRoot, "dist/data/books", `${BOOK}.json`))).toBe(false);
    expect(await exists(join(candidateRoot, "local-sources/books", BOOK, "index.json"))).toBe(false);
  });
});

describe("MaterializeCandidateError", () => {
  it("is a real Error subclass with a stable name", () => {
    const error = new MaterializeCandidateError("boom");
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("MaterializeCandidateError");
  });
});
