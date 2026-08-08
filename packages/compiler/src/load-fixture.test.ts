import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { fixtureToCompileInput } from "./compile-input.js";
import { DependencyIsolationRequiredError, buildDistData } from "./emit-dist-data.js";
import { loadFixture } from "./load-fixture.js";
import { DIST_DATA_DIR, DIST_SKILLS_DIR, LOCAL_SOURCES_DIR } from "./paths.js";

const FIXTURE = "fixtures/ui/minimal";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

/** 复制真实 fixture 到临时目录，供需要“先破坏一个文件再加载”的测试使用。 */
async function copyFixtureToTemp(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-fixture-"));
  await cp(FIXTURE, tempRoot, { recursive: true });
  return tempRoot;
}

describe("paths", () => {
  it("keeps local sources outside dist so `deploy dist/` needs no exclusion rules", () => {
    expect(LOCAL_SOURCES_DIR.startsWith("dist")).toBe(false);
    expect(DIST_DATA_DIR).toBe("dist/data");
    expect(DIST_SKILLS_DIR).toBe("dist/skills");
    expect(LOCAL_SOURCES_DIR).toBe("local-sources");
  });
});

describe("loadFixture", () => {
  it("loads two books and one cross-book connection", async () => {
    const loaded = await loadFixture(FIXTURE);
    expect(loaded.dataOrigin).toBe("synthetic_fixture");
    expect(loaded.books.map((book) => book.manifest.bookKey).sort()).toEqual([
      "fixture-alpha",
      "fixture-beta",
    ]);
    expect(loaded.connections.connections).toHaveLength(1);
  });

  it("pairs each book map with its book package", async () => {
    const loaded = await loadFixture(FIXTURE);
    const alpha = loaded.books.find((book) => book.manifest.bookKey === "fixture-alpha");
    expect(alpha?.bookMap.items[0]?.key).toBe("suspend-core-dispute");
    // ch01 有意使用 3 段（而非 2 段），让同一章内的两个 source label 拥有互不相同的
    // 锚点范围（p1-p2 与 p3）。见 fixtures/ui/minimal 的 Task 16 设计说明。
    // ch02 的 5 段是 Task 8 补的占位填充正文，不属于任何 source label，只用于让
    // fixture 的可携带引文预算比例贴近真实书籍规模。
    expect(alpha?.paragraphs).toHaveLength(8);
  });

  it("rejects a connection endpoint that is not a known item", async () => {
    await expect(loadFixture(FIXTURE, {
      overrideConnections: {
        connections: [
          {
            key: "dangling",
            title: "悬空",
            from: "fixture-alpha/does-not-exist",
            to: "fixture-beta/reframe-position-as-interest",
            type: "supports",
            explanation: "这条关系引用了不存在的节点，应当被拒绝，用于验证端点校验生效。",
            evidenceSourceRefs: [
              "fixture-alpha/deadlock-peripheral-issues",
              "fixture-beta/position-vs-interest",
            ],
          },
        ],
      },
    })).rejects.toThrow(/不存在的 item key/);
  });

  it("rejects an evidence source ref that is not a declared source label", async () => {
    await expect(loadFixture(FIXTURE, {
      overrideConnections: {
        connections: [
          {
            key: "bad-evidence",
            title: "证据不存在",
            from: "fixture-alpha/suspend-core-dispute",
            to: "fixture-beta/reframe-position-as-interest",
            type: "supports",
            explanation: "这条关系引用了不存在的 source label，应当被拒绝，用于验证来源校验生效。",
            evidenceSourceRefs: ["fixture-alpha/nope", "fixture-beta/position-vs-interest"],
          },
        ],
      },
    })).rejects.toThrow(/不存在的 source label/);
  });

  it("rejects a book package whose files disagree on bookKey (proves the consistency check is actually wired in)", async () => {
    const root = await copyFixtureToTemp();
    const chaptersPath = join(root, "compiled/books/fixture-alpha/chapters.json");
    const chapters = JSON.parse(await readFile(chaptersPath, "utf8"));
    chapters.bookKey = "fixture-beta";
    await writeFile(chaptersPath, JSON.stringify(chapters), "utf8");

    await expect(loadFixture(root)).rejects.toThrow(/chapters\.json.*bookKey/);
  });

  const collectionYamlPath = (root: string) =>
    join(root, "curation/collections/fixture-collection--f00001/collection.yaml");

  it("rejects a collection.yaml bookKeys entry that was never actually loaded", async () => {
    const root = await copyFixtureToTemp();
    const path = collectionYamlPath(root);
    const collection = parseYaml(await readFile(path, "utf8")) as { bookKeys: string[] };
    collection.bookKeys = ["missing-book", "fixture-beta"];
    await writeFile(path, stringifyYaml(collection), "utf8");

    await expect(loadFixture(root)).rejects.toThrow(/missing-book/);
  });

  it("rejects a loaded book that collection.yaml's bookKeys never declares", async () => {
    const root = await copyFixtureToTemp();
    const path = collectionYamlPath(root);
    const collection = parseYaml(await readFile(path, "utf8")) as { bookKeys: string[] };
    // fixture-alpha 仍然是 compiled/books/ 下真实存在、被加载的书，只是不出现在声明里。
    collection.bookKeys = ["fixture-beta"];
    await writeFile(path, stringifyYaml(collection), "utf8");

    await expect(loadFixture(root)).rejects.toThrow(/fixture-alpha/);
  });

  it("rejects a book directory whose folder name disagrees with its own (internally consistent) manifest.bookKey", async () => {
    const root = await copyFixtureToTemp();
    // manifest/chapters/anchors/book-map 全部一致地改成 "renamed-book"，只有目录名
    // 仍然是 "fixture-alpha"——单独隔离出"目录名 vs manifest bookKey"这条检查，
    // 不与已有的"文件间 bookKey 互相印证"检查混在一起触发。
    const bookDir = join(root, "compiled/books/fixture-alpha");
    for (const file of ["manifest.json", "chapters.json", "anchors.json"]) {
      const path = join(bookDir, file);
      const data = JSON.parse(await readFile(path, "utf8"));
      data.bookKey = "renamed-book";
      await writeFile(path, JSON.stringify(data), "utf8");
    }
    const bookMapPath = join(root, "curation/books/fixture-alpha/book-map.yaml");
    const bookMap = parseYaml(await readFile(bookMapPath, "utf8")) as { book: string };
    bookMap.book = "renamed-book";
    await writeFile(bookMapPath, stringifyYaml(bookMap), "utf8");

    await expect(loadFixture(root)).rejects.toThrow(/fixture-alpha.*renamed-book|renamed-book.*fixture-alpha/);
  });

  it("rejects two book directories that declare the same manifest.bookKey", async () => {
    const root = await copyFixtureToTemp();
    // 完整复制 fixture-alpha 到一个新目录，但内部所有文件仍然写着 bookKey: fixture-alpha——
    // 目录名不同，manifest.bookKey 却相同。
    await cp(
      join(root, "compiled/books/fixture-alpha"),
      join(root, "compiled/books/fixture-alpha-copy"),
      { recursive: true },
    );
    await cp(
      join(root, "curation/books/fixture-alpha"),
      join(root, "curation/books/fixture-alpha-copy"),
      { recursive: true },
    );

    await expect(loadFixture(root)).rejects.toThrow(/fixture-alpha/);
  });

  it("reports an isolated source without classifying it as a structural load error", async () => {
    const root = await copyFixtureToTemp();
    const lockPath = join(root, "curation/books/fixture-alpha/anchors.lock.json");
    const lock = JSON.parse(await readFile(lockPath, "utf8"));
    const entry = lock["deadlock-peripheral-issues"];
    entry.migration.status = "changed";
    entry.migration.anchorOutcomes = entry.confirmed.anchors.map(
      (anchor: { anchorId: string }) => ({
        anchorId: anchor.anchorId,
        status: "changed",
        candidateAnchorIds: ["pa_alphanew"],
        candidateBasis: "between_surviving_neighbours",
        candidatesTruncated: false,
      }),
    );
    await writeFile(lockPath, JSON.stringify(lock, null, 2));

    const fixture = await loadFixture(root);
    expect(fixture.isolatedSourceRefs).toEqual([
      "fixture-alpha/deadlock-peripheral-issues",
    ]);
    expect(() => buildDistData(fixtureToCompileInput(fixture))).toThrow(
      DependencyIsolationRequiredError,
    );
  });

  it("cross-validates chapter Digests through the shared loader — wholly absent becomes an explicit all-unavailable model", async () => {
    const loaded = await loadFixture(FIXTURE);
    const alpha = loaded.books.find((book) => book.manifest.bookKey === "fixture-alpha")!;
    expect(alpha.chapterDigests).toBeDefined();
    expect(alpha.chapterDigests!.durable).toEqual({ state: "absent", digests: [], lock: null });
    expect(alpha.chapterDigests!.report.coverageRatio).toBe(0);
    expect(alpha.chapterDigests!.report.chapters.every((chapter) => chapter.state === "unavailable")).toBe(true);
  });

  it("loads a real Digest/lock pair for a fixture book through the shared curation loader, not a fixture-only parser", async () => {
    const root = await copyFixtureToTemp();
    const digest = {
      schemaVersion: 1,
      bookKey: "fixture-alpha",
      chapterKey: "ch01",
      summary: { text: "本章讲述如何处理谈判僵局。", sourceRefs: ["deadlock-peripheral-issues"] },
      concepts: [
        {
          key: "peripheral-first",
          term: "先外围后核心",
          definition: "遇到僵局时先处理外围议题，恢复推进后再回到核心争议。",
          sourceRefs: ["deadlock-peripheral-issues"],
          promotedNodeRefs: ["suspend-core-dispute"],
        },
      ],
      methods: [],
      mechanisms: [],
      conditions: [],
      limitations: [],
    };
    const { hashCanonical } = await import("./fingerprint.js");
    const { DIGEST_CONTRACT_FINGERPRINT } = await import("./chapter-analysis/contract.js");
    const sha = (seed: string) => `sha256:${"0123456789abcdef"[seed.charCodeAt(0) % 16]!.repeat(64)}`;
    const lock = {
      schemaVersion: 2,
      bookKey: "fixture-alpha",
      entries: [
        {
          chapterKey: "ch01",
          chapterContentHash: sha("a"),
          plannerFingerprint: sha("b"),
          digestContractFingerprint: DIGEST_CONTRACT_FINGERPRINT,
          chunkPlanHash: sha("c"),
          chunkCount: 1,
          chunkCompletions: [{ chunkKey: "ch01--001", requestHash: sha("d"), completionHash: sha("e") }],
          mergeReceiptHash: sha("f"),
          digestHash: hashCanonical(digest),
          sourceRefs: ["deadlock-peripheral-issues"],
          promotedNodeRefs: ["suspend-core-dispute"],
        },
      ],
    };
    const digestsDir = join(root, "curation/books/fixture-alpha/chapter-digests");
    await mkdir(digestsDir, { recursive: true });
    await writeFile(join(digestsDir, "ch01.yaml"), stringifyYaml(digest), "utf8");
    await writeFile(
      join(root, "curation/books/fixture-alpha/chapter-digests.lock.json"),
      `${JSON.stringify(lock)}\n`,
      "utf8",
    );

    const loaded = await loadFixture(root);
    const alpha = loaded.books.find((book) => book.manifest.bookKey === "fixture-alpha")!;
    expect(alpha.chapterDigests!.durable.state).toBe("present");
    const ch01 = alpha.chapterDigests!.report.chapters.find((chapter) => chapter.chapterKey === "ch01");
    expect(ch01?.state).toBe("ready");
    expect(ch01?.semanticUnitCount).toBe(1);
  });
});
