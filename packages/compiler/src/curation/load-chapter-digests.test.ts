import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stringify as stringifyYaml } from "yaml";
import type { AnchorRecord, AnchorsFile, AnchorsLock, BookMap, ChapterDigestCuration, ChaptersFile, ParagraphRecord } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { DIGEST_CONTRACT_FINGERPRINT } from "../chapter-analysis/contract.js";
import { createFilesystemReader, type AuthorityReader } from "../publication/authority-inventory.js";
import {
  crossValidateChapterDigestsWithBookPackage,
  loadDurableChapterDigestCuration,
  MAX_DIGEST_LOCK_BYTES,
  MAX_DIGEST_YAML_BYTES,
} from "./load-chapter-digests.js";

let root = "";

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

async function freshRoot(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), "bkg-chapter-digests-"));
  return root;
}

const sha = (seed: string): string => {
  const digits = "0123456789abcdef";
  return `sha256:${digits[seed.charCodeAt(0) % 16]!.repeat(64)}`;
};

function bookMapFixture(overrides: Partial<BookMap> = {}): BookMap {
  return {
    book: "advantage",
    short_title: "优势谈判",
    focus_summary: "占位。",
    sources: { "core-concept": { chapterHint: "第一章", rangeHint: "p001-p001", quoteHint: "第一段" } },
    themes: [],
    items: [
      {
        key: "anchoring-node",
        type: "claim",
        title: "锚定效应",
        summary: "占位摘要。",
        sourceRefs: ["core-concept"],
        provenance: "author_explicit",
        titleSource: "curated_label",
      },
    ],
    relations: [],
    retiredKeys: { items: [], relations: [], sources: [] },
    ...overrides,
  };
}

function digestFixture(overrides: Partial<ChapterDigestCuration> = {}): ChapterDigestCuration {
  return {
    schemaVersion: 1,
    bookKey: "advantage",
    chapterKey: "ch01",
    summary: { text: "本章摘要。", sourceRefs: ["core-concept"] },
    concepts: [
      {
        key: "anchoring",
        term: "锚定",
        definition: "第一个报价锚定谈判范围。",
        sourceRefs: ["core-concept"],
        promotedNodeRefs: ["anchoring-node"],
      },
    ],
    methods: [],
    mechanisms: [],
    conditions: [],
    limitations: [],
    ...overrides,
  };
}

function lockEntryFor(digest: ChapterDigestCuration, overrides: Record<string, unknown> = {}) {
  const items = [
    ...digest.concepts,
    ...digest.methods,
    ...digest.mechanisms,
    ...digest.conditions,
    ...digest.limitations,
    ...digest.methods.flatMap((m) => m.limitations),
  ];
  return {
    chapterKey: digest.chapterKey,
    chapterContentHash: sha("a"),
    plannerFingerprint: sha("b"),
    digestContractFingerprint: DIGEST_CONTRACT_FINGERPRINT,
    chunkPlanHash: sha("c"),
    chunkCount: 1,
    chunkCompletions: [{ chunkKey: `${digest.chapterKey}--001`, requestHash: sha("d"), completionHash: sha("e") }],
    mergeReceiptHash: sha("f"),
    digestHash: hashCanonical(digest),
    sourceRefs: [...new Set([digest.summary.sourceRefs, ...items.map((i) => i.sourceRefs)].flat())].sort(),
    promotedNodeRefs: [...new Set(items.flatMap((i) => i.promotedNodeRefs))].sort(),
    ...overrides,
  };
}

async function writeDigestWorkspace(
  workspaceRoot: string,
  bookKey: string,
  digests: readonly ChapterDigestCuration[],
  lockEntries: readonly unknown[],
): Promise<void> {
  const dir = join(workspaceRoot, "curation/books", bookKey, "chapter-digests");
  await mkdir(dir, { recursive: true });
  for (const digest of digests) {
    await writeFile(join(dir, `${digest.chapterKey}.yaml`), stringifyYaml(digest), "utf8");
  }
  await writeFile(
    join(workspaceRoot, "curation/books", bookKey, "chapter-digests.lock.json"),
    `${JSON.stringify({ schemaVersion: 2, bookKey, entries: lockEntries })}\n`,
    "utf8",
  );
}

function bookPackageFixture(chapterKeys: readonly string[]): {
  readonly manifest: { readonly bookKey: string };
  readonly chapters: ChaptersFile;
  readonly paragraphs: readonly ParagraphRecord[];
  readonly anchors: AnchorsFile;
  readonly bookMap: BookMap;
  readonly anchorsLock: AnchorsLock;
} {
  const chapters = chapterKeys.map((chapterKey, index) => ({
    chapterKey,
    title: chapterKey,
    order: index + 1,
    anchorIds: [`pa_${chapterKey}`],
  }));
  const anchors: AnchorRecord[] = chapterKeys.map((chapterKey) => ({
    anchorId: `pa_${chapterKey}`,
    documentRef: `text/${chapterKey}.xhtml`,
    sourcePosition: { kind: "epub", href: `text/${chapterKey}.xhtml`, fragment: null },
    textHash: sha(chapterKey),
    occurrenceIndexAmongSameHash: 0,
    previousHash: null,
    nextHash: null,
    chapterKey,
    paragraphOrder: 1,
  }));
  const paragraphs: ParagraphRecord[] = chapterKeys.map((chapterKey) => ({
    anchorId: `pa_${chapterKey}`,
    chapterKey,
    order: 1,
    text: "占位正文。",
  }));
  // One source label per chapter (e.g. "ch01-concept"), each resolving only to that
  // chapter's own anchor — so a Digest can only cite in-chapter evidence by construction,
  // and tests that deliberately cross chapters have to do so explicitly.
  const sources = Object.fromEntries(
    chapterKeys.map((chapterKey) => [`${chapterKey}-concept`, { chapterHint: chapterKey, rangeHint: "p001-p001", quoteHint: "占位" }]),
  );
  const anchorsLock = Object.fromEntries(
    chapterKeys.map((chapterKey) => [
      `${chapterKey}-concept`,
      {
        confirmed: { anchors: [{ anchorId: `pa_${chapterKey}`, textHash: sha(chapterKey), previousHash: null, nextHash: null }], sourceSha256: sha("s"), parserFingerprint: "parser_test0001" },
        migration: {
          status: "unchanged" as const,
          anchorOutcomes: [{ anchorId: `pa_${chapterKey}`, status: "unchanged" as const, candidateAnchorIds: [`pa_${chapterKey}`], candidateBasis: "exact_hash" as const, candidatesTruncated: false }],
          sourceSha256: sha("s"),
          parserFingerprint: "parser_test0001",
          anchorResolverFingerprint: "resolver_test0000000",
        },
      },
    ]),
  ) as AnchorsLock;
  return {
    manifest: { bookKey: "advantage" },
    chapters: { bookKey: "advantage", chapters },
    paragraphs,
    anchors: { bookKey: "advantage", anchors },
    bookMap: bookMapFixture({ sources, items: [] }),
    anchorsLock,
  };
}

describe("loadDurableChapterDigestCuration — bootstrap matrix", () => {
  it("returns the absent state when neither the directory nor the lock exists", async () => {
    const workspace = await freshRoot();
    const reader = createFilesystemReader(workspace);
    const result = await loadDurableChapterDigestCuration(reader, "advantage", bookMapFixture());
    expect(result).toEqual({ state: "absent", digests: [], lock: null });
  });

  it("loads a matching one-chapter Digest/lock pair", async () => {
    const workspace = await freshRoot();
    const digest = digestFixture();
    await writeDigestWorkspace(workspace, "advantage", [digest], [lockEntryFor(digest)]);
    const reader = createFilesystemReader(workspace);
    const result = await loadDurableChapterDigestCuration(reader, "advantage", bookMapFixture());
    expect(result.state).toBe("present");
    expect(result.digests).toHaveLength(1);
    expect(result.digests[0]!.chapterKey).toBe("ch01");
  });

  it("rejects lock source and promotion commitments that do not match the bound Digest", async () => {
    const workspace = await freshRoot();
    const digest = digestFixture();
    await writeDigestWorkspace(workspace, "advantage", [digest], [
      lockEntryFor(digest, { sourceRefs: ["different-source"] }),
    ]);
    const reader = createFilesystemReader(workspace);
    await expect(loadDurableChapterDigestCuration(reader, "advantage", bookMapFixture())).rejects.toThrow(
      /reference commitments mismatch/,
    );
  });

  it("rejects a lock with no chapter-digests directory", async () => {
    const workspace = await freshRoot();
    const digest = digestFixture();
    await mkdir(join(workspace, "curation/books/advantage"), { recursive: true });
    await writeFile(
      join(workspace, "curation/books/advantage/chapter-digests.lock.json"),
      `${JSON.stringify({ schemaVersion: 2, bookKey: "advantage", entries: [lockEntryFor(digest)] })}\n`,
      "utf8",
    );
    const reader = createFilesystemReader(workspace);
    await expect(loadDurableChapterDigestCuration(reader, "advantage", bookMapFixture())).rejects.toThrow();
  });

  it("rejects a chapter-digests directory with no lock", async () => {
    const workspace = await freshRoot();
    const dir = join(workspace, "curation/books/advantage/chapter-digests");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "ch01.yaml"), stringifyYaml(digestFixture()), "utf8");
    const reader = createFilesystemReader(workspace);
    await expect(loadDurableChapterDigestCuration(reader, "advantage", bookMapFixture())).rejects.toThrow();
  });

  it("rejects an unexpected member in the chapter-digests directory", async () => {
    const workspace = await freshRoot();
    const digest = digestFixture();
    await writeDigestWorkspace(workspace, "advantage", [digest], [lockEntryFor(digest)]);
    await writeFile(join(workspace, "curation/books/advantage/chapter-digests/notes.txt"), "stray file", "utf8");
    const reader = createFilesystemReader(workspace);
    await expect(loadDurableChapterDigestCuration(reader, "advantage", bookMapFixture())).rejects.toThrow();
  });

  it("rejects a lock entry with no matching Digest file (membership mismatch)", async () => {
    const workspace = await freshRoot();
    const digest = digestFixture();
    const extraEntry = lockEntryFor({ ...digest, chapterKey: "ch02" });
    await writeDigestWorkspace(workspace, "advantage", [digest], [lockEntryFor(digest), extraEntry]);
    const reader = createFilesystemReader(workspace);
    await expect(loadDurableChapterDigestCuration(reader, "advantage", bookMapFixture())).rejects.toThrow();
  });

  it("rejects a Digest file with no matching lock entry (membership mismatch)", async () => {
    const workspace = await freshRoot();
    const digest1 = digestFixture();
    const digest2 = { ...digestFixture(), chapterKey: "ch02" };
    await writeDigestWorkspace(workspace, "advantage", [digest1, digest2], [lockEntryFor(digest1)]);
    const reader = createFilesystemReader(workspace);
    await expect(loadDurableChapterDigestCuration(reader, "advantage", bookMapFixture())).rejects.toThrow();
  });

  it("rejects a filename/internal chapterKey mismatch", async () => {
    const workspace = await freshRoot();
    const digest = digestFixture({ chapterKey: "ch02" }); // internal key says ch02
    const dir = join(workspace, "curation/books/advantage/chapter-digests");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "ch01.yaml"), stringifyYaml(digest), "utf8"); // filename says ch01
    await writeFile(
      join(workspace, "curation/books/advantage/chapter-digests.lock.json"),
      `${JSON.stringify({ schemaVersion: 2, bookKey: "advantage", entries: [lockEntryFor({ ...digest, chapterKey: "ch01" })] })}\n`,
      "utf8",
    );
    const reader = createFilesystemReader(workspace);
    await expect(loadDurableChapterDigestCuration(reader, "advantage", bookMapFixture())).rejects.toThrow(/path\/key mismatch/);
  });

  it("rejects an unknown source ref", async () => {
    const workspace = await freshRoot();
    const digest = digestFixture({
      concepts: [{ key: "anchoring", term: "锚定", definition: "占位。", sourceRefs: ["does-not-exist"], promotedNodeRefs: [] }],
      zeroPromotionReason: "占位：本测试只关心 source ref 校验。",
    });
    await writeDigestWorkspace(workspace, "advantage", [digest], [lockEntryFor(digest)]);
    const reader = createFilesystemReader(workspace);
    await expect(loadDurableChapterDigestCuration(reader, "advantage", bookMapFixture())).rejects.toThrow(/unknown Digest source ref/);
  });

  it("rejects an unknown promoted node ref", async () => {
    const workspace = await freshRoot();
    const digest = digestFixture({
      concepts: [{ key: "anchoring", term: "锚定", definition: "占位。", sourceRefs: ["core-concept"], promotedNodeRefs: ["does-not-exist"] }],
    });
    await writeDigestWorkspace(workspace, "advantage", [digest], [lockEntryFor(digest)]);
    const reader = createFilesystemReader(workspace);
    await expect(loadDurableChapterDigestCuration(reader, "advantage", bookMapFixture())).rejects.toThrow(/unknown Digest node ref/);
  });

  it("rejects a promotion with no shared source evidence", async () => {
    const workspace = await freshRoot();
    const bookMap = bookMapFixture({
      sources: { "core-concept": { chapterHint: "h", rangeHint: "r", quoteHint: "q" }, "other-concept": { chapterHint: "h", rangeHint: "r", quoteHint: "q2" } },
      items: [
        { key: "anchoring-node", type: "claim", title: "锚定", summary: "占位。", sourceRefs: ["other-concept"], provenance: "author_explicit", titleSource: "curated_label" },
      ],
    });
    const digest = digestFixture(); // concept cites core-concept, but anchoring-node only cites other-concept
    await writeDigestWorkspace(workspace, "advantage", [digest], [lockEntryFor(digest)]);
    const reader = createFilesystemReader(workspace);
    await expect(loadDurableChapterDigestCuration(reader, "advantage", bookMap)).rejects.toThrow(/no shared source evidence/);
  });

  it("accepts a genuine zero-promotion Digest end to end", async () => {
    const workspace = await freshRoot();
    const digest = digestFixture({
      concepts: [{ key: "anchoring", term: "锚定", definition: "占位。", sourceRefs: ["core-concept"], promotedNodeRefs: [] }],
      zeroPromotionReason: "已在其它章节提升，此处不重复。",
    });
    await writeDigestWorkspace(workspace, "advantage", [digest], [lockEntryFor(digest)]);
    const reader = createFilesystemReader(workspace);
    const result = await loadDurableChapterDigestCuration(reader, "advantage", bookMapFixture());
    expect(result.state).toBe("present");
  });

  it("resolves a YAML alias to its target value without bypassing validation", async () => {
    const workspace = await freshRoot();
    const dir = join(workspace, "curation/books/advantage/chapter-digests");
    await mkdir(dir, { recursive: true });
    const yamlWithAlias = [
      "schemaVersion: 1",
      "bookKey: advantage",
      "chapterKey: ch01",
      "summary: {text: 本章摘要。, sourceRefs: &shared [core-concept]}",
      "concepts:",
      "  - {key: anchoring, term: 锚定, definition: 占位一。, sourceRefs: *shared, promotedNodeRefs: [anchoring-node]}",
      "  - {key: framing, term: 框架, definition: 占位二。, sourceRefs: *shared, promotedNodeRefs: []}",
      "methods: []",
      "mechanisms: []",
      "conditions: []",
      "limitations: []",
      "",
    ].join("\n");
    await writeFile(join(dir, "ch01.yaml"), yamlWithAlias, "utf8");
    const { parse: parseYaml } = await import("yaml");
    const parsedDigest = parseYaml(yamlWithAlias) as ChapterDigestCuration;
    await writeFile(
      join(workspace, "curation/books/advantage/chapter-digests.lock.json"),
      `${JSON.stringify({ schemaVersion: 2, bookKey: "advantage", entries: [lockEntryFor(parsedDigest)] })}\n`,
      "utf8",
    );
    const reader = createFilesystemReader(workspace);
    const result = await loadDurableChapterDigestCuration(reader, "advantage", bookMapFixture());
    expect(result.state).toBe("present");
    expect(result.digests[0]!.concepts.map((c) => c.sourceRefs)).toEqual([["core-concept"], ["core-concept"]]);
  });

  it("never requests any compiled/ path — the durable loader is compiled-independent", async () => {
    const workspace = await freshRoot();
    const digest = digestFixture();
    await writeDigestWorkspace(workspace, "advantage", [digest], [lockEntryFor(digest)]);
    const real = createFilesystemReader(workspace);
    const poisoned: AuthorityReader = {
      readText: (path) => {
        if (path.startsWith("compiled/")) throw new Error(`must not read compiled/: ${path}`);
        return real.readText(path);
      },
      list: (path) => {
        if (path.startsWith("compiled/")) throw new Error(`must not list compiled/: ${path}`);
        return real.list(path);
      },
    };
    const result = await loadDurableChapterDigestCuration(poisoned, "advantage", bookMapFixture());
    expect(result.state).toBe("present");
  });

  describe("pre-parse byte boundaries", () => {
    it(`accepts a Digest YAML at exactly ${MAX_DIGEST_YAML_BYTES} UTF-8 bytes`, async () => {
      const workspace = await freshRoot();
      const digest = digestFixture();
      const dir = join(workspace, "curation/books/advantage/chapter-digests");
      await mkdir(dir, { recursive: true });
      const base = stringifyYaml(digest);
      const needed = MAX_DIGEST_YAML_BYTES - Buffer.byteLength(base, "utf8");
      expect(needed).toBeGreaterThan(1);
      const padded = `${base}#${"x".repeat(needed - 1)}`;
      expect(Buffer.byteLength(padded, "utf8")).toBe(MAX_DIGEST_YAML_BYTES);
      await writeFile(join(dir, "ch01.yaml"), padded, "utf8");
      await writeFile(
        join(workspace, "curation/books/advantage/chapter-digests.lock.json"),
        `${JSON.stringify({ schemaVersion: 2, bookKey: "advantage", entries: [lockEntryFor(digest)] })}\n`,
        "utf8",
      );
      const reader = createFilesystemReader(workspace);
      const result = await loadDurableChapterDigestCuration(reader, "advantage", bookMapFixture());
      expect(result.state).toBe("present");
    });

    it(`rejects a Digest YAML at ${MAX_DIGEST_YAML_BYTES + 1} UTF-8 bytes before the YAML parser ever runs`, async () => {
      const workspace = await freshRoot();
      const digest = digestFixture();
      const dir = join(workspace, "curation/books/advantage/chapter-digests");
      await mkdir(dir, { recursive: true });
      const base = stringifyYaml(digest);
      const needed = MAX_DIGEST_YAML_BYTES + 1 - Buffer.byteLength(base, "utf8");
      const padded = `${base}#${"x".repeat(needed - 1)}`;
      expect(Buffer.byteLength(padded, "utf8")).toBe(MAX_DIGEST_YAML_BYTES + 1);
      await writeFile(join(dir, "ch01.yaml"), padded, "utf8");
      await writeFile(
        join(workspace, "curation/books/advantage/chapter-digests.lock.json"),
        `${JSON.stringify({ schemaVersion: 2, bookKey: "advantage", entries: [lockEntryFor(digest)] })}\n`,
        "utf8",
      );
      const reader = createFilesystemReader(workspace);
      await expect(loadDurableChapterDigestCuration(reader, "advantage", bookMapFixture())).rejects.toThrow(
        new RegExp(`exceeds ${MAX_DIGEST_YAML_BYTES} UTF-8 bytes`),
      );
    });

    it(`accepts a coverage lock at exactly ${MAX_DIGEST_LOCK_BYTES} UTF-8 bytes`, async () => {
      const workspace = await freshRoot();
      const digest = digestFixture();
      const dir = join(workspace, "curation/books/advantage/chapter-digests");
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "ch01.yaml"), stringifyYaml(digest), "utf8");
      const base = `${JSON.stringify({ schemaVersion: 2, bookKey: "advantage", entries: [lockEntryFor(digest)] })}\n`;
      const needed = MAX_DIGEST_LOCK_BYTES - Buffer.byteLength(base, "utf8");
      expect(needed).toBeGreaterThan(0);
      const padded = base.replace(/\n$/, `${" ".repeat(needed)}\n`);
      expect(Buffer.byteLength(padded, "utf8")).toBe(MAX_DIGEST_LOCK_BYTES);
      await writeFile(join(workspace, "curation/books/advantage/chapter-digests.lock.json"), padded, "utf8");
      const reader = createFilesystemReader(workspace);
      const result = await loadDurableChapterDigestCuration(reader, "advantage", bookMapFixture());
      expect(result.state).toBe("present");
    }, 20_000);

    it(`rejects a coverage lock at ${MAX_DIGEST_LOCK_BYTES + 1} UTF-8 bytes before the JSON parser ever runs`, async () => {
      const workspace = await freshRoot();
      const digest = digestFixture();
      const dir = join(workspace, "curation/books/advantage/chapter-digests");
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "ch01.yaml"), stringifyYaml(digest), "utf8");
      const base = `${JSON.stringify({ schemaVersion: 2, bookKey: "advantage", entries: [lockEntryFor(digest)] })}\n`;
      const needed = MAX_DIGEST_LOCK_BYTES + 1 - Buffer.byteLength(base, "utf8");
      const padded = base.replace(/\n$/, `${" ".repeat(needed)}\n`);
      expect(Buffer.byteLength(padded, "utf8")).toBe(MAX_DIGEST_LOCK_BYTES + 1);
      await writeFile(join(workspace, "curation/books/advantage/chapter-digests.lock.json"), padded, "utf8");
      const reader = createFilesystemReader(workspace);
      await expect(loadDurableChapterDigestCuration(reader, "advantage", bookMapFixture())).rejects.toThrow(
        new RegExp(`exceeds ${MAX_DIGEST_LOCK_BYTES} UTF-8 bytes`),
      );
    }, 20_000);
  });
});

describe("crossValidateChapterDigestsWithBookPackage", () => {
  it("marks every actual chapter unavailable when the durable pair is wholly absent", () => {
    const bookPackage = bookPackageFixture(["ch01", "ch02"]);
    const { report } = crossValidateChapterDigestsWithBookPackage({ state: "absent", digests: [], lock: null }, bookPackage);
    expect(report.parsedChapterCount).toBe(2);
    expect(report.analyzedChapterCount).toBe(0);
    expect(report.coverageRatio).toBe(0);
    expect(report.chapters.every((c) => c.state === "unavailable")).toBe(true);
  });

  function digestForChapter(chapterKey: string, overrides: Partial<ChapterDigestCuration> = {}): ChapterDigestCuration {
    const label = `${chapterKey}-concept`;
    return digestFixture({
      chapterKey,
      summary: { text: "本章摘要。", sourceRefs: [label] },
      concepts: [{ key: "anchoring", term: "锚定", definition: "占位。", sourceRefs: [label], promotedNodeRefs: [] }],
      zeroPromotionReason: "占位：本组测试不关心提升节点。",
      ...overrides,
    });
  }

  it("marks every chapter ready when every chapter has a matching Digest", () => {
    const digest1 = digestForChapter("ch01");
    const digest2 = digestForChapter("ch02");
    const durable = { state: "present" as const, digests: [digest1, digest2], lock: { schemaVersion: 2 as const, bookKey: "advantage", entries: [lockEntryFor(digest1), lockEntryFor(digest2)] } };
    const bookPackage = bookPackageFixture(["ch01", "ch02"]);
    const { report } = crossValidateChapterDigestsWithBookPackage(durable, bookPackage);
    expect(report.coverageRatio).toBe(1);
    expect(report.chapters.map((c) => c.state)).toEqual(["ready", "ready"]);
  });

  it("marks only the covered chapter ready for a partial inventory", () => {
    const digest1 = digestForChapter("ch01");
    const durable = { state: "present" as const, digests: [digest1], lock: { schemaVersion: 2 as const, bookKey: "advantage", entries: [lockEntryFor(digest1)] } };
    const bookPackage = bookPackageFixture(["ch01", "ch02"]);
    const { report } = crossValidateChapterDigestsWithBookPackage(durable, bookPackage);
    expect(report.coverageRatio).toBe(0.5);
    expect(report.chapters.find((c) => c.chapterKey === "ch01")!.state).toBe("ready");
    expect(report.chapters.find((c) => c.chapterKey === "ch02")!.state).toBe("unavailable");
  });

  it("rejects a Digest whose evidence resolves to a different chapter's SourceSpan", () => {
    // chapterKey says ch02, but the cited source label's anchor lives in ch01.
    const digest = digestForChapter("ch02", { summary: { text: "本章摘要。", sourceRefs: ["ch01-concept"] }, concepts: [] , zeroPromotionReason: "占位。"});
    const durable = { state: "present" as const, digests: [digest], lock: { schemaVersion: 2 as const, bookKey: "advantage", entries: [lockEntryFor(digest)] } };
    const bookPackage = bookPackageFixture(["ch01", "ch02"]);
    expect(() => crossValidateChapterDigestsWithBookPackage(durable, bookPackage)).toThrow(/只能引用同章证据/);
  });

  it("reconstructs semanticUnitCount by the exact formula, including nested method limitations", () => {
    const label = "ch01-concept";
    const digest = digestForChapter("ch01", {
      concepts: [{ key: "c1", term: "t", definition: "d", sourceRefs: [label], promotedNodeRefs: [] }],
      methods: [
        {
          key: "m1",
          title: "t",
          whenToUse: "w",
          how: ["h"],
          whyItWorks: "w2",
          sourceRefs: [label],
          promotedNodeRefs: [],
          limitations: [
            { key: "m1-l1", text: "l1", sourceRefs: [label], promotedNodeRefs: [] },
            { key: "m1-l2", text: "l2", sourceRefs: [label], promotedNodeRefs: [] },
          ],
        },
      ],
      mechanisms: [],
      conditions: [{ key: "cond1", text: "c", sourceRefs: [label], promotedNodeRefs: [] }],
      limitations: [],
    });
    const durable = { state: "present" as const, digests: [digest], lock: { schemaVersion: 2 as const, bookKey: "advantage", entries: [lockEntryFor(digest)] } };
    const bookPackage = bookPackageFixture(["ch01"]);
    const { report } = crossValidateChapterDigestsWithBookPackage(durable, bookPackage);
    // concepts(1) + methods(1) + method.limitations(2) + mechanisms(0) + conditions(1) + limitations(0) = 5
    expect(report.semanticUnitCount).toBe(5);
    expect(report.chapters[0]!.semanticUnitCount).toBe(5);
  });

  it("includes promotions from nested method limitations in the chapter coverage report", () => {
    const label = "ch01-concept";
    const digest = digestForChapter("ch01", {
      concepts: [],
      methods: [{
        key: "m1",
        title: "方法",
        whenToUse: "适用时机",
        how: ["执行"],
        whyItWorks: "原因",
        sourceRefs: [label],
        promotedNodeRefs: [],
        limitations: [{ key: "m1-l1", text: "限制", sourceRefs: [label], promotedNodeRefs: ["promoted-node"] }],
      }],
    });
    const durable = { state: "present" as const, digests: [digest], lock: { schemaVersion: 2 as const, bookKey: "advantage", entries: [lockEntryFor(digest)] } };
    const bookPackage = bookPackageFixture(["ch01"]);
    bookPackage.bookMap.items.push({
      key: "promoted-node",
      type: "claim",
      title: "已提升节点",
      summary: "说明",
      sourceRefs: [label],
      provenance: "author_explicit",
      titleSource: "curated_label",
    });
    const { report } = crossValidateChapterDigestsWithBookPackage(durable, bookPackage);
    expect(report.promotedNodeCount).toBe(1);
    expect(report.chapters[0]!.promotedNodeIds).toEqual(["n_advantage_promoted-node"]);
  });

  it("sums semanticUnitCount across multiple chapters, excluding the summary", () => {
    const digest1 = digestForChapter("ch01"); // 1 concept
    const digest2 = digestForChapter("ch02", {
      concepts: [
        { key: "c1", term: "t1", definition: "d1", sourceRefs: ["ch02-concept"], promotedNodeRefs: [] },
        { key: "c2", term: "t2", definition: "d2", sourceRefs: ["ch02-concept"], promotedNodeRefs: [] },
      ],
    });
    const durable = { state: "present" as const, digests: [digest1, digest2], lock: { schemaVersion: 2 as const, bookKey: "advantage", entries: [lockEntryFor(digest1), lockEntryFor(digest2)] } };
    const bookPackage = bookPackageFixture(["ch01", "ch02"]);
    const { report } = crossValidateChapterDigestsWithBookPackage(durable, bookPackage);
    expect(report.semanticUnitCount).toBe(3);
  });

  it("produces byte-identical (deep-equal) reports across repeated calls with the same input", () => {
    const digest = digestForChapter("ch01");
    const durable = { state: "present" as const, digests: [digest], lock: { schemaVersion: 2 as const, bookKey: "advantage", entries: [lockEntryFor(digest)] } };
    const bookPackage = bookPackageFixture(["ch01"]);
    const first = crossValidateChapterDigestsWithBookPackage(durable, bookPackage);
    const second = crossValidateChapterDigestsWithBookPackage(durable, bookPackage);
    expect(second).toEqual(first);
  });
});
