import { describe, expect, it } from "vitest";
import { bookRuntimeSchema } from "@bkg/schema";
import { fixtureToCompileInput, type CompileInput } from "./compile-input.js";
import { buildBookRuntimes } from "./emit-book-runtime.js";
import { buildDistData, type DistData } from "./emit-dist-data.js";
import { loadFixture } from "./load-fixture.js";
import { localSourceFingerprintsFor } from "./local-source-fingerprints.test-support.js";

const FIXTURE = "fixtures/ui/minimal";

async function load(): Promise<{ input: CompileInput; data: DistData }> {
  const input = fixtureToCompileInput(await loadFixture(FIXTURE));
  const data = buildDistData(input, {
    localSourceFingerprints: localSourceFingerprintsFor(input),
  });
  return { input, data };
}

describe("buildBookRuntimes", () => {
  it("satisfies its own runtime schema", async () => {
    const { input, data } = await load();
    for (const book of await buildBookRuntimes(input, data)) {
      expect(() => bookRuntimeSchema.parse(book)).not.toThrow();
    }
  });

  it("emits one runtime document per book, in collection book order", async () => {
    const { input, data } = await load();
    const runtimes = await buildBookRuntimes(input, data);
    expect(runtimes.map((book) => book.key)).toEqual(data.books.map((book) => book.key));
  });

  it("carries the curated focus summary and the parser outline together", async () => {
    const { input, data } = await load();
    const [book] = await buildBookRuntimes(input, data);
    expect(book!.focusSummary).toBe(input.books[0]!.bookMap.focus_summary);
    expect(book!.outline.map((entry) => entry.chapterKey)).toEqual(
      input.books[0]!.chapters.chapters.map((chapter) => chapter.chapterKey),
    );
  });

  it("publishes the curated short title for UI display and preserves the parser title separately", async () => {
    const { input, data } = await load();
    const [book] = await buildBookRuntimes(input, data);
    expect(book!.title).toBe(input.books[0]!.bookMap.short_title);
    expect(book!.fullTitle).toBe(input.books[0]!.manifest.title);
  });

  it("maps every curated theme onto compiled node ids", async () => {
    const { input, data } = await load();
    const [book] = await buildBookRuntimes(input, data);
    const themed = book!.themes.flatMap((theme) => theme.nodeIds);
    // book-map.yaml 已保证每个活跃 item 恰好属于一个主题，编译后必须保持这条不变量
    expect(themed.slice().sort()).toEqual(book!.nodeIds.slice().sort());
  });

  it("lists only this book's internal edges", async () => {
    const { input, data } = await load();
    const runtimes = await buildBookRuntimes(input, data);
    const all = runtimes.flatMap((book) => book.internalEdgeIds);
    expect(new Set(all).size).toBe(all.length);
    for (const edge of data.edges.filter((candidate) => candidate.crossBook)) {
      expect(all).not.toContain(edge.id);
    }
    // fixture-alpha 声明了一条书内关系，见 curation/books/fixture-alpha/book-map.yaml
    const alpha = runtimes.find((book) => book.key === "fixture-alpha")!;
    expect(alpha.internalEdgeIds).toHaveLength(1);
  });

  it("reuses the same local source fingerprint the collection book card carries", async () => {
    const { input, data } = await load();
    const [runtime] = await buildBookRuntimes(input, data);
    expect(runtime!.localSourceFingerprint).toBe(data.books[0]!.localSourceFingerprint);
  });

  it("never carries paragraph text, only chapter titles", async () => {
    const { input, data } = await load();
    for (const book of await buildBookRuntimes(input, data)) {
      for (const entry of book.outline) {
        expect(entry).not.toHaveProperty("text");
        expect(entry).not.toHaveProperty("anchorIds");
      }
    }
  });
});
