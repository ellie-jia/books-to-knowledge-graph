import { afterEach, describe, expect, it, vi } from "vitest";
import { DataLoadError } from "./fetch-json.js";
import { loadSkillFile, loadSkillManifest, resolveSkillLink } from "./skill-path.js";

type FakeJsonResponse = { readonly ok: boolean; readonly status: number; readonly json: () => Promise<unknown> };
type FakeTextResponse = { readonly ok: boolean; readonly status: number; readonly text: () => Promise<string> };

function okJson(body: unknown): FakeJsonResponse {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

function okText(body: string): FakeTextResponse {
  return { ok: true, status: 200, text: () => Promise.resolve(body) };
}

const FILES = [
  { path: "SKILL.md", mediaType: "text/markdown" as const },
  { path: "agents/openai.yaml", mediaType: "application/yaml" as const },
  { path: "books/advantage.md", mediaType: "text/markdown" as const },
  { path: "books/index.md", mediaType: "text/markdown" as const },
  { path: "catalog.md", mediaType: "text/markdown" as const },
  { path: "catalog/index.json", mediaType: "application/json" as const },
  { path: "glossary/advantage.md", mediaType: "text/markdown" as const },
  { path: "glossary/index.md", mediaType: "text/markdown" as const },
  { path: "modules/breaking-deadlock.md", mediaType: "text/markdown" as const },
  { path: "modules/index.md", mediaType: "text/markdown" as const },
  { path: "playbooks/advantage.md", mediaType: "text/markdown" as const },
  { path: "playbooks/index.md", mediaType: "text/markdown" as const },
  { path: "references/index.json", mediaType: "application/json" as const },
];

const MANIFEST = {
  schemaVersion: 4,
  key: "negotiation-strategy",
  name: "谈判策略",
  collectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
  sourceBookKeys: ["advantage"],
  skillBrowsePath: "dist/skills/negotiation-strategy--a13f2c",
  entryFile: "SKILL.md",
  files: FILES,
  moduleKeys: ["breaking-deadlock"],
  modules: [{
    moduleKey: "breaking-deadlock",
    title: "打破僵局",
    category: "method",
    conclusion: "先识别僵局，再恢复谈判动力。",
    webPath: null,
  }],
  mode: "single_book" as const,
  capabilities: {
    fullChapterKnowledge: true, authoredReasoningModules: true, portableSourceQuotes: true,
    localSourceResolution: true, groundedQuestionAnswering: true, evidenceInsufficiency: true,
    crossBookRelations: false, crossBookComparison: false,
  },
  catalogPath: "catalog/index.json" as const,
  moduleIndexPath: "modules/index.md" as const,
  bookIndexPath: "books/index.md" as const,
  glossaryIndexPath: "glossary/index.md" as const,
  playbookIndexPath: "playbooks/index.md" as const,
  sourceIndexPath: "references/index.json" as const,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("loadSkillManifest", () => {
  it("fetches skill.json under the collection data directory", async () => {
    const fetchSpy = vi.fn(async () => okJson(MANIFEST));
    vi.stubGlobal("fetch", fetchSpy);
    await expect(loadSkillManifest("negotiation-strategy--a13f2c")).resolves.toEqual(MANIFEST);
    expect(fetchSpy).toHaveBeenCalledWith(
      "/data/collections/negotiation-strategy--a13f2c/skill.json",
      expect.anything(),
    );
  });
});

describe("loadSkillFile", () => {
  it("fetches an exact manifest match as text from the /skills mount, encoding each path segment", async () => {
    const fetchSpy = vi.fn(async () => okText("# Breaking Deadlock"));
    vi.stubGlobal("fetch", fetchSpy);
    await expect(
      loadSkillFile("negotiation-strategy--a13f2c", "modules/breaking-deadlock.md", FILES),
    ).resolves.toBe("# Breaking Deadlock");
    expect(fetchSpy).toHaveBeenCalledWith(
      "/skills/negotiation-strategy--a13f2c/modules/breaking-deadlock.md",
      expect.anything(),
    );
  });

  it("rejects a path that is not an exact manifest entry, without making a network request", async () => {
    const fetchSpy = vi.fn(async () => okText("should not be reached"));
    vi.stubGlobal("fetch", fetchSpy);
    await expect(loadSkillFile("negotiation-strategy--a13f2c", "modules/phantom.md", FILES)).rejects.toBeInstanceOf(
      DataLoadError,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects a traversal path even if it happens to normalize to a real manifest entry string", async () => {
    const fetchSpy = vi.fn(async () => okText("should not be reached"));
    vi.stubGlobal("fetch", fetchSpy);
    await expect(
      loadSkillFile("negotiation-strategy--a13f2c", "../SKILL.md", FILES),
    ).rejects.toBeInstanceOf(DataLoadError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("encodes a path containing a space in a segment without escaping the real '/' separators", async () => {
    const filesWithSpace = [{ path: "books/advantage one.md", mediaType: "text/markdown" as const }];
    const fetchSpy = vi.fn(async () => okText("ok"));
    vi.stubGlobal("fetch", fetchSpy);
    await loadSkillFile("negotiation-strategy--a13f2c", "books/advantage one.md", filesWithSpace);
    expect(fetchSpy).toHaveBeenCalledWith(
      "/skills/negotiation-strategy--a13f2c/books/advantage%20one.md",
      expect.anything(),
    );
  });
});

describe("resolveSkillLink", () => {
  it("resolves a same-directory relative link that exists in the manifest", () => {
    expect(resolveSkillLink("SKILL.md", "books/advantage.md", FILES)).toEqual({
      kind: "internal",
      path: "books/advantage.md",
      fragment: null,
    });
  });

  it("resolves a link relative to the current file's directory, not the manifest root", () => {
    expect(resolveSkillLink("references/index.json", "../catalog/index.json", FILES)).toEqual({
      kind: "internal",
      path: "catalog/index.json",
      fragment: null,
    });
  });

  it("resolves ../ segments back up to a sibling directory", () => {
    expect(resolveSkillLink("books/advantage.md", "../modules/breaking-deadlock.md", FILES)).toEqual({
      kind: "internal",
      path: "modules/breaking-deadlock.md",
      fragment: null,
    });
  });

  it("allows a same-file fragment-only link", () => {
    expect(resolveSkillLink("modules/breaking-deadlock.md", "#worked-scenario", FILES)).toEqual({
      kind: "internal",
      path: "modules/breaking-deadlock.md",
      fragment: "worked-scenario",
    });
  });

  it("carries a fragment alongside a resolved cross-file link", () => {
    expect(resolveSkillLink("SKILL.md", "books/advantage.md#opening-moves", FILES)).toEqual({
      kind: "internal",
      path: "books/advantage.md",
      fragment: "opening-moves",
    });
  });

  it("marks an absolute-scheme link as unsafe", () => {
    expect(resolveSkillLink("SKILL.md", "https://example.com/x.md", FILES)).toEqual({ kind: "unsafe" });
  });

  it("marks a protocol-relative link as unsafe", () => {
    expect(resolveSkillLink("SKILL.md", "//example.com/x.md", FILES)).toEqual({ kind: "unsafe" });
  });

  it("marks a root-relative link as unsafe", () => {
    expect(resolveSkillLink("SKILL.md", "/books/advantage.md", FILES)).toEqual({ kind: "unsafe" });
  });

  it("marks a link with a query string as unsafe", () => {
    expect(resolveSkillLink("SKILL.md", "books/advantage.md?x=1", FILES)).toEqual({ kind: "unsafe" });
  });

  it("marks a traversal past the manifest root as unsafe", () => {
    expect(resolveSkillLink("SKILL.md", "../../../etc/passwd", FILES)).toEqual({ kind: "unsafe" });
  });

  it("marks a link resolving to a path outside the manifest as unsafe", () => {
    expect(resolveSkillLink("SKILL.md", "modules/does-not-exist.md", FILES)).toEqual({ kind: "unsafe" });
  });

  it("decodes a percent-encoded path separator before resolving it against the manifest", () => {
    expect(resolveSkillLink("SKILL.md", "modules%2Fbreaking-deadlock.md", FILES)).toEqual({
      kind: "internal",
      path: "modules/breaking-deadlock.md",
      fragment: null,
    });
  });

  it("still rejects traversal past the manifest root when the '..' segments are percent-encoded", () => {
    expect(resolveSkillLink("SKILL.md", "%2e%2e/%2e%2e/%2e%2e/etc/passwd", FILES)).toEqual({ kind: "unsafe" });
  });

  it("marks a link with a malformed percent-encoding sequence as unsafe rather than throwing", () => {
    expect(resolveSkillLink("SKILL.md", "books/advantage%.md", FILES)).toEqual({ kind: "unsafe" });
  });
});
