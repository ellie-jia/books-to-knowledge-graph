import {
  DEFAULT_PORTABLE_EXCERPT_POLICY,
  countGraphemes,
  truncateToGraphemeBudget,
  type Book,
  type Collection,
  type Connection,
  type KnowledgeEdge,
  type KnowledgeNode,
  type PhysicalLocation,
  type PortableExcerptPolicy,
  type PortableExcerptRegistry,
  type SourcePosition,
  type SourceSpan,
  portableExcerptPolicySchema,
  ARTIFACT_SCAN_RULES_VERSION,
  PORTABLE_EXCERPT_REGISTRY_SCHEMA_VERSION,
  PUBLICATION_TRANSACTION_SCHEMA_VERSION,
  SKILL_TEMPLATE_VERSION,
} from "@bkg/schema";
import type { CompileInput } from "./compile-input.js";
import { assertExcerptBudget, assertQuoteLimits } from "./excerpt-budget.js";
import { hashCanonical } from "./fingerprint.js";
import { assertNoIdCollisions, buildNodeIdIndex, deriveEdgeId, deriveNodeId } from "./ids.js";
import type { LoadedBook } from "./load-fixture.js";
import { normalizeForMatching } from "./curation/load-curation.js";
import { buildSynthesisNodes } from "./synthesis-nodes.js";

export const COMPILER_PUBLICATION_VERSION = "1.10.0";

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

export type PublicationFingerprintOptions = {
  readonly compilerPublicationVersion?: string;
  readonly excerptRegistrySchemaVersion?: number;
  readonly skillTemplateVersion?: string;
  readonly artifactScanRulesVersion?: string;
  readonly transactionSchemaVersion?: number;
  readonly nodeVersion?: string;
  readonly icuVersion?: string;
};

/** 只包含 Compiler/publication 合同；Parser fingerprint 的输入绝不能流入这里。 */
export function computePublicationFingerprint(
  policy: PortableExcerptPolicy,
  options: PublicationFingerprintOptions = {},
): string {
  return hashCanonical({
    compilerVersion: options.compilerPublicationVersion ?? COMPILER_PUBLICATION_VERSION,
    portableExcerptPolicy: policy,
    graphemeAlgorithm: "intl-segmenter-v1",
    dedupeAlgorithm: "book-anchor-text-v1",
    excerptRegistrySchemaVersion:
      options.excerptRegistrySchemaVersion ?? PORTABLE_EXCERPT_REGISTRY_SCHEMA_VERSION,
    skillTemplateVersion: options.skillTemplateVersion ?? SKILL_TEMPLATE_VERSION,
    artifactScanRulesVersion: options.artifactScanRulesVersion ?? ARTIFACT_SCAN_RULES_VERSION,
    transactionSchemaVersion:
      options.transactionSchemaVersion ?? PUBLICATION_TRANSACTION_SCHEMA_VERSION,
    nodeVersion: options.nodeVersion ?? process.versions.node,
    icuVersion: options.icuVersion ?? process.versions.icu ?? "unknown",
  });
}

/** buildSourceSpans 产出的 span 尚不知道自己被哪些节点引用，反向索引要等全部节点生成后才能建立。 */
type SourceSpanWithoutReferences = Omit<SourceSpan, "referencedByNodeIds">;

/**
 * 从 span 全部 anchor 的 `sourcePosition` 求确定性最小/最大物理位置摘要。跨格式（理论上不该
 * 发生，因为一个 span 只属于一本书、一种 sourceFormat）或跨 sourcePosition.kind 一律 fail-closed，
 * 绝不从文件名、章节标题或本地可变的 local-source 数据反推。EPUB 没有稳定物理坐标，取 null。
 */
function derivePhysicalLocation(
  label: string,
  anchorIds: readonly string[],
  sourcePositionByAnchor: ReadonlyMap<string, SourcePosition>,
): PhysicalLocation {
  const positions = anchorIds.map((anchorId) => {
    const position = sourcePositionByAnchor.get(anchorId);
    if (!position) throw new Error(`source label ${label} 的锚点 ${anchorId} 缺少 sourcePosition`);
    return position;
  });
  const kinds = new Set(positions.map((position) => position.kind));
  if (kinds.size !== 1) {
    throw new Error(`source label ${label} 的锚点跨越多种 sourcePosition.kind：${[...kinds].sort().join(", ")}`);
  }
  switch (positions[0]!.kind) {
    case "epub":
      return null;
    case "pdf": {
      const pages = positions.map((position) => (position as Extract<SourcePosition, { kind: "pdf" }>).pageNumber);
      return { kind: "page", pageStart: Math.min(...pages), pageEnd: Math.max(...pages) };
    }
    case "docx":
    case "html": {
      const blocks = positions.map(
        (position) => (position as Extract<SourcePosition, { kind: "docx" | "html" }>).blockIndex,
      );
      return { kind: "block", blockStart: Math.min(...blocks), blockEnd: Math.max(...blocks) };
    }
    case "text": {
      const starts = positions.map((position) => (position as Extract<SourcePosition, { kind: "text" }>).lineStart);
      const ends = positions.map((position) => (position as Extract<SourcePosition, { kind: "text" }>).lineEnd);
      return { kind: "line", lineStart: Math.min(...starts), lineEnd: Math.max(...ends) };
    }
  }
}

/**
 * 定位一律走 `anchors.lock.json` 的 `confirmed.anchors`，不做标题匹配、不读 rangeHint、
 * 不用段落序号兜底。P0-D1 的依赖隔离完成前，含隔离来源的 fixture 不会进入本函数。
 */
function buildSourceSpans(book: LoadedBook, quoteBudget: number): SourceSpanWithoutReferences[] {
  const paragraphByAnchor = new Map(book.paragraphs.map((p) => [p.anchorId, p]));
  const sourcePositionByAnchor = new Map(book.anchors.anchors.map((a) => [a.anchorId, a.sourcePosition]));
  const chapterByAnchor = new Map<string, { chapterKey: string; title: string }>();
  for (const chapter of book.chapters.chapters) {
    for (const anchorId of chapter.anchorIds) {
      chapterByAnchor.set(anchorId, { chapterKey: chapter.chapterKey, title: chapter.title });
    }
  }

  return Object.entries(book.bookMap.sources)
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .map(([label, source]) => {
      const anchorIds = book.anchorsLock[label]!.confirmed.anchors.map(
        (anchor) => anchor.anchorId,
      );
      const chapters = new Set(anchorIds.map((id) => chapterByAnchor.get(id)?.chapterKey));
      if (chapters.size !== 1) {
        throw new Error(`source label ${label} 的锚点跨越多个章节，V1 不支持跨章来源范围`);
      }
      const chapter = chapterByAnchor.get(anchorIds[0]!)!;
      const paragraphs = anchorIds.map((anchorId) => paragraphByAnchor.get(anchorId)!);
      const spanText = paragraphs.map((paragraph) => paragraph.text).join("\n\n");
      const normalizedSpanText = normalizeForMatching(spanText);
      const normalizedQuoteHint = normalizeForMatching(source.quoteHint);
      if (!normalizedQuoteHint || !normalizedSpanText.includes(normalizedQuoteHint)) {
        throw new Error(`source label ${label} 的 quoteHint 不在已确认来源范围内`);
      }
      const chapterRecord = book.chapters.chapters.find(
        (candidate) => candidate.chapterKey === chapter.chapterKey,
      )!;
      const chapterOrders = anchorIds.map((anchorId) => {
        const index = chapterRecord.anchorIds.indexOf(anchorId);
        if (index < 0) {
          throw new Error(`source label ${label} 的锚点 ${anchorId} 不在章节 ${chapter.chapterKey}`);
        }
        return index + 1;
      });

      return {
        key: `${book.manifest.bookKey}/${label}`,
        bookKey: book.manifest.bookKey,
        chapterKey: chapter.chapterKey,
        anchorIds: [...anchorIds],
        // quoteHint 是 Agent 在确认来源时保存的最短核验文本。复用它能保证卡片短引真正
        // 命中当前判断，而不是机械截取来源范围的第一段章节导语。
        quote: truncateToGraphemeBudget(source.quoteHint, quoteBudget),
        display: {
          chapterLabel: chapter.title,
          paragraphStart: Math.min(...chapterOrders),
          paragraphEnd: Math.max(...chapterOrders),
          physicalLocation: derivePhysicalLocation(label, anchorIds, sourcePositionByAnchor),
        },
      } satisfies SourceSpanWithoutReferences;
    });
}

/**
 * 按 node.sourceKeys 建立去重、按 node id 排序的反向索引。只反映"知识项引用"，
 * 不混入 theme sourceRefs 或 edge evidence（规格 §6.10）；没有节点引用的 source
 * 精确得到 `[]`，仍然发布。
 */
function attachReferencedByNodeIds(
  sources: readonly SourceSpanWithoutReferences[],
  nodes: readonly KnowledgeNode[],
): SourceSpan[] {
  const nodeIdsBySourceKey = new Map<string, Set<string>>();
  for (const node of nodes) {
    for (const sourceKey of node.sourceKeys) {
      const existing = nodeIdsBySourceKey.get(sourceKey);
      if (existing) {
        existing.add(node.id);
      } else {
        nodeIdsBySourceKey.set(sourceKey, new Set([node.id]));
      }
    }
  }
  return sources.map((span) => ({
    ...span,
    referencedByNodeIds: [...(nodeIdsBySourceKey.get(span.key) ?? [])].sort(),
  }));
}

function bookKeyOfRef(ref: string): string {
  return ref.slice(0, ref.indexOf("/"));
}

function resolveNodeRef(
  nodeIdByRef: ReadonlyMap<string, string>,
  ref: string,
  context: string,
  endpoint: "from" | "to",
): string {
  const id = nodeIdByRef.get(ref);
  if (!id) {
    throw new Error(`${context} 的 ${endpoint} 端引用的节点不存在：${ref}`);
  }
  return id;
}

/** 每个节点的 sourceKeys 都必须有一条实际生成的 SourceSpan。 */
function assertNodeSourceKeysResolve(
  nodes: readonly KnowledgeNode[],
  sources: readonly SourceSpanWithoutReferences[],
): void {
  const known = new Set(sources.map((span) => span.key));
  for (const node of nodes) {
    for (const key of node.sourceKeys) {
      if (!known.has(key)) {
        throw new Error(`节点 ${node.id}（${node.title}）的 sourceKeys 指向不存在的来源：${key}`);
      }
    }
  }
}

/**
 * 跨书关系的证据必须同时来自两端书籍。
 * Gate 1 检过一次，但它是一次性开发门禁；策展改动后重新编译时没有它兜底。
 */
function assertCrossBookEvidenceCoversBothEnds(connection: Connection): void {
  const books = new Set(connection.evidenceSourceRefs.map(bookKeyOfRef));
  for (const endpoint of [connection.from, connection.to]) {
    if (!books.has(bookKeyOfRef(endpoint))) {
      throw new Error(
        `跨书关系 ${connection.key} 的证据没有覆盖两端书籍：缺少 ${bookKeyOfRef(endpoint)}`,
      );
    }
  }
}

function buildEdges(
  input: CompileInput,
  nodeIdByRef: ReadonlyMap<string, string>,
): KnowledgeEdge[] {
  const edges: KnowledgeEdge[] = [];

  // 书内关系：作用域是书，crossBook=false。
  // from/to 是书内局部 key，两端必然同书——这里没有可检查的跨书条件。
  for (const book of input.books) {
    const bookKey = book.manifest.bookKey;
    for (const relation of book.bookMap.relations) {
      const context = `书内关系 ${bookKey}/${relation.key}`;
      edges.push({
        id: deriveEdgeId(bookKey, relation.key),
        from: resolveNodeRef(nodeIdByRef, `${bookKey}/${relation.from}`, context, "from"),
        to: resolveNodeRef(nodeIdByRef, `${bookKey}/${relation.to}`, context, "to"),
        type: relation.type,
        explanation: relation.explanation,
        // Agent 声明的依据，不是编译器推导的并集（决定七）
        evidenceSourceKeys: relation.evidenceSourceRefs.map((ref) => `${bookKey}/${ref}`).sort(),
        provenance: relation.provenance,
        crossBook: false,
      });
    }
  }

  // 跨书关系：作用域是 Collection，crossBook=true。
  // 这里的 from/to 是 scoped ref，两端属于不同书才是真实约束。
  for (const connection of input.connections.connections) {
    const context = `跨书关系 ${connection.key}`;
    if (bookKeyOfRef(connection.from) === bookKeyOfRef(connection.to)) {
      throw new Error(`${context} 的两端必须在不同书`);
    }
    assertCrossBookEvidenceCoversBothEnds(connection);
    edges.push({
      id: deriveEdgeId(input.collection.id, connection.key),
      from: resolveNodeRef(nodeIdByRef, connection.from, context, "from"),
      to: resolveNodeRef(nodeIdByRef, connection.to, context, "to"),
      type: connection.type,
      explanation: connection.explanation,
      evidenceSourceKeys: [...connection.evidenceSourceRefs],
      provenance: "agent_curated",
      crossBook: true,
    });
  }

  // 排序只影响产物字节稳定性，不影响语义
  return edges.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

export class DependencyIsolationRequiredError extends Error {
  constructor(readonly sourceRefs: readonly string[]) {
    // 阶段归属按规格 §13：锚点漂移依赖隔离与 degraded 发布门槛属于 P0-D3。
    super(
      `存在 ${sourceRefs.length} 个待隔离来源；依赖闭包与 degraded 门槛由 P0-D3 实现，` +
        `当前阶段拒绝生成 dist`,
    );
    this.name = "DependencyIsolationRequiredError";
  }
}

const BOOK_COLOUR_COUNT = 6;

export function bookColorToken(displayIndex: number): `book-${number}` {
  return `book-${((displayIndex - 1) % BOOK_COLOUR_COUNT) + 1}` as const;
}

export function buildDistData(input: CompileInput, options: BuildOptions = {}): DistData {
  if (input.isolatedSourceRefs.length > 0) {
    throw new DependencyIsolationRequiredError(input.isolatedSourceRefs);
  }
  const policy = portableExcerptPolicySchema.parse({
    ...DEFAULT_PORTABLE_EXCERPT_POLICY,
    ...options.portableExcerptPolicy,
  });
  const quoteBudget = policy.sourceSpanQuoteMaxGraphemes;

  const books: Book[] = input.books.map((book, index) => {
    const displayIndex = index + 1;
    const colorToken = bookColorToken(displayIndex);
    const localSourceFingerprint = options.localSourceFingerprints?.[book.manifest.bookKey];
    if (!localSourceFingerprint) {
      throw new Error(
        `${book.manifest.bookKey}：缺少 localSourceFingerprint。` +
          `逐书版本配对（规格 §8.7）不接受默认值——兜底值会让 dist 与 local-sources 永久对不上。`,
      );
    }
    return {
      key: book.manifest.bookKey,
      displayIndex,
      title: book.bookMap.short_title,
      author: book.manifest.author,
      language: book.manifest.language,
      focusSummary: book.bookMap.focus_summary,
      colorToken,
      localSourceFingerprint,
    };
  });

  const nodes: KnowledgeNode[] = [];
  const sourceSpansWithoutReferences: SourceSpanWithoutReferences[] = [];
  for (const book of input.books) {
    sourceSpansWithoutReferences.push(...buildSourceSpans(book, quoteBudget));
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
  nodes.push(...buildSynthesisNodes(input));

  assertNodeSourceKeysResolve(nodes, sourceSpansWithoutReferences);

  const nodeIdByRef = buildNodeIdIndex(input.books);
  const edges = buildEdges(input, nodeIdByRef);

  assertNoIdCollisions([
    ...nodes.map((node) => ({ id: node.id, source: `node ${node.title}` })),
    ...edges.map((edge) => ({ id: edge.id, source: `edge ${edge.id}` })),
  ]);

  const publicationFingerprint = computePublicationFingerprint(policy);
  type RegistryEntry = PortableExcerptRegistry["books"][number]["entries"][number];
  const entriesByBook = new Map<string, Map<string, RegistryEntry>>();
  for (const span of sourceSpansWithoutReferences) {
    const book = input.books.find((candidate) => candidate.manifest.bookKey === span.bookKey)!;
    const sourceLabel = span.key.slice(span.bookKey.length + 1);
    // Registry 记录所有出口中的最长版本。即使 UI quoteBudget 被调低，curation 中的
    // quoteHint 仍然存在，不能因 UI 截断而低估可携带总量。
    const portableQuote = book.bookMap.sources[sourceLabel]!.quoteHint;
    const normalizedTextHash = hashCanonical(portableQuote.normalize("NFC"));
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
      meteringQuote: portableQuote,
      graphemeCount: countGraphemes(portableQuote),
      usedBy: [
        `curation-book-map:${span.bookKey}`,
        `dist/data/collections/${input.routeKey}/sources.json`,
      ],
    });
    entriesByBook.set(span.bookKey, entries);
  }

  const excerptRegistry: PortableExcerptRegistry = {
    schemaVersion: PORTABLE_EXCERPT_REGISTRY_SCHEMA_VERSION,
    publicationFingerprint,
    books: input.books.map((book) => {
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

  // 反向引用索引要等全部节点（含综合节点）都生成后才能建立，因此放在这里，
  // 紧邻返回值组装之前。
  const sources: SourceSpan[] = attachReferencedByNodeIds(sourceSpansWithoutReferences, nodes);

  // 引文预算是版权风险护栏，必须在产物出现的那一刻生效——D1 已经产出可携带的
  // dist/data，"只报告不阻断"意味着一份超预算的可发布产物已经躺在盘上了。
  assertQuoteLimits(sources, policy);
  assertExcerptBudget(excerptRegistry);

  return {
    collection: {
      id: input.collection.id,
      name: input.collection.name,
      description: input.collection.description,
      slug: input.collection.slug,
      routeKey: input.routeKey,
      contentLocale: input.collection.contentLocale,
      skillName: input.collection.skill_name,
      skillBrowsePath: `dist/skills/${input.routeKey}`,
      bookKeys: [...input.collection.bookKeys],
      defaultCanvasPresetKey: input.collection.defaultCanvasPresetKey,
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
