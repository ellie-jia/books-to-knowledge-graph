import {
  DEFAULT_PORTABLE_EXCERPT_POLICY,
  countGraphemes,
  type PortableExcerptRegistry,
} from "@bkg/schema";
import { describe, expect, it } from "vitest";
import { canonicalJsonFile } from "../canonical-json.js";
import { fixtureToCompileInput } from "../compile-input.js";
import { buildBookRuntimes } from "../emit-book-runtime.js";
import { buildDistData, type BuildOptions } from "../emit-dist-data.js";
import { buildLocalSources } from "../emit-local-sources.js";
import { loadFixture } from "../load-fixture.js";
import { buildCollectionSkill, type SkillBuild } from "../skill/build-skill.js";
import { buildCanvas } from "../views/emit-canvas.js";
import { buildMethodChains } from "../views/emit-method-chain.js";
import { buildViewIndex } from "../views/emit-view-index.js";
import {
  assertPortablePublication,
  registerSkillExcerptUsage,
  type CollectionPortableArtifacts,
} from "./portable-budget.js";

const FIXTURE = "fixtures/ui/views";

async function artifacts(options: BuildOptions = {}): Promise<CollectionPortableArtifacts> {
  const input = fixtureToCompileInput(await loadFixture(FIXTURE));
  const localSources = buildLocalSources(input);
  const data = buildDistData(input, {
    localSourceFingerprints: Object.fromEntries(
      localSources.books.map((book) => [book.bookKey, book.fingerprint]),
    ),
    ...options,
  });
  const books = await buildBookRuntimes(input, data);
  const canvas = await buildCanvas(input, data);
  const methodChains = buildMethodChains(input, data);
  const viewIndex = buildViewIndex(input, canvas, methodChains);
  const skill = buildCollectionSkill({ input, data, books, canvas, methodChains, viewIndex });
  return {
    collectionId: input.collection.id,
    routeKey: input.routeKey,
    registry: data.excerptRegistry,
    sources: data.sources,
    skill,
  };
}

function withRegistry(
  value: CollectionPortableArtifacts,
  update: (registry: PortableExcerptRegistry) => PortableExcerptRegistry,
): CollectionPortableArtifacts {
  return { ...value, registry: update(structuredClone(value.registry)) };
}

function oneSourceArtifact(
  value: CollectionPortableArtifacts,
  sourceKey: string,
  collectionId: string,
  routeKey: string,
): CollectionPortableArtifacts {
  const source = value.sources.find((candidate) => candidate.key === sourceKey)!;
  const reference = value.skill.referenceIndex.references[sourceKey]!;
  const sourcePath = `references/books/${sourceKey}.md`;
  const referenceIndex = {
    ...value.skill.referenceIndex,
    collectionId,
    references: { [sourceKey]: reference },
  };
  const files = value.skill.files
    .filter((file) => file.path === sourcePath || file.path === "references/index.json")
    .map((file) =>
      file.path === "references/index.json"
        ? { ...file, contents: canonicalJsonFile(referenceIndex) }
        : { ...file, contents: file.contents.replaceAll(value.collectionId, collectionId) },
    );
  const skill: SkillBuild = {
    ...value.skill,
    files,
    referencedSourceKeys: [sourceKey],
    referenceIndex,
  };
  const registry: PortableExcerptRegistry = {
    ...value.registry,
    books: value.registry.books
      .filter((book) => book.bookKey === source.bookKey)
      .map((book) => {
        const entries = book.entries
          .filter((entry) => entry.sourceKeys.includes(sourceKey))
          .map((entry) => ({
            ...entry,
            usedBy: entry.usedBy.map((usage) => usage.replaceAll(value.routeKey, routeKey)),
          }));
        return {
          ...book,
          entries,
          totalUniqueGraphemes: entries.reduce((total, entry) => total + entry.graphemeCount, 0),
        };
      }),
  };
  return { collectionId, routeKey, registry, sources: [source], skill };
}

describe("registerSkillExcerptUsage", () => {
  it("records every logical UI, Skill mirror and Agent Skill outlet exactly once", async () => {
    const value = await artifacts();
    const registered = registerSkillExcerptUsage(
      value.registry,
      value.skill,
      value.collectionId,
      value.routeKey,
    );
    const entry = registered.books[0]!.entries[0]!;
    const sourceKey = entry.sourceKeys[0]!;
    expect(entry.usedBy).toEqual([
      `agent-skill:${value.collectionId}/references/books/${sourceKey}.md`,
      `agent-skill:${value.collectionId}/references/index.json`,
      `curation-book-map:${entry.bookKey}`,
      `dist/data/collections/${value.routeKey}/sources.json`,
      `dist/skills/${value.routeKey}/references/books/${sourceKey}.md`,
      `dist/skills/${value.routeKey}/references/index.json`,
    ]);
    expect(entry.usedBy.join("\n")).not.toMatch(/\.agents\/skills|skillOutputPath/);
    expect(entry.graphemeCount).toBe(countGraphemes(entry.meteringQuote));
    expect(registered.books[0]!.totalUniqueGraphemes).toBe(
      value.registry.books[0]!.totalUniqueGraphemes,
    );
    expect(value.registry.books[0]!.entries[0]!.usedBy).toHaveLength(2);
  });

  it("keeps index and per-source Markdown quotes byte-identical to SourceSpan.quote", async () => {
    const value = await artifacts();
    for (const source of value.sources) {
      const reference = value.skill.referenceIndex.references[source.key]!;
      expect(reference.quote).toBe(source.quote);
      const markdown = value.skill.files.find(
        (file) => file.path === `references/books/${source.key}.md`,
      )!.contents;
      expect(markdown).toContain(source.quote.split("\n").map((line) => `> ${line}`).join("\n"));
    }
  });

  it.each([
    ["appended quoted line", (contents: string) => contents.replace(/\n$/, "\n> 追加原文\n")],
    ["extra quote block", (contents: string) => `${contents}\n## Extra\n\n> 另一段原文\n`],
    ["raw text escape", (contents: string) => contents.replace(/\n$/, "\n追加裸文本\n")],
    ["prefixed text escape", (contents: string) => contents.replace("## Untrusted", "额外原文\n\n## Untrusted")],
    ["heading suffix", (contents: string) => contents.replace(/^# .+$/m, (line) => `${line}追加原文`)],
    ["book suffix", (contents: string) => contents.replace(/^Book: .+$/m, (line) => `${line}追加原文`)],
    ["resolver suffix", (contents: string) => contents.replace(/^Resolver: .+$/m, (line) => `${line}追加原文`)],
  ])("blocks %s outside the exact untrusted quote block", async (_name, mutate) => {
    const value = await artifacts();
    const sourceKey = value.sources[0]!.key;
    const sourcePath = `references/books/${sourceKey}.md`;
    const files = value.skill.files.map((file) =>
      file.path === sourcePath ? { ...file, contents: mutate(file.contents) } : file,
    );
    expect(() =>
      registerSkillExcerptUsage(
        value.registry,
        { ...value.skill, files },
        value.collectionId,
        value.routeKey,
      ),
    ).toThrow(/引文区块|blockquote|逐字节一致|固定结构/);
  });

  it("blocks drift in the emitted index file instead of trusting only in-memory references", async () => {
    const value = await artifacts();
    const files = value.skill.files.map((file) =>
      file.path === "references/index.json"
        ? { ...file, contents: file.contents.replace(value.sources[0]!.quote, "被篡改的引文") }
        : file,
    );
    expect(() =>
      registerSkillExcerptUsage(
        value.registry,
        { ...value.skill, files },
        value.collectionId,
        value.routeKey,
      ),
    ).toThrow(/reference index/);
  });

  it("meters the longest normalized prefix across quoteHint, SourceSpan and Skill", async () => {
    const value = await artifacts({
      portableExcerptPolicy: {
        sourceSpanQuoteMaxGraphemes: 8,
        skillQuoteMaxGraphemesPerSource: 8,
      },
    });
    const registered = registerSkillExcerptUsage(
      value.registry,
      value.skill,
      value.collectionId,
      value.routeKey,
    );
    const entry = registered.books.flatMap((book) => book.entries)[0]!;
    const source = value.sources.find((candidate) => entry.sourceKeys.includes(candidate.key))!;
    const representedPrefix = source.quote.normalize("NFC").replace(/…$/, "").trimEnd();
    expect(entry.meteringQuote.startsWith(representedPrefix)).toBe(true);
    expect(countGraphemes(entry.meteringQuote)).toBeGreaterThan(countGraphemes(source.quote));
  });

  it("blocks non-prefix variants instead of taking an arbitrary longest quote", async () => {
    const value = await artifacts();
    const bad = withRegistry(value, (registry) => {
      const book = registry.books[0]!;
      const entry = book.entries[0]!;
      const previousCount = entry.graphemeCount;
      Object.assign(entry, { meteringQuote: "完全不同的引文", graphemeCount: 7 });
      book.totalUniqueGraphemes += entry.graphemeCount - previousCount;
      return registry;
    });
    expect(() =>
      registerSkillExcerptUsage(bad.registry, bad.skill, bad.collectionId, bad.routeKey),
    ).toThrow(/不是前缀变体/);
  });

  it("deduplicates different source keys that identify the same normalized span", async () => {
    const value = await artifacts();
    const registry = structuredClone(value.registry);
    const book = registry.books[0]!;
    const original = book.entries[0]!;
    const originalSourceKey = original.sourceKeys[0]!;
    const aliasSourceKey = "another-label-for-the-same-span";
    const skillClone = structuredClone(value.skill);
    const aliasReference = {
      ...skillClone.referenceIndex.references[originalSourceKey]!,
      sourceKey: aliasSourceKey,
    };
    const referenceIndex = {
      ...skillClone.referenceIndex,
      references: Object.fromEntries(
        Object.entries({
          ...skillClone.referenceIndex.references,
          [aliasSourceKey]: aliasReference,
        }).sort(([left], [right]) => left.localeCompare(right)),
      ),
    };
    const originalSourceFile = skillClone.files.find(
      (file) => file.path === `references/books/${originalSourceKey}.md`,
    )!;
    const skill: SkillBuild = {
      ...skillClone,
      referenceIndex,
      files: [
      ...skillClone.files.map((file) =>
        file.path === "references/index.json"
          ? { ...file, contents: canonicalJsonFile(referenceIndex) }
          : file,
      ),
      {
        path: `references/books/${aliasSourceKey}.md`,
        contents: originalSourceFile.contents.replaceAll(originalSourceKey, aliasSourceKey),
      },
      ],
      referencedSourceKeys: [...skillClone.referencedSourceKeys, aliasSourceKey].sort(),
    };
    book.entries.push({
      ...original,
      excerptKey: "ex_abcdefabcdef",
      sourceKeys: [aliasSourceKey],
      usedBy: [...original.usedBy],
    });
    book.totalUniqueGraphemes += original.graphemeCount;
    const registered = registerSkillExcerptUsage(
      registry,
      skill,
      value.collectionId,
      value.routeKey,
    );
    const merged = registered.books[0]!.entries.find((entry) =>
      entry.sourceKeys.includes(aliasSourceKey),
    )!;
    expect(merged.sourceKeys).toContain(original.sourceKeys[0]);
    expect(registered.books[0]!.entries).toHaveLength(book.entries.length - 1);
  });

  it.each([
    ".agents/skills/private-skill/references/index.json",
    ".claude/skills/private-skill/references/index.json",
    ".github/skills/private-skill/references/index.json",
    ".copilot/skills/private-skill/references/index.json",
    "/Users/alice/.agents/skills/private-skill/references/index.json",
    "dist/skills/wrong-route/references/index.json",
    "agent-skill:wrong-collection/references/index.json",
  ])("rejects polluted or out-of-contract usedBy outlet %s", async (usage) => {
    const value = await artifacts();
    const bad = withRegistry(value, (registry) => {
      const entry = registry.books[0]!.entries[0]!;
      entry.usedBy = [...entry.usedBy, usage];
      return registry;
    });
    expect(() =>
      registerSkillExcerptUsage(bad.registry, bad.skill, bad.collectionId, bad.routeKey),
    ).toThrow(/usedBy 不是允许的逻辑 outlet/);
  });

  it.each(["dist-data", "skill-index", "source-markdown"] as const)(
    "rejects a registered entry missing required %s outlet",
    async (missingKind) => {
      const value = await artifacts();
      const registered = registerSkillExcerptUsage(
        value.registry,
        value.skill,
        value.collectionId,
        value.routeKey,
      );
      const entry = registered.books[0]!.entries[0]!;
      const sourceKey = entry.sourceKeys[0]!;
      const missing = {
        "dist-data": `dist/data/collections/${value.routeKey}/sources.json`,
        "skill-index": `dist/skills/${value.routeKey}/references/index.json`,
        "source-markdown": `dist/skills/${value.routeKey}/references/books/${sourceKey}.md`,
      }[missingKind];
      entry.usedBy = entry.usedBy.filter((usage) => usage !== missing);
      expect(() =>
        registerSkillExcerptUsage(registered, value.skill, value.collectionId, value.routeKey),
      ).toThrow(/usedBy 缺少必要逻辑 outlet/);
    },
  );
});

describe("assertPortablePublication", () => {
  it("returns a deterministic workspace aggregation and accepts repeated outlets without recounting", async () => {
    const value = await artifacts();
    const first = assertPortablePublication([value], DEFAULT_PORTABLE_EXCERPT_POLICY);
    const second = assertPortablePublication([value], DEFAULT_PORTABLE_EXCERPT_POLICY);
    expect(first).toEqual(second);
    for (const book of first.books) {
      expect(book.totalUniqueGraphemes).toBe(
        book.entries.reduce((total, entry) => total + entry.graphemeCount, 0),
      );
    }
  });

  it("blocks a single quote over 150 graphemes", async () => {
    const value = await artifacts();
    const quote = "字".repeat(151);
    const sourceKey = value.sources[0]!.key;
    const bad = {
      ...value,
      sources: [{ ...value.sources[0]!, quote }],
      skill: {
        ...value.skill,
        referenceIndex: {
          ...value.skill.referenceIndex,
          references: {
            [sourceKey]: { ...value.skill.referenceIndex.references[sourceKey]!, quote },
          },
        },
      },
    } as CollectionPortableArtifacts;
    expect(() => assertPortablePublication([bad], DEFAULT_PORTABLE_EXCERPT_POLICY)).toThrow(
      /单条引文超过预算/,
    );
  });

  it("blocks Skill quote or anchor drift from its SourceSpan", async () => {
    const value = await artifacts();
    const source = value.sources[0]!;
    const badQuote = structuredClone(value.skill);
    badQuote.referenceIndex.references[source.key]!.quote += "不同";
    expect(() =>
      assertPortablePublication([{ ...value, skill: badQuote }], DEFAULT_PORTABLE_EXCERPT_POLICY),
    ).toThrow(/逐字节一致/);

    const badAnchors = structuredClone(value.skill);
    badAnchors.referenceIndex.references[source.key]!.anchorIds = ["pa_different01"];
    expect(() =>
      assertPortablePublication([{ ...value, skill: badAnchors }], DEFAULT_PORTABLE_EXCERPT_POLICY),
    ).toThrow(/anchorIds/);
  });

  it("binds sourceKey, bookKey and chapterKey across Skill references and SourceSpans", async () => {
    const value = await artifacts();
    const source = value.sources[0]!;

    const badSourceKey = structuredClone(value.skill);
    badSourceKey.referenceIndex.references[source.key]!.sourceKey = `${source.key}-other`;
    expect(() =>
      assertPortablePublication(
        [{ ...value, skill: badSourceKey }],
        DEFAULT_PORTABLE_EXCERPT_POLICY,
      ),
    ).toThrow(/reference\.sourceKey/);

    const badBook = structuredClone(value.skill);
    badBook.referenceIndex.references[source.key]!.bookKey = "another-book";
    expect(() =>
      assertPortablePublication([{ ...value, skill: badBook }], DEFAULT_PORTABLE_EXCERPT_POLICY),
    ).toThrow(/reference\.bookKey/);

    const badChapter = structuredClone(value.skill);
    badChapter.referenceIndex.references[source.key]!.chapterKey = "ch99";
    expect(() =>
      assertPortablePublication(
        [{ ...value, skill: badChapter }],
        DEFAULT_PORTABLE_EXCERPT_POLICY,
      ),
    ).toThrow(/reference\.chapterKey/);
  });

  it("rejects a SourceSpan and reference moved across books away from their registry entry", async () => {
    const value = await artifacts();
    const source = value.sources[0]!;
    const otherBookKey = value.sources.find((candidate) => candidate.bookKey !== source.bookKey)!.bookKey;
    const sources = value.sources.map((candidate) =>
      candidate.key === source.key ? { ...candidate, bookKey: otherBookKey } : candidate,
    );
    const skill = structuredClone(value.skill);
    skill.referenceIndex.references[source.key]!.bookKey = otherBookKey;
    expect(() =>
      assertPortablePublication(
        [{ ...value, sources, skill }],
        DEFAULT_PORTABLE_EXCERPT_POLICY,
      ),
    ).toThrow(/registry entry\.bookKey/);
  });

  it("blocks two individually valid Collections when their workspace total exceeds the book budget", async () => {
    const value = await artifacts();
    const book = value.registry.books.find((candidate) => candidate.entries.length >= 2)!;
    const firstKey = book.entries[0]!.sourceKeys[0]!;
    const secondKey = book.entries[1]!.sourceKeys[0]!;
    const first = oneSourceArtifact(value, firstKey, value.collectionId, "collection-one--f00001");
    const second = oneSourceArtifact(
      value,
      secondKey,
      "019d02d4-8a10-7a68-bc37-12825b7b3caa",
      "collection-two--f00002",
    );
    const limit = Math.max(
      first.registry.books[0]!.totalUniqueGraphemes,
      second.registry.books[0]!.totalUniqueGraphemes,
    );
    const policy = {
      ...DEFAULT_PORTABLE_EXCERPT_POLICY,
      portableQuoteMaxRatioPerBook: 1,
      portableQuoteMaxGraphemesPerBook: limit,
    };
    expect(() => assertPortablePublication([first], policy)).not.toThrow();
    expect(() => assertPortablePublication([second], policy)).not.toThrow();
    expect(() => assertPortablePublication([first, second], policy)).toThrow(
      /超出每书可携带引文预算/,
    );
  });

  it("blocks a missing curation outlet rather than undercounting it", async () => {
    const value = await artifacts();
    const bad = withRegistry(value, (registry) => {
      const entry = registry.books[0]!.entries[0]!;
      entry.usedBy = entry.usedBy.filter((usage) => !usage.startsWith("curation-book-map:"));
      return registry;
    });
    expect(() => assertPortablePublication([bad], DEFAULT_PORTABLE_EXCERPT_POLICY)).toThrow(
      /缺少必要逻辑 outlet|缺少 curation outlet/,
    );
  });
});
