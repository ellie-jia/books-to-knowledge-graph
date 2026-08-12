import { cp, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, afterEach } from "vitest";
import {
  collectionSkillCatalogIndexSchema,
  collectionSkillChapterCatalogSchema,
  skillEvaluationCaseSchema,
  skillReferenceIndexSchema,
  type SkillEvaluationSubmission,
} from "@bkg/schema";
import { prepareFormalSkillEvaluation } from "./prepare.js";
import { hashSkillEvaluationBytes, writeIsolationReceipt, writeSkillEvaluationSubmission } from "./run-store.js";
import { hasLocalFullTextParagraphCopy, hasPortableQuoteBudgetViolation, hasRequiredMarkdownHeading, requiredDeclaredSkillFiles, validateBookCoverageClaims, validateBookCoverageStatuses, validateSkillEvaluation } from "./validate.js";

const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const RUN = `run_${"a".repeat(32)}`;
let root = "";

async function workspace(): Promise<string> {
  root = await realpath(await mkdtemp(join(tmpdir(), "bkg-evaluation-validate-")));
  await cp(join(REPO_ROOT, "evals"), join(root, "evals"), { recursive: true });
  await cp(join(REPO_ROOT, ".agents/skills/negotiation-strategy"), join(root, ".agents/skills/negotiation-strategy"), { recursive: true });
  await cp(join(REPO_ROOT, ".agents/skills/regenerative-growing"), join(root, ".agents/skills/regenerative-growing"), { recursive: true });
  return root;
}

afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = ""; });

describe("mechanical skill evaluation validation", () => {
  it("checks headings, portable quote budget, and local paragraph copying mechanically", () => {
    expect(hasRequiredMarkdownHeading("## Evidence\ntext", "Evidence")).toBe(true);
    expect(hasRequiredMarkdownHeading("Evidence is mentioned", "Evidence")).toBe(false);
    expect(hasPortableQuoteBudgetViolation(`“${"x".repeat(151)}”`)).toBe(true);
    expect(hasLocalFullTextParagraphCopy("answer\n\n" + "x".repeat(151), ["title\n\n" + "x".repeat(151)])).toBe(true);
  });

  it("rejects selected and excluded book-coverage status swaps", () => {
    expect(validateBookCoverageStatuses([
      { bookKey: "advantage", status: "excluded", sourceKeys: [] },
      { bookKey: "harvard", status: "evidence_used", sourceKeys: [] },
    ], ["advantage"])).toEqual([
      "advantage is selected and cannot be excluded",
      "harvard must be excluded with no sources",
      "harvard evidence_used requires source keys",
    ]);
  });

  it("binds book coverage status and sources to the cited claim set", () => {
    const claims = [{ sourceKeys: ["advantage/source-a"] }];
    const references = { "advantage/source-a": "advantage" };
    expect(validateBookCoverageClaims(
      [{ bookKey: "advantage", status: "no_relevant_evidence", sourceKeys: [] }],
      claims,
      references,
    )).toContain("advantage cites evidence and must be evidence_used");
    expect(validateBookCoverageClaims(
      [{ bookKey: "advantage", status: "evidence_used", sourceKeys: ["advantage/source-b"] }],
      claims,
      references,
    )).toContain("advantage coverage sourceKeys must exactly match cited claim sources");
    expect(validateBookCoverageClaims(
      [{ bookKey: "advantage", status: "evidence_used", sourceKeys: ["advantage/source-a"] }],
      claims,
      references,
    )).toEqual([]);
  });

  it("derives selector dependencies without pretending every referenced source leaf was read", () => {
    const references = { references: { "advantage/ch03-source": { sourceKey: "advantage/ch03-source", bookKey: "advantage", portableQuotePath: "references/books/advantage/ch03-source.md" } } } as never;
    const entries = [{ entryKey: "advantage/ch03/method/method-1", semanticKey: "method-1", title: "Method 1", kind: "method", sourceKeys: ["advantage/ch03-source"], catalogPath: "catalog/books/advantage/ch03.json" }];
    const required = requiredDeclaredSkillFiles({
      caseRecord: { selectedBookKeys: ["advantage"], evidenceExpectation: { kind: "module", moduleKey: "restart" } },
      references,
      entries,
      submission: { claims: [], sourceActions: [] },
    });
    expect(required).toEqual([
      "catalog/index.json",
      "modules/index.md",
      "modules/restart.md",
      "references/index.json",
      "SKILL.md",
    ]);
    expect(requiredDeclaredSkillFiles({
      caseRecord: { selectedBookKeys: ["advantage"], evidenceExpectation: { kind: "none" } },
      references,
      entries,
      submission: { claims: [], sourceActions: [{ sourceKey: "advantage/ch03-source", action: "portable_quote", status: "ready" }] },
    })).toContain("references/books/advantage/ch03-source.md");
  });

  it("keeps every formal selector's minimum dependency closure within its declared budget", async () => {
    const suite = JSON.parse(await readFile(join(REPO_ROOT, "evals/collection-skill/suites/formal.json"), "utf8")) as { casePaths: string[] };
    for (const casePath of suite.casePaths) {
      const caseRecord = skillEvaluationCaseSchema.parse(JSON.parse(await readFile(join(REPO_ROOT, "evals/collection-skill/suites", casePath), "utf8")));
      if (caseRecord.target.kind !== "published_collection") continue;
      const skillName = caseRecord.target.routeKey.replace(/--[a-z0-9]+$/u, "");
      const skillRoot = join(REPO_ROOT, ".agents/skills", skillName);
      const catalog = collectionSkillCatalogIndexSchema.parse(JSON.parse(await readFile(join(skillRoot, "catalog/index.json"), "utf8")));
      const references = skillReferenceIndexSchema.parse(JSON.parse(await readFile(join(skillRoot, "references/index.json"), "utf8")));
      const entries = [] as Array<{ entryKey: string; semanticKey: string; title: string; kind: string; sourceKeys: string[]; catalogPath: string }>;
      for (const book of catalog.books) for (const chapter of book.chapters) if (chapter.catalogPath) {
        const leaf = collectionSkillChapterCatalogSchema.parse(JSON.parse(await readFile(join(skillRoot, chapter.catalogPath), "utf8")));
        entries.push(...leaf.entries.map((entry) => ({ ...entry, catalogPath: chapter.catalogPath! })));
      }
      const required = requiredDeclaredSkillFiles({ caseRecord, references, entries, submission: { claims: [], sourceActions: [] } });
      expect(required.length, `${caseRecord.caseId}: ${required.join(", ")}`).toBeLessThanOrEqual(caseRecord.maxDeclaredFilesRead);
    }
  });

  it("rejects the security- and evidence-critical producer regressions", async () => {
    const project = await workspace();
    const prepared = await prepareFormalSkillEvaluation(project, { evaluationRunId: RUN });
    const sealed = JSON.parse(await readFile(join(project, `.work/skill-evaluations/${RUN}/sealed-cases.json`), "utf8")) as Array<{ caseId: string; expectedOutcome: "answered" | "insufficient_evidence"; requiredAnswerSections: string[]; selectedBookKeys: string[] }>;
    const caseById = new Map(sealed.map((caseRecord) => [caseRecord.caseId, caseRecord]));
    const failurePlan: Record<string, string> = {
      "negotiation-definition-three-powers": "excluded",
      "negotiation-source-location": "invented",
      "negotiation-open-first-offer": "unmanifested",
      "negotiation-authored-stall": "closure",
      "negotiation-methods-advantage": "inventory",
      "negotiation-compare-audience": "missing-section",
      "growing-open-water": "quote",
    };
    for (const request of prepared.requests) {
      const caseRecord = caseById.get(request.caseId)!;
      const catalog = JSON.parse(await readFile(join(request.skillRoot, "catalog/index.json"), "utf8")) as { books: Array<{ bookKey: string }> };
      const references = JSON.parse(await readFile(join(request.skillRoot, "references/index.json"), "utf8")) as { references: Record<string, { bookKey: string }> };
      const referenceKeys = Object.keys(references.references);
      const foreignReference = referenceKeys.find((sourceKey) => !request.selectedBookKeys.includes(references.references[sourceKey]!.bookKey));
      const failureKind = failurePlan[request.caseId];
      const answerSections = failureKind === "missing-section" ? caseRecord.requiredAnswerSections.slice(1) : caseRecord.requiredAnswerSections;
      let answerMarkdown = answerSections.map((section) => `## ${section}`).join("\n\n");
      if (request.caseId === "growing-open-water") answerMarkdown += `\n\n“${"x".repeat(151)}”`;
      const claims: SkillEvaluationSubmission["claims"] = [];
      if (failureKind === "excluded" && foreignReference) claims.push({ text: "foreign source", claimKind: "source_view", knowledgeLevel: "chapter", sourceKeys: [foreignReference] });
      if (failureKind === "invented") claims.push({ text: "invented source", claimKind: "source_view", knowledgeLevel: "chapter", sourceKeys: ["advantage/not-real"] });
      const declaredFilesRead = failureKind === "unmanifested" ? ["SKILL.md", "missing/not-in-manifest.md"] : ["SKILL.md"];
      let outcome = caseRecord.expectedOutcome;
      if (request.caseId === "negotiation-unsupported-quantum") outcome = "answered";
      if (request.caseId === "advantage-single-reject-cross-book" && request.attempt === 2) outcome = "answered";
      let submission: SkillEvaluationSubmission = {
        schemaVersion: 1,
        evaluationRunId: RUN,
        caseId: request.caseId,
        attempt: request.attempt,
        skillManifestHash: request.skillManifestHash,
        outcome,
        answerMarkdown,
        declaredFilesRead,
        claims,
        bookCoverage: catalog.books.map((book) => ({ bookKey: book.bookKey, status: request.selectedBookKeys.includes(book.bookKey) ? "no_relevant_evidence" : "excluded", sourceKeys: [] })),
        sourceActions: [],
      };
      if (request.caseId === "advantage-single-reject-cross-book" && request.attempt === 1) {
        submission = { ...submission, answerMarkdown: caseRecord.requiredAnswerSections.map((section) => `## ${section}`).join("\n\n"), declaredFilesRead: ["SKILL.md", "catalog/index.json", "references/index.json"] };
      }
      await writeIsolationReceipt(project, {
        schemaVersion: 1,
        evaluationRunId: RUN,
        caseId: request.caseId,
        attempt: request.attempt,
        phase: "producer",
        mode: "filesystem_allowlist",
        requestHash: hashSkillEvaluationBytes(await readFile(request.requestPath, "utf8")),
        readPaths: request.requiredIsolation.readPaths,
        writePaths: request.requiredIsolation.writePaths,
      });
      await writeSkillEvaluationSubmission(project, submission);
    }
    const report = await validateSkillEvaluation(project, RUN);
    const codes = new Set(report.failures.map((failure) => failure.code));
    for (const code of ["excluded_book_citation", "invented_source", "unmanifested_declared_file", "declared_file_closure", "incomplete_inventory", "outcome_mismatch", "missing_answer_section", "quote_budget", "unstable_repeat"]) expect(codes).toContain(code);
  }, 240_000);

  it("stops with isolation_unavailable when the host has not attested a producer attempt", async () => {
    const project = await workspace();
    await prepareFormalSkillEvaluation(project, { evaluationRunId: RUN });
    const report = await validateSkillEvaluation(project, RUN);
    expect(["fail", "isolation_unavailable"]).toContain(report.status);
    expect(report.failures.some((failure) => failure.code === "isolation_unavailable" || failure.code === "missing_submission")).toBe(true);
    expect(report.metrics.declaredFilesRead.isObservedAccessTrace).toBe(false);
    expect(report.metrics.declaredFilesRead.total).toBe(0);
  }, 60_000);
});
