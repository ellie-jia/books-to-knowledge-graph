import { describe, expect, it } from "vitest";
import {
  collectionSchema,
  countGraphemes,
  knowledgeEdgeSchema,
  knowledgeNodeSchema,
  portableExcerptRegistrySchema,
  sourceSpanSchema,
} from "@bkg/schema";
import { buildDistData } from "./emit-dist-data.js";
import { loadFixture } from "./load-fixture.js";

const FIXTURE = "fixtures/ui/minimal";

describe("buildDistData", () => {
  it("satisfies its own runtime schema", async () => {
    const data = buildDistData(await loadFixture(FIXTURE));
    expect(() => collectionSchema.parse(data.collection)).not.toThrow();
    for (const node of data.nodes) expect(() => knowledgeNodeSchema.parse(node)).not.toThrow();
    for (const edge of data.edges) expect(() => knowledgeEdgeSchema.parse(edge)).not.toThrow();
    for (const span of data.sources) expect(() => sourceSpanSchema.parse(span)).not.toThrow();
    expect(() => portableExcerptRegistrySchema.parse(data.excerptRegistry)).not.toThrow();
  });

  it("gives each source label its own anchor range", async () => {
    const data = buildDistData(await loadFixture(FIXTURE));
    const alpha = data.sources.filter((span) => span.bookKey === "fixture-alpha");
    expect(alpha).toHaveLength(2);
    expect(alpha[0]?.anchorIds).not.toEqual(alpha[1]?.anchorIds);
    expect(alpha.map((span) => span.quote)).not.toEqual([alpha[0]?.quote, alpha[0]?.quote]);
  });

  it("derives node and edge ids from semantic keys only", async () => {
    const data = buildDistData(await loadFixture(FIXTURE));
    expect(data.nodes).toHaveLength(4);
    for (const node of data.nodes) {
      expect(node.id).toMatch(/^n_[0-9a-f]{6}$/);
    }
    expect(data.edges).toHaveLength(1);
    expect(data.edges[0]?.id).toMatch(/^e_[0-9a-f]{6}$/);
    expect(data.edges[0]?.crossBook).toBe(true);
    expect(data.edges[0]?.provenance).toBe("agent_curated");
  });

  it("is deterministic across runs", async () => {
    const first = buildDistData(await loadFixture(FIXTURE));
    const second = buildDistData(await loadFixture(FIXTURE));
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it("truncates every canonical portable quote to the SourceSpan budget", async () => {
    const data = buildDistData(await loadFixture(FIXTURE), {
      portableExcerptPolicy: {
        sourceSpanQuoteMaxGraphemes: 8,
        skillQuoteMaxGraphemesPerSource: 8,
      },
    });
    for (const span of data.sources) {
      expect(countGraphemes(span.quote)).toBeLessThanOrEqual(8);
    }
  });

  it("counts one canonical quote once across UI and Skill usages", async () => {
    const data = buildDistData(await loadFixture(FIXTURE));
    const entry = data.excerptRegistry.books.flatMap((book) => book.entries)[0]!;
    expect(entry.usedBy).toEqual([
      "dist/data/collections/fixture-collection--f00001/sources.json",
      "dist/skills/fixture-collection--f00001/references/index.json",
    ]);
    expect(entry.graphemeCount).toBe(countGraphemes(entry.quote));
  });

  it("never emits a context field on source spans", async () => {
    const data = buildDistData(await loadFixture(FIXTURE));
    for (const span of data.sources) {
      expect(span).not.toHaveProperty("context");
      expect(span.anchorIds.length).toBeGreaterThan(0);
    }
  });

  it("emits no machine-local source or build paths into dist/data", async () => {
    const portable = JSON.stringify(buildDistData(await loadFixture(FIXTURE)));
    expect(portable).not.toMatch(/data\/books\//);
    expect(portable).not.toMatch(/compiled\//);
    expect(portable).not.toMatch(/local-sources\//);
    expect(portable).not.toMatch(/\/Users\//);
  });

  it("assigns stable display index and color token per book", async () => {
    const data = buildDistData(await loadFixture(FIXTURE));
    expect(data.books.map((book) => book.colorToken)).toEqual(["book-1", "book-2"]);
    expect(data.books.map((book) => book.displayIndex)).toEqual([1, 2]);
  });
});
