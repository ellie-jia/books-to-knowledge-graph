import type { CollectionSkillManifest } from "@bkg/schema/src/collection-skill-manifest.js";
import { describe, expect, it } from "vitest";
import { buildSkillDeliveryModel } from "./skill-delivery-model.js";

const manifest: CollectionSkillManifest = {
  schemaVersion: 4,
  key: "negotiation-strategy",
  name: "谈判策略",
  collectionId: "019d02d4-8a10-7a68-bc37-12825b7b3caa",
  sourceBookKeys: ["advantage", "harvard"],
  skillBrowsePath: "dist/skills/negotiation-strategy--a13f2c",
  entryFile: "SKILL.md",
  files: [
    { path: "SKILL.md", mediaType: "text/markdown" },
    { path: "agents/openai.yaml", mediaType: "application/yaml" },
    { path: "books/index.md", mediaType: "text/markdown" },
    { path: "catalog/index.json", mediaType: "application/json" },
    { path: "glossary/index.md", mediaType: "text/markdown" },
    { path: "modules/breaking-deadlock.md", mediaType: "text/markdown" },
    { path: "modules/index.md", mediaType: "text/markdown" },
    { path: "playbooks/index.md", mediaType: "text/markdown" },
    { path: "references/index.json", mediaType: "application/json" },
  ],
  moduleKeys: ["breaking-deadlock"],
  modules: [{
    moduleKey: "breaking-deadlock",
    title: "打破僵局",
    category: "question",
    conclusion: "先识别僵局，再恢复谈判动力。",
    webPath: "/collections/negotiation-strategy--a13f2c/explore/knowledge-canvas?preset=breaking-deadlock",
  }],
  mode: "multi_book",
  capabilities: {
    fullChapterKnowledge: true,
    authoredReasoningModules: true,
    portableSourceQuotes: true,
    localSourceResolution: true,
    groundedQuestionAnswering: true,
    evidenceInsufficiency: true,
    crossBookRelations: false,
    crossBookComparison: true,
  },
  catalogPath: "catalog/index.json",
  moduleIndexPath: "modules/index.md",
  bookIndexPath: "books/index.md",
  glossaryIndexPath: "glossary/index.md",
  playbookIndexPath: "playbooks/index.md",
  sourceIndexPath: "references/index.json",
};

describe("buildSkillDeliveryModel", () => {
  it("preserves authored modules, exposes all capability states, and formats only the manifest key", () => {
    const formatInvocation = (skillKey: string) => `请使用 ${skillKey} Skill 回答：<你的问题>`;

    const model = buildSkillDeliveryModel(manifest, formatInvocation);

    expect(model).toMatchObject({
      skillKey: "negotiation-strategy",
      mode: "multi_book",
      sourceBookCount: 2,
      fileCount: manifest.files.length,
      moduleCount: 1,
      modules: manifest.modules,
      invocationValue: "请使用 negotiation-strategy Skill 回答：<你的问题>",
    });
    expect(model.capabilities).toHaveLength(8);
    expect(model.capabilities.find((row) => row.key === "crossBookRelations")?.enabled).toBe(false);
    expect(model.capabilities.map((row) => row.key)).toEqual([
      "fullChapterKnowledge",
      "authoredReasoningModules",
      "portableSourceQuotes",
      "localSourceResolution",
      "groundedQuestionAnswering",
      "evidenceInsufficiency",
      "crossBookRelations",
      "crossBookComparison",
    ]);
  });
});
