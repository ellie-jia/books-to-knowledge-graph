import { describe, expect, it } from "vitest";
import { fixtureToCompileInput } from "./compile-input.js";
import { buildBookCanvas } from "./emit-book-canvas.js";
import { buildDistData } from "./emit-dist-data.js";
import { loadFixture } from "./load-fixture.js";
import { localSourceFingerprintsFor } from "./local-source-fingerprints.test-support.js";

describe("buildBookCanvas", () => {
  it("lays out only one book's nodes and internal edges", async () => {
    const input = fixtureToCompileInput(await loadFixture("fixtures/ui/views"));
    const data = buildDistData(input, {
      localSourceFingerprints: localSourceFingerprintsFor(input),
    });
    const canvas = await buildBookCanvas(input, data, "views-alpha");
    const ownNodeIds = data.nodes
      .filter((node) => node.bookKey === "views-alpha")
      .map((node) => node.id)
      .sort();

    expect(Object.keys(canvas.positions).sort()).toEqual(ownNodeIds);
    expect(canvas.edgeIds.every((id) => data.edges.some((edge) => edge.id === id && !edge.crossBook)))
      .toBe(true);
  });

  it("lays out a book with no internal relation without inventing an edge", async () => {
    const input = fixtureToCompileInput(await loadFixture("fixtures/ui/views"));
    const data = buildDistData(input, {
      localSourceFingerprints: localSourceFingerprintsFor(input),
    });
    const bookKey = "views-beta";
    const withoutRelations = {
      ...input,
      books: input.books.map((book) =>
        book.manifest.bookKey === bookKey
          ? { ...book, bookMap: { ...book.bookMap, relations: [] } }
          : book,
      ),
    };
    const canvas = await buildBookCanvas(withoutRelations, data, bookKey);
    expect(canvas.edgeIds).toEqual([]);
    expect(Object.keys(canvas.positions)).toHaveLength(
      data.nodes.filter((node) => node.bookKey === bookKey).length,
    );
  });
});
