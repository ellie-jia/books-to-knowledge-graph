import { describe, expect, it } from "vitest";
import { collectionSkillManifestSchema } from "./collection-skill-manifest.js";

const manifest = {
  schemaVersion: 4,
  key: "negotiation-strategy",
  name: "谈判策略",
  collectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
  sourceBookKeys: ["advantage", "harvard"],
  skillBrowsePath: "dist/skills/negotiation-strategy--a13f2c",
  entryFile: "SKILL.md",
  files: [
    { path: "SKILL.md", mediaType: "text/markdown" },
    { path: "agents/openai.yaml", mediaType: "application/yaml" },
    { path: "books/advantage.md", mediaType: "text/markdown" },
    { path: "books/harvard.md", mediaType: "text/markdown" },
    { path: "books/index.md", mediaType: "text/markdown" },
    { path: "catalog.md", mediaType: "text/markdown" },
    { path: "catalog/index.json", mediaType: "application/json" },
    { path: "glossary/advantage.md", mediaType: "text/markdown" },
    { path: "glossary/harvard.md", mediaType: "text/markdown" },
    { path: "glossary/index.md", mediaType: "text/markdown" },
    { path: "modules/breaking-deadlock.md", mediaType: "text/markdown" },
    { path: "modules/hidden-information.md", mediaType: "text/markdown" },
    { path: "modules/index.md", mediaType: "text/markdown" },
    { path: "modules/no-decision-authority.md", mediaType: "text/markdown" },
    { path: "playbooks/advantage.md", mediaType: "text/markdown" },
    { path: "playbooks/harvard.md", mediaType: "text/markdown" },
    { path: "playbooks/index.md", mediaType: "text/markdown" },
    { path: "references/index.json", mediaType: "application/json" },
  ],
  moduleKeys: ["breaking-deadlock", "hidden-information", "no-decision-authority"],
  modules: [
    {
      moduleKey: "breaking-deadlock",
      title: "打破僵局",
      category: "question",
      conclusion: "先识别僵局，再恢复谈判动力。",
      webPath: "/collections/negotiation-strategy--a13f2c/explore/knowledge-canvas?preset=breaking-deadlock",
    },
    {
      moduleKey: "hidden-information",
      title: "隐藏信息",
      category: "cross_book",
      conclusion: "将隐藏信息转化为可验证的问题。",
      webPath: "/collections/negotiation-strategy--a13f2c/explore/knowledge-canvas?preset=hidden-information",
    },
    {
      moduleKey: "no-decision-authority",
      title: "没有决策权",
      category: "method",
      conclusion: "先确认决策结构，再选择推进路径。",
      webPath: "/collections/negotiation-strategy--a13f2c/explore/no-decision-authority",
    },
  ],
  mode: "multi_book",
  capabilities: {
    fullChapterKnowledge: true,
    authoredReasoningModules: true,
    portableSourceQuotes: true,
    localSourceResolution: false,
    groundedQuestionAnswering: false,
    evidenceInsufficiency: false,
    crossBookRelations: true,
    crossBookComparison: true,
  },
  catalogPath: "catalog/index.json",
  moduleIndexPath: "modules/index.md",
  bookIndexPath: "books/index.md",
  glossaryIndexPath: "glossary/index.md",
  playbookIndexPath: "playbooks/index.md",
  sourceIndexPath: "references/index.json",
};

describe("collectionSkillManifestSchema", () => {
  it("accepts a fully-sorted markdown/json manifest that includes the entry file", () => {
    expect(collectionSkillManifestSchema.parse(manifest)).toBeTruthy();
  });

  it("rejects files that are not sorted by path", () => {
    const bad = {
      ...manifest,
      files: [manifest.files[1]!, manifest.files[0]!, ...manifest.files.slice(2)],
    };
    expect(collectionSkillManifestSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects duplicate paths", () => {
    const bad = { ...manifest, files: [...manifest.files, manifest.files[0]!] };
    expect(collectionSkillManifestSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an absolute path", () => {
    const bad = {
      ...manifest,
      files: [{ path: "/SKILL.md", mediaType: "text/markdown" }, ...manifest.files.slice(1)],
    };
    expect(collectionSkillManifestSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a path containing a .. segment", () => {
    const bad = {
      ...manifest,
      files: [
        { path: "../SKILL.md", mediaType: "text/markdown" },
        ...manifest.files.slice(1),
      ],
    };
    expect(collectionSkillManifestSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a path containing a . segment", () => {
    const bad = {
      ...manifest,
      files: [
        { path: "./SKILL.md", mediaType: "text/markdown" },
        ...manifest.files.slice(1),
      ],
    };
    expect(collectionSkillManifestSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a path with a backslash", () => {
    const bad = {
      ...manifest,
      files: [
        { path: "books\\advantage.md", mediaType: "text/markdown" },
        ...manifest.files.slice(1),
      ],
    };
    expect(collectionSkillManifestSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a path with a URL scheme", () => {
    const bad = {
      ...manifest,
      files: [
        { path: "https://example.com/SKILL.md", mediaType: "text/markdown" },
        ...manifest.files.slice(1),
      ],
    };
    expect(collectionSkillManifestSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an empty path segment", () => {
    const bad = {
      ...manifest,
      files: [
        { path: "books//advantage.md", mediaType: "text/markdown" },
        ...manifest.files.slice(1),
      ],
    };
    expect(collectionSkillManifestSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an unknown file extension", () => {
    const bad = { ...manifest, files: [...manifest.files, { path: "zzz-notes.txt", mediaType: "text/markdown" }] };
    expect(collectionSkillManifestSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a mediaType that does not match the extension", () => {
    const bad = {
      ...manifest,
      files: [
        { path: "SKILL.md", mediaType: "application/json" },
        ...manifest.files.slice(1),
      ],
    };
    expect(collectionSkillManifestSchema.safeParse(bad).success).toBe(false);
  });

  it("requires entryFile to appear in files", () => {
    const bad = { ...manifest, files: manifest.files.filter((f) => f.path !== "SKILL.md") };
    expect(collectionSkillManifestSchema.safeParse(bad).success).toBe(false);
  });

  it("requires every moduleKey to map to modules/<key>.md in files", () => {
    const bad = { ...manifest, moduleKeys: ["breaking-deadlock", "hidden-information"] };
    expect(collectionSkillManifestSchema.safeParse(bad).success).toBe(false);
  });

  it("still requires sourceBookKeys and moduleKeys to be sorted and unique", () => {
    const bad = { ...manifest, sourceBookKeys: ["harvard", "advantage"] };
    expect(collectionSkillManifestSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects the previous v3 contract", () => {
    expect(collectionSkillManifestSchema.safeParse({ ...manifest, schemaVersion: 3 }).success).toBe(false);
  });

  it("requires modules and moduleKeys to be the same sorted inventory", () => {
    expect(collectionSkillManifestSchema.safeParse({
      ...manifest,
      moduleKeys: ["breaking-deadlock", "hidden-information"],
    }).success).toBe(false);
    expect(collectionSkillManifestSchema.safeParse({
      ...manifest,
      modules: [manifest.modules[1]!, manifest.modules[0]!, manifest.modules[2]!],
    }).success).toBe(false);
    expect(collectionSkillManifestSchema.safeParse({
      ...manifest,
      modules: [manifest.modules[0]!, manifest.modules[1]!, { ...manifest.modules[2]!, moduleKey: "hidden-information" }],
    }).success).toBe(false);
  });

  it("requires exact category-specific multi-book web paths", () => {
    for (const mutation of [
      { webPath: "/collections/other--a13f2c/explore/knowledge-canvas?preset=breaking-deadlock" },
      { webPath: "/collections/negotiation-strategy--a13f2c/explore/hidden-information" },
      { webPath: "https://example.com/collections/negotiation-strategy--a13f2c/explore/no-decision-authority" },
      { webPath: "/collections/negotiation-strategy--a13f2c/explore/knowledge-canvas?preset=hidden-information#fragment" },
      { webPath: "/collections/negotiation-strategy--a13f2c/explore/knowledge-canvas?preset=../hidden-information" },
    ]) {
      expect(collectionSkillManifestSchema.safeParse({
        ...manifest,
        modules: manifest.modules.map((module, index) => index === 0 ? { ...module, ...mutation } : module),
      }).success).toBe(false);
    }
  });

  it("enforces the single-book method-only and null-webPath contract", () => {
    const singleBook = {
      ...manifest,
      sourceBookKeys: ["advantage"],
      mode: "single_book" as const,
      modules: manifest.modules.map((module) => ({ ...module, category: "method" as const, webPath: null })),
      capabilities: { ...manifest.capabilities, authoredReasoningModules: true, crossBookRelations: false, crossBookComparison: false },
    };
    expect(collectionSkillManifestSchema.safeParse(singleBook).success).toBe(true);
    expect(collectionSkillManifestSchema.safeParse({
      ...singleBook,
      modules: singleBook.modules.map((module, index) => index === 0 ? { ...module, webPath: "/collections/negotiation-strategy--a13f2c/explore/no-decision-authority" } : module),
    }).success).toBe(false);
    expect(collectionSkillManifestSchema.safeParse({
      ...singleBook,
      modules: singleBook.modules.map((module, index) => index === 0 ? { ...module, category: "question" as const } : module),
    }).success).toBe(false);
  });

  it("requires authoredReasoningModules to reflect the module inventory", () => {
    expect(collectionSkillManifestSchema.safeParse({
      ...manifest,
      capabilities: { ...manifest.capabilities, authoredReasoningModules: false },
    }).success).toBe(false);
    const empty = {
      ...manifest,
      files: manifest.files.filter((file) => !file.path.startsWith("modules/") || file.path === "modules/index.md"),
      moduleKeys: [],
      modules: [],
      capabilities: { ...manifest.capabilities, authoredReasoningModules: false },
    };
    expect(collectionSkillManifestSchema.safeParse(empty).success).toBe(true);
    expect(collectionSkillManifestSchema.safeParse({
      ...empty,
      capabilities: { ...empty.capabilities, authoredReasoningModules: true },
    }).success).toBe(false);
  });
});
