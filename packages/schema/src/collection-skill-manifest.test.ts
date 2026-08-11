import { describe, expect, it } from "vitest";
import { collectionSkillManifestSchema } from "./collection-skill-manifest.js";

const manifest = {
  schemaVersion: 3,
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
    { path: "modules/index.md", mediaType: "text/markdown" },
    { path: "playbooks/advantage.md", mediaType: "text/markdown" },
    { path: "playbooks/harvard.md", mediaType: "text/markdown" },
    { path: "playbooks/index.md", mediaType: "text/markdown" },
    { path: "references/index.json", mediaType: "application/json" },
  ],
  moduleKeys: ["breaking-deadlock"],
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
});
