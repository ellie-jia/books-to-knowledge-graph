import { describe, expect, it } from "vitest";
import { distIndexSchema } from "@bkg/schema";
import { fixtureToCompileInput, type CompileInput } from "./compile-input.js";
import { buildDistData, type DistData } from "./emit-dist-data.js";
import { buildDistIndex } from "./emit-dist-index.js";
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

/** 只用于验证多 Collection 排序；字段值本身不需要对应真实策展数据。 */
function makeSecondCollection({ input, data }: { input: CompileInput; data: DistData }): {
  input: CompileInput;
  data: DistData;
} {
  const secondInput: CompileInput = {
    ...input,
    routeKey: "another-collection--b00002",
    collection: {
      ...input.collection,
      id: "019c1e7a-4db2-7a68-bc37-12825b7b3c9b",
      name: "Another Collection",
      skill_name: "another-collection",
      slug: "another-collection",
    },
  };
  const secondData: DistData = {
    ...data,
    collection: {
      ...data.collection,
      id: secondInput.collection.id,
      routeKey: secondInput.routeKey,
      name: secondInput.collection.name,
    },
  };
  return { input: secondInput, data: secondData };
}

describe("buildDistIndex", () => {
  it("satisfies its own runtime schema", async () => {
    const entry = await load();
    expect(() => distIndexSchema.parse(buildDistIndex([entry]))).not.toThrow();
  });

  it("counts books and cross-book edges from compiled data", async () => {
    const entry = await load();
    const index = buildDistIndex([entry]);
    expect(index.collections[0]!.bookCount).toBe(2);
    expect(index.collections[0]!.crossBookEdgeCount).toBe(
      entry.data.edges.filter((edge) => edge.crossBook).length,
    );
  });

  it("reports the compiled presentation count", async () => {
    const entry = await load();
    const index = buildDistIndex([{ ...entry, presentationCount: 3 }]);
    expect(index.collections[0]!.presentationCount).toBe(3);
  });

  it("reports hasSkill=false until D3 generates the skill", async () => {
    const entry = await load();
    const index = buildDistIndex([entry]);
    expect(index.collections[0]!.hasSkill).toBe(false);
  });

  it("carries the collection id so `resolve --collection <uuid>` can find the route", async () => {
    /** resolve 的公开合同收 UUID（规格 §14），产物路径用 routeKey。
        映射必须在 index.json 里，否则 CLI 只能猜。 */
    const entry = await load();
    const index = buildDistIndex([entry]);
    expect(index.collections[0]!.collectionId).toBe(entry.input.collection.id);
  });

  it("orders collections by route key so the index is byte-stable", async () => {
    const entry = await load();
    const second = makeSecondCollection(entry);
    const index = buildDistIndex([second, entry]);
    const keys = index.collections.map((collection) => collection.routeKey);
    expect(keys).toEqual(keys.slice().sort());
  });

  it("aggregates the description straight from the compiled collection, not from re-read YAML", async () => {
    const entry = await load();
    const index = buildDistIndex([entry]);
    expect(index.collections[0]!.description).toBe(entry.data.collection.description);
  });

  it("aggregates a minimal portable book summary per book, in displayIndex order", async () => {
    const entry = await load();
    const index = buildDistIndex([entry]);
    expect(index.collections[0]!.books).toEqual(
      entry.data.books.map((book) => ({
        bookKey: book.key,
        title: book.title,
        displayIndex: book.displayIndex,
        colorToken: book.colorToken,
      })),
    );
    expect(index.collections[0]!.books.map((book) => book.bookKey)).toEqual([
      "fixture-alpha",
      "fixture-beta",
    ]);
  });

  it("keeps bookCount equal to the number of published book summaries", async () => {
    const entry = await load();
    const index = buildDistIndex([entry]);
    expect(index.collections[0]!.bookCount).toBe(index.collections[0]!.books.length);
  });
});
