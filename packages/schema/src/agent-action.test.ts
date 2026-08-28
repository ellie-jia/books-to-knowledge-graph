import { describe, expect, it } from "vitest";
import { OPEN_COLLECTIONS_ACTION, openCollectionActionSchema, openCollectionsActionSchema } from "./agent-action.js";

describe("openCollectionsActionSchema", () => {
  it("accepts exactly the canonical action", () => {
    expect(openCollectionsActionSchema.parse({ action: "open_collections", path: "/collections" })).toEqual({
      action: "open_collections",
      path: "/collections",
    });
  });

  it("rejects a different action name — there is no registry of multiple actions", () => {
    expect(() => openCollectionsActionSchema.parse({ action: "open_collection", path: "/collections" })).toThrow();
  });

  it("rejects a Collection-specific path — no Collection guessing", () => {
    expect(() =>
      openCollectionsActionSchema.parse({ action: "open_collections", path: "/collections/negotiation-strategy--a13f2c" }),
    ).toThrow();
  });

  it("rejects a Canvas preset query parameter appended to the path", () => {
    expect(() =>
      openCollectionsActionSchema.parse({ action: "open_collections", path: "/collections?preset=full-graph" }),
    ).toThrow();
  });

  it("rejects an extra preset field alongside the well-formed action/path", () => {
    expect(() =>
      openCollectionsActionSchema.parse({ action: "open_collections", path: "/collections", preset: "full-graph" }),
    ).toThrow();
  });

  it("rejects an extra node field", () => {
    expect(() =>
      openCollectionsActionSchema.parse({ action: "open_collections", path: "/collections", node: "some-node-id" }),
    ).toThrow();
  });

  it("rejects an extra query field", () => {
    expect(() =>
      openCollectionsActionSchema.parse({ action: "open_collections", path: "/collections", query: "negotiation" }),
    ).toThrow();
  });

  it("rejects a relative (non-site-absolute) path", () => {
    expect(() => openCollectionsActionSchema.parse({ action: "open_collections", path: "collections" })).toThrow();
  });

  it("rejects an empty object", () => {
    expect(() => openCollectionsActionSchema.parse({})).toThrow();
  });
});

describe("OPEN_COLLECTIONS_ACTION", () => {
  it("is the one canonical, already-validated instance", () => {
    expect(OPEN_COLLECTIONS_ACTION).toEqual({ action: "open_collections", path: "/collections" });
  });

  it("round-trips through the schema unchanged", () => {
    expect(openCollectionsActionSchema.parse(OPEN_COLLECTIONS_ACTION)).toEqual(OPEN_COLLECTIONS_ACTION);
  });
});

describe("openCollectionActionSchema", () => {
  const valid = {
    action: "open_collection" as const,
    runId: `run_${"1".repeat(32)}`,
    routeKey: "fixture-collection--f00001",
    buildId: `build_${"a".repeat(64)}`,
    view: "full_graph" as const,
    path: "/collections/fixture-collection--f00001/explore/knowledge-canvas?preset=full-graph",
  };

  it("requires a valid build/route and canonical path", () => {
    expect(openCollectionActionSchema.safeParse(valid).success).toBe(true);
    expect(openCollectionActionSchema.safeParse({ ...valid, view: "unknown" }).success).toBe(false);
    expect(openCollectionActionSchema.safeParse({ ...valid, path: "https://evil.example/" }).success).toBe(false);
    expect(openCollectionActionSchema.safeParse({ ...valid, extra: true }).success).toBe(false);
  });
});
