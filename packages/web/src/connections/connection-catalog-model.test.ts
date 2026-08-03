import { describe, expect, it } from "vitest";
import {
  collectFilterOptions,
  filterConnections,
  validateConnectionCatalog,
  type ConnectionCatalogEntry,
} from "./connection-catalog-model.js";

type Overrides = Partial<ConnectionCatalogEntry>;

function connection(overrides: Overrides): ConnectionCatalogEntry {
  return {
    connectionKey: "c1",
    edgeId: "e_1",
    title: "标题",
    type: "supports",
    explanation: "说明。",
    bookKeys: ["advantage", "harvard"],
    nodeIds: ["n_1", "n_2"],
    target: null,
    ...overrides,
  };
}

const CONNECTIONS: readonly ConnectionCatalogEntry[] = [
  connection({ connectionKey: "c1", type: "supports", bookKeys: ["advantage", "harvard"] }),
  connection({ connectionKey: "c2", type: "contradicts", bookKeys: ["advantage", "getting-to-yes"] }),
  connection({ connectionKey: "c3", type: "supports", bookKeys: ["harvard", "getting-to-yes"] }),
];

describe("filterConnections", () => {
  it("returns every connection, in original Compiler order, when the filter is empty", () => {
    expect(filterConnections(CONNECTIONS, { types: new Set(), bookKeys: new Set() })).toEqual(CONNECTIONS);
  });

  it("keeps only connections whose type is in the selected set (OR within the type dimension)", () => {
    const result = filterConnections(CONNECTIONS, { types: new Set(["contradicts"]), bookKeys: new Set() });
    expect(result.map((c) => c.connectionKey)).toEqual(["c2"]);
  });

  it("matches a connection whose type is ANY of several selected types", () => {
    const result = filterConnections(CONNECTIONS, { types: new Set(["supports", "contradicts"]), bookKeys: new Set() });
    expect(result.map((c) => c.connectionKey)).toEqual(["c1", "c2", "c3"]);
  });

  it("keeps a connection if EITHER of its two books is in the selected book set (OR within the book dimension)", () => {
    const result = filterConnections(CONNECTIONS, { types: new Set(), bookKeys: new Set(["advantage"]) });
    expect(result.map((c) => c.connectionKey)).toEqual(["c1", "c2"]);
  });

  it("requires both the type AND book conditions to hold (AND across dimensions)", () => {
    const result = filterConnections(CONNECTIONS, {
      types: new Set(["supports"]),
      bookKeys: new Set(["getting-to-yes"]),
    });
    // c1 matches type but not book; c3 matches both.
    expect(result.map((c) => c.connectionKey)).toEqual(["c3"]);
  });

  it("returns an empty list when nothing matches, rather than falling back to unfiltered", () => {
    const result = filterConnections(CONNECTIONS, { types: new Set(["diverges"]), bookKeys: new Set() });
    expect(result).toEqual([]);
  });
});

describe("collectFilterOptions", () => {
  it("lists every distinct type and book actually present, each sorted deterministically", () => {
    expect(collectFilterOptions(CONNECTIONS)).toEqual({
      types: ["contradicts", "supports"],
      bookKeys: ["advantage", "getting-to-yes", "harvard"],
    });
  });

  it("returns empty option lists for an empty connection set", () => {
    expect(collectFilterOptions([])).toEqual({ types: [], bookKeys: [] });
  });
});

describe("validateConnectionCatalog", () => {
  const refs = {
    nodeIds: new Set(["n_1", "n_2"]),
    edgeIds: new Set(["e_1"]),
    bookKeys: new Set(["advantage", "harvard", "getting-to-yes"]),
  };

  it("does not throw when every card's edge, nodes, and books all resolve", () => {
    expect(() => validateConnectionCatalog(CONNECTIONS, refs)).not.toThrow();
  });

  it("throws when a card references an edge missing from edges.json", () => {
    const broken = [connection({ connectionKey: "bad", edgeId: "e_missing" })];
    expect(() => validateConnectionCatalog(broken, refs)).toThrow(/bad/);
  });

  it("throws when a card references a node missing from nodes.json", () => {
    const broken = [connection({ connectionKey: "bad", nodeIds: ["n_missing", "n_2"] })];
    expect(() => validateConnectionCatalog(broken, refs)).toThrow(/bad/);
  });

  it("throws when a card references a book outside the collection", () => {
    const broken = [connection({ connectionKey: "bad", bookKeys: ["advantage", "not-in-collection"] })];
    expect(() => validateConnectionCatalog(broken, refs)).toThrow(/bad/);
  });
});
