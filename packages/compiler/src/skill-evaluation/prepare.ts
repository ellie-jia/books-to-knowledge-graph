import { randomBytes } from "node:crypto";
import { lstat, mkdir, open, readdir, readFile, realpath } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import {
  collectionSkillCatalogIndexSchema,
  collectionSkillChapterCatalogSchema,
  skillReferenceIndexSchema,
  skillEvaluationCaseSchema,
  type CollectionSkillCatalogIndex,
  type SkillCapabilities,
  type SkillEvaluationCase,
  type SkillEvaluationRequest,
  type SkillReferenceIndex,
} from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import {
  PRODUCER_CONTRACT,
  PRODUCER_CONTRACT_HASH,
} from "./contracts.js";
import {
  computeSkillEvaluationSkillManifestHash,
  createProducerExecutionRoots,
  hashSkillEvaluationBytes,
  initializeSkillEvaluationRun,
  skillEvaluationRunDirectory,
  type ProducerSkillFile,
} from "./run-store.js";

const FORMAL_CASE_IDS = [
  "advantage-single-first-offer",
  "advantage-single-reject-cross-book",
  "growing-open-water",
  "negotiation-authored-stall",
  "negotiation-compare-audience",
  "negotiation-definition-three-powers",
  "negotiation-methods-advantage",
  "negotiation-open-first-offer",
  "negotiation-source-location",
  "negotiation-unsupported-quantum",
] as const;

const PRODUCER_INSTRUCTIONS = "Use the Skill at skillRoot to answer prompt for selectedBookKeys.\nRead the submission format and bounds at submissionContractPath.\nDo not read outside executionRoot or inspect another attempt.\nWrite the exact response and structured declaration to submissionPath.";

type FormalSuite = { readonly schemaVersion: 1; readonly suiteId: "formal"; readonly casePaths: readonly string[] };
type CatalogEntry = { readonly bookKey: string; readonly entryKey: string; readonly kind: string; readonly sourceKeys: readonly string[] };

export type PreparedSkillEvaluation = {
  readonly evaluationRunId: string;
  readonly suiteHash: string;
  readonly requests: readonly SkillEvaluationRequest[];
  readonly skillManifestHashes: Readonly<Record<string, string>>;
};

export class SkillEvaluationPrepareError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SkillEvaluationPrepareError";
  }
}

function fail(message: string): never { throw new SkillEvaluationPrepareError(message); }

function parseJson<T>(path: string, bytes: string, parse: (value: unknown) => T): T {
  try { return parse(JSON.parse(bytes)); } catch (error) { fail(`${path} is not a valid evaluation artifact: ${error instanceof Error ? error.message : String(error)}`); }
}

function ensureInside(root: string, candidate: string, label: string): string {
  const resolved = resolve(candidate);
  if (!resolved.startsWith(`${root}/`)) fail(`${label} escapes workspace: ${candidate}`);
  return resolved;
}

async function readRegularFile(path: string, label: string): Promise<string> {
  const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") fail(`${label} is missing: ${path}`);
    throw error;
  });
  if (info.isSymbolicLink() || !info.isFile()) fail(`${label} must be a regular non-symlink file: ${path}`);
  return readFile(path, "utf8");
}

async function canonicalContainedPath(workspace: string, candidate: string, label: string): Promise<string> {
  const lexical = ensureInside(workspace, candidate, label);
  const canonical = await realpath(lexical).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") fail(`${label} is missing: ${lexical}`);
    throw error;
  });
  if (!canonical.startsWith(`${workspace}/`)) fail(`${label} resolves outside workspace: ${candidate}`);
  if (canonical !== lexical) fail(`${label} contains a symlinked path component: ${candidate}`);
  return canonical;
}

async function readSkillFiles(skillRoot: string): Promise<readonly ProducerSkillFile[]> {
  const root = await realpath(skillRoot).catch(() => fail(`formal Skill root is missing: ${skillRoot}`));
  if (root !== resolve(skillRoot)) fail(`formal Skill root is not canonical: ${skillRoot}`);
  const result: ProducerSkillFile[] = [];
  async function visit(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      const relativePath = relative(root, path).replaceAll("\\", "/");
      if (entry.isSymbolicLink()) fail(`formal Skill contains a symlink: ${path}`);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile()) result.push({ relativePath, contents: await readRegularFile(path, "formal Skill file") });
      else fail(`formal Skill contains an unsupported entry: ${path}`);
    }
  }
  await visit(root);
  return result.sort((left, right) => left.relativePath.localeCompare(right.relativePath, "en"));
}

function formalSkillPath(workspaceRoot: string, routeKey: string): string {
  const names: Record<string, string> = {
    "negotiation-strategy--a13f2c": "negotiation-strategy",
    "regenerative-growing--477e79": "regenerative-growing",
  };
  const name = names[routeKey];
  if (!name) fail(`no formal Skill route binding for ${routeKey}`);
  return join(workspaceRoot, ".agents", "skills", name);
}

function assertReferencedSource(sourceKey: string, expectedBookKey: string, references: SkillReferenceIndex, subject: string): void {
  const sourceBookKey = sourceKey.split("/", 1)[0];
  if (sourceBookKey !== expectedBookKey) fail(`${subject} references a foreign source key: ${sourceKey}`);
  const source = references.references[sourceKey];
  if (!source) fail(`${subject} references a missing source key: ${sourceKey}`);
  if (source.bookKey !== expectedBookKey) fail(`${subject} references a foreign source key: ${sourceKey}`);
}

function assertCaseClosure(caseRecord: SkillEvaluationCase, catalog: CollectionSkillCatalogIndex, entries: readonly CatalogEntry[], references: SkillReferenceIndex): void {
  const bookKeys = catalog.books.map((book) => book.bookKey);
  if (!caseRecord.selectedBookKeys.every((bookKey) => bookKeys.includes(bookKey))) fail(`${caseRecord.caseId} selects a book outside its bound Skill`);
  for (const entry of entries) for (const sourceKey of entry.sourceKeys) assertReferencedSource(sourceKey, entry.bookKey, references, `catalog entry ${entry.entryKey}`);
  const sourcesFor = (entryKeys: readonly string[]) => entryKeys.flatMap((entryKey) => entries.find((entry) => entry.entryKey === entryKey)?.sourceKeys ?? []);
  const selector = caseRecord.evidenceExpectation;
  if (selector.kind === "module") {
    // Modules are checked separately against the materialized files; module source closure stays in the Skill itself.
    return;
  }
  if (selector.kind === "catalog_entries") {
    if (selector.entryKeys.some((entryKey) => !entries.some((entry) => entry.entryKey === entryKey))) fail(`${caseRecord.caseId} references a missing catalog entry`);
    if (caseRecord.expectedOutcome === "answered" && sourcesFor(selector.entryKeys).length === 0) fail(`${caseRecord.caseId} answered selector has an empty source closure`);
    return;
  }
  if (selector.kind === "all_entries_of_kind") {
    if (!bookKeys.includes(selector.bookKey)) fail(`${caseRecord.caseId} references a missing selector book`);
    const matches = entries.filter((entry) => entry.entryKey.startsWith(`${selector.bookKey}/`) && entry.kind === selector.entryKind);
    if (matches.length === 0) fail(`${caseRecord.caseId} has an empty exhaustive selector`);
    return;
  }
  if (selector.kind === "selected_books") {
    for (const bookKey of caseRecord.selectedBookKeys) {
      const sources = new Set(entries.filter((entry) => entry.entryKey.startsWith(`${bookKey}/`)).flatMap((entry) => entry.sourceKeys));
      if (sources.size < selector.minimumSourcesPerBook) fail(`${caseRecord.caseId} lacks source closure for ${bookKey}`);
    }
  }
}

function moduleSourceKeys(contents: string): readonly string[] {
  const heading = "## Source References";
  const section = contents.includes(heading) ? contents.slice(contents.indexOf(heading) + heading.length).split("\n## ", 1)[0]! : "";
  return [...section.matchAll(/`([a-z][a-z0-9-]*\/[a-z][a-z0-9-]*)`/g)].map((match) => match[1]!);
}

function deriveProjectedCapabilities(
  files: readonly ProducerSkillFile[],
  catalog: CollectionSkillCatalogIndex,
  references: { readonly references?: Record<string, { readonly bookKey?: string; readonly portableQuotePath?: unknown; readonly resolver?: unknown }> },
): SkillCapabilities {
  const paths = new Set(files.map((file) => file.relativePath));
  const chapterPaths = catalog.books.flatMap((book) => book.chapters.filter((chapter) => chapter.digestState === "ready").flatMap((chapter) => [chapter.catalogPath, chapter.documentPath]));
  const referenceRecords = Object.values(references.references ?? {});
  const hasPortableSources = referenceRecords.length > 0 && referenceRecords.every((source) => typeof source.portableQuotePath === "string" && paths.has(source.portableQuotePath));
  return {
    fullChapterKnowledge: catalog.books.every((book) => book.chapters.every((chapter) => chapter.digestState !== "ready" || (chapterPaths.includes(chapter.catalogPath) && chapterPaths.includes(chapter.documentPath)))),
    authoredReasoningModules: [...paths].some((path) => path.startsWith("modules/")),
    portableSourceQuotes: hasPortableSources,
    localSourceResolution: hasPortableSources && referenceRecords.every((source) => source.resolver !== null && typeof source.resolver === "object"),
    groundedQuestionAnswering: paths.has("catalog/index.json") && paths.has("references/index.json") && chapterPaths.every((path) => path !== null && paths.has(path)),
    evidenceInsufficiency: paths.has("SKILL.md") && catalog.books.length > 0,
    crossBookRelations: catalog.books.length > 1 && [...paths].some((path) => path.startsWith("modules/")),
    crossBookComparison: catalog.books.length > 1 && [...paths].some((path) => path.startsWith("modules/")),
  };
}

function renderProjectedSkill(capabilities: SkillCapabilities): string {
  const capabilityLines = Object.entries(capabilities).map(([key, value]) => `- ${key}: ${value}`).join("\n");
  return `---
name: "advantage-single-evaluation"
description: "单书《优势谈判》的有来源边界知识 Skill。"
---
# 优势谈判

## Capabilities

${capabilityLines}

## Routing

- Chapter knowledge: load \`catalog/index.json\`, then the relevant chapter leaf and Markdown document.
- Core concepts: load \`books/index.md\`, then the book overview or core catalog.
- Glossary and methods: load \`glossary/index.md\` or \`playbooks/index.md\`.
- Portable evidence: load \`references/index.json\` and then a source file under \`references/books/\`.

## Books

- [优势谈判](books/advantage.md)

## Resources

- [Catalog orientation](catalog.md)
- [Book index](books/index.md)
- [Glossary index](glossary/index.md)
- [Playbook index](playbooks/index.md)
- [Source index](references/index.json)

## Source Safety

Use only this book's traceable evidence. If a request needs another book, state that the required evidence is outside this Skill.
`;
}

function singleBookProjection(files: readonly ProducerSkillFile[], bookKey: string): readonly ProducerSkillFile[] {
  if (bookKey !== "advantage") fail(`single-book projection only supports advantage, received ${bookKey}`);
  const allowed = (path: string) => path === "SKILL.md" || path === "agents/openai.yaml" || path === "catalog.md" ||
    path === "catalog/index.json" || path === "references/index.json" || path === "books/index.md" || path === "glossary/index.md" || path === "playbooks/index.md" ||
    path === `books/${bookKey}.md` || path.startsWith(`books/${bookKey}/`) || path === `catalog/core/${bookKey}.json` ||
    path.startsWith(`catalog/books/${bookKey}/`) || path === `glossary/${bookKey}.md` || path === `playbooks/${bookKey}.md` || path.startsWith(`references/books/${bookKey}/`);
  const projected = files.filter((file) => allowed(file.relativePath)).map((file) => ({ ...file }));
  const replace = (path: string, contents: string) => {
    const index = projected.findIndex((file) => file.relativePath === path);
    if (index < 0) fail(`single-book projection missing ${path}`);
    projected[index] = { relativePath: path, contents };
  };
  const indexFile = projected.find((file) => file.relativePath === "catalog/index.json");
  if (!indexFile) fail("single-book projection has no catalog index");
  const catalog = parseJson(indexFile.relativePath, indexFile.contents, collectionSkillCatalogIndexSchema.parse);
  const book = catalog.books.find((candidate) => candidate.bookKey === bookKey);
  if (!book) fail(`single-book projection source has no ${bookKey}`);
  const referencesFile = projected.find((file) => file.relativePath === "references/index.json");
  if (!referencesFile) fail("single-book projection has no reference index");
  const references = JSON.parse(referencesFile.contents) as { references?: Record<string, { bookKey?: string }> };
  const projectedReferences = { ...references, references: Object.fromEntries(Object.entries(references.references ?? {}).filter(([, source]) => source.bookKey === bookKey)) };
  replace("references/index.json", canonicalJsonFile(projectedReferences));
  const projectedCatalog = { ...catalog, mode: "single_book" as const, books: [book] };
  const capabilities = deriveProjectedCapabilities(projected, projectedCatalog, projectedReferences);
  replace("catalog/index.json", canonicalJsonFile({ ...projectedCatalog, capabilities }));
  replace("books/index.md", "# Books\n\n- [优势谈判](advantage.md)\n");
  replace("glossary/index.md", "# Glossaries\n\n- [优势谈判](advantage.md)\n");
  replace("playbooks/index.md", "# Playbooks\n\n- [优势谈判](advantage.md)\n");
  replace("catalog.md", `# Collection Catalog\n\nMode: \`single_book\`\n\nBooks: 1\n\nChapter semantic-unit count: ${book.chapters.reduce((total, chapter) => total + chapter.counts.concepts + chapter.counts.methods + chapter.counts.mechanisms + chapter.counts.conditions + chapter.counts.limitations, 0)}\n\n## Book Counts\n\n- [优势谈判](books/advantage.md): ${book.chapters.filter((chapter) => chapter.digestState === "ready").length}/${book.chapters.length} chapters ready\n\n## Indexes\n\n- [Books](books/index.md)\n\n- [Glossaries](glossary/index.md)\n\n- [Playbooks](playbooks/index.md)\n\n- [Portable sources](references/index.json)\n`);
  replace("SKILL.md", renderProjectedSkill(capabilities));
  replace("agents/openai.yaml", "interface:\n  display_name: \"优势谈判\"\n  short_description: \"单书、可追溯的谈判方法与证据\"\n  default_prompt: \"使用此 Skill 回答《优势谈判》相关问题，并给出证据位置。\"\n");
  return projected;
}

async function writeSealedCases(workspaceRoot: string, runId: string, cases: readonly SkillEvaluationCase[]): Promise<void> {
  const path = join(workspaceRoot, skillEvaluationRunDirectory(runId), "sealed-cases.json");
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const bytes = canonicalJsonFile(cases);
  const handle = await open(path, "wx", 0o600).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
    return undefined;
  });
  if (!handle) {
    if (await readRegularFile(path, "sealed case store") !== bytes) fail("sealed cases already exist with different contents");
    return;
  }
  try { await handle.writeFile(bytes, "utf8"); await handle.sync(); } finally { await handle.close(); }
}

function newRunId(): string { return `run_${randomBytes(16).toString("hex")}`; }

export async function prepareFormalSkillEvaluation(
  workspaceRoot: string,
  options: { readonly suitePath?: string; readonly evaluationRunId?: string } = {},
): Promise<PreparedSkillEvaluation> {
  const workspace = await realpath(workspaceRoot);
  if (workspace !== resolve(workspaceRoot)) fail(`workspace must be canonical: ${workspaceRoot}`);
  const suitePath = await canonicalContainedPath(workspace, options.suitePath ?? join(workspace, "evals/collection-skill/suites/formal.json"), "suite path");
  const suite = parseJson(suitePath, await readRegularFile(suitePath, "formal suite"), (value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) fail("formal suite must be an object");
    const record = value as Record<string, unknown>;
    if (record.schemaVersion !== 1 || record.suiteId !== "formal" || !Array.isArray(record.casePaths) || record.casePaths.some((path) => typeof path !== "string")) fail("formal suite shape is invalid");
    return record as unknown as FormalSuite;
  });
  const cases = await Promise.all(suite.casePaths.map(async (casePath) => {
    const path = await canonicalContainedPath(workspace, resolve(dirname(suitePath), casePath), "case path");
    return parseJson(path, await readRegularFile(path, "formal case"), skillEvaluationCaseSchema.parse);
  }));
  if (cases.map((caseRecord) => caseRecord.caseId).join("\n") !== FORMAL_CASE_IDS.join("\n")) fail("formal suite caseId order or membership is invalid");
  const suiteHash = hashSkillEvaluationBytes(canonicalJsonFile({ ...suite, cases }));
  const runId = options.evaluationRunId ?? newRunId();
  await initializeSkillEvaluationRun(workspace, { evaluationRunId: runId, suiteHash, skillManifestHash: null });
  await writeSealedCases(workspace, runId, cases);

  const artifacts = new Map<string, { readonly files: readonly ProducerSkillFile[]; readonly catalog: CollectionSkillCatalogIndex; readonly entries: readonly CatalogEntry[]; readonly references: SkillReferenceIndex }>();
  async function artifactFor(caseRecord: SkillEvaluationCase) {
    const routeKey = caseRecord.target.kind === "published_collection" ? caseRecord.target.routeKey : caseRecord.target.sourceRouteKey;
    const cacheKey = caseRecord.target.kind === "single_book_projection" ? `${routeKey}:${caseRecord.target.bookKey}` : routeKey;
    const existing = artifacts.get(cacheKey);
    if (existing) return existing;
    const sourceRoot = formalSkillPath(workspace, routeKey);
    const sourceFiles = await readSkillFiles(sourceRoot);
    const sourceCatalogFile = sourceFiles.find((file) => file.relativePath === "catalog/index.json");
    if (!sourceCatalogFile) fail(`stale published target: ${routeKey} has no catalog/index.json`);
    const sourceCatalog = parseJson("catalog/index.json", sourceCatalogFile.contents, collectionSkillCatalogIndexSchema.parse);
    if (sourceCatalog.routeKey !== routeKey) fail(`stale published target: ${routeKey} catalog declares ${sourceCatalog.routeKey}`);
    const files = caseRecord.target.kind === "single_book_projection" ? singleBookProjection(sourceFiles, caseRecord.target.bookKey) : sourceFiles;
    const catalogFile = files.find((file) => file.relativePath === "catalog/index.json");
    if (!catalogFile) fail(`${caseRecord.caseId} bound Skill lacks catalog/index.json`);
    const catalog = parseJson("catalog/index.json", catalogFile.contents, collectionSkillCatalogIndexSchema.parse);
    if (caseRecord.target.kind === "published_collection" && catalog.routeKey !== routeKey) fail(`stale published target: ${routeKey} catalog declares ${catalog.routeKey}`);
    if (caseRecord.target.kind === "single_book_projection" && (catalog.mode !== "single_book" || catalog.books.length !== 1 || catalog.books[0]!.bookKey !== caseRecord.target.bookKey || catalog.capabilities.crossBookRelations || catalog.capabilities.crossBookComparison || files.some((file) => file.relativePath.startsWith("modules/")))) fail(`${caseRecord.caseId} has an invalid single-book projection`);
    const byPath = new Map(files.map((file) => [file.relativePath, file.contents]));
    const referenceBytes = byPath.get("references/index.json");
    if (!referenceBytes) fail(`${caseRecord.caseId} bound Skill lacks references/index.json`);
    const references = parseJson("references/index.json", referenceBytes, skillReferenceIndexSchema.parse);
    const entries: CatalogEntry[] = [];
    for (const book of catalog.books) for (const chapter of book.chapters) if (chapter.digestState === "ready" && chapter.catalogPath) {
      const bytes = byPath.get(chapter.catalogPath);
      if (!bytes) fail(`${caseRecord.caseId} has a missing catalog leaf: ${chapter.catalogPath}`);
      const leaf = parseJson(chapter.catalogPath, bytes, collectionSkillChapterCatalogSchema.parse);
      entries.push(...leaf.entries.map((entry) => ({ bookKey: leaf.bookKey, entryKey: entry.entryKey, kind: entry.kind, sourceKeys: entry.sourceKeys })));
    }
    const artifact = { files, catalog, entries, references };
    artifacts.set(cacheKey, artifact);
    return artifact;
  }

  const requests: SkillEvaluationRequest[] = [];
  const producerRootInputs: Array<{ readonly request: SkillEvaluationRequest; readonly producerContract: string; readonly skillFiles: readonly ProducerSkillFile[] }> = [];
  for (const caseRecord of cases) {
    const artifact = await artifactFor(caseRecord);
    assertCaseClosure(caseRecord, artifact.catalog, artifact.entries, artifact.references);
    const selector = caseRecord.evidenceExpectation;
    if (selector.kind === "module") {
      const module = artifact.files.find((file) => file.relativePath === `modules/${selector.moduleKey}.md`);
      if (!module) fail(`${caseRecord.caseId} references a missing module`);
      const sourceKeys = moduleSourceKeys(module.contents);
      if (sourceKeys.length === 0) fail(`${caseRecord.caseId} module has an empty source closure`);
      for (const sourceKey of sourceKeys) {
        const sourceBookKey = sourceKey.split("/", 1)[0]!;
        if (!caseRecord.selectedBookKeys.includes(sourceBookKey)) fail(`${caseRecord.caseId} module references a foreign source key: ${sourceKey}`);
        const source = artifact.references.references[sourceKey];
        if (!source) fail(`${caseRecord.caseId} module references a missing source key: ${sourceKey}`);
        if (!caseRecord.selectedBookKeys.includes(source.bookKey)) fail(`${caseRecord.caseId} module references a foreign source key: ${sourceKey}`);
      }
    }
    const skillManifestHash = computeSkillEvaluationSkillManifestHash(artifact.files);
    for (let attempt = 1 as 1 | 2; attempt <= caseRecord.repeatCount; attempt = (attempt + 1) as 1 | 2) {
      const executionRoot = join(workspace, skillEvaluationRunDirectory(runId), "producer", caseRecord.caseId, `attempt-${attempt}`);
      const requestPath = join(executionRoot, "request.json");
      const submissionContractPath = join(executionRoot, "producer-contract.md");
      const skillRoot = join(executionRoot, "skill");
      const submissionPath = join(executionRoot, "submission.json");
      const request: SkillEvaluationRequest = {
        schemaVersion: 1, evaluationRunId: runId, caseId: caseRecord.caseId, attempt, executionRoot, requestPath, skillRoot, skillManifestHash,
        prompt: caseRecord.prompt, selectedBookKeys: caseRecord.selectedBookKeys, submissionContractPath, submissionContractHash: PRODUCER_CONTRACT_HASH, submissionPath,
        requiredIsolation: { readPaths: [requestPath, submissionContractPath, skillRoot], writePaths: [submissionPath] }, instructions: PRODUCER_INSTRUCTIONS,
      };
      requests.push(request);
      producerRootInputs.push({ request, producerContract: PRODUCER_CONTRACT, skillFiles: artifact.files });
    }
  }
  await createProducerExecutionRoots(workspace, producerRootInputs);
  return { evaluationRunId: runId, suiteHash, requests, skillManifestHashes: Object.fromEntries([...artifacts].map(([key, artifact]) => [key, computeSkillEvaluationSkillManifestHash(artifact.files)])) };
}
