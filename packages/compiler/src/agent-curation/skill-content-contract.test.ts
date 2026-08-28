import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CURATION_PROFILE_CONTRACTS } from "@bkg/schema";
import { loadSkillContract } from "./load-skill-contract.js";

const skillRoot = `${process.cwd()}/.agents/skills/curate-book-collection`;

describe("curate-book-collection content contract", () => {
  const skillText = readFileSync(`${skillRoot}/SKILL.md`, "utf8");
  const normalizedSkillText = skillText.replace(/\s+/g, " ");
  const profilesText = readFileSync(`${skillRoot}/references/profiles.md`, "utf8");
  const stagesText = readFileSync(`${skillRoot}/references/stages.md`, "utf8");
  const qualityText = readFileSync(`${skillRoot}/references/quality-rubric.md`, "utf8");

  it("stays concise and describes the structured workflow boundary", () => {
    expect(skillText.split(/\r?\n/).length).toBeLessThan(500);
    for (const required of [
      "status",
      "nextAction",
      "runId",
      "requestPath",
      "targetRouteKey",
      "chapter-digests",
      "book-maps",
      "quality-review",
      "open_collection",
      "completed",
      "stale",
      "cancelled",
    ]) expect(normalizedSkillText).toContain(required);
  });

  it("documents separate first-display and revised-display confirmation turns", () => {
    for (const required of [
      "awaiting_generation_review",
      "present-confirmation",
      "candidateBooks",
      "skillDestinationChoices",
      "end the current turn",
      "A folder request is never approval",
      "revise-confirmation",
      "new revision",
    ]) expect(skillText).toContain(required);
    expect(skillText.indexOf("present-confirmation")).toBeLessThan(skillText.indexOf("revise-confirmation"));
    expect(skillText.lastIndexOf("end the current turn")).toBeGreaterThan(skillText.indexOf("revise-confirmation"));
  });

  it("turns a bare folder request into explicit target and naming turns before build", () => {
    for (const required of [
      "make the books in this folder a Collection",
      "inspect existing Collection ownership",
      "whether to update or create",
      "user-facing Collection name",
      "kebab-case Skill name",
      "Do not call `build`",
      "explicitly accepts or changes the proposal",
      "Use `standard`",
      "do not ask about Parser versions, identity reuse",
    ]) expect(normalizedSkillText).toContain(required);
    expect(skillText.indexOf("Do not call `build`")).toBeLessThan(skillText.indexOf("invoke the documented high-level"));
  });

  it("does not smuggle domain assumptions or implementation capabilities into the generic Skill", () => {
    for (const forbidden of ["优势谈判", "哈佛商学院谈判课", "negotiation", "Harvard", "bargaining", "confidence score", "probability"]) {
      expect(skillText.toLowerCase()).not.toContain(forbidden.toLowerCase());
    }
    for (const forbidden of ["Parser outputs", "identity.lock.json", "curation.lock.json", "publication outputs"]) {
      expect(normalizedSkillText).toContain(forbidden);
    }
  });

  it("keeps the documented profile caps identical to the machine source", () => {
    const profileRows: Record<string, string> = {
      quick: "| quick | 20 | 8 | 3 | 1 | required |",
      standard: "| standard | 50 | 24 | 8 | 3 | required |",
      deep: "| deep | 100 | 60 | 16 | 6 | required |",
    };
    for (const [profile, contract] of Object.entries(CURATION_PROFILE_CONTRACTS)) {
      expect(profilesText).toContain(profileRows[profile]);
      expect(contract.chapterDigestCoverageRatio).toBe(1);
      expect(contract.requireConnectionDisposition).toBe(true);
    }
  });

  it("documents the same canonical stage order and lets the loader validate the contract", () => {
    const order = ["chapter-digests", "book-maps", "connections", "presentations", "guides", "quality-review"];
    let previous = -1;
    for (const stage of order) {
      const position = stagesText.indexOf(stage);
      expect(position).toBeGreaterThan(previous);
      previous = position;
    }
    expect(loadSkillContract(skillRoot).name).toBe("curate-book-collection");
    expect(loadSkillContract(skillRoot).skillVersion).toBe("1.2.1");
    expect(loadSkillContract(skillRoot).promptVersions.bookMap).toBe("1.2.0");
    expect(loadSkillContract(skillRoot).profileContractVersion).toBe("2.0.0");
    expect(loadSkillContract(skillRoot).promptVersions.connections).toBe("2.0.0");
    expect(loadSkillContract(skillRoot).promptVersions.qualityReview).toBe("3.0.0");
  });

  it("requires semantic coverage instead of a node quota", () => {
    for (const term of ["concept", "method", "mechanism", "supportingCandidateRefs", "semantic coverage", "never by filling a node quota"]) {
      expect(qualityText).toContain(term);
    }
  });
});
