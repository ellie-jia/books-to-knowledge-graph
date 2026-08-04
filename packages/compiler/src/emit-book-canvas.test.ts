import { describe, expect, it } from "vitest";
import { findCanvasGroupContainmentViolations, findCanvasSiblingOverlaps } from "@bkg/schema";
import { fixtureToCompileInput } from "./compile-input.js";
import { buildBookCanvas } from "./emit-book-canvas.js";
import { buildDistData } from "./emit-dist-data.js";
import { loadFixture } from "./load-fixture.js";
import { localSourceFingerprintsFor } from "./local-source-fingerprints.test-support.js";

describe("buildBookCanvas", () => {
  it("lays out only one book's nodes and internal edges", async () => {
    const fixtureInput = fixtureToCompileInput(await loadFixture("fixtures/ui/views"));
    const input = {
      ...fixtureInput,
      books: fixtureInput.books.map((book) =>
        book.manifest.bookKey === "views-alpha"
          ? { ...book, bookMap: { ...book.bookMap, short_title: "Alpha Short" } }
          : book,
      ),
    };
    const data = buildDistData(input, {
      localSourceFingerprints: localSourceFingerprintsFor(input),
    });
    const canvas = await buildBookCanvas(input, data, "views-alpha");
    const ownNodeIds = data.nodes
      .filter((node) => node.bookKey === "views-alpha")
      .map((node) => node.id)
      .sort();

    expect(Object.keys(canvas.positions).sort()).toEqual(ownNodeIds);
    expect(canvas.groups[0]!.title).toBe("Alpha Short");
    expect(canvas.groups[0]!.title).not.toBe(
      input.books.find((book) => book.manifest.bookKey === "views-alpha")!.manifest.title,
    );
    expect(canvas.edgeIds.every((id) => data.edges.some((edge) => edge.id === id && !edge.crossBook)))
      .toBe(true);
  });

  it("keeps every compiled Book Canvas theme boundary separate", async () => {
    const input = fixtureToCompileInput(await loadFixture("fixtures/ui/views"));
    const data = buildDistData(input, {
      localSourceFingerprints: localSourceFingerprintsFor(input),
    });

    for (const bookKey of input.collection.bookKeys) {
      const canvas = await buildBookCanvas(input, data, bookKey);
      expect(findCanvasSiblingOverlaps(canvas.groups, canvas.positions), bookKey).toEqual([]);
      expect(findCanvasGroupContainmentViolations(canvas.groups, canvas.positions), bookKey).toEqual([]);
    }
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
