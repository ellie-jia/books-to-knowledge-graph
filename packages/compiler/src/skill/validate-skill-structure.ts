import {
  assertCollectionSkillByteBudget,
  collectionSkillCatalogIndexSchema,
  collectionSkillChapterCatalogSchema,
  collectionSkillCoreCatalogSchema,
  collectionSkillManifestSchema,
  createMarkdownHeadingIdFactory,
  skillReferenceIndexSchema,
  type CollectionSkillManifest,
  type BookRuntime,
  type ChapterDigestRuntime,
  type KnowledgeNode,
  type SkillCatalogEntry,
  type ViewIndex,
} from "@bkg/schema";
import type { OutputFile } from "../write-outputs.js";
import { buildSkillModuleManifestEntries } from "./build-module-manifest.js";

const LEGACY_PATHS = new Set([
  "knowledge-map.md",
  "cheatsheet.md",
  "glossary.md",
  "patterns.md",
  "references/README.md",
]);

function sortedCodePoint(values: readonly string[]): string[] {
  return [...values].sort((left, right) => {
    let li = 0; let ri = 0;
    while (li < left.length && ri < right.length) {
      const lp = left.codePointAt(li)!; const rp = right.codePointAt(ri)!;
      if (lp !== rp) return lp < rp ? -1 : 1;
      li += lp > 0xffff ? 2 : 1; ri += rp > 0xffff ? 2 : 1;
    }
    return li === left.length ? (ri === right.length ? 0 : -1) : 1;
  });
}

function resolveInternalPath(currentPath: string, href: string): string | null {
  if (href.startsWith("#") || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href) || href.startsWith("/") || href.startsWith("//") || href.includes("?")) return href.startsWith("#") ? currentPath : null;
  const pathPart = href.split("#", 1)[0]!;
  const stack = currentPath.split("/").slice(0, -1);
  for (const segment of pathPart.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") { if (stack.length === 0) return null; stack.pop(); continue; }
    stack.push(segment);
  }
  return stack.join("/");
}

type Heading = { readonly title: string; readonly fragment: string };

function headingStream(contents: string): Heading[] {
  const nextId = createMarkdownHeadingIdFactory();
  const body = contents.replace(/^---\n[\s\S]*?\n---\n/, "");
  return body.split(/\r?\n/).flatMap((line) => {
    const match = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    return match ? [{ title: match[2]!, fragment: nextId(match[2]!) }] : [];
  });
}

function headingFragments(contents: string): Set<string> {
  return new Set(headingStream(contents).map((heading) => heading.fragment));
}

function assertJsonEqual(actual: unknown, expected: unknown, message: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(message);
}

function sanitizePortableText(value: string, authority: SkillStructureAuthority): string {
  let sanitized = value;
  for (const quote of [...authority.portableQuoteTexts].sort((left, right) => right.length - left.length)) {
    if (quote.length > 0) sanitized = sanitized.split(quote).join(authority.portableQuoteOverlap);
  }
  return sanitized;
}

function sortedCodePointUnique(values: readonly string[]): string[] {
  return sortedCodePoint([...new Set(values)]);
}

function chapterCounts(digest: ChapterDigestRuntime) {
  return {
    concepts: digest.concepts.length,
    methods: digest.methods.length,
    mechanisms: digest.mechanisms.length,
    conditions: digest.conditions.length,
    limitations: digest.limitations.length + digest.methods.reduce((sum, method) => sum + method.limitations.length, 0),
  };
}

type ExpectedChapterEntry = Omit<SkillCatalogEntry, "fragment"> & { readonly headingIndex: number; readonly headingTitle: string };

function expectedChapterEntries(digest: ChapterDigestRuntime, chapterTitle: string): ExpectedChapterEntry[] {
  let nextHeadingIndex = 0;
  const entries: ExpectedChapterEntry[] = [];
  nextHeadingIndex += 1; // H1 chapter title.
  entries.push({
    entryKey: `${digest.bookKey}/${digest.chapterKey}/chapter_summary/summary`,
    kind: "chapter_summary",
    semanticKey: "summary",
    title: chapterTitle,
    locatorText: digest.summary.text,
    promotedNodeIds: [],
    sourceKeys: digest.summary.sourceKeys,
    documentPath: `books/${digest.bookKey}/chapters/${digest.chapterKey}.md`,
    headingIndex: nextHeadingIndex++, // H2 Summary.
    headingTitle: "Summary",
  });
  nextHeadingIndex += 1; // H2 Concepts.
  for (const concept of digest.concepts) {
    entries.push({
      entryKey: `${digest.bookKey}/${digest.chapterKey}/concept/${concept.key}`,
      kind: "concept",
      semanticKey: concept.key,
      title: concept.term,
      locatorText: concept.definition,
      promotedNodeIds: concept.promotedNodeIds,
      sourceKeys: concept.sourceKeys,
      documentPath: `books/${digest.bookKey}/chapters/${digest.chapterKey}.md`,
      headingIndex: nextHeadingIndex++,
      headingTitle: concept.term,
    });
  }
  nextHeadingIndex += 1; // H2 Methods.
  for (const method of digest.methods) {
    entries.push({
      entryKey: `${digest.bookKey}/${digest.chapterKey}/method/${method.key}`,
      kind: "method",
      semanticKey: method.key,
      title: method.title,
      locatorText: method.whenToUse,
      promotedNodeIds: method.promotedNodeIds,
      sourceKeys: method.sourceKeys,
      documentPath: `books/${digest.bookKey}/chapters/${digest.chapterKey}.md`,
      headingIndex: nextHeadingIndex++,
      headingTitle: method.title,
    });
    for (const limitation of method.limitations) {
      entries.push({
        entryKey: `${digest.bookKey}/${digest.chapterKey}/method_limitation/${limitation.key}`,
        kind: "method_limitation",
        semanticKey: limitation.key,
        title: limitation.key,
        locatorText: limitation.text,
        promotedNodeIds: limitation.promotedNodeIds,
        sourceKeys: limitation.sourceKeys,
        documentPath: `books/${digest.bookKey}/chapters/${digest.chapterKey}.md`,
        headingIndex: nextHeadingIndex++,
        headingTitle: `Limitation: ${limitation.key}`,
      });
    }
  }
  nextHeadingIndex += 1; // H2 Mechanisms.
  for (const mechanism of digest.mechanisms) {
    entries.push({
      entryKey: `${digest.bookKey}/${digest.chapterKey}/mechanism/${mechanism.key}`,
      kind: "mechanism",
      semanticKey: mechanism.key,
      title: mechanism.title,
      locatorText: mechanism.explanation,
      promotedNodeIds: mechanism.promotedNodeIds,
      sourceKeys: mechanism.sourceKeys,
      documentPath: `books/${digest.bookKey}/chapters/${digest.chapterKey}.md`,
      headingIndex: nextHeadingIndex++,
      headingTitle: mechanism.title,
    });
  }
  nextHeadingIndex += 1; // H2 Conditions.
  for (const condition of digest.conditions) {
    entries.push({
      entryKey: `${digest.bookKey}/${digest.chapterKey}/condition/${condition.key}`,
      kind: "condition",
      semanticKey: condition.key,
      title: condition.key,
      locatorText: condition.text,
      promotedNodeIds: condition.promotedNodeIds,
      sourceKeys: condition.sourceKeys,
      documentPath: `books/${digest.bookKey}/chapters/${digest.chapterKey}.md`,
      headingIndex: nextHeadingIndex++,
      headingTitle: `Condition: ${condition.key}`,
    });
  }
  nextHeadingIndex += 1; // H2 Limitations.
  for (const limitation of digest.limitations) {
    entries.push({
      entryKey: `${digest.bookKey}/${digest.chapterKey}/limitation/${limitation.key}`,
      kind: "limitation",
      semanticKey: limitation.key,
      title: limitation.key,
      locatorText: limitation.text,
      promotedNodeIds: limitation.promotedNodeIds,
      sourceKeys: limitation.sourceKeys,
      documentPath: `books/${digest.bookKey}/chapters/${digest.chapterKey}.md`,
      headingIndex: nextHeadingIndex++,
      headingTitle: `Limitation: ${limitation.key}`,
    });
  }
  return entries;
}

export type SkillStructureAuthority = {
  readonly collectionId: string;
  readonly books: readonly BookRuntime[];
  readonly chapterDigests: readonly { readonly bookKey: string; readonly digest: ChapterDigestRuntime }[];
  readonly nodes: readonly KnowledgeNode[];
  readonly viewIndex: ViewIndex;
  readonly portableQuoteTexts: readonly string[];
  readonly portableQuoteOverlap: string;
};

function compareEntry(actual: SkillCatalogEntry, expected: ExpectedChapterEntry, headings: readonly Heading[], authority: SkillStructureAuthority): void {
  const { fragment: _actualFragment, ...actualWithoutFragment } = actual;
  const { headingIndex: _headingIndex, headingTitle: _headingTitle, ...expectedWithoutHeadingIndex } = expected;
  expectedWithoutHeadingIndex.title = sanitizePortableText(expectedWithoutHeadingIndex.title, authority);
  expectedWithoutHeadingIndex.locatorText = sanitizePortableText(expectedWithoutHeadingIndex.locatorText, authority);
  assertJsonEqual(actualWithoutFragment, expectedWithoutHeadingIndex, `chapter catalog entry drift: ${actual.entryKey}`);
  const expectedHeading = headings[expected.headingIndex];
  if (!expectedHeading || expectedHeading.title !== sanitizePortableText(expected.headingTitle, authority) || actual.fragment !== expectedHeading.fragment) {
    throw new Error(`chapter catalog fragment/title drift: ${actual.entryKey}`);
  }
}

export function validateSkillStructure(
  files: readonly OutputFile[],
  manifestInput: CollectionSkillManifest,
  authority: SkillStructureAuthority,
): void {
  const manifest = collectionSkillManifestSchema.parse(manifestInput);
  const canonicalModules = buildSkillModuleManifestEntries({
    routeKey: manifest.skillBrowsePath.slice("dist/skills/".length),
    viewIndex: authority.viewIndex,
    sourceBookCount: authority.books.length,
  });
  if (JSON.stringify(manifest.modules) !== JSON.stringify(canonicalModules)) {
    throw new Error("CollectionSkillManifest.modules 与权威 ViewIndex 的 canonical projection 不一致");
  }
  const byPath = new Map(files.map((file) => [file.path, file]));
  if (byPath.size !== files.length) throw new Error("Skill output paths must be unique");
  const actual = sortedCodePoint([...byPath.keys()]);
  const declared = manifest.files.map((file) => file.path);
  if (JSON.stringify(actual) !== JSON.stringify(declared)) throw new Error("CollectionSkillManifest.files 与 Skill output 不一致");
  for (const file of files) assertCollectionSkillByteBudget(file.path, file.contents);
  for (const path of LEGACY_PATHS) if (byPath.has(path)) throw new Error(`template-4 legacy path remains: ${path}`);

  const catalog = collectionSkillCatalogIndexSchema.parse(JSON.parse(byPath.get("catalog/index.json")?.contents ?? "null"));
  if (catalog.collectionId !== authority.collectionId) throw new Error("catalog collectionId does not match authority");
  if (catalog.routeKey !== manifest.skillBrowsePath.slice("dist/skills/".length)) {
    throw new Error("catalog routeKey does not match manifest skillBrowsePath");
  }
  assertJsonEqual(catalog.capabilities, manifest.capabilities, "catalog capabilities do not match manifest capabilities");
  if (JSON.stringify(catalog.books.map((book) => book.bookKey)) !== JSON.stringify(manifest.sourceBookKeys)) {
    throw new Error("catalog book keys must equal manifest sourceBookKeys in order");
  }
  const required = ["SKILL.md", "agents/openai.yaml", "catalog.md", "catalog/index.json", "books/index.md", "modules/index.md", "glossary/index.md", "playbooks/index.md", "references/index.json"];
  for (const path of required) if (!byPath.has(path)) throw new Error(`Skill output missing required path: ${path}`);
  if (!manifest.capabilities.localSourceResolution || !manifest.capabilities.groundedQuestionAnswering || !manifest.capabilities.evidenceInsufficiency) {
    throw new Error("C2B Skill must advertise local resolution, grounded answering and evidence insufficiency");
  }
  const referenceIndex = skillReferenceIndexSchema.parse(JSON.parse(byPath.get("references/index.json")!.contents));
  if (referenceIndex.collectionId !== authority.collectionId) throw new Error("reference index collectionId does not match authority");
  const referenceKeys = new Set(Object.keys(referenceIndex.references));
  for (const reference of Object.values(referenceIndex.references)) {
    const expectedPortablePath = `references/books/${reference.sourceKey}.md`;
    const expectedWebPath = `/collections/${manifest.skillBrowsePath.slice("dist/skills/".length)}/sources?book=${encodeURIComponent(reference.bookKey)}&chapter=${encodeURIComponent(reference.chapterKey)}&source=${encodeURIComponent(reference.sourceKey)}`;
    const expectedResolverArgs = ["run", "compile", "--", "resolve", "--collection", authority.collectionId, "--source", reference.sourceKey, "--context", "span", "--json"];
    if (reference.portableQuotePath !== expectedPortablePath || reference.webPath !== expectedWebPath || reference.resolver.command !== "npm" || JSON.stringify(reference.resolver.args) !== JSON.stringify(expectedResolverArgs)) {
      throw new Error(`source reference locator drift: ${reference.sourceKey}`);
    }
    if (!byPath.has(reference.portableQuotePath)) throw new Error(`portable source file is missing: ${reference.portableQuotePath}`);
    const runtimeBook = authority.books.find((book) => book.key === reference.bookKey);
    const outline = runtimeBook?.outline.find((chapter) => chapter.chapterKey === reference.chapterKey);
    if (!outline || outline.title !== reference.chapterTitle || outline.order !== reference.chapterOrder) throw new Error(`source chapter metadata drift: ${reference.sourceKey}`);
  }

  const chapterEntryKeys = new Set<string>();
  const digestsByKey = new Map<string, ChapterDigestRuntime>();
  for (const entry of authority.chapterDigests) {
    const key = `${entry.bookKey}/${entry.digest.chapterKey}`;
    if (digestsByKey.has(key) || entry.digest.bookKey !== entry.bookKey) throw new Error(`duplicate or mismatched chapter Digest authority: ${key}`);
    digestsByKey.set(key, entry.digest);
  }
  const nodesById = new Map(authority.nodes.map((node) => [node.id, node]));
  for (const book of catalog.books) {
    const runtimeBook = authority.books.find((candidate) => candidate.key === book.bookKey);
    if (!runtimeBook) throw new Error(`Skill catalog book is not present in BookRuntime: ${book.bookKey}`);
    if (book.title !== runtimeBook.title) throw new Error(`book title mismatch: ${book.bookKey}`);
    if (book.chapters.length !== runtimeBook.outline.length) throw new Error(`chapter inventory mismatch: ${book.bookKey}`);
    for (const path of [book.overviewPath, book.coreDocumentPath, book.coreCatalogPath, book.glossaryPath, book.playbookPath]) {
      if (!byPath.has(path)) throw new Error(`Skill catalog path is missing: ${path}`);
    }
    const core = collectionSkillCoreCatalogSchema.parse(JSON.parse(byPath.get(book.coreCatalogPath)!.contents));
    if (core.collectionId !== authority.collectionId || core.bookKey !== book.bookKey) throw new Error(`core catalog identity mismatch: ${book.bookKey}`);
    const expectedNodeIds = runtimeBook.nodeIds;
    const actualNodeIds = core.nodes.map((node) => node.nodeId);
    if (new Set(actualNodeIds).size !== actualNodeIds.length) throw new Error(`duplicate core node: ${book.bookKey}`);
    assertJsonEqual(sortedCodePointUnique(actualNodeIds), sortedCodePointUnique(expectedNodeIds), `core node set mismatch: ${book.bookKey}`);
    const coreHeadings = headingStream(byPath.get(book.coreDocumentPath)!.contents);
    const expectedCoreNodes = sortedCodePoint(expectedNodeIds);
    if (coreHeadings.length !== expectedCoreNodes.length + 1 || coreHeadings[0]?.title !== sanitizePortableText(`${book.title} Core Knowledge`, authority)) {
      throw new Error(`core heading stream mismatch: ${book.bookKey}`);
    }
    for (const [index, nodeId] of expectedCoreNodes.entries()) {
      const node = nodesById.get(nodeId);
      const entry = core.nodes.find((candidate) => candidate.nodeId === nodeId);
      if (!node || !entry) throw new Error(`core node authority missing: ${book.bookKey}/${nodeId}`);
      if (node.bookKey !== book.bookKey) throw new Error(`core node belongs to another book: ${book.bookKey}/${nodeId}`);
      const { fragment: _fragment, relatedChapterEntryKeys: _related, ...actualCore } = entry;
      const expectedCore = {
        nodeId: node.id,
        title: sanitizePortableText(node.title, authority),
        summary: sanitizePortableText(node.summary, authority),
        provenance: node.provenance,
        titleSource: node.titleSource,
        sourceKeys: sortedCodePointUnique(node.sourceKeys),
        documentPath: book.coreDocumentPath,
      };
      assertJsonEqual(actualCore, expectedCore, `core node projection drift: ${nodeId}`);
      for (const sourceKey of entry.sourceKeys) {
        if (!referenceKeys.has(sourceKey)) throw new Error(`core source reference does not resolve: ${nodeId}/${sourceKey}`);
      }
      if (entry.fragment !== coreHeadings[index + 1]?.fragment || coreHeadings[index + 1]?.title !== sanitizePortableText(node.title, authority)) {
        throw new Error(`core node fragment/title drift: ${nodeId}`);
      }
    }
    const relatedByNodeId = new Map<string, string[]>();
    for (const [chapterIndex, chapter] of book.chapters.entries()) {
      const outline = runtimeBook.outline[chapterIndex]!;
      if (chapter.bookKey !== book.bookKey || chapter.chapterKey !== outline.chapterKey || chapter.chapterTitle !== outline.title || chapter.order !== outline.order) {
        throw new Error(`chapter index projection drift: ${book.bookKey}/${outline.chapterKey}`);
      }
      const digest = digestsByKey.get(`${book.bookKey}/${outline.chapterKey}`);
      const ready = outline.digestState === "ready";
      if (ready !== (digest !== undefined) || chapter.digestState !== outline.digestState) {
        throw new Error(`chapter digest state mismatch: ${book.bookKey}/${outline.chapterKey}`);
      }
      if (!ready) {
        assertJsonEqual(chapter.counts, { concepts: 0, methods: 0, mechanisms: 0, conditions: 0, limitations: 0 }, `unavailable chapter counts must be empty: ${book.bookKey}/${outline.chapterKey}`);
        continue;
      }
      if (!digest || !chapter.catalogPath || !chapter.documentPath) throw new Error(`ready chapter authority missing: ${book.bookKey}/${outline.chapterKey}`);
      if (chapter.digestState === "unavailable") continue;
      const leaf = collectionSkillChapterCatalogSchema.parse(JSON.parse(byPath.get(chapter.catalogPath!)?.contents ?? "null"));
      if (leaf.collectionId !== authority.collectionId || leaf.bookKey !== book.bookKey || leaf.chapterKey !== outline.chapterKey || leaf.chapterTitle !== outline.title || leaf.order !== outline.order) {
        throw new Error(`chapter catalog identity mismatch: ${book.bookKey}/${outline.chapterKey}`);
      }
      if (!byPath.has(chapter.documentPath!)) throw new Error(`chapter document is missing: ${chapter.documentPath}`);
      const headings = headingStream(byPath.get(chapter.documentPath!)!.contents);
      const expectedHeadings = [
        outline.title, "Summary", "Concepts",
        ...digest.concepts.map((item) => item.term),
        "Methods", ...digest.methods.flatMap((item) => [item.title, ...item.limitations.map((limitation) => `Limitation: ${limitation.key}`)]),
        "Mechanisms", ...digest.mechanisms.map((item) => item.title),
        "Conditions", ...digest.conditions.map((item) => `Condition: ${item.key}`),
        "Limitations", ...digest.limitations.map((item) => `Limitation: ${item.key}`),
        "Source References",
      ];
      assertJsonEqual(headings.map((heading) => heading.title), expectedHeadings.map((title) => sanitizePortableText(title, authority)), `chapter heading stream mismatch: ${book.bookKey}/${outline.chapterKey}`);
      assertJsonEqual(chapter.counts, chapterCounts(digest), `chapter counts mismatch: ${book.bookKey}/${outline.chapterKey}`);
      const expectedEntries = expectedChapterEntries(digest, outline.title);
      const actualByKey = new Map(leaf.entries.map((entry) => [entry.entryKey, entry]));
      assertJsonEqual(sortedCodePointUnique([...actualByKey.keys()]), sortedCodePointUnique(expectedEntries.map((entry) => entry.entryKey)), `chapter semantic entry set mismatch: ${book.bookKey}/${outline.chapterKey}`);
      for (const entry of leaf.entries) {
        const expected = expectedEntries.find((candidate) => candidate.entryKey === entry.entryKey);
        if (!expected) throw new Error(`unexpected chapter catalog entry: ${entry.entryKey}`);
        compareEntry(entry, expected, headings, authority);
        if (entry.documentPath !== chapter.documentPath) throw new Error(`chapter entry documentPath mismatch: ${entry.entryKey}`);
        for (const sourceKey of entry.sourceKeys) {
          if (!referenceKeys.has(sourceKey)) throw new Error(`chapter source reference does not resolve: ${entry.entryKey}/${sourceKey}`);
        }
        chapterEntryKeys.add(entry.entryKey);
        for (const nodeId of entry.promotedNodeIds) {
          if (!expectedNodeIds.includes(nodeId)) throw new Error(`promotion points to unknown core node: ${entry.entryKey}/${nodeId}`);
          const keys = relatedByNodeId.get(nodeId) ?? [];
          keys.push(entry.entryKey);
          relatedByNodeId.set(nodeId, keys);
        }
      }
    }
    for (const node of core.nodes) {
      const expectedRelated = sortedCodePointUnique(relatedByNodeId.get(node.nodeId) ?? []);
      assertJsonEqual(node.relatedChapterEntryKeys, expectedRelated, `core reverse promotion drift: ${node.nodeId}`);
      for (const key of node.relatedChapterEntryKeys) if (!chapterEntryKeys.has(key)) throw new Error(`core reverse promotion does not resolve: ${key}`);
    }
  }

  const manifestPaths = new Set(manifest.files.map((file) => file.path));
  for (const file of files.filter((candidate) => candidate.path.endsWith(".md"))) {
    const links = [...file.contents.matchAll(/\]\(([^)]+)\)/g)].map((match) => match[1]!.split(/\s+/, 1)[0]!.replace(/^<|>$/g, ""));
    for (const href of links) {
      const [target, fragment] = href.split("#", 2);
      const resolved = resolveInternalPath(file.path, target || `#${fragment ?? ""}`);
      if (resolved !== null && !manifestPaths.has(resolved)) throw new Error(`broken internal Skill link: ${file.path} -> ${href} (${resolved})`);
      if (resolved !== null && fragment && byPath.has(resolved) && byPath.get(resolved)!.path.endsWith(".md") && !headingFragments(byPath.get(resolved)!.contents).has(decodeURIComponent(fragment))) {
        throw new Error(`broken Skill fragment: ${file.path} -> ${href}`);
      }
    }
  }
}
