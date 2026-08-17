import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_CONNECTION_RETRIEVAL_UTF8_BYTES, bookMapSchema, scopedThemeKey } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { buildThemeDocumentCatalog, deriveThemeDocuments, writeDerivedThemeDocuments } from "./theme-documents.js";

const summary = "这是一个足够长的主题摘要，用来说明主题边界与实际使用条件。它保留原始语义并服务于稳定检索。";
const SHA = `sha256:${"a".repeat(64)}`;
const RUN_ID = `run_${"a".repeat(32)}`;

function bookMap(book: string, themes: readonly { key: string; title: string; itemRefs: readonly string[] }[]) {
  return bookMapSchema.parse({
    book,
    short_title: book,
    focus_summary: `${book} 的焦点摘要只描述策展范围与使用边界。`,
    sources: { source: { chapterHint: "chapter", rangeHint: "range", quoteHint: `${book} quote hint` } },
    themes: themes.map((theme) => ({ ...theme, summary, sourceRefs: ["source"] })),
    items: themes.flatMap((theme) => theme.itemRefs.map((key) => ({
      key,
      type: "method",
      title: `${key} title`,
      summary: `${key} summary。`,
      sourceRefs: ["source"],
      provenance: "author_explicit",
      titleSource: "curated_label",
      steps: [`${key} step`],
      when_to_use: `${key} when`,
      limitations: `${key} limitation`,
    }))),
    relations: [],
    retiredKeys: { items: [], relations: [], sources: [] },
  });
}

describe("deriveThemeDocuments", () => {
  it("creates exactly one deterministic, scoped document per theme and keeps items in their own theme", () => {
    const maps = [
      bookMap("alpha", [
        { key: "shared", title: "Alpha shared", itemRefs: ["alpha-one"] },
        { key: "only-alpha", title: "Alpha only", itemRefs: ["alpha-two"] },
      ]),
      bookMap("beta", [
        { key: "shared", title: "Beta shared", itemRefs: ["beta-one"] },
      ]),
    ];

    const first = deriveThemeDocuments(maps);
    const second = deriveThemeDocuments([...maps].reverse());
    expect(first).toHaveLength(3);
    expect(new Set(first.map((document) => scopedThemeKey(document.themeRef))).size).toBe(first.length);
    expect(first.map((document) => document.documentHash)).toEqual(second.map((document) => document.documentHash));
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first.map((document) => document.itemRefs)).toEqual([
      ["alpha/alpha-two"],
      ["alpha/alpha-one"],
      ["beta/beta-one"],
    ]);

    for (const document of first) {
      expect(document.searchText).not.toContain("quote hint");
      expect(document.searchText).not.toContain("正文");
    }
  });

  it("does not multiply documents when a theme participates in multiple book pairs", () => {
    const maps = [
      bookMap("alpha", [{ key: "shared", title: "Shared", itemRefs: ["a"] }]),
      bookMap("beta", [{ key: "shared", title: "Shared", itemRefs: ["b"] }]),
      bookMap("gamma", [{ key: "shared", title: "Shared", itemRefs: ["c"] }]),
    ];
    const documents = deriveThemeDocuments(maps);
    expect(documents).toHaveLength(3);
    expect(new Set(documents.map((document) => scopedThemeKey(document.themeRef))).size).toBe(documents.length);
    expect(JSON.stringify(documents).length).toBeLessThan(3 * 2_000);
  });

  it("rejects a derived search document that exceeds the shared stage UTF-8 budget", () => {
    const oversized = bookMap("alpha", [{ key: "theme", title: "Theme", itemRefs: ["item"] }]);
    (oversized as { focus_summary: string }).focus_summary = "界".repeat(Math.floor(MAX_CONNECTION_RETRIEVAL_UTF8_BYTES / 3) + 1);
    expect(() => deriveThemeDocuments([oversized])).toThrow(/UTF-8|bytes|budget/i);
  });

  it("sorts catalog inputs before hashing and serializing", () => {
    const documents = deriveThemeDocuments([
      bookMap("beta", [{ key: "shared", title: "Beta", itemRefs: ["beta-item"] }]),
      bookMap("alpha", [{ key: "shared", title: "Alpha", itemRefs: ["alpha-item"] }]),
    ]);
    const common = { runId: RUN_ID, curationRequestHash: SHA, priorConnections: [], priorAuthoritySnapshotHash: SHA } as const;
    const first = buildThemeDocumentCatalog({ ...common, collectionBookKeys: ["beta", "alpha"], documents: [...documents].reverse() });
    const second = buildThemeDocumentCatalog({ ...common, collectionBookKeys: ["alpha", "beta"], documents });
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first.catalogHash).toBe(second.catalogHash);
  });

  it("writes a verified output and rejects symlink ancestors and final targets", async () => {
    const root = await mkdtemp(join(process.cwd(), ".tmp-theme-documents-"));
    const outside = await mkdtemp(join(process.cwd(), ".tmp-theme-documents-outside-"));
    const documents = deriveThemeDocuments([bookMap("alpha", [{ key: "theme", title: "Theme", itemRefs: ["item"] }])]);
    const output = join(root, `.work/collections/${RUN_ID}/agent-curation/connections/requests/derived-theme-documents.json`);
    try {
      const written = await writeDerivedThemeDocuments(root, RUN_ID, documents);
      expect(written.path).toBe(output);
      expect(JSON.parse(await readFile(output, "utf8"))).toEqual(documents);
      expect(written.sha256).toBe(hashCanonical(documents));

      const duplicateRunId = `run_${"b".repeat(32)}`;
      await expect(writeDerivedThemeDocuments(root, duplicateRunId, [...documents, ...documents])).rejects.toThrow(/重复|duplicate|theme/i);

      await rm(output);
      await writeFile(join(outside, "target.json"), "outside", "utf8");
      await symlink(join(outside, "target.json"), output);
      await expect(writeDerivedThemeDocuments(root, RUN_ID, documents)).rejects.toThrow(/symlink|target|exist/i);

      await rm(output);
      await rm(join(root, ".work"), { recursive: true, force: true });
      await symlink(outside, join(root, ".work"), "dir");
      await expect(writeDerivedThemeDocuments(root, RUN_ID, documents)).rejects.toThrow(/symlink|ancestor|workspace/i);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });
});
