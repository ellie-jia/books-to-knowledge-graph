import { describe, expect, it } from "vitest";
import { deriveNodeId, deriveEdgeId, assertNoIdCollisions } from "./ids.js";

describe("deriveNodeId", () => {
  it("is deterministic", () => {
    expect(deriveNodeId("fixture-alpha", "suspend-core-dispute")).toBe(
      deriveNodeId("fixture-alpha", "suspend-core-dispute"),
    );
  });

  it("matches the n_<hex6> shape", () => {
    expect(deriveNodeId("fixture-alpha", "suspend-core-dispute")).toMatch(/^n_[0-9a-f]{6}$/);
  });

  it("separates scopes so the same key in two books differs", () => {
    expect(deriveNodeId("fixture-alpha", "same-key")).not.toBe(deriveNodeId("fixture-beta", "same-key"));
  });

  it("does not depend on title, type or order", () => {
    // 只有两个入参，签名本身即保证。这里锁定签名不被扩展。
    expect(deriveNodeId.length).toBe(2);
  });
});

describe("deriveEdgeId", () => {
  it("matches the e_<hex6> shape and differs from node ids", () => {
    expect(deriveEdgeId("fixture-alpha", "a-before-b")).toMatch(/^e_[0-9a-f]{6}$/);
    expect(deriveEdgeId("fixture-alpha", "x").slice(2)).not.toBe(deriveNodeId("fixture-alpha", "x").slice(2));
  });
});

describe("assertNoIdCollisions", () => {
  it("passes when all ids are distinct", () => {
    expect(() => assertNoIdCollisions([
      { id: "n_aaaaaa", source: "fixture-alpha/a" },
      { id: "n_bbbbbb", source: "fixture-alpha/b" },
    ])).not.toThrow();
  });

  it("names both colliding sources", () => {
    expect(() => assertNoIdCollisions([
      { id: "n_aaaaaa", source: "fixture-alpha/a" },
      { id: "n_aaaaaa", source: "fixture-beta/b" },
    ])).toThrow(/fixture-alpha\/a.*fixture-beta\/b/s);
  });
});
