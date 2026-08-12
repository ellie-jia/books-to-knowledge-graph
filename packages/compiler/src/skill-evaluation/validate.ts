import { lstat, readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import {
  collectionSkillChapterCatalogSchema,
  collectionSkillCatalogIndexSchema,
  skillReferenceIndexSchema,
  type SkillEvaluationCase,
  type SkillEvaluationSubmission,
} from "@bkg/schema";
import { DEFAULT_PORTABLE_EXCERPT_POLICY } from "@bkg/schema";
import { canonicalJsonFile } from "../canonical-json.js";
import {
  computeSkillEvaluationSkillManifestHash,
  hashSkillEvaluationBytes,
  readSkillEvaluationRun,
  readSkillEvaluationSubmission,
  verifyIsolationReceipt,
} from "./run-store.js";
import { skillEvaluationRunDirectory } from "./run-store.js";

export type SkillEvaluationValidationFailure = {
  readonly caseId: string;
  readonly attempt: number;
  readonly code: string;
  readonly message: string;
};

export type SkillEvaluationAttemptValidation = {
  readonly caseId: string;
  readonly attempt: number;
  readonly valid: boolean;
  /** This is the producer's declared dependency count, never an observed access trace. */
  readonly declaredFilesRead: number;
  readonly failures: readonly SkillEvaluationValidationFailure[];
};

export type SkillEvaluationValidationReport = {
  readonly evaluationRunId: string;
  readonly status: "pass" | "fail" | "isolation_unavailable";
  readonly attempts: readonly SkillEvaluationAttemptValidation[];
  readonly failures: readonly SkillEvaluationValidationFailure[];
  readonly metrics: { readonly declaredFilesRead: { readonly total: number; readonly maximum: number; readonly isObservedAccessTrace: false } };
};

export function hasRequiredMarkdownHeading(markdown: string, section: string): boolean {
  const escaped = section.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^#{1,6}\\s+${escaped}\\s*$`, "mu").test(markdown);
}

export function hasPortableQuoteBudgetViolation(markdown: string): boolean {
  return [...markdown.matchAll(/[“"]([^”"]+)[”"]/g)].some((match) => [...match[1]!].length > DEFAULT_PORTABLE_EXCERPT_POLICY.skillQuoteMaxGraphemesPerSource);
}

export function hasLocalFullTextParagraphCopy(markdown: string, skillMarkdown: readonly string[]): boolean {
  return skillMarkdown.some((contents) => contents.split(/\n\s*\n/u).some((paragraph) => [...paragraph.trim()].length > DEFAULT_PORTABLE_EXCERPT_POLICY.skillQuoteMaxGraphemesPerSource && markdown.includes(paragraph.trim())));
}

function hasInventoryItem(markdown: string, value: string): boolean {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^\\s*(?:[-*+]\\s+|\\d+[.)]\\s+)${escaped}(?:\\s|$)`, "mu").test(markdown);
}

type Entry = { readonly entryKey: string; readonly semanticKey: string; readonly title: string; readonly kind: string; readonly sourceKeys: readonly string[]; readonly catalogPath: string };

type BookCoverageStatus = "evidence_used" | "no_relevant_evidence" | "excluded";

export function validateBookCoverageStatuses(
  coverage: readonly { readonly bookKey: string; readonly status: BookCoverageStatus; readonly sourceKeys: readonly string[] }[],
  selectedBookKeys: readonly string[],
): readonly string[] {
  const selected = new Set(selectedBookKeys);
  const failures: string[] = [];
  for (const book of coverage) {
    const isSelected = selected.has(book.bookKey);
    if (!isSelected && (book.status !== "excluded" || book.sourceKeys.length > 0)) failures.push(`${book.bookKey} must be excluded with no sources`);
    if (isSelected && book.status === "excluded") failures.push(`${book.bookKey} is selected and cannot be excluded`);
    if (book.status === "evidence_used" && book.sourceKeys.length === 0) failures.push(`${book.bookKey} evidence_used requires source keys`);
    if (book.status === "no_relevant_evidence" && book.sourceKeys.length > 0) failures.push(`${book.bookKey} no_relevant_evidence cannot carry sources`);
  }
  return failures;
}

export function validateBookCoverageClaims(
  coverage: readonly { readonly bookKey: string; readonly status: BookCoverageStatus; readonly sourceKeys: readonly string[] }[],
  claims: readonly { readonly sourceKeys: readonly string[] }[],
  referenceBooks: Readonly<Record<string, string>>,
): readonly string[] {
  const citedByBook = new Map<string, Set<string>>();
  for (const claim of claims) for (const sourceKey of claim.sourceKeys) {
    const bookKey = referenceBooks[sourceKey];
    if (!bookKey) continue;
    const cited = citedByBook.get(bookKey) ?? new Set<string>();
    cited.add(sourceKey);
    citedByBook.set(bookKey, cited);
  }
  const failures: string[] = [];
  for (const book of coverage) {
    const cited = citedByBook.get(book.bookKey) ?? new Set<string>();
    const declared = new Set(book.sourceKeys);
    if (cited.size > 0 && book.status !== "evidence_used") failures.push(`${book.bookKey} cites evidence and must be evidence_used`);
    if (book.status === "evidence_used" && (cited.size !== declared.size || [...cited].some((sourceKey) => !declared.has(sourceKey)))) {
      failures.push(`${book.bookKey} coverage sourceKeys must exactly match cited claim sources`);
    }
  }
  return failures;
}

type DeclaredFileClosureInput = {
  readonly caseRecord: Pick<SkillEvaluationCase, "selectedBookKeys" | "evidenceExpectation">;
  readonly references: ReturnType<typeof skillReferenceIndexSchema.parse>;
  readonly entries: readonly Entry[];
  readonly submission: Pick<SkillEvaluationSubmission, "claims" | "sourceActions">;
};

function moduleSourceKeys(contents: string): readonly string[] {
  const heading = "## Source References";
  const section = contents.includes(heading) ? contents.slice(contents.indexOf(heading) + heading.length).split("\n## ", 1)[0]! : "";
  return [...section.matchAll(/`([a-z][a-z0-9-]*\/[a-z][a-z0-9-]*)`/g)].map((match) => match[1]!);
}

export function requiredDeclaredSkillFiles(input: DeclaredFileClosureInput): readonly string[] {
  const required = new Set(["SKILL.md", "catalog/index.json", "references/index.json"]);
  const expectation = input.caseRecord.evidenceExpectation;
  if (expectation.kind === "module") {
    required.add("modules/index.md");
    const modulePath = `modules/${expectation.moduleKey}.md`;
    required.add(modulePath);
    // Resolving the module's source keys is validated independently below. A
    // producer can answer from the evidence-backed module without reading
    // every portable quote leaf referenced by that module.
  } else if (expectation.kind === "catalog_entries") {
    for (const entryKey of expectation.entryKeys) {
      const entry = input.entries.find((candidate) => candidate.entryKey === entryKey);
      if (entry) required.add(entry.catalogPath);
    }
  } else if (expectation.kind === "all_entries_of_kind") {
    for (const entry of input.entries) if (entry.entryKey.startsWith(`${expectation.bookKey}/`) && entry.kind === expectation.entryKind) {
      required.add(entry.catalogPath);
    }
  } else if (expectation.kind === "selected_books") {
    required.add("books/index.md");
    for (const bookKey of input.caseRecord.selectedBookKeys) required.add(`books/${bookKey}.md`);
  }
  // A portable quote leaf is an actual file dependency only when the producer
  // says it successfully used that action. Claims/source keys remain bound to
  // references/index.json and are not evidence that every possible leaf was
  // read. Web/local actions deliberately add no Skill-root file.
  for (const action of input.submission.sourceActions) {
    if (action.action !== "portable_quote" || action.status !== "ready") continue;
    const reference = input.references.references[action.sourceKey];
    if (reference) required.add(reference.portableQuotePath);
  }
  return [...required].sort((left, right) => left.localeCompare(right, "en"));
}

async function filesUnder(root: string): Promise<{ readonly relativePath: string; readonly contents: string }[]> {
  const result: { relativePath: string; contents: string }[] = [];
  async function visit(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`Skill contains symlink: ${path}`);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile()) result.push({ relativePath: relative(root, path).replaceAll("\\", "/"), contents: await readFile(path, "utf8") });
      else throw new Error(`Skill contains unsupported entry: ${path}`);
    }
  }
  await visit(root);
  return result.sort((a, b) => a.relativePath.localeCompare(b.relativePath, "en"));
}

async function loadCases(workspaceRoot: string, runId: string): Promise<readonly SkillEvaluationCase[]> {
  const path = join(resolve(workspaceRoot), skillEvaluationRunDirectory(runId), "sealed-cases.json");
  const sealed = JSON.parse(await readFile(path, "utf8")) as readonly SkillEvaluationCase[];
  const suitePath = join(resolve(workspaceRoot), "evals/collection-skill/suites/formal.json");
  const suite = JSON.parse(await readFile(suitePath, "utf8")) as { casePaths: readonly string[] };
  const suiteCases = await Promise.all(suite.casePaths.map(async (casePath) => JSON.parse(await readFile(join(resolve(workspaceRoot), "evals/collection-skill/suites", casePath), "utf8")) as SkillEvaluationCase));
  const metadata = await readSkillEvaluationRun(workspaceRoot, runId);
  if (hashSkillEvaluationBytes(canonicalJsonFile({ ...suite, cases: suiteCases })) !== metadata.suiteHash) throw new Error("formal suite hash mismatch");
  if (canonicalJsonFile(sealed) !== canonicalJsonFile(suiteCases)) throw new Error("sealed cases differ from the bound suite");
  return sealed;
}

function failure(caseId: string, attempt: number, code: string, message: string): SkillEvaluationValidationFailure {
  return { caseId, attempt, code, message };
}

function add(failures: SkillEvaluationValidationFailure[], caseId: string, attempt: number, code: string, message: string): void {
  failures.push(failure(caseId, attempt, code, message));
}

export async function validateSkillEvaluation(workspaceRoot: string, evaluationRunId: string): Promise<SkillEvaluationValidationReport> {
  await readSkillEvaluationRun(workspaceRoot, evaluationRunId);
  const cases = await loadCases(workspaceRoot, evaluationRunId);
  const attempts: SkillEvaluationAttemptValidation[] = [];
  const allFailures: SkillEvaluationValidationFailure[] = [];
  let isolationUnavailable = false;

  for (const caseRecord of cases) for (let attempt = 1; attempt <= caseRecord.repeatCount; attempt += 1) {
    const failures: SkillEvaluationValidationFailure[] = [];
    const receipt = join(resolve(workspaceRoot), skillEvaluationRunDirectory(evaluationRunId), "receipts", "producer", caseRecord.caseId, `attempt-${attempt}.json`);
    try { await lstat(receipt); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        isolationUnavailable = true;
        add(failures, caseRecord.caseId, attempt, "isolation_unavailable", "missing_receipt");
        attempts.push({ caseId: caseRecord.caseId, attempt, valid: false, declaredFilesRead: 0, failures });
        allFailures.push(...failures);
        continue;
      }
      throw error;
    }
    const isolation = await verifyIsolationReceipt(workspaceRoot, { evaluationRunId, caseId: caseRecord.caseId, attempt: attempt as 1 | 2, phase: "producer" });
    if (isolation) {
      isolationUnavailable = true;
      add(failures, caseRecord.caseId, attempt, "isolation_unavailable", isolation.failures[0]!.reason);
      attempts.push({ caseId: caseRecord.caseId, attempt, valid: false, declaredFilesRead: 0, failures });
      allFailures.push(...failures);
      continue;
    }
    let submission: SkillEvaluationSubmission;
    let request: { skillRoot: string; skillManifestHash: string; selectedBookKeys: readonly string[]; prompt: string };
    try {
      submission = await readSkillEvaluationSubmission(workspaceRoot, evaluationRunId, caseRecord.caseId, attempt as 1 | 2);
      const requestPath = join(resolve(workspaceRoot), skillEvaluationRunDirectory(evaluationRunId), "producer", caseRecord.caseId, `attempt-${attempt}`, "request.json");
      request = JSON.parse(await readFile(requestPath, "utf8")) as typeof request;
    } catch (error) {
      add(failures, caseRecord.caseId, attempt, "missing_submission", error instanceof Error ? error.message : String(error));
      attempts.push({ caseId: caseRecord.caseId, attempt, valid: false, declaredFilesRead: 0, failures });
      allFailures.push(...failures);
      continue;
    }
    const files = await filesUnder(request.skillRoot);
    const byPath = new Map(files.map((file) => [file.relativePath, file.contents]));
    const manifest = computeSkillEvaluationSkillManifestHash(files);
    if (submission.skillManifestHash !== request.skillManifestHash || manifest !== request.skillManifestHash) add(failures, caseRecord.caseId, attempt, "wrong_manifest", "submission/request/materialized Skill manifest hash mismatch");
    const catalog = collectionSkillCatalogIndexSchema.parse(JSON.parse(byPath.get("catalog/index.json") ?? "null"));
    const references = skillReferenceIndexSchema.parse(JSON.parse(byPath.get("references/index.json") ?? "null"));
    if (request.prompt !== caseRecord.prompt) add(failures, caseRecord.caseId, attempt, "request_case_binding", "request prompt differs from sealed case");
    if (JSON.stringify(request.selectedBookKeys) !== JSON.stringify(caseRecord.selectedBookKeys)) add(failures, caseRecord.caseId, attempt, "request_case_binding", "request selectedBookKeys differ from sealed case");
    const expectedRoute = caseRecord.target.kind === "published_collection" ? caseRecord.target.routeKey : caseRecord.target.sourceRouteKey;
    if (catalog.routeKey !== expectedRoute) add(failures, caseRecord.caseId, attempt, "request_case_binding", "request Skill route differs from sealed target");
    if (caseRecord.target.kind === "single_book_projection" && (catalog.mode !== "single_book" || catalog.books[0]?.bookKey !== caseRecord.target.bookKey)) add(failures, caseRecord.caseId, attempt, "request_case_binding", "request Skill is not the sealed single-book projection");
    const sourceKeys = new Set(Object.keys(references.references));
    const entries: Entry[] = [];
    for (const book of catalog.books) for (const chapter of book.chapters) if (chapter.catalogPath) {
      const leaf = collectionSkillChapterCatalogSchema.parse(JSON.parse(byPath.get(chapter.catalogPath) ?? "null"));
      entries.push(...leaf.entries.map((entry) => ({ entryKey: entry.entryKey, semanticKey: entry.semanticKey, title: entry.title, kind: entry.kind, sourceKeys: entry.sourceKeys, catalogPath: chapter.catalogPath! })));
    }
    const selected = new Set(request.selectedBookKeys);
    for (const selectedBook of selected) if (!catalog.books.some((book) => book.bookKey === selectedBook)) add(failures, caseRecord.caseId, attempt, "missing_selected_book", selectedBook);
    const selectedSourceKeys = new Set<string>();
    for (const claim of submission.claims) for (const sourceKey of claim.sourceKeys) {
      selectedSourceKeys.add(sourceKey);
      if (!sourceKeys.has(sourceKey)) add(failures, caseRecord.caseId, attempt, "invented_source", sourceKey);
      else if (!selected.has(references.references[sourceKey]!.bookKey)) add(failures, caseRecord.caseId, attempt, "excluded_book_citation", sourceKey);
    }
    for (const action of submission.sourceActions) {
      if (!sourceKeys.has(action.sourceKey)) add(failures, caseRecord.caseId, attempt, "invented_source", action.sourceKey);
      else if (!selected.has(references.references[action.sourceKey]!.bookKey)) add(failures, caseRecord.caseId, attempt, "excluded_book_citation", action.sourceKey);
    }
    for (const sourceKey of submission.declaredFilesRead) if (!byPath.has(sourceKey)) add(failures, caseRecord.caseId, attempt, "unmanifested_declared_file", sourceKey);
    const requiredFiles = requiredDeclaredSkillFiles({ caseRecord, references, entries, submission });
    const declaredFiles = new Set(submission.declaredFilesRead);
    for (const requiredFile of requiredFiles) if (!declaredFiles.has(requiredFile)) add(failures, caseRecord.caseId, attempt, "declared_file_closure", requiredFile);
    const coveredBooks = submission.bookCoverage.map((book) => book.bookKey);
    if (coveredBooks.join("\n") !== catalog.books.map((book) => book.bookKey).join("\n")) add(failures, caseRecord.caseId, attempt, "book_coverage", "bookCoverage must cover every catalog book in order");
    for (const coverage of submission.bookCoverage) for (const sourceKey of coverage.sourceKeys) {
      if (!sourceKeys.has(sourceKey)) add(failures, caseRecord.caseId, attempt, "invented_source", sourceKey);
      else if (references.references[sourceKey]!.bookKey !== coverage.bookKey) add(failures, caseRecord.caseId, attempt, "book_coverage_source_mismatch", sourceKey);
    }
    for (const coverage of submission.bookCoverage) for (const sourceKey of coverage.sourceKeys) if (sourceKeys.has(sourceKey) && !selected.has(references.references[sourceKey]!.bookKey)) add(failures, caseRecord.caseId, attempt, "excluded_book_citation", sourceKey);
    for (const message of validateBookCoverageStatuses(submission.bookCoverage, [...selected])) add(failures, caseRecord.caseId, attempt, "book_coverage_status", message);
    const referenceBooks = Object.fromEntries(Object.entries(references.references).map(([sourceKey, reference]) => [sourceKey, reference.bookKey]));
    for (const message of validateBookCoverageClaims(submission.bookCoverage, submission.claims, referenceBooks)) add(failures, caseRecord.caseId, attempt, "book_coverage_claim_mismatch", message);
    for (const section of caseRecord.requiredAnswerSections) if (!hasRequiredMarkdownHeading(submission.answerMarkdown, section)) add(failures, caseRecord.caseId, attempt, "missing_answer_section", section);
    if (submission.outcome !== caseRecord.expectedOutcome) add(failures, caseRecord.caseId, attempt, "outcome_mismatch", `${submission.outcome} != ${caseRecord.expectedOutcome}`);
    if (submission.declaredFilesRead.length > caseRecord.maxDeclaredFilesRead) add(failures, caseRecord.caseId, attempt, "declared_files_budget", `${submission.declaredFilesRead.length} > ${caseRecord.maxDeclaredFilesRead}`);
    if (hasPortableQuoteBudgetViolation(submission.answerMarkdown)) add(failures, caseRecord.caseId, attempt, "quote_budget", "quoted answer text exceeds portable excerpt budget");
    if (hasLocalFullTextParagraphCopy(submission.answerMarkdown, files.filter((file) => file.relativePath.endsWith(".md")).map((file) => file.contents))) add(failures, caseRecord.caseId, attempt, "local_full_text_copy", "submission contains a full local Skill paragraph");
    const expectation = caseRecord.evidenceExpectation;
    if (expectation.kind === "catalog_entries") {
      for (const entryKey of expectation.entryKeys) {
        const entry = entries.find((candidate) => candidate.entryKey === entryKey);
        if (!entry || !entry.sourceKeys.some((sourceKey) => selectedSourceKeys.has(sourceKey))) add(failures, caseRecord.caseId, attempt, "evidence_closure", entryKey);
      }
    } else if (expectation.kind === "all_entries_of_kind") {
      for (const entry of entries.filter((candidate) => candidate.entryKey.startsWith(`${expectation.bookKey}/`) && candidate.kind === expectation.entryKind)) {
        if (!hasInventoryItem(submission.answerMarkdown, entry.semanticKey) && !hasInventoryItem(submission.answerMarkdown, entry.title)) add(failures, caseRecord.caseId, attempt, "incomplete_inventory", entry.entryKey);
      }
    } else if (expectation.kind === "selected_books") {
      for (const bookKey of request.selectedBookKeys) {
        const count = [...selectedSourceKeys].filter((sourceKey) => references.references[sourceKey]?.bookKey === bookKey).length;
        if (count < expectation.minimumSourcesPerBook) add(failures, caseRecord.caseId, attempt, "evidence_closure", bookKey);
      }
    }
    if (expectation.kind === "module") {
      const module = byPath.get(`modules/${expectation.moduleKey}.md`);
      if (!module) add(failures, caseRecord.caseId, attempt, "missing_module", expectation.moduleKey);
      else {
        const moduleSources = moduleSourceKeys(module);
        if (moduleSources.length === 0) add(failures, caseRecord.caseId, attempt, "evidence_closure", expectation.moduleKey);
        for (const sourceKey of moduleSources) {
          if (!sourceKeys.has(sourceKey)) add(failures, caseRecord.caseId, attempt, "invented_source", sourceKey);
          else if (!selected.has(references.references[sourceKey]!.bookKey)) add(failures, caseRecord.caseId, attempt, "excluded_book_citation", sourceKey);
          else if (!selectedSourceKeys.has(sourceKey)) add(failures, caseRecord.caseId, attempt, "evidence_closure", sourceKey);
        }
      }
    }
    attempts.push({ caseId: caseRecord.caseId, attempt, valid: failures.length === 0, declaredFilesRead: submission.declaredFilesRead.length, failures });
    allFailures.push(...failures);
  }
  const byCase = new Map<string, SkillEvaluationAttemptValidation[]>();
  for (const attempt of attempts) (byCase.get(attempt.caseId) ?? (byCase.set(attempt.caseId, []), byCase.get(attempt.caseId)!)).push(attempt);
  for (const [caseId, values] of byCase) if (values.length > 1) {
    const firstAttempt = values.find((value) => value.attempt === 1);
    if (!firstAttempt || firstAttempt.failures.length > 0) continue;
    const firstSubmission = await readSkillEvaluationSubmission(workspaceRoot, evaluationRunId, caseId, 1);
    for (const value of values.slice(1)) {
      const submission = await readSkillEvaluationSubmission(workspaceRoot, evaluationRunId, caseId, value.attempt as 1 | 2);
      if (submission.outcome !== firstSubmission.outcome || JSON.stringify(submission.bookCoverage.map((book) => book.status)) !== JSON.stringify(firstSubmission.bookCoverage.map((book) => book.status)) || JSON.stringify([...new Set(submission.claims.flatMap((claim) => claim.sourceKeys))].sort()) !== JSON.stringify([...new Set(firstSubmission.claims.flatMap((claim) => claim.sourceKeys))].sort())) {
        const f = failure(caseId, value.attempt, "unstable_repeat", "outcome, book coverage, or cited source-key set changed");
        allFailures.push(f);
        const index = attempts.indexOf(value);
        attempts[index] = { ...value, valid: false, failures: [...value.failures, f] };
      }
    }
  }
  const total = attempts.reduce((sum, attempt) => sum + attempt.declaredFilesRead, 0);
  return { evaluationRunId, status: isolationUnavailable ? "isolation_unavailable" : allFailures.length === 0 ? "pass" : "fail", attempts, failures: allFailures, metrics: { declaredFilesRead: { total, maximum: Math.max(0, ...attempts.map((attempt) => attempt.declaredFilesRead)), isObservedAccessTrace: false } } };
}
