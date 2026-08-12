import { cp, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, afterEach } from "vitest";
import { collectionSkillCatalogIndexSchema } from "@bkg/schema";
import { prepareFormalSkillEvaluation, SkillEvaluationPrepareError } from "./prepare.js";

const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const RUN = `run_${"f".repeat(32)}`;
let root = "";

async function workspace(): Promise<string> {
  root = await realpath(await mkdtemp(join(tmpdir(), "bkg-evaluation-prepare-")));
  await cp(join(REPO_ROOT, "evals"), join(root, "evals"), { recursive: true });
  await cp(join(REPO_ROOT, ".agents/skills/negotiation-strategy"), join(root, ".agents/skills/negotiation-strategy"), { recursive: true });
  await cp(join(REPO_ROOT, ".agents/skills/regenerative-growing"), join(root, ".agents/skills/regenerative-growing"), { recursive: true });
  return root;
}

afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = ""; });

describe("formal skill evaluation preparation", () => {
  it("binds the ten exact cases to real formal artifacts without copying sealed expectations into producer roots", async () => {
    const project = await workspace();
    const prepared = await prepareFormalSkillEvaluation(project, { evaluationRunId: RUN });
    expect(prepared.requests).toHaveLength(14);
    expect(prepared.requests.map((request) => request.caseId)).toEqual([
      "advantage-single-first-offer", "advantage-single-reject-cross-book", "advantage-single-reject-cross-book",
      "growing-open-water", "negotiation-authored-stall", "negotiation-authored-stall", "negotiation-compare-audience",
      "negotiation-definition-three-powers", "negotiation-methods-advantage", "negotiation-open-first-offer",
      "negotiation-open-first-offer", "negotiation-source-location", "negotiation-unsupported-quantum", "negotiation-unsupported-quantum",
    ]);
    const actualCases = JSON.parse(await readFile(join(project, "evals/collection-skill/suites/formal.json"), "utf8")) as { casePaths: string[] };
    expect(actualCases.casePaths).toEqual([...actualCases.casePaths].sort());
    const single = prepared.requests.filter((request) => request.caseId.startsWith("advantage-single"));
    expect(new Set(single.map((request) => request.skillManifestHash)).size).toBe(1);
    expect(new Set(prepared.requests.map((request) => request.skillManifestHash)).size).toBeGreaterThan(1);
    for (const request of prepared.requests) {
      expect(JSON.stringify(request)).not.toMatch(/expectedOutcome|evidenceExpectation|requiredAnswerSections|maxDeclaredFilesRead|repeatCount/);
      expect(request.requiredIsolation).toEqual({ readPaths: [request.requestPath, request.submissionContractPath, request.skillRoot], writePaths: [request.submissionPath] });
      expect((await readdir(request.executionRoot)).sort()).toEqual(["producer-contract.md", "request.json", "skill"]);
    }
    expect(await readdir(join(project, `.work/skill-evaluations/${RUN}`))).toContain("sealed-cases.json");
    const singleCatalog = collectionSkillCatalogIndexSchema.parse(JSON.parse(await readFile(join(single[0]!.skillRoot, "catalog/index.json"), "utf8")));
    expect(singleCatalog).toMatchObject({ mode: "single_book", books: [{ bookKey: "advantage" }], capabilities: { crossBookRelations: false, crossBookComparison: false } });
    expect(await readdir(join(single[0]!.skillRoot))).not.toContain("modules");
    const aggregatePaths = ["SKILL.md", "books/index.md", "glossary/index.md", "playbooks/index.md", "catalog.md"];
    const aggregateText = await Promise.all(aggregatePaths.map((path) => readFile(join(single[0]!.skillRoot, path), "utf8")));
    for (const text of aggregateText) expect(text).not.toMatch(/哈佛|harvard|multi_book|Books:\s*2|cross-book/u);
    for (const [capability, value] of Object.entries(singleCatalog.capabilities)) {
      expect(aggregateText[0]).toContain(`- ${capability}: ${value}`);
    }
  }, 120_000);

  it("rejects stale targets, invalid selectors, wrong selected books, and answered empty source closures", async () => {
    const project = await workspace();
    const casesRoot = join(project, "evals/collection-skill/cases");
    const mutate = async (file: string, change: (value: Record<string, unknown>) => void) => {
      const path = join(casesRoot, file);
      const value = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
      change(value);
      await writeFile(path, JSON.stringify(value), "utf8");
    };
    await mutate("advantage-single-first-offer.json", (value) => { value.evidenceExpectation = { kind: "catalog_entries", entryKeys: ["advantage/ch03/method/missing"] }; });
    await expect(prepareFormalSkillEvaluation(project, { evaluationRunId: RUN })).rejects.toBeInstanceOf(SkillEvaluationPrepareError);

    await rm(join(project, ".work"), { recursive: true, force: true });
    await mutate("advantage-single-first-offer.json", (value) => { value.evidenceExpectation = { kind: "catalog_entries", entryKeys: ["advantage/ch03/method/advantage-ch03-method"] }; value.selectedBookKeys = ["harvard", "missing-book"]; });
    await expect(prepareFormalSkillEvaluation(project, { evaluationRunId: RUN })).rejects.toThrow(/outside its bound Skill/);

    await rm(join(project, ".work"), { recursive: true, force: true });
    await mutate("advantage-single-first-offer.json", (value) => { value.selectedBookKeys = ["advantage"]; });
    const leafPath = join(project, ".agents/skills/negotiation-strategy/catalog/books/advantage/ch03.json");
    const leaf = JSON.parse(await readFile(leafPath, "utf8")) as { entries: Array<{ entryKey: string; sourceKeys: string[] }> };
    leaf.entries.find((entry) => entry.entryKey === "advantage/ch03/method/advantage-ch03-method")!.sourceKeys = [];
    await writeFile(leafPath, JSON.stringify(leaf), "utf8");
    await expect(prepareFormalSkillEvaluation(project, { evaluationRunId: RUN })).rejects.toThrow(/empty source closure/);
  });

  it("rejects a published Skill whose catalog no longer binds the requested formal route", async () => {
    const project = await workspace();
    const catalogPath = join(project, ".agents/skills/negotiation-strategy/catalog/index.json");
    const catalog = JSON.parse(await readFile(catalogPath, "utf8")) as Record<string, unknown>;
    catalog.routeKey = "stale-route--000000";
    await writeFile(catalogPath, JSON.stringify(catalog), "utf8");
    await expect(prepareFormalSkillEvaluation(project, { evaluationRunId: RUN })).rejects.toThrow(/stale published target/);
  });

  it("rejects every single-book projection other than advantage", async () => {
    const project = await workspace();
    const casePath = join(project, "evals/collection-skill/cases/advantage-single-first-offer.json");
    const caseRecord = JSON.parse(await readFile(casePath, "utf8")) as { selectedBookKeys: string[]; target: { bookKey: string } };
    caseRecord.selectedBookKeys = ["harvard"];
    caseRecord.target.bookKey = "harvard";
    await writeFile(casePath, JSON.stringify(caseRecord), "utf8");
    await expect(prepareFormalSkillEvaluation(project, { evaluationRunId: RUN })).rejects.toThrow(/only supports advantage/);
  });

  it("rejects missing and foreign catalog source keys, plus a missing module source key", async () => {
    const project = await workspace();
    const leafPath = join(project, ".agents/skills/negotiation-strategy/catalog/books/advantage/ch03.json");
    const leaf = JSON.parse(await readFile(leafPath, "utf8")) as { entries: Array<{ entryKey: string; sourceKeys: string[] }> };
    leaf.entries.find((entry) => entry.entryKey === "advantage/ch03/method/advantage-ch03-method")!.sourceKeys = ["advantage/not-in-reference-index"];
    await writeFile(leafPath, JSON.stringify(leaf), "utf8");
    await expect(prepareFormalSkillEvaluation(project, { evaluationRunId: RUN })).rejects.toThrow(/missing source key/);

    await rm(join(project, ".work"), { recursive: true, force: true });
    leaf.entries.find((entry) => entry.entryKey === "advantage/ch03/method/advantage-ch03-method")!.sourceKeys = ["harvard/chapter-ch01"];
    await writeFile(leafPath, JSON.stringify(leaf), "utf8");
    await expect(prepareFormalSkillEvaluation(project, { evaluationRunId: RUN })).rejects.toThrow(/foreign source key/);

    await rm(join(project, ".work"), { recursive: true, force: true });
    leaf.entries.find((entry) => entry.entryKey === "advantage/ch03/method/advantage-ch03-method")!.sourceKeys = ["advantage/chapter-ch03"];
    await writeFile(leafPath, JSON.stringify(leaf), "utf8");
    const modulePath = join(project, ".agents/skills/negotiation-strategy/modules/restart-stalled-negotiation.md");
    const module = (await readFile(modulePath, "utf8")).replace("advantage/chapter-ch11", "advantage/not-in-reference-index");
    await writeFile(modulePath, module, "utf8");
    await expect(prepareFormalSkillEvaluation(project, { evaluationRunId: RUN })).rejects.toThrow(/module references a missing source key/);
  });

  it("rejects symlinked parent directories for both suite and case paths", async () => {
    const project = await workspace();
    const suiteLink = join(project, "evals/collection-skill/suite-link");
    await symlink(join(project, "evals/collection-skill/suites"), suiteLink);
    await expect(prepareFormalSkillEvaluation(project, { evaluationRunId: RUN, suitePath: join(suiteLink, "formal.json") })).rejects.toThrow(/symlinked path component/);

    await rm(suiteLink);
    const caseLink = join(project, "evals/collection-skill/case-link");
    await symlink(join(project, "evals/collection-skill/cases"), caseLink);
    const suitePath = join(project, "evals/collection-skill/suites/formal.json");
    const suite = JSON.parse(await readFile(suitePath, "utf8")) as { casePaths: string[] };
    suite.casePaths[0] = "../case-link/advantage-single-first-offer.json";
    await writeFile(suitePath, JSON.stringify(suite), "utf8");
    await expect(prepareFormalSkillEvaluation(project, { evaluationRunId: RUN })).rejects.toThrow(/symlinked path component/);
  });
});
