import {
  DEFAULT_PORTABLE_EXCERPT_POLICY,
  countGraphemes,
  truncateToGraphemeBudget,
  type Book,
  type Collection,
  type KnowledgeEdge,
  type KnowledgeNode,
  type PortableExcerptPolicy,
  type PortableExcerptRegistry,
  type SourceSpan,
  portableExcerptPolicySchema,
} from "@bkg/schema";
import { hashCanonical } from "./fingerprint.js";
import { assertNoIdCollisions, deriveEdgeId, deriveNodeId } from "./ids.js";
import type { LoadedBook, LoadedFixture } from "./load-fixture.js";

const COLOR_TOKENS = ["book-1", "book-2", "book-3", "book-4", "book-5", "book-6"] as const;

export type DistData = {
  readonly collection: Collection;
  readonly books: readonly Book[];
  readonly nodes: readonly KnowledgeNode[];
  readonly edges: readonly KnowledgeEdge[];
  readonly sources: readonly SourceSpan[];
  readonly excerptRegistry: PortableExcerptRegistry;
};

export type BuildOptions = {
  readonly portableExcerptPolicy?: Partial<PortableExcerptPolicy>;
  readonly localSourceFingerprints?: Readonly<Record<string, string>>;
};

/**
 * 定位一律走 `anchors.lock.json` 的 `confirmed.anchors`，不做标题匹配、不读 rangeHint、
 * 不用段落序号兜底。P0-D1 的依赖隔离完成前，含隔离来源的 fixture 不会进入本函数。
 */
function buildSourceSpans(book: LoadedBook, quoteBudget: number): SourceSpan[] {
  const paragraphByAnchor = new Map(book.paragraphs.map((p) => [p.anchorId, p]));
  const chapterByAnchor = new Map<string, { chapterKey: string; title: string }>();
  for (const chapter of book.chapters.chapters) {
    for (const anchorId of chapter.anchorIds) {
      chapterByAnchor.set(anchorId, { chapterKey: chapter.chapterKey, title: chapter.title });
    }
  }

  return Object.entries(book.bookMap.sources)
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .map(([label]) => {
      const anchorIds = book.anchorsLock[label]!.confirmed.anchors.map(
        (anchor) => anchor.anchorId,
      );
      const chapters = new Set(anchorIds.map((id) => chapterByAnchor.get(id)?.chapterKey));
      if (chapters.size !== 1) {
        throw new Error(`source label ${label} 的锚点跨越多个章节，V1 不支持跨章来源范围`);
      }
      const chapter = chapterByAnchor.get(anchorIds[0]!)!;
      const paragraphs = anchorIds.map((anchorId) => paragraphByAnchor.get(anchorId)!);
      const orders = paragraphs.map((paragraph) => paragraph.order);

      return {
        key: `${book.manifest.bookKey}/${label}`,
        bookKey: book.manifest.bookKey,
        chapterKey: chapter.chapterKey,
        anchorIds: [...anchorIds],
        quote: truncateToGraphemeBudget(paragraphs.map((p) => p.text).join("\n\n"), quoteBudget),
        display: {
          chapterLabel: chapter.title,
          paragraphStart: Math.min(...orders),
          paragraphEnd: Math.max(...orders),
        },
      } satisfies SourceSpan;
    });
}

export class DependencyIsolationRequiredError extends Error {
  constructor(readonly sourceRefs: readonly string[]) {
    super(`存在 ${sourceRefs.length} 个待隔离来源；需要 P0-D1 计算依赖闭包后才能生成 dist`);
    this.name = "DependencyIsolationRequiredError";
  }
}

export function buildDistData(fixture: LoadedFixture, options: BuildOptions = {}): DistData {
  if (fixture.isolatedSourceRefs.length > 0) {
    throw new DependencyIsolationRequiredError(fixture.isolatedSourceRefs);
  }
  const policy = portableExcerptPolicySchema.parse({
    ...DEFAULT_PORTABLE_EXCERPT_POLICY,
    ...options.portableExcerptPolicy,
  });
  const quoteBudget = policy.sourceSpanQuoteMaxGraphemes;

  const books: Book[] = fixture.books.map((book, index) => {
    const colorToken = COLOR_TOKENS[index];
    if (!colorToken) throw new Error("V1 画布同时最多显示 6 本书");
    return {
      key: book.manifest.bookKey,
      displayIndex: index + 1,
      title: book.manifest.title,
      author: book.manifest.author,
      language: book.manifest.language,
      focusSummary: book.bookMap.focus_summary,
      colorToken,
      localSourceFingerprint:
        options.localSourceFingerprints?.[book.manifest.bookKey] ?? "lsrc_000000000000",
    };
  });

  const nodes: KnowledgeNode[] = [];
  const sources: SourceSpan[] = [];
  for (const book of fixture.books) {
    sources.push(...buildSourceSpans(book, quoteBudget));
    for (const item of book.bookMap.items) {
      nodes.push({
        id: deriveNodeId(book.manifest.bookKey, item.key),
        type: item.type,
        title: item.title,
        summary: item.summary,
        bookKey: book.manifest.bookKey,
        sourceKeys: item.sourceRefs.map((ref) => `${book.manifest.bookKey}/${ref}`),
        provenance: item.provenance,
        titleSource: item.titleSource,
      });
    }
  }

  const nodeIdByRef = new Map<string, string>();
  for (const book of fixture.books) {
    for (const item of book.bookMap.items) {
      nodeIdByRef.set(
        `${book.manifest.bookKey}/${item.key}`,
        deriveNodeId(book.manifest.bookKey, item.key),
      );
    }
  }

  const edges: KnowledgeEdge[] = fixture.connections.connections.map((connection) => ({
    id: deriveEdgeId(fixture.collection.id, connection.key),
    from: nodeIdByRef.get(connection.from)!,
    to: nodeIdByRef.get(connection.to)!,
    type: connection.type,
    explanation: connection.explanation,
    evidenceSourceKeys: [...connection.evidenceSourceRefs],
    provenance: "agent_curated",
    crossBook: true,
  }));

  assertNoIdCollisions([
    ...nodes.map((node) => ({ id: node.id, source: `node ${node.title}` })),
    ...edges.map((edge) => ({ id: edge.id, source: `edge ${edge.id}` })),
  ]);

  const publicationFingerprint = hashCanonical({
    compilerContract: "p0-a",
    portableExcerptPolicy: policy,
    graphemeAlgorithm: "intl-segmenter-v1",
    nodeVersion: process.versions.node,
    icuVersion: process.versions.icu ?? "unknown",
    dedupeAlgorithm: "book-anchor-text-v1",
  });
  type RegistryEntry = PortableExcerptRegistry["books"][number]["entries"][number];
  const entriesByBook = new Map<string, Map<string, RegistryEntry>>();
  for (const span of sources) {
    const normalizedTextHash = hashCanonical(span.quote.normalize("NFC"));
    const identity = `${span.anchorIds.join(",")}\0${normalizedTextHash}`;
    const excerptKey = `ex_${hashCanonical({
      bookKey: span.bookKey,
      anchorIds: span.anchorIds,
      normalizedTextHash,
    }).slice("sha256:".length, "sha256:".length + 12)}`;
    const entries = entriesByBook.get(span.bookKey) ?? new Map<string, RegistryEntry>();
    const existing = entries.get(identity);
    if (existing) {
      existing.sourceKeys.push(span.key);
      existing.sourceKeys.sort();
      continue;
    }
    entries.set(identity, {
      excerptKey,
      sourceKeys: [span.key],
      bookKey: span.bookKey,
      anchorIds: [...span.anchorIds],
      normalizedTextHash,
      quote: span.quote,
      graphemeCount: countGraphemes(span.quote),
      usedBy: [
        `dist/data/collections/${fixture.routeKey}/sources.json`,
        `dist/skills/${fixture.routeKey}/references/index.json`,
      ],
    });
    entriesByBook.set(span.bookKey, entries);
  }

  const excerptRegistry: PortableExcerptRegistry = {
    schemaVersion: 1,
    publicationFingerprint,
    books: fixture.books.map((book) => {
    const normalizedBodyGraphemeCount = countGraphemes(
        book.paragraphs.map((paragraph) => paragraph.text).join("\n\n"),
      );
      const entries = [...(entriesByBook.get(book.manifest.bookKey)?.values() ?? [])].sort(
        (left, right) =>
          left.excerptKey < right.excerptKey ? -1 : left.excerptKey > right.excerptKey ? 1 : 0,
      );
      const maxPortableGraphemes = Math.min(
        Math.floor(normalizedBodyGraphemeCount * policy.portableQuoteMaxRatioPerBook),
        policy.portableQuoteMaxGraphemesPerBook,
      );
      return {
        bookKey: book.manifest.bookKey,
        normalizedBodyGraphemeCount,
        maxPortableGraphemes,
        totalUniqueGraphemes: entries.reduce((total, entry) => total + entry.graphemeCount, 0),
        entries,
      };
    }),
  };

  return {
    collection: {
      id: fixture.collection.id,
      name: fixture.collection.name,
      slug: fixture.collection.slug,
      routeKey: fixture.routeKey,
      contentLocale: fixture.collection.contentLocale,
      skillName: fixture.collection.skill_name,
      skillBrowsePath: `dist/skills/${fixture.routeKey}`,
      bookKeys: [...fixture.collection.bookKeys],
      defaultCanvasPresetKey: fixture.collection.defaultCanvasPresetKey,
      sourceMaintenanceStatus: null,
      schemaVersion: 1,
    },
    books,
    nodes,
    edges,
    sources,
    excerptRegistry,
  };
}
