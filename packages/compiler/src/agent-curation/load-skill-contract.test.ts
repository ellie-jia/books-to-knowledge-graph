import { cpSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computeSkillTreeHash, loadSkillContract } from "./load-skill-contract.js";

const projectRoot = process.cwd();
const sourceSkill = join(projectRoot, ".agents/skills/curate-book-collection");

function copySkill(): string {
  const root = join(mkdtempSync(join(tmpdir(), "bkg-skill-")), "curate-book-collection");
  cpSync(sourceSkill, root, { recursive: true });
  return root;
}

describe("generic Skill contract loader", () => {
  it("loads only the allowlisted project Skill and hashes semantic files", () => {
    const skill = loadSkillContract(sourceSkill);
    expect(skill.name).toBe("curate-book-collection");
    expect(skill.semanticFiles).toEqual([
      "SKILL.md",
      "references/book-knowledge.md",
      "references/contract.json",
      "references/learning-synthesis.md",
      "references/profiles.md",
      "references/quality-rubric.md",
      "references/stages.md",
    ]);
    expect(skill.treeHash).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it("changes for SKILL/reference bytes but not UI metadata", () => {
    const root = copySkill();
    const before = computeSkillTreeHash(root);
    writeFileSync(join(root, "agents/openai.yaml"), "interface:\n  display_name: Different\n");
    expect(computeSkillTreeHash(root)).toBe(before);
    writeFileSync(join(root, "references/profiles.md"), "# changed\n");
    expect(computeSkillTreeHash(root)).not.toBe(before);
  });

  it("rejects name drift, .DS_Store and symlinked references", () => {
    const wrong = copySkill();
    writeFileSync(join(wrong, "SKILL.md"), "---\nname: other-skill\n---\n");
    expect(() => loadSkillContract(wrong)).toThrow(/名称或目录不匹配/);

    const dsStore = copySkill();
    writeFileSync(join(dsStore, "references/.DS_Store"), "x");
    expect(() => loadSkillContract(dsStore)).toThrow(/\.DS_Store/);

    const linked = copySkill();
    const external = join(mkdtempSync(join(tmpdir(), "bkg-skill-ref-")), "external.md");
    writeFileSync(external, "external");
    symlinkSync(external, join(linked, "references/external.md"));
    expect(() => loadSkillContract(linked)).toThrow(/普通文件/);
  });

  it("rejects a missing references directory instead of scanning elsewhere", () => {
    const root = join(mkdtempSync(join(tmpdir(), "bkg-empty-skill-")), "curate-book-collection");
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "SKILL.md"), "---\nname: curate-book-collection\n---\n");
    expect(() => loadSkillContract(root)).toThrow();
  });
});
