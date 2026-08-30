import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { describe, expect, it } from "vitest";
import { bookMapSchema, chapterDigestCurationSchema, connectionsSchema, viewCurationFileSchema } from "@bkg/schema";

const ROUTE = "regenerative-growing--477e79";
const BOOKS = ["soil-ecosystems", "urban-balcony-gardening"] as const;
const CURATION_ROOT = resolve("archive/legacy-authority/2026-08-30/curation");

describe("Gate 7 generic curation authority", () => {
  it("publishes two cross-domain books with complete chapter coverage and a defensible selected graph", async () => {
    // Archived legacy authority predates the profile-free collectionCurationSchema (Task 5) and
    // still carries curationProfile, so this reads the frozen historical record as plain YAML
    // rather than through the current, stricter schema.
    const collection = parseYaml(await readFile(join(CURATION_ROOT, "collections", ROUTE, "collection.yaml"), "utf8")) as {
      readonly name: string;
      readonly bookKeys: readonly string[];
      readonly curationProfile: string;
    };
    expect(collection.name).toBe("再生种植知识");
    expect(collection.bookKeys).toEqual([...BOOKS]);
    expect(collection.curationProfile).toBe("standard");

    let nodeCount = 0;
    for (const bookKey of BOOKS) {
      const map = bookMapSchema.parse(parseYaml(await readFile(join(CURATION_ROOT, "books", bookKey, "book-map.yaml"), "utf8")));
      nodeCount += map.items.length;
      expect(map.items.length).toBeGreaterThanOrEqual(1);
      const digestDir = join(CURATION_ROOT, "books", bookKey, "chapter-digests");
      const files = (await readdir(digestDir)).filter((name) => name.endsWith(".yaml")).sort();
      expect(files).toHaveLength(4);
      for (const file of files) chapterDigestCurationSchema.parse(parseYaml(await readFile(join(digestDir, file), "utf8")));
    }
    expect(nodeCount).toBe(8);
    const connections = connectionsSchema.parse(parseYaml(await readFile(join(CURATION_ROOT, "collections", ROUTE, "connections.yaml"), "utf8")));
    expect(connections.connections).toHaveLength(1);
    expect(new Set(connections.connections[0]!.evidenceSourceRefs.map((ref) => ref.split("/")[0]))).toEqual(new Set(BOOKS));
  });

  it("publishes an evidence-backed cross-book view and a domain-generic Skill", async () => {
    const view = viewCurationFileSchema.parse(parseYaml(await readFile(join(CURATION_ROOT, "collections", ROUTE, "views/local-bridges.yaml"), "utf8")));
    expect(view.type).toBe("local-bridges");
    if (view.type !== "local-bridges") throw new Error("Gate 7 formal view must be local-bridges");
    expect(view.bridges).toHaveLength(1);
    expect(view.bridges[0]?.guide).not.toBeNull();
    const skill = await readFile(".agents/skills/regenerative-growing/SKILL.md", "utf8");
    expect(skill).toContain("土壤生态的观察循环");
    expect(skill).toContain("阳台种植的循环工作法");
    expect(skill).not.toMatch(/谈判|negotiation|advantage|harvard/i);
  });
});
