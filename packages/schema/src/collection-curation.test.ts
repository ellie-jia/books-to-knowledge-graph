import { describe, expect, it } from "vitest";
import { collectionCurationSchema, connectionsSchema } from "./collection-curation.js";

const collection = {
  id: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
  name: "Fixture Collection",
  skill_name: "fixture-collection",
  slug: "fixture-collection",
  contentLocale: "zh-CN",
  bookKeys: ["fixture-alpha", "fixture-beta"],
  defaultCanvasPresetKey: "full-graph",
  releasePolicy: { minNodeCount: 2, minCrossBookEdgeCount: 1 },
};

describe("collectionCurationSchema", () => {
  it("accepts a two-book collection", () => {
    expect(collectionCurationSchema.parse(collection)).toBeTruthy();
  });

  it("requires slug to equal skill_name", () => {
    const bad = { ...collection, slug: "something-else" };
    const result = collectionCurationSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain("slug 必须等于 skill_name");
    }
  });

  it("rejects a negative release threshold", () => {
    const bad = { ...collection, releasePolicy: { minNodeCount: -1, minCrossBookEdgeCount: 0 } };
    expect(collectionCurationSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects duplicate book keys", () => {
    const bad = { ...collection, bookKeys: ["fixture-alpha", "fixture-alpha"] };
    expect(collectionCurationSchema.safeParse(bad).success).toBe(false);
  });
});

const connections = {
  connections: [
    {
      key: "suspend-supports-reframe",
      title: "如何打破僵局",
      from: "fixture-alpha/suspend-core-dispute",
      to: "fixture-beta/reframe-position-as-interest",
      type: "complementary_combination",
      explanation:
        "前者让停滞的对话恢复推进，后者提供推进后重新定义争议的方法；只用前者会在恢复后回到原争议。",
      evidenceSourceRefs: [
        "fixture-alpha/deadlock-peripheral-issues",
        "fixture-beta/position-vs-interest",
      ],
    },
  ],
};

describe("connectionsSchema", () => {
  it("accepts a cross-book connection", () => {
    expect(connectionsSchema.parse(connections)).toBeTruthy();
  });

  it("rejects endpoints in the same book", () => {
    const bad = {
      connections: [
        {
          ...connections.connections[0]!,
          to: "fixture-alpha/another-item",
        },
      ],
    };
    const result = connectionsSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain("必须连接不同书籍");
    }
  });

  it("rejects a structural relation type across books", () => {
    const bad = {
      connections: [{ ...connections.connections[0]!, type: "followed_by" }],
    };
    expect(connectionsSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects fewer than two evidence sources", () => {
    const bad = {
      connections: [{ ...connections.connections[0]!, evidenceSourceRefs: ["fixture-alpha/x"] }],
    };
    expect(connectionsSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an explanation longer than 500 graphemes", () => {
    const bad = {
      connections: [{ ...connections.connections[0]!, explanation: "字".repeat(501) }],
    };
    expect(connectionsSchema.safeParse(bad).success).toBe(false);
  });
});
