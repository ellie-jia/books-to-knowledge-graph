import {
  type ChapterDigestRuntime,
  type BookRuntime,
} from "@bkg/schema";
import { fixtureToCompileInput, type CompileInput } from "../compile-input.js";
import { buildBookRuntimes } from "../emit-book-runtime.js";
import { buildDistData, type DistData } from "../emit-dist-data.js";
import { buildLocalSources } from "../emit-local-sources.js";
import { loadFixture, type LoadedBook } from "../load-fixture.js";
import { buildCanvas } from "../views/emit-canvas.js";
import { buildViewIndex } from "../views/emit-view-index.js";
import { buildCollectionSkill, type SkillBuild, type SkillBuildInput } from "./build-skill.js";

const FIXTURE = "fixtures/ui/views";
const CHAPTER_COUNT = 12;
const PARAGRAPHS_PER_CHAPTER = 10;
const ITEM_TYPES: readonly LoadedBook["bookMap"]["items"][number]["type"][] = [
  "claim", "principle", "method", "step", "condition", "case", "limitation", "objection", "open_question", "question",
];

let preparedInputPromise: Promise<SkillBuildInput> | undefined;

function preparedInput(): Promise<SkillBuildInput> {
  preparedInputPromise ??= (async () => {
    const fixture = await loadFixture(FIXTURE);
    const input = fixtureToCompileInput(fixture);
    const localSources = buildLocalSources(input);
    const data = buildDistData(input, { localSourceFingerprints: Object.fromEntries(localSources.books.map((book) => [book.bookKey, book.fingerprint])) });
    const books = await buildBookRuntimes(input, data);
    const canvas = await buildCanvas(input, data);
    const viewIndex = buildViewIndex(data, canvas, []);
    return { input, data, books, canvas, methodChains: [], viewIndex };
  })();
  return preparedInputPromise;
}

function syntheticBook(template: LoadedBook, bookKey: string, bookIndex: number): LoadedBook {
  const anchorTemplate = template.anchors.anchors[0]!;
  const lockTemplate = template.anchorsLock[Object.keys(template.anchorsLock)[0]!]!;
  const sources: LoadedBook["bookMap"]["sources"] = {};
  const anchors: LoadedBook["anchors"]["anchors"] = [];
  const paragraphs: Array<LoadedBook["paragraphs"][number]> = [];
  const chapters: LoadedBook["chapters"]["chapters"] = [];
  const anchorsLock: LoadedBook["anchorsLock"] = {};

  for (let chapterIndex = 1; chapterIndex <= CHAPTER_COUNT; chapterIndex += 1) {
    const chapterKey = `ch${String(chapterIndex).padStart(2, "0")}`;
    const chapterTitle = `Synthetic Book ${bookIndex + 1} Chapter ${chapterIndex}`;
    const anchorIds: string[] = [];
    for (let paragraphIndex = 1; paragraphIndex <= PARAGRAPHS_PER_CHAPTER; paragraphIndex += 1) {
      const sourceLabel = `${chapterKey}-source`;
      const anchorId = `pa_scale${bookIndex + 1}c${chapterIndex}p${paragraphIndex}`;
      const text = paragraphIndex === 1 ? `E${bookIndex + 1}C${chapterIndex}P${paragraphIndex}.` : `F${bookIndex + 1}C${chapterIndex}P${paragraphIndex} ${"x".repeat(90)}.`;
      anchorIds.push(anchorId);
      paragraphs.push({ anchorId, chapterKey, order: paragraphIndex, text });
      const documentRef = `${bookKey}/${chapterKey}.xhtml`;
      anchors.push({
        ...anchorTemplate,
        anchorId,
        documentRef,
        sourcePosition: { kind: "epub", href: documentRef, fragment: null },
        chapterKey,
        paragraphOrder: paragraphIndex,
      });
      if (paragraphIndex === 1) {
        sources[sourceLabel] = { chapterHint: chapterTitle, rangeHint: "p001", quoteHint: text };
        anchorsLock[sourceLabel] = {
          ...lockTemplate,
          confirmed: { ...lockTemplate.confirmed, anchors: [{ ...lockTemplate.confirmed.anchors[0]!, anchorId }] },
          migration: { ...lockTemplate.migration, anchorOutcomes: [{ ...lockTemplate.migration.anchorOutcomes[0]!, anchorId, candidateAnchorIds: [anchorId] }] },
        };
      }
    }
    chapters.push({ chapterKey, title: chapterTitle, order: chapterIndex, anchorIds });
  }

  const items = ITEM_TYPES.map((type, itemIndex) => {
    const sourceRef = "ch01-source";
    const itemKey = `unit-${itemIndex + 1}`;
    return {
      ...template.bookMap.items[0]!,
      key: itemKey,
      type,
      title: `Synthetic ${type} ${itemIndex + 1}`,
      summary: `Synthetic item ${itemIndex + 1} is used to exercise the renderer. It has a stable source boundary.`,
      sourceRefs: [sourceRef],
      provenance: "author_explicit" as const,
      titleSource: "curated_label" as const,
    };
  });
  const firstThemeItems = items.slice(0, 5).map((item) => item.key);
  const secondThemeItems = items.slice(5).map((item) => item.key);
  const theme = (key: string, itemRefs: string[], sourceRefs: string[]) => ({
    ...template.bookMap.themes[0]!,
    key,
    title: `Synthetic ${key}`,
    summary: "This synthetic theme groups deterministic renderer inputs. It exists only for scale coverage.",
    itemRefs,
    sourceRefs,
  });
  const bookMap: LoadedBook["bookMap"] = {
    ...template.bookMap,
    book: bookKey,
    short_title: `Synthetic Book ${bookIndex + 1}`,
    focus_summary: "A deterministic synthetic book used to exercise collection scale behavior.",
    sources,
    items,
    themes: [
      theme("synthetic-a", firstThemeItems, firstThemeItems.map((key) => items.find((item) => item.key === key)!.sourceRefs[0]!)),
      theme("synthetic-b", secondThemeItems, secondThemeItems.map((key) => items.find((item) => item.key === key)!.sourceRefs[0]!)),
    ],
    relations: [],
    retiredKeys: { items: [], relations: [], sources: [] },
  };
  return {
    ...template,
    manifest: { ...template.manifest, bookKey, title: `Synthetic Book ${bookIndex + 1}`, sourceFile: `synthetic/${bookKey}.txt` },
    chapters: { bookKey, chapters },
    anchors: { bookKey, anchors },
    paragraphs,
    anchorsLock,
    bookMap,
  };
}

function syntheticDigest(bookKey: string, chapterIndex: number): ChapterDigestRuntime {
  const chapterKey = `ch${String(chapterIndex).padStart(2, "0")}`;
  const source = (_index: number) => `${bookKey}/${chapterKey}-source`;
  const promotedNodeIds: string[] = [];
  return {
    schemaVersion: 1,
    bookKey,
    chapterKey,
    summary: { text: `Synthetic summary for ${bookKey} ${chapterKey}.`, sourceKeys: [source(1)] },
    concepts: [1, 2].map((index) => ({ key: `concept-${index}`, term: `Concept ${index}`, definition: `Synthetic concept ${index} definition.`, sourceKeys: [source(index + 1)], promotedNodeIds })),
    methods: [1, 2].map((index) => ({
      key: `method-${index}`,
      title: `Method ${index}`,
      whenToUse: `Use synthetic method ${index} when the deterministic condition applies.`,
      how: [`Prepare method ${index}.`, `Apply method ${index}.`],
      whyItWorks: `Method ${index} keeps the synthetic workflow bounded.`,
      sourceKeys: [source(index + 3)],
      promotedNodeIds,
      limitations: [{ key: `method-${index}-limitation`, text: `Synthetic method ${index} has a bounded limitation.`, sourceKeys: [source(index + 5)], promotedNodeIds }],
    })),
    mechanisms: [{ title: "Mechanism 1", explanation: "The synthetic mechanism links the deterministic inputs.", key: "mechanism-1", sourceKeys: [source(7)], promotedNodeIds }],
    conditions: [{ key: "condition-1", text: "The synthetic condition is present.", sourceKeys: [source(8)], promotedNodeIds }],
    limitations: [{ key: "limitation-1", text: "The synthetic chapter has a bounded limitation.", sourceKeys: [source(9)], promotedNodeIds }],
  };
}

function readyBookRuntime(book: BookRuntime): BookRuntime {
  return { ...book, outline: book.outline.map((chapter) => ({ ...chapter, digestPath: `books/${book.key}/chapter-digests/${chapter.chapterKey}.json`, digestState: "ready" as const })) };
}

export async function buildRealScaleSkill(bookCount: 1 | 4 | 10): Promise<SkillBuild> {
  const prepared = await preparedInput();
  const template = prepared.input.books[0]!;
  const keys = Array.from({ length: bookCount }, (_, index) => `scale-book-${index + 1}`);
  const books = keys.map((key, index) => syntheticBook(template, key, index));
  const input: CompileInput = {
    ...prepared.input,
    dataOrigin: "synthetic_fixture",
    routeKey: "scale-collection--000001",
    collection: { ...prepared.input.collection, bookKeys: keys },
    books,
    connections: { connections: [] },
    synthesis: { items: [] },
    views: { sourceFiles: [], presets: [], methodChains: [], overview: null },
  };
  const localSources = buildLocalSources(input);
  const data: DistData = buildDistData(input, { localSourceFingerprints: Object.fromEntries(localSources.books.map((book) => [book.bookKey, book.fingerprint])) });
  const booksRuntime = (await buildBookRuntimes(input, data)).map(readyBookRuntime);
  const canvas = await buildCanvas(input, data);
  const chapterDigests = books.flatMap((book) => Array.from({ length: CHAPTER_COUNT }, (_, index) => ({ bookKey: book.manifest.bookKey, digest: syntheticDigest(book.manifest.bookKey, index + 1) })));
  return buildCollectionSkill({ input, data, books: booksRuntime, canvas, methodChains: [], viewIndex: buildViewIndex(data, canvas, []), chapterDigests });
}
