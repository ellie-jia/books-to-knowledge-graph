import {
  collectionSkillChapterCatalogSchema,
  collectionSkillManifestSchema,
  type ChapterDigestRuntime,
  type SkillBrowseFile,
} from "@bkg/schema";
import { describe, expect, it } from "vitest";
import { fixtureToCompileInput } from "../compile-input.js";
import { buildBookRuntimes } from "../emit-book-runtime.js";
import { buildDistData } from "../emit-dist-data.js";
import { buildLocalSources } from "../emit-local-sources.js";
import { loadFixture } from "../load-fixture.js";
import { buildCanvas } from "../views/emit-canvas.js";
import { buildMethodChains } from "../views/emit-method-chain.js";
import { buildViewIndex } from "../views/emit-view-index.js";
import { buildCollectionSkill, type SkillBuild, type SkillBuildInput } from "./build-skill.js";
import { validateSkillStructure, type SkillStructureAuthority } from "./validate-skill-structure.js";

const FIXTURE = "fixtures/ui/views";

async function prepareReadySkill(): Promise<{ readonly skill: SkillBuild; readonly authority: SkillStructureAuthority }> {
  const fixture = await loadFixture(FIXTURE);
  const input = fixtureToCompileInput(fixture);
  const localSources = buildLocalSources(input);
  const data = buildDistData(input, {
    localSourceFingerprints: Object.fromEntries(localSources.books.map((book) => [book.bookKey, book.fingerprint])),
  });
  const books = await buildBookRuntimes(input, data);
  const book = books[0]!;
  const outline = book.outline[0]!;
  const sourceKey = data.sources.find((source) => source.bookKey === book.key)?.key ?? `${book.key}/${outline.chapterKey}-source`;
  const digest: ChapterDigestRuntime = {
    schemaVersion: 1,
    bookKey: book.key,
    chapterKey: outline.chapterKey,
    summary: { text: "本章摘要。", sourceKeys: [sourceKey] },
    concepts: [{ key: "concept-a", term: "概念 A", definition: "概念定义。", sourceKeys: [sourceKey], promotedNodeIds: [] }],
    methods: [],
    mechanisms: [],
    conditions: [],
    limitations: [],
  };
  const readyBooks = books.map((candidate) => candidate.key === book.key
    ? {
        ...candidate,
        outline: candidate.outline.map((entry) => entry.chapterKey === outline.chapterKey
          ? { ...entry, digestPath: `books/${book.key}/chapter-digests/${outline.chapterKey}.json`, digestState: "ready" as const }
          : entry),
      }
    : candidate);
  const canvas = await buildCanvas(input, data);
  const methodChains = buildMethodChains(input, data);
  const viewIndex = buildViewIndex(data, canvas, methodChains);
  const buildInput: SkillBuildInput = {
    input,
    data,
    books: readyBooks,
    canvas,
    methodChains,
    viewIndex,
    chapterDigests: [{ bookKey: book.key, digest }],
  };
  const skill = buildCollectionSkill(buildInput);
  return {
    skill,
    authority: {
      collectionId: input.collection.id,
      books: readyBooks,
      chapterDigests: [{ bookKey: book.key, digest }],
      nodes: data.nodes,
      viewIndex,
      portableQuoteTexts: [],
      portableQuoteOverlap: "[quote overlap]",
    },
  };
}

function manifestFor(skill: SkillBuild, files: SkillBuild["files"]): SkillBuild["collectionSkillManifest"] {
  const browseFiles: SkillBrowseFile[] = files.map((file) => ({
    path: file.path,
    mediaType: file.path.endsWith(".md") ? "text/markdown" : file.path.endsWith(".yaml") ? "application/yaml" : "application/json",
  }));
  return { ...skill.collectionSkillManifest, files: browseFiles };
}

function replaceFile(skill: SkillBuild, path: string, transform: (contents: string) => string): SkillBuild {
  return {
    ...skill,
    files: skill.files.map((file) => file.path === path ? { ...file, contents: transform(file.contents) } : file),
    collectionSkillManifest: skill.collectionSkillManifest,
  };
}

describe("validateSkillStructure completeness", () => {
  it("rejects duplicate output paths instead of silently collapsing them", async () => {
    const { skill, authority } = await prepareReadySkill();
    expect(() => validateSkillStructure(
      [...skill.files, skill.files[0]!],
      skill.collectionSkillManifest,
      authority,
    )).toThrow(/paths must be unique/);
  });

  it("rejects catalog capabilities that drift from the manifest", async () => {
    const { skill, authority } = await prepareReadySkill();
    const changed = replaceFile(skill, "catalog/index.json", (contents) => {
      const catalog = JSON.parse(contents) as { capabilities: { fullChapterKnowledge: boolean } };
      return JSON.stringify({
        ...catalog,
        capabilities: {
          ...catalog.capabilities,
          fullChapterKnowledge: !catalog.capabilities.fullChapterKnowledge,
        },
      });
    });
    expect(() => validateSkillStructure(changed.files, changed.collectionSkillManifest, authority)).toThrow(/capabilities/);
  });

  it("rejects duplicate core-node entries that preserve the apparent node set", async () => {
    const { skill, authority } = await prepareReadySkill();
    const path = "catalog/core/views-alpha.json";
    const changed = replaceFile(skill, path, (contents) => {
      const catalog = JSON.parse(contents) as { nodes: unknown[] };
      return JSON.stringify({ ...catalog, nodes: [...catalog.nodes, catalog.nodes[0]] });
    });
    expect(() => validateSkillStructure(changed.files, changed.collectionSkillManifest, authority)).toThrow(/duplicate core node/);
  });

  it("rejects source references omitted from the reference index", async () => {
    const { skill, authority } = await prepareReadySkill();
    const changed = replaceFile(skill, "references/index.json", (contents) => {
      const index = JSON.parse(contents) as { references: Record<string, unknown> };
      const references = { ...index.references };
      delete references[Object.keys(references)[0]!];
      return JSON.stringify({ ...index, references });
    });
    expect(() => validateSkillStructure(changed.files, changed.collectionSkillManifest, authority)).toThrow(/source reference does not resolve/);
  });

  it.each([
    ["portable quote path", (entry: Record<string, unknown>) => ({ ...entry, portableQuotePath: "references/books/views-alpha/other.md" })],
    ["Web path", (entry: Record<string, unknown>) => ({ ...entry, webPath: "/collections/resolver-test--a13f2c/sources?book=wrong&chapter=ch01&source=wrong" })],
    ["resolver args", (entry: Record<string, unknown>) => ({
      ...entry,
      resolver: { command: "npm", args: ["run", "compile", "--", "resolve", "--collection", "019d02d4-8a10-7a68-bc37-12825b7b3caa", "--source", "wrong/source", "--context", "span", "--json"] },
    })],
  ])("rejects a source reference with a drifted %s", async (_label, mutate) => {
    const { skill, authority } = await prepareReadySkill();
    const changed = replaceFile(skill, "references/index.json", (contents) => {
      const index = JSON.parse(contents) as { references: Record<string, Record<string, unknown>> };
      const sourceKey = Object.keys(index.references)[0]!;
      return JSON.stringify({ ...index, references: { ...index.references, [sourceKey]: mutate(index.references[sourceKey]!) } });
    });
    expect(() => validateSkillStructure(changed.files, changed.collectionSkillManifest, authority)).toThrow(/locator drift|map key/);
  });

  it("rejects source chapter metadata that drifts from BookRuntime", async () => {
    const { skill, authority } = await prepareReadySkill();
    const changed = replaceFile(skill, "references/index.json", (contents) => {
      const index = JSON.parse(contents) as { references: Record<string, Record<string, unknown>> };
      const sourceKey = Object.keys(index.references)[0]!;
      return JSON.stringify({
        ...index,
        references: {
          ...index.references,
          [sourceKey]: { ...index.references[sourceKey], chapterTitle: "Wrong chapter title" },
        },
      });
    });
    expect(() => validateSkillStructure(changed.files, changed.collectionSkillManifest, authority)).toThrow(/chapter metadata drift/);
  });

  it("rejects a reference whose portable Markdown file is absent", async () => {
    const { skill, authority } = await prepareReadySkill();
    const sourcePath = Object.values(skill.referenceIndex.references)[0]!.portableQuotePath;
    const files = skill.files.filter((file) => file.path !== sourcePath);
    expect(() => validateSkillStructure(files, manifestFor(skill, files), authority)).toThrow(/portable source file is missing/);
  });

  it("rejects an omitted semantic entry even when the manifest is updated to match", async () => {
    const { skill, authority } = await prepareReadySkill();
    const path = "catalog/books/views-alpha/ch01.json";
    const files = skill.files.map((file) => file.path === path
      ? { ...file, contents: JSON.stringify({ ...collectionSkillChapterCatalogSchema.parse(JSON.parse(file.contents)), entries: collectionSkillChapterCatalogSchema.parse(JSON.parse(file.contents)).entries.slice(1) }) }
      : file);
    const omittedSkill = { ...skill, files, collectionSkillManifest: manifestFor(skill, files) };
    expect(() => validateSkillStructure(omittedSkill.files, omittedSkill.collectionSkillManifest, authority)).toThrow(/semantic entry set/);
  });

  it("rejects duplicate semantic entries through the chapter catalog schema", async () => {
    const { skill, authority } = await prepareReadySkill();
    const path = "catalog/books/views-alpha/ch01.json";
    const duplicated = replaceFile(skill, path, (contents) => {
      const catalog = collectionSkillChapterCatalogSchema.parse(JSON.parse(contents));
      return JSON.stringify({ ...catalog, entries: [...catalog.entries, catalog.entries[0]] });
    });
    expect(() => validateSkillStructure(duplicated.files, duplicated.collectionSkillManifest, authority)).toThrow(/重复|duplicate/);
  });

  it("rejects a catalog fragment redirected to another valid heading", async () => {
    const { skill, authority } = await prepareReadySkill();
    const path = "catalog/books/views-alpha/ch01.json";
    const redirected = replaceFile(skill, path, (contents) => {
      const catalog = collectionSkillChapterCatalogSchema.parse(JSON.parse(contents));
      const [first, second] = catalog.entries;
      if (!first || !second) throw new Error("fixture must contain two chapter entries");
      return JSON.stringify({ ...catalog, entries: [{ ...first, fragment: second.fragment }, ...catalog.entries.slice(1)] });
    });
    expect(() => validateSkillStructure(redirected.files, redirected.collectionSkillManifest, authority)).toThrow(/fragment\/title drift/);
  });

  it.each(["title", "category", "conclusion", "webPath"] as const)("rejects schema-valid module %s drift from the authoritative ViewIndex", async (field) => {
    const { skill, authority } = await prepareReadySkill();
    const first = skill.collectionSkillManifest.modules[0]!;
    const changedModule = field === "title"
      ? { ...first, title: "漂移标题" }
      : field === "category"
        ? {
            ...first,
            category: first.category === "method" ? "question" as const : "method" as const,
            webPath: first.category === "method"
              ? `/collections/${skill.collectionSkillManifest.skillBrowsePath.slice("dist/skills/".length)}/explore/knowledge-canvas?preset=${first.moduleKey}`
              : `/collections/${skill.collectionSkillManifest.skillBrowsePath.slice("dist/skills/".length)}/explore/${first.moduleKey}`,
          }
        : field === "conclusion"
          ? { ...first, conclusion: "漂移结论。" }
          : {
              ...first,
              webPath: first.webPath === null ? null : `/collections/other-route--f00002/explore/${first.moduleKey}`,
            };
    const changed = {
      ...skill.collectionSkillManifest,
      skillBrowsePath: field === "webPath" ? "dist/skills/other-route--f00002" : skill.collectionSkillManifest.skillBrowsePath,
      modules: skill.collectionSkillManifest.modules.map((module) => {
        if (field === "webPath" && module.webPath !== null) {
          const route = "other-route--f00002";
          return {
            ...module,
            webPath: module.category === "method"
              ? `/collections/${route}/explore/${module.moduleKey}`
              : `/collections/${route}/explore/knowledge-canvas?preset=${module.moduleKey}`,
          };
        }
        return module === first ? changedModule : module;
      }),
    };
    expect(collectionSkillManifestSchema.safeParse(changed).success).toBe(true);
    expect(() => validateSkillStructure(skill.files, changed, authority)).toThrow();
  });

  it("rejects removing a module everywhere in the published Skill when ViewIndex still requires it", async () => {
    const { skill, authority } = await prepareReadySkill();
    const removed = skill.collectionSkillManifest.modules[0]!;
    const files = skill.files.filter((file) => file.path !== `modules/${removed.moduleKey}.md`);
    const manifest = {
      ...skill.collectionSkillManifest,
      files: manifestFor(skill, files).files,
      moduleKeys: skill.collectionSkillManifest.moduleKeys.filter((key) => key !== removed.moduleKey),
      modules: skill.collectionSkillManifest.modules.filter((module) => module.moduleKey !== removed.moduleKey),
    };
    expect(() => validateSkillStructure(files, manifest, authority)).toThrow(/canonical projection/);
  });
});
