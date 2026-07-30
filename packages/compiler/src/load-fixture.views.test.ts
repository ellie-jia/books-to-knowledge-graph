import { describe, expect, it } from "vitest";
import { loadFixture } from "./load-fixture.js";

const FIXTURE = "fixtures/ui/views";

describe("D2 views fixture", () => {
  it("carries two books that each have their own internal relations", async () => {
    /** local-bridge 的上下文与单书 Canvas 都需要真实书内边；minimal 只有一本书有边。 */
    const fixture = await loadFixture(FIXTURE);
    for (const book of fixture.books) {
      expect(book.bookMap.relations.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("carries at least two cross-book connections so a bridge can hold more than one core edge", async () => {
    const fixture = await loadFixture(FIXTURE);
    expect(fixture.connections.connections.length).toBeGreaterThanOrEqual(3);
  });

  it("keeps every item in exactly one theme so book-structure grouping covers all nodes", async () => {
    const fixture = await loadFixture(FIXTURE);
    for (const book of fixture.books) {
      const themed = book.bookMap.themes.flatMap((theme) => theme.itemRefs);
      expect(themed.slice().sort()).toEqual(book.bookMap.items.map((item) => item.key).sort());
    }
  });

  it("leaves the minimal fixture untouched", async () => {
    /** minimal 是 §14 的最小数据合同底线，D1 有一批断言按它的精确数量写死。 */
    const minimal = await loadFixture("fixtures/ui/minimal");
    expect(minimal.books.flatMap((book) => book.bookMap.items)).toHaveLength(4);
  });
});
