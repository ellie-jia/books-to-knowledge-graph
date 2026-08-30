import {
  DEFAULT_PORTABLE_EXCERPT_POLICY,
  truncateToGraphemeBudget,
  type AnchorRecord,
  type AnchorsLock,
  type BookKnowledge,
  type BookKnowledgeNode,
  type BookKnowledgeNodeRef,
  type BookMap,
  type CollectionCuration,
  type CollectionLearningSynthesis,
  type CollectionSynthesis,
  type Connections,
} from "@bkg/schema";
import type { CompileInput } from "../compile-input.js";
import type { LoadedBook } from "../curation/load-curation.js";
import type { LoadedViews } from "../views/load-views.js";

/**
 * Projects the new complete-learning-synthesis model into the existing runtime contracts
 * (plan Task 8). The strategy is deliberately not "reimplement dist emission for the new model":
 * `buildDistData`, `buildOverview`, `buildCollectionSkill`, and the view emitters are already
 * correct and already tested against `CompileInput`. This module instead builds a real, valid
 * `CompileInput` from a `CollectionLearningSynthesis` plus its pinned `BookKnowledge` baselines, so
 * every existing route, page, and emitter keeps working completely unchanged — exactly what the
 * plan's own architecture note asks for ("adapters to the current runtime contracts").
 *
 * The two schemas are not the same shape, so this is a real, sometimes lossy, translation:
 *  - `nodeId`/`edgeId` are derived the same way they always were — `deriveNodeId(bookKey, itemKey)`
 *    — using each pinned book's own local slug as `bookKey`. Reusable Book Knowledge objects never
 *    carry that identity themselves (ADR 0006); it only exists from here downward.
 *  - `CrossBookRelation.memberRefs` can name more than two books' nodes; `Connection` is strictly
 *    pairwise. This decomposes an N-ary relation into every pairwise combination of its members
 *    rather than inventing a single arbitrary "primary" pair.
 *  - A qualifying multi-member `SynthesisTheme` (evidence from more than one source node) becomes
 *    a Collection-level `ai_synthesis` ("collection synthesis item"); a single-book theme does not
 *    — the old schema requires at least two supporting nodes for exactly this reason.
 *  - `bookMap.sources`/`anchorsLock` hints (`chapterHint`/`rangeHint`/`quoteHint`) are derived
 *    directly from each evidence anchor's own chapter and paragraph text — Book Knowledge's
 *    evidence is already anchor-precise, so there is no fuzzy hint-then-resolve step to replay.
 */

export type PinnedSynthesisBook = {
  /** Doubles as the runtime bookKey (ADR 0006's Collection-local identity, assigned here). */
  readonly bookSlug: string;
  readonly title: string;
  readonly author: string;
  readonly language: string;
  readonly knowledgeId: string;
  readonly knowledge: BookKnowledge;
  /** The immutable Book Package this baseline was generated from — manifest/chapters/anchors/paragraphs. */
  readonly loadedBook: Pick<LoadedBook, "manifest" | "chapters" | "anchors" | "paragraphs">;
};

export type SynthesisAdapterOptions = {
  readonly routeKey: string;
  readonly collectionId: string;
  readonly collectionName: string;
  readonly description: string;
  readonly skillName: string;
  readonly skillOutputPath: string;
  readonly sourceInputs: readonly string[];
  readonly books: readonly PinnedSynthesisBook[];
  readonly synthesis: CollectionLearningSynthesis;
  readonly curationFingerprint: string;
};

function refKey(ref: BookKnowledgeNodeRef): string {
  return `${ref.knowledgeId}::${ref.itemKey}`;
}

function bookByKnowledgeId(books: readonly PinnedSynthesisBook[]): ReadonlyMap<string, PinnedSynthesisBook> {
  return new Map(books.map((book) => [book.knowledgeId, book] as const));
}

/** `{ knowledgeId, itemKey }` -> `<bookSlug>/<itemKey>`, the existing scoped-ref shape. */
function scopedRef(ref: BookKnowledgeNodeRef, byKnowledgeId: ReadonlyMap<string, PinnedSynthesisBook>): string {
  const book = byKnowledgeId.get(ref.knowledgeId);
  if (!book) throw new Error(`synthesis 引用了未被 pinned books 覆盖的 knowledgeId：${ref.knowledgeId}`);
  return `${book.bookSlug}/${ref.itemKey}`;
}

function sourceLabelForNode(itemKey: string): string {
  return `${itemKey}-evidence`;
}

/** A single, short verbatim hint — never full paragraph text (copyright boundary). */
const QUOTE_HINT_MAX_GRAPHEMES = DEFAULT_PORTABLE_EXCERPT_POLICY.quoteHintMaxGraphemes;

function buildAnchorRecordIndex(anchors: LoadedBook["anchors"]): ReadonlyMap<string, AnchorRecord> {
  return new Map(anchors.anchors.map((anchor) => [anchor.anchorId, anchor]));
}

function buildParagraphTextIndex(paragraphs: LoadedBook["paragraphs"]): ReadonlyMap<string, string> {
  return new Map(paragraphs.map((paragraph) => [paragraph.anchorId, paragraph.text]));
}

/**
 * One node's evidence becomes exactly one source label. Builds the `bookMap.sources` declaration
 * (human-readable hints only) and the matching `anchorsLock` entry (the precise, already-resolved
 * anchors) together, since both are derived from the same evidence anchors.
 */
function buildSourceAndLock(
  node: BookKnowledgeNode,
  book: PinnedSynthesisBook,
  anchorIndex: ReadonlyMap<string, AnchorRecord>,
  paragraphIndex: ReadonlyMap<string, string>,
): { readonly label: string; readonly source: BookMap["sources"][string]; readonly lock: AnchorsLock[string] } {
  const label = sourceLabelForNode(node.itemKey);
  const anchorIds = node.evidenceRefs.flatMap((ref) => ref.anchorIds);
  const chapter = book.loadedBook.chapters.chapters.find((candidate) => candidate.chapterKey === node.chapterKey);
  if (!chapter) throw new Error(`节点 ${node.itemKey} 引用了不存在的章节：${node.chapterKey}`);

  const quoteSource = anchorIds.map((anchorId) => paragraphIndex.get(anchorId) ?? "").join("\n\n").trim();
  if (!quoteSource) throw new Error(`节点 ${node.itemKey} 的证据锚点没有对应的段落文本：${anchorIds.join(",")}`);

  const confirmedAnchors = anchorIds.map((anchorId) => {
    const record = anchorIndex.get(anchorId);
    if (!record) throw new Error(`节点 ${node.itemKey} 引用了不存在的锚点：${anchorId}`);
    return {
      anchorId: record.anchorId,
      textHash: record.textHash,
      previousHash: record.previousHash,
      nextHash: record.nextHash,
    };
  });

  return {
    label,
    source: {
      chapterHint: chapter.title,
      rangeHint: `${node.itemKey} 的来源锚点`,
      quoteHint: truncateToGraphemeBudget(quoteSource, QUOTE_HINT_MAX_GRAPHEMES),
    },
    lock: {
      confirmed: {
        anchors: confirmedAnchors,
        sourceSha256: book.loadedBook.manifest.sourceSha256,
        parserFingerprint: book.loadedBook.manifest.parserFingerprint,
      },
      // A freshly generated baseline has nothing to migrate from — every anchor is reported
      // "unchanged" against itself, the same trivial record a first-ever lock would carry.
      migration: {
        status: "unchanged",
        anchorOutcomes: confirmedAnchors.map((anchor) => ({
          anchorId: anchor.anchorId,
          status: "unchanged",
          candidateAnchorIds: [],
          candidateBasis: "none",
          candidatesTruncated: false,
        })),
        sourceSha256: book.loadedBook.manifest.sourceSha256,
        parserFingerprint: book.loadedBook.manifest.parserFingerprint,
        anchorResolverFingerprint: "synthesis-adapter-v1",
      },
    },
  };
}

const NODE_TITLE_SOURCE_TO_PROVENANCE = {
  author_term: "author_explicit",
  curated_label: "author_implied",
} as const;

/** Every fallback/regular theme becomes one Book Map theme; a book's own nodes are the "group". */
function buildBookMapThemes(
  book: PinnedSynthesisBook,
  itemKeys: readonly string[],
  sourceLabelByItemKey: ReadonlyMap<string, string>,
): BookMap["themes"] {
  if (itemKeys.length === 0) return [];
  return [
    {
      key: `${book.bookSlug}-all-items`,
      title: book.title,
      // Deterministic, always schema-valid text (40-320 graphemes, 2-3 sentences) — never depends
      // on model output being exactly the right shape, unlike a summary sourced from generated
      // prose would be.
      summary:
        `这是《${book.title}》一书的完整知识条目集合，用于承载该书全部来源可查的知识节点。` +
        `共包含 ${itemKeys.length} 个已确认的知识节点，均已归入下方跨书主题体系。`,
      sourceRefs: itemKeys.map((itemKey) => sourceLabelByItemKey.get(itemKey)!),
      itemRefs: [...itemKeys],
    },
  ];
}

function buildBookMap(book: PinnedSynthesisBook): { readonly bookMap: BookMap; readonly anchorsLock: AnchorsLock } {
  const anchorIndex = buildAnchorRecordIndex(book.loadedBook.anchors);
  const paragraphIndex = buildParagraphTextIndex(book.loadedBook.paragraphs);

  const sources: BookMap["sources"] = {};
  const anchorsLock: Record<string, AnchorsLock[string]> = {};
  const sourceLabelByItemKey = new Map<string, string>();
  const items: BookMap["items"] = book.knowledge.nodes.map((node) => {
    const built = buildSourceAndLock(node, book, anchorIndex, paragraphIndex);
    sources[built.label] = built.source;
    anchorsLock[built.label] = built.lock;
    sourceLabelByItemKey.set(node.itemKey, built.label);
    return {
      key: node.itemKey,
      type: node.type,
      title: node.title,
      summary: node.summary,
      sourceRefs: [built.label],
      provenance: NODE_TITLE_SOURCE_TO_PROVENANCE[node.titleSource],
      titleSource: node.titleSource,
    };
  });

  const relations: BookMap["relations"] = book.knowledge.relations.map((relation) => ({
    key: `${relation.fromItemKey}-to-${relation.toItemKey}`,
    from: relation.fromItemKey,
    to: relation.toItemKey,
    type: relation.type,
    explanation: relation.explanation,
    provenance: "agent_curated",
    evidenceSourceRefs: [
      ...new Set([sourceLabelByItemKey.get(relation.fromItemKey)!, sourceLabelByItemKey.get(relation.toItemKey)!]),
    ],
  }));

  const bookMap: BookMap = {
    book: book.bookSlug,
    short_title: book.title,
    focus_summary: book.title,
    sources,
    themes: buildBookMapThemes(
      book,
      book.knowledge.nodes.map((node) => node.itemKey),
      sourceLabelByItemKey,
    ),
    items,
    relations,
    retiredKeys: { items: [], relations: [], sources: [] },
  };

  return { bookMap, anchorsLock };
}

/** Every unordered pair from an N-ary relation's members — a binary Connection has no other shape. */
function pairwiseMemberRefs(
  refs: readonly BookKnowledgeNodeRef[],
): readonly (readonly [BookKnowledgeNodeRef, BookKnowledgeNodeRef])[] {
  const pairs: (readonly [BookKnowledgeNodeRef, BookKnowledgeNodeRef])[] = [];
  for (let i = 0; i < refs.length; i += 1) {
    for (let j = i + 1; j < refs.length; j += 1) pairs.push([refs[i]!, refs[j]!]);
  }
  return pairs;
}

/** Connection needs a short display title distinct from its explanation; the new model has no
 * equivalent field, so this derives a deterministic one from the relation's own semantic type. */
const CROSS_BOOK_RELATION_TITLES: Readonly<Record<CollectionLearningSynthesis["crossBookRelations"][number]["type"], string>> = {
  common_question: "共同问题",
  shared_domain: "共同领域",
  convergent_conclusion: "殊途同归",
  complementary_combination: "互补组合",
  knowledge_to_action: "知行转化",
  different_methods_same_goal: "同目标异方法",
  different_levels: "层次差异",
  multiple_perspectives: "多重视角",
  different_contexts: "适用情境差异",
  condition_limits: "条件限制",
  supports: "相互支持",
  diverges: "观点分歧",
  contradicts: "相互矛盾",
  partial_overlap: "部分重叠",
};

function buildConnections(
  synthesis: CollectionLearningSynthesis,
  byKnowledgeId: ReadonlyMap<string, PinnedSynthesisBook>,
): Connections {
  const connections = synthesis.crossBookRelations.flatMap((relation) =>
    pairwiseMemberRefs(relation.memberRefs)
      .filter(([from, to]) => byKnowledgeId.get(from.knowledgeId)!.bookSlug !== byKnowledgeId.get(to.knowledgeId)!.bookSlug)
      .map(([from, to], index) => ({
        key: relation.memberRefs.length > 2 ? `${relation.key}-pair-${index}` : relation.key,
        title: CROSS_BOOK_RELATION_TITLES[relation.type],
        from: scopedRef(from, byKnowledgeId),
        to: scopedRef(to, byKnowledgeId),
        type: relation.type,
        explanation: relation.explanation,
        evidenceSourceRefs: [
          ...new Set([
            `${byKnowledgeId.get(from.knowledgeId)!.bookSlug}/${sourceLabelForNode(from.itemKey)}`,
            `${byKnowledgeId.get(to.knowledgeId)!.bookSlug}/${sourceLabelForNode(to.itemKey)}`,
          ]),
        ],
      })),
  );
  return { connections };
}

/** A theme supported by 2+ nodes becomes a Collection-level ai_synthesis item; the old schema requires exactly that. */
function buildCollectionSynthesisItems(
  synthesis: CollectionLearningSynthesis,
  byKnowledgeId: ReadonlyMap<string, PinnedSynthesisBook>,
): CollectionSynthesis {
  const items = synthesis.themes
    .filter((theme) => theme.memberRefs.length >= 2)
    .map((theme) => ({
      key: theme.key,
      type: "principle" as const,
      title: theme.title,
      summary: theme.summary,
      titleSource: "curated_label" as const,
      supportedBy: theme.memberRefs.map((ref) => scopedRef(ref, byKnowledgeId)),
    }));
  return { items };
}

function buildLoadedViews(): LoadedViews {
  // Authored Canvas presets and MethodChains are additive, curator-authored views on top of the
  // baseline graph (§Task 8 Step 2: add only what pages genuinely need). The compiler's own
  // full-graph view and the Explore/BookMap pages built from nodes/edges/themes/connections above
  // already work with none authored at all; a later task can teach the model to author these.
  return { sourceFiles: [], presets: [], methodChains: [], overview: null };
}

export function adaptSynthesisToCompileInput(options: SynthesisAdapterOptions): CompileInput {
  const byKnowledgeId = bookByKnowledgeId(options.books);

  const books: LoadedBook[] = options.books.map((book) => {
    const { bookMap, anchorsLock } = buildBookMap(book);
    return {
      manifest: { ...book.loadedBook.manifest, bookKey: book.bookSlug },
      chapters: { ...book.loadedBook.chapters, bookKey: book.bookSlug },
      anchors: { ...book.loadedBook.anchors, bookKey: book.bookSlug },
      paragraphs: book.loadedBook.paragraphs,
      bookMap,
      anchorsLock,
    };
  });

  const collection: CollectionCuration = {
    id: options.collectionId,
    name: options.collectionName,
    description: options.description,
    skill_name: options.skillName,
    slug: options.routeKey.split("--")[0]!,
    contentLocale: "zh-CN",
    bookKeys: options.books.map((book) => book.bookSlug).sort(),
    sourceInputs: [...options.sourceInputs],
    skillOutputPath: options.skillOutputPath,
    purpose: "synthesis",
    depth: "study",
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: {
      minNodeCount: options.books.reduce((sum, book) => sum + book.knowledge.nodes.length, 0),
      minCrossBookEdgeCount: 0,
      minChapterDigestCoverageRatio: 1,
    },
  };

  return {
    dataOrigin: "formal_curation",
    routeKey: options.routeKey,
    collection,
    books,
    connections: buildConnections(options.synthesis, byKnowledgeId),
    synthesis: buildCollectionSynthesisItems(options.synthesis, byKnowledgeId),
    views: buildLoadedViews(),
    isolatedSourceRefs: [],
    curationFingerprint: options.curationFingerprint,
  };
}

/** The concrete canonical routes this one build serves — every static segment from routes.tsx. */
export function routesFor(input: CompileInput): readonly string[] {
  const base = `/collections/${input.routeKey}`;
  return [
    base,
    `${base}/graph`,
    `${base}/explore`,
    `${base}/skill`,
    `${base}/sources`,
    ...input.books.map((book) => `${base}/books/${book.manifest.bookKey}`),
  ];
}
