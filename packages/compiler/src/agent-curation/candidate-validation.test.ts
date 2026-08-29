import { createHash } from "node:crypto";
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stringify as stringifyYaml } from "yaml";
import { bookMapSchema, collectionCurationSchema, type BookMap, type CollectionCuration } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { DIGEST_CONTRACT_FINGERPRINT } from "../chapter-analysis/contract.js";
import {
  readCandidateBookMaps,
  readCandidateCollection,
  loadStageCandidateInputs,
  validateCandidateBookMaps,
  validateCandidateViewsAndGuides,
} from "./candidate-validation.js";

const routeKey = "fixture-route--a00001";

let root = "";

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

function sha256Bytes(bytes: Uint8Array): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

async function hashTreeSnapshot(base: string): Promise<string> {
  const entries: { path: string; sha256: string; bytes: number }[] = [];
  async function walk(relativePath: string): Promise<void> {
    const absolutePath = join(base, relativePath);
    const info = await lstat(absolutePath);
    if (info.isDirectory()) {
      for (const child of (await readdir(absolutePath)).sort()) {
        await walk(relativePath.length === 0 ? child : `${relativePath}/${child}`);
      }
      return;
    }
    if (!info.isFile()) return;
    const bytes = await readFile(absolutePath);
    entries.push({ path: relativePath, sha256: sha256Bytes(bytes), bytes: bytes.byteLength });
  }
  await walk("");
  entries.sort((left, right) => left.path.localeCompare(right.path));
  return hashCanonical(entries);
}

function collection(bookKeys: readonly string[]): CollectionCuration {
  return collectionCurationSchema.parse({
    id: "018f6d47-9c4a-7b2c-9f8e-123456789abc",
    name: "Fixture Collection",
    description: "Fixture collection for candidate validation.",
    skill_name: "fixture-collection",
    slug: "fixture-collection",
    contentLocale: "zh-CN",
    bookKeys: [...bookKeys],
    sourceInputs: ["fixtures"],
    skillOutputPath: ".agents/skills/fixture-collection",
    purpose: "test candidate validation",
    depth: "study",
    curationProfile: "standard",
    defaultCanvasPresetKey: "default",
    releasePolicy: {
      minNodeCount: 0,
      minCrossBookEdgeCount: 0,
      minChapterDigestCoverageRatio: 0,
    },
  });
}

function bookMap(bookKey: string): BookMap {
  return bookMapSchema.parse({
    book: bookKey,
    short_title: bookKey,
    focus_summary: `${bookKey} focus summary`,
    sources: {
      "core-source": {
        chapterHint: "Chapter 1",
        rangeHint: "1-2",
        quoteHint: `${bookKey} quote hint`,
      },
    },
    themes: [{
      key: "practice",
      title: `${bookKey} practice`,
      summary: "这个主题展示持续观察如何转成行动反馈，便于跨书比较。它保留来源边界并支持稳定重放。",
      sourceRefs: ["core-source"],
      itemRefs: ["core-method", "supporting-claim"],
    }],
    items: [{
      key: "core-method",
      type: "method",
      title: `${bookKey} method`,
      summary: "用证据推动持续行动。",
      sourceRefs: ["core-source"],
      provenance: "author_explicit",
      titleSource: "curated_label",
      details: `${bookKey} method details`,
    }, {
      key: "supporting-claim",
      type: "claim",
      title: `${bookKey} claim`,
      summary: "行动反馈需要定期复盘。",
      sourceRefs: ["core-source"],
      provenance: "author_implied",
      titleSource: "curated_label",
    }],
    relations: [{
      key: "method-supports-claim",
      from: "core-method",
      to: "supporting-claim",
      type: "supports",
      explanation: "方法为复盘主张提供操作路径。",
      provenance: "agent_curated",
      evidenceSourceRefs: ["core-source"],
    }],
    retiredKeys: { items: [], relations: [], sources: [] },
  });
}

async function writeYaml(relativePath: string, value: unknown): Promise<void> {
  const absolutePath = join(root, relativePath);
  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, stringifyYaml(value), "utf8");
}

async function writeCompiledManifest(bookKey: string, title = bookKey): Promise<void> {
  const fixture = JSON.parse(await readFile(resolve("fixtures/ui/views/compiled/books/views-alpha/manifest.json"), "utf8"));
  const chapters = JSON.parse(await readFile(resolve("fixtures/ui/views/compiled/books/views-alpha/chapters.json"), "utf8"));
  const anchors = JSON.parse(await readFile(resolve("fixtures/ui/views/compiled/books/views-alpha/anchors.json"), "utf8"));
  const paragraphs = await readFile(resolve("fixtures/ui/views/compiled/books/views-alpha/paragraphs.jsonl"), "utf8");
  const path = join(root, "compiled", "books", bookKey, "manifest.json");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ ...fixture, bookKey, title }), "utf8");
  await writeFile(join(dirname(path), "chapters.json"), JSON.stringify({ ...chapters, bookKey }), "utf8");
  await writeFile(join(dirname(path), "anchors.json"), JSON.stringify({ ...anchors, bookKey }), "utf8");
  await writeFile(join(dirname(path), "paragraphs.jsonl"), paragraphs, "utf8");
  const firstAnchor = anchors.anchors[0];
  await writeFile(join(root, "curation", "books", bookKey, "anchors.lock.json"), JSON.stringify({
    "core-source": {
      confirmed: {
        anchors: [{
          anchorId: firstAnchor.anchorId,
          textHash: firstAnchor.textHash,
          previousHash: firstAnchor.previousHash,
          nextHash: firstAnchor.nextHash,
        }],
        sourceSha256: fixture.sourceSha256,
        parserFingerprint: fixture.parserFingerprint,
      },
      migration: {
        status: "unchanged",
        anchorOutcomes: [{
          anchorId: firstAnchor.anchorId,
          status: "unchanged",
          candidateAnchorIds: [firstAnchor.anchorId],
          candidateBasis: "exact_hash",
          candidatesTruncated: false,
        }],
        sourceSha256: fixture.sourceSha256,
        parserFingerprint: fixture.parserFingerprint,
        anchorResolverFingerprint: "resolver_fixture0",
      },
    },
  }), "utf8");
}

async function writeChapterDigest(bookKey: string): Promise<string> {
  const digest = {
    schemaVersion: 1,
    bookKey,
    chapterKey: "ch01",
    summary: { text: "本章摘要。", sourceRefs: ["core-source"] },
    concepts: [{
      key: "core-concept",
      term: "核心概念",
      definition: "用证据推动持续行动。",
      sourceRefs: ["core-source"],
      promotedNodeRefs: ["core-method"],
    }],
    methods: [],
    mechanisms: [],
    conditions: [],
    limitations: [],
  };
  const digestPath = join(root, "curation", "books", bookKey, "chapter-digests", "ch01.yaml");
  await mkdir(dirname(digestPath), { recursive: true });
  await writeFile(digestPath, stringifyYaml(digest), "utf8");
  const sha = (digit: string) => `sha256:${digit.repeat(64)}`;
  await writeFile(
    join(root, "curation", "books", bookKey, "chapter-digests.lock.json"),
    JSON.stringify({
      schemaVersion: 2,
      bookKey,
      entries: [{
        chapterKey: "ch01",
        chapterContentHash: sha("1"),
        plannerFingerprint: sha("2"),
        digestContractFingerprint: DIGEST_CONTRACT_FINGERPRINT,
        chunkPlanHash: sha("3"),
        chunkCount: 1,
        chunkCompletions: [{ chunkKey: "ch01--001", requestHash: sha("4"), completionHash: sha("5") }],
        mergeReceiptHash: sha("6"),
        digestHash: hashCanonical(digest),
        sourceRefs: ["core-source"],
        promotedNodeRefs: ["core-method"],
      }],
    }),
    "utf8",
  );
  return digestPath;
}

async function writeCandidate(bookKeys: readonly string[]): Promise<void> {
  await writeYaml(`curation/collections/${routeKey}/collection.yaml`, collection(bookKeys));
  for (const bookKey of bookKeys) {
    await writeYaml(`curation/books/${bookKey}/book-map.yaml`, bookMap(bookKey));
  }
}

describe("candidate validation readers", () => {
  it("reads collection and sorted Book Map closure without mutating or reading control files", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-candidate-validation-"));
    await writeCandidate(["gamma", "alpha", "beta"]);
    await writeFile(join(root, "progress.json"), "{ not valid json", "utf8");
    await writeFile(join(root, "workflow-run.json"), "{ not valid json", "utf8");

    const before = await hashTreeSnapshot(root);
    const parsedCollection = await readCandidateCollection(root, routeKey);
    const bookMaps = await readCandidateBookMaps(root, parsedCollection.bookKeys);
    const facts = await validateCandidateBookMaps(root, routeKey);
    const after = await hashTreeSnapshot(root);

    expect(parsedCollection.bookKeys).toEqual(["gamma", "alpha", "beta"]);
    expect(bookMaps.map((entry) => entry.bookKey)).toEqual(["alpha", "beta", "gamma"]);
    expect(facts).toEqual([
      {
        bookKey: "alpha",
        bookMapSha256: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
        themeCount: 1,
        itemCount: 2,
        relationCount: 1,
        duplicateNodeCount: 0,
        unsupportedRelationCount: 0,
        unresolvedRefCount: 0,
      },
      {
        bookKey: "beta",
        bookMapSha256: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
        themeCount: 1,
        itemCount: 2,
        relationCount: 1,
        duplicateNodeCount: 0,
        unsupportedRelationCount: 0,
        unresolvedRefCount: 0,
      },
      {
        bookKey: "gamma",
        bookMapSha256: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
        themeCount: 1,
        itemCount: 2,
        relationCount: 1,
        duplicateNodeCount: 0,
        unsupportedRelationCount: 0,
        unresolvedRefCount: 0,
      },
    ]);
    expect(after).toBe(before);
  });

  it("loads a complete run-private candidate and hashes only its logical product manifest", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-candidate-validation-"));
    const runCurationRoot = join(root, ".work", "collections", "run_11111111111111111111111111111111", "curation");
    await writeYaml("curation/books/alpha/book-map.yaml", bookMap("alpha"));
    await writeYaml("curation/books/beta/book-map.yaml", bookMap("beta"));
    await writeCompiledManifest("alpha");
    await writeCompiledManifest("beta");
    const digestPath = await writeChapterDigest("alpha");
    await writeYaml(`curation/collections/${routeKey}/connections.yaml`, { connections: [] });
    await writeYaml(`curation/collections/${routeKey}/synthesis.yaml`, { items: [] });
    await writeYaml(`curation/collections/${routeKey}/views/overview.yaml`, {
      type: "overview",
      recommendedConnectionKeys: [],
    });
    const runRoot = dirname(runCurationRoot);
    await cp(join(root, "curation"), runCurationRoot, { recursive: true });
    await cp(join(root, "compiled"), join(runRoot, "compiled"), { recursive: true });
    const runCollection = join(runCurationRoot, "collections", routeKey, "collection.yaml");
    await mkdir(dirname(runCollection), { recursive: true });
    await writeFile(runCollection, stringifyYaml(collection(["beta", "alpha"])), "utf8");
    const changedAlpha = bookMapSchema.parse({ ...bookMap("alpha"), short_title: "run alpha" });
    const runAlpha = join(runCurationRoot, "books", "alpha", "book-map.yaml");
    await mkdir(dirname(runAlpha), { recursive: true });
    await writeFile(runAlpha, stringifyYaml(changedAlpha), "utf8");
    const runOverview = join(runCurationRoot, "collections", routeKey, "views", "overview.yaml");
    await mkdir(dirname(runOverview), { recursive: true });
    await writeFile(runOverview, stringifyYaml({
      type: "overview",
      recommendedConnectionKeys: ["run-choice"],
    }), "utf8");
    await writeFile(join(root, ".work", "collections", "run_11111111111111111111111111111111", "workflow-run.json"), "{ broken", "utf8");

    const beforeAuthority = await hashTreeSnapshot(join(root, "curation"));
    const beforeRun = await hashTreeSnapshot(runCurationRoot);
    const loaded = await loadStageCandidateInputs({ workspaceRoot: root, runCurationRoot, routeKey });

    expect(loaded.bookMaps.map((entry) => [entry.bookKey, entry.bookMap.short_title])).toEqual([
      ["alpha", "run alpha"],
      ["beta", "beta"],
    ]);
    expect(loaded.views.overview?.recommendedConnectionKeys).toEqual(["run-choice"]);
    expect(Object.keys(loaded.manifest)).toEqual([
      "compiled/books/alpha/chapters.json",
      "compiled/books/alpha/manifest.json",
      "compiled/books/beta/chapters.json",
      "compiled/books/beta/manifest.json",
      "curation/books/alpha/book-map.yaml",
      "curation/books/alpha/chapter-digests/ch01.yaml",
      "curation/books/beta/book-map.yaml",
      `curation/collections/${routeKey}/collection.yaml`,
      `curation/collections/${routeKey}/connections.yaml`,
      `curation/collections/${routeKey}/synthesis.yaml`,
      `curation/collections/${routeKey}/views/overview.yaml`,
    ]);
    expect(loaded.candidateHash).toBe(hashCanonical(Object.fromEntries(Object.entries(loaded.manifest).map(([path, sha256]) => [
      path.startsWith(`curation/collections/${routeKey}/`)
        ? `curation/collections/$route/${path.slice(`curation/collections/${routeKey}/`.length)}`
        : path,
      sha256,
    ]))));
    expect(loaded.synthesis.items).toEqual([]);
    expect(loaded.books.every((book) => book.normalizedBodyGraphemeCount > 0)).toBe(true);
    const alphaChaptersPath = join(runRoot, "compiled/books/alpha/chapters.json");
    const alphaChaptersRaw = await readFile(alphaChaptersPath, "utf8");
    const wrongKeyChapters = JSON.parse(alphaChaptersRaw);
    wrongKeyChapters.chapters = wrongKeyChapters.chapters.map((chapter: Record<string, unknown>, index: number) =>
      index === 0 ? { ...chapter, chapterKey: "ch99" } : chapter);
    await writeFile(alphaChaptersPath, JSON.stringify(wrongKeyChapters), "utf8");
    const wrongKeyLoaded = await loadStageCandidateInputs({ workspaceRoot: root, runCurationRoot, routeKey });
    expect(wrongKeyLoaded.books.find((book) => book.bookKey === "alpha")?.chapterCoverage).toMatchObject({
      parsedChapterCount: wrongKeyChapters.chapters.length,
      analyzedChapterCount: 0,
    });
    await writeFile(alphaChaptersPath, alphaChaptersRaw, "utf8");
    expect(Object.isFrozen(loaded)).toBe(true);
    expect(Object.keys(loaded.manifest)).not.toContain("workflow-run.json");
    await expect(hashTreeSnapshot(join(root, "curation"))).resolves.toBe(beforeAuthority);
    await expect(hashTreeSnapshot(runCurationRoot)).resolves.toBe(beforeRun);
    const digestLockPath = join(runCurationRoot, "books/alpha/chapter-digests.lock.json");
    await writeFile(digestLockPath, `${await readFile(digestLockPath, "utf8")}\n`, "utf8");
    const proofBytesChanged = await loadStageCandidateInputs({ workspaceRoot: root, runCurationRoot, routeKey });
    expect(proofBytesChanged.candidateHash).toBe(loaded.candidateHash);
    const chaptersPath = join(runRoot, "compiled/books/alpha/chapters.json");
    const chapters = JSON.parse(await readFile(chaptersPath, "utf8"));
    await writeFile(chaptersPath, JSON.stringify({ ...chapters, chapters: chapters.chapters.map((chapter: Record<string, unknown>, index: number) =>
      index === 0 ? { ...chapter, title: `${String(chapter.title)} changed` } : chapter) }), "utf8");
    const chaptersChanged = await loadStageCandidateInputs({ workspaceRoot: root, runCurationRoot, routeKey });
    expect(chaptersChanged.candidateHash).not.toBe(proofBytesChanged.candidateHash);
    const runDigestPath = join(runCurationRoot, "books/alpha/chapter-digests", basename(digestPath));
    await writeFile(runDigestPath, `${await readFile(runDigestPath, "utf8")}\n`, "utf8");
    const digestChanged = await loadStageCandidateInputs({ workspaceRoot: root, runCurationRoot, routeKey });
    expect(digestChanged.candidateHash).not.toBe(loaded.candidateHash);
    expect(digestChanged.books.find((book) => book.bookKey === "alpha")?.chapterDigests.state).toBe("present");
    const runManifestPath = join(runRoot, "compiled/books/alpha/manifest.json");
    const runManifest = JSON.parse(await readFile(runManifestPath, "utf8"));
    await writeFile(runManifestPath, JSON.stringify({ ...runManifest, title: "Alpha changed legally" }), "utf8");
    const changed = await loadStageCandidateInputs({ workspaceRoot: root, runCurationRoot, routeKey });
    expect(changed.candidateHash).not.toBe(digestChanged.candidateHash);
    expect(changed.books.find((book) => book.bookKey === "alpha")?.manifest.title).toBe("Alpha changed legally");
  });

  it("fails instead of falling through when a run-private Book Map is missing", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-candidate-validation-"));
    const runCurationRoot = join(root, ".work", "collections", "run_11111111111111111111111111111111", "curation");
    const collectionPath = join(runCurationRoot, "collections", routeKey, "collection.yaml");
    await mkdir(dirname(collectionPath), { recursive: true });
    await writeFile(collectionPath, stringifyYaml(collection(["alpha"])), "utf8");
    await writeYaml("curation/books/alpha/book-map.yaml", bookMap("alpha"));
    await expect(loadStageCandidateInputs({ workspaceRoot: root, runCurationRoot, routeKey }))
      .rejects.toThrow(/ENOENT|缺少/);
  });

  it("rejects a symlinked workspace ancestor above the run curation root", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-candidate-validation-"));
    const outside = await mkdtemp(join(tmpdir(), "bkg-candidate-validation-outside-"));
    await mkdir(join(outside, "run_11111111111111111111111111111111", "curation"), { recursive: true });
    await mkdir(join(root, ".work"), { recursive: true });
    try {
      await symlink(outside, join(root, ".work", "collections"));
    } catch {
      await rm(outside, { recursive: true, force: true });
      return;
    }
    await expect(loadStageCandidateInputs({
      workspaceRoot: root,
      runCurationRoot: join(root, ".work", "collections", "run_11111111111111111111111111111111", "curation"),
      routeKey,
    })).rejects.toThrow(/symlink|符号链接/i);
    await rm(outside, { recursive: true, force: true });
  });

  it("rejects route traversal before reading a collection", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-candidate-validation-"));
    await expect(readCandidateCollection(root, "../fixture-route--a00001")).rejects.toThrow();
  });

  it("validates view guides and reports unresolved guide references", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-candidate-validation-"));
    await cp(resolve("fixtures/ui/views/curation"), join(root, "curation"), { recursive: true });
    const fixtureRoute = "views-collection--f00002";

    await expect(validateCandidateViewsAndGuides(root, fixtureRoute)).resolves.toEqual({
      viewCount: 3,
      guideFieldCount: 11,
      unresolvedGuideRefCount: 0,
    });

    const presetPath = join(root, "curation", "collections", fixtureRoute, "views", "power-layers.yaml");
    const raw = await readFile(presetPath, "utf8");
    await writeFile(presetPath, raw.replace(
      "views-alpha/perceived-power-evidence",
      "views-alpha/missing-evidence",
    ), "utf8");
    await expect(validateCandidateViewsAndGuides(root, fixtureRoute)).resolves.toEqual({
      viewCount: 3,
      guideFieldCount: 11,
      unresolvedGuideRefCount: 1,
    });
  });

  it("accepts collection synthesis refs through the formal view resolver", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-candidate-validation-"));
    await cp(resolve("fixtures/ui/views/curation"), join(root, "curation"), { recursive: true });
    const fixtureRoute = "views-collection--f00002";
    await writeYaml(`curation/collections/${fixtureRoute}/views/synthesis-focus.yaml`, {
      type: "canvas-preset",
      key: "synthesis-focus",
      kind: "common-question",
      title: "综合方法",
      reason: "验证综合节点及其叶节点证据闭包。",
      priority: 5,
      requiredForRelease: false,
      grouping: { type: "book-columns", bookKeys: ["views-alpha", "views-beta"] },
      layout: "columns",
      focusNodeKeys: ["collection/combined-authority-playbook"],
      highlightEdgeKeys: [],
      guide: {
        summary: "综合两本书的方法。",
        conclusion: "先核验权限，再进入决策链。",
        steps: [{
          key: "synthesize",
          title: "查看综合方法",
          explanation: "沿综合节点回到两端证据。",
          why: "综合判断必须保留叶节点来源。",
          how: ["检查两端来源"],
          nodeKeys: ["collection/combined-authority-playbook"],
          edgeKeys: [],
          sourceRefs: ["views-alpha/verify-authority-evidence", "views-beta/decision-chain-evidence"],
        }],
        conditions: [{ text: "两端来源均存在。", sourceRefs: ["views-alpha/verify-authority-evidence"] }],
        limitations: [{ text: "不替代原书语境。", sourceRefs: ["views-beta/decision-chain-evidence"] }],
      },
    });

    await expect(validateCandidateViewsAndGuides(root, fixtureRoute)).resolves.toEqual({
      viewCount: 4,
      guideFieldCount: 14,
      unresolvedGuideRefCount: 0,
    });
  });

  it("rejects resolved guide sources that violate formal statement closure", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-candidate-validation-"));
    await cp(resolve("fixtures/ui/views/curation"), join(root, "curation"), { recursive: true });
    const fixtureRoute = "views-collection--f00002";
    const presetPath = join(root, "curation", "collections", fixtureRoute, "views", "power-layers.yaml");
    const raw = await readFile(presetPath, "utf8");
    const needle = "views-alpha/perceived-power-evidence";
    const last = raw.lastIndexOf(needle);
    await writeFile(
      presetPath,
      `${raw.slice(0, last)}views-beta/objective-standards-evidence${raw.slice(last + needle.length)}`,
      "utf8",
    );

    await expect(validateCandidateViewsAndGuides(root, fixtureRoute))
      .rejects.toThrow(/未在步骤中声明|statement/i);
  });

  it("rejects a MethodChain guide that leaves the formal main-chain coverage", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-candidate-validation-"));
    await cp(resolve("fixtures/ui/views/curation"), join(root, "curation"), { recursive: true });
    const fixtureRoute = "views-collection--f00002";
    const chainPath = join(root, "curation", "collections", fixtureRoute, "views", "stalemate-chain.yaml");
    const raw = await readFile(chainPath, "utf8");
    const needle = "        - views-alpha/detect-stall\n";
    const last = raw.lastIndexOf(needle);
    await writeFile(
      chainPath,
      `${raw.slice(0, last)}        - views-beta/distinguish-position\n${raw.slice(last + needle.length)}`,
      "utf8",
    );

    await expect(validateCandidateViewsAndGuides(root, fixtureRoute))
      .rejects.toThrow(/主链顺序|覆盖不一致/i);
  });

  it("rejects a symlinked ancestor in the candidate collection path", async () => {
    root = await mkdtemp(join(tmpdir(), "bkg-candidate-validation-"));
    const outside = await mkdtemp(join(tmpdir(), "bkg-candidate-validation-outside-"));
    await mkdir(join(outside, routeKey), { recursive: true });
    await writeFile(join(outside, routeKey, "collection.yaml"), stringifyYaml(collection(["alpha"])), "utf8");
    await mkdir(join(root, "curation"), { recursive: true });
    try {
      await symlink(outside, join(root, "curation", "collections"));
    } catch {
      await rm(outside, { recursive: true, force: true });
      return;
    }

    await expect(readCandidateCollection(root, routeKey)).rejects.toThrow(/symlink|符号链接/i);
    await rm(outside, { recursive: true, force: true });
  });
});
