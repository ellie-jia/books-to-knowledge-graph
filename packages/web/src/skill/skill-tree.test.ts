import { describe, expect, it } from "vitest";
import type { SkillBrowseFile } from "@bkg/schema/src/collection-skill-manifest.js";
import { buildSkillTree } from "./skill-tree.js";

function file(path: string): SkillBrowseFile {
  return { path, mediaType: path.endsWith(".json") ? "application/json" : "text/markdown" };
}

describe("buildSkillTree", () => {
  it("builds a flat list of file nodes for a manifest with no subdirectories, sorted alphabetically", () => {
    const tree = buildSkillTree([file("SKILL.md"), file("glossary.md")]);
    // "glossary" < "skill" alphabetically — locale-aware comparison, not raw case-sensitive order.
    expect(tree).toEqual([
      { kind: "file", name: "glossary.md", path: "glossary.md", mediaType: "text/markdown" },
      { kind: "file", name: "SKILL.md", path: "SKILL.md", mediaType: "text/markdown" },
    ]);
  });

  it("groups files under nested directory nodes matching their path segments", () => {
    const tree = buildSkillTree([file("SKILL.md"), file("modules/stalemate.md"), file("modules/interests.md")]);
    expect(tree).toEqual([
      {
        kind: "directory",
        name: "modules",
        path: "modules",
        children: [
          { kind: "file", name: "interests.md", path: "modules/interests.md", mediaType: "text/markdown" },
          { kind: "file", name: "stalemate.md", path: "modules/stalemate.md", mediaType: "text/markdown" },
        ],
      },
      { kind: "file", name: "SKILL.md", path: "SKILL.md", mediaType: "text/markdown" },
    ]);
  });

  it("places every directory before every file at the same level, regardless of manifest order", () => {
    const tree = buildSkillTree([file("SKILL.md"), file("aardvark.md"), file("books/advantage.md")]);
    expect(tree.map((node) => node.kind)).toEqual(["directory", "file", "file"]);
  });

  it("sorts directories and files independently by name (case-insensitive-ish locale order)", () => {
    const tree = buildSkillTree([
      file("modules/z.md"),
      file("books/a.md"),
      file("SKILL.md"),
      file("aardvark.md"),
    ]);
    const directoryNames = tree.filter((node) => node.kind === "directory").map((node) => node.name);
    const fileNames = tree.filter((node) => node.kind === "file").map((node) => node.name);
    expect(directoryNames).toEqual(["books", "modules"]);
    expect(fileNames).toEqual(["aardvark.md", "SKILL.md"]);
  });

  it("builds arbitrarily deep nesting correctly", () => {
    const tree = buildSkillTree([file("a/b/c.md")]);
    expect(tree).toEqual([
      {
        kind: "directory",
        name: "a",
        path: "a",
        children: [
          {
            kind: "directory",
            name: "b",
            path: "a/b",
            children: [{ kind: "file", name: "c.md", path: "a/b/c.md", mediaType: "text/markdown" }],
          },
        ],
      },
    ]);
  });

  it("returns an empty tree for an empty file list", () => {
    expect(buildSkillTree([])).toEqual([]);
  });

  it("carries each file node's mediaType through unchanged", () => {
    const tree = buildSkillTree([file("data.json")]);
    expect(tree[0]).toMatchObject({ mediaType: "application/json" });
  });
});
