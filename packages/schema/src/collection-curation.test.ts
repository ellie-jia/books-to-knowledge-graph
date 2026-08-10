import { describe, expect, it } from "vitest";
import { collectionCurationSchema, connectionSchema, connectionsSchema } from "./collection-curation.js";

const validCollection = {
  id: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
  name: "Fixture Collection",
  description: "两本虚构样书的互补方法比较，仅用于测试。",
  skill_name: "fixture-collection",
  slug: "fixture-collection",
  contentLocale: "zh-CN",
  bookKeys: ["fixture-alpha", "fixture-beta"],
  sourceInputs: ["fixtures/ui/minimal/books"],
  skillOutputPath: ".agents/skills/fixture-collection/",
  purpose: "synthesis",
  depth: "study",
  curationProfile: "standard",
  defaultCanvasPresetKey: "full-graph",
  releasePolicy: { minNodeCount: 2, minCrossBookEdgeCount: 1, minChapterDigestCoverageRatio: 0 },
};

describe("collectionCurationSchema", () => {
  it("accepts a two-book collection", () => {
    expect(collectionCurationSchema.safeParse(validCollection).success).toBe(true);
  });

  it("requires slug to equal skill_name", () => {
    const bad = { ...validCollection, slug: "something-else" };
    const result = collectionCurationSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain("slug 必须等于 skill_name");
    }
  });

  it("rejects a negative release threshold", () => {
    const bad = { ...validCollection, releasePolicy: { minNodeCount: -1, minCrossBookEdgeCount: 0 } };
    expect(collectionCurationSchema.safeParse(bad).success).toBe(false);
  });

  it("requires minChapterDigestCoverageRatio — omitting it fails", () => {
    const { minChapterDigestCoverageRatio: _omitted, ...rest } = validCollection.releasePolicy;
    const bad = { ...validCollection, releasePolicy: rest };
    expect(collectionCurationSchema.safeParse(bad).success).toBe(false);
  });

  it("accepts minChapterDigestCoverageRatio at both boundaries of [0,1]", () => {
    for (const ratio of [0, 1]) {
      const ok = { ...validCollection, releasePolicy: { ...validCollection.releasePolicy, minChapterDigestCoverageRatio: ratio } };
      expect(collectionCurationSchema.safeParse(ok).success).toBe(true);
    }
  });

  it("rejects minChapterDigestCoverageRatio outside [0,1]", () => {
    for (const ratio of [-0.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      const bad = { ...validCollection, releasePolicy: { ...validCollection.releasePolicy, minChapterDigestCoverageRatio: ratio } };
      expect(collectionCurationSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("rejects duplicate book keys", () => {
    const bad = { ...validCollection, bookKeys: ["fixture-alpha", "fixture-alpha"] };
    expect(collectionCurationSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an empty sourceInputs array", () => {
    expect(
      collectionCurationSchema.safeParse({ ...validCollection, sourceInputs: [] }).success,
    ).toBe(false);
  });

  it("rejects duplicate sourceInputs expressions but keeps their original order otherwise", () => {
    const bad = { ...validCollection, sourceInputs: ["data/books/a.epub", "data/books/a.epub"] };
    expect(collectionCurationSchema.safeParse(bad).success).toBe(false);

    const reordered = { ...validCollection, sourceInputs: ["data/books/b.epub", "data/books/a.epub"] };
    const result = collectionCurationSchema.safeParse(reordered);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.sourceInputs).toEqual(["data/books/b.epub", "data/books/a.epub"]);
    }
  });

  it("rejects an empty skillOutputPath", () => {
    expect(
      collectionCurationSchema.safeParse({ ...validCollection, skillOutputPath: "" }).success,
    ).toBe(false);
  });

  it("rejects an unsupported depth", () => {
    expect(
      collectionCurationSchema.safeParse({ ...validCollection, depth: "shallow" }).success,
    ).toBe(false);
  });

  it("rejects a malformed book key", () => {
    expect(
      collectionCurationSchema.safeParse({ ...validCollection, bookKeys: ["Fixture_Alpha"] })
        .success,
    ).toBe(false);
  });

  it("rejects a book key using the reserved collection scope", () => {
    const result = collectionCurationSchema.safeParse({
      ...validCollection,
      bookKeys: ["collection"],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.message.includes("保留 scope"))).toBe(
        true,
      );
    }
  });

  it("rejects a book key attempting path traversal", () => {
    expect(
      collectionCurationSchema.safeParse({ ...validCollection, bookKeys: ["../etc"] }).success,
    ).toBe(false);
  });

  it("rejects a mismatched slug/skill_name pair even when both are individually valid", () => {
    const bad = { ...validCollection, skill_name: "fixture-collection", slug: "fixture-collection-2" };
    expect(collectionCurationSchema.safeParse(bad).success).toBe(false);
  });

  it("requires id to be a UUIDv7", () => {
    // v4 UUID：版本位是 4，不是 7
    const bad = { ...validCollection, id: "019c1e7a-4db2-4a68-bc37-12825b7b3c9a" };
    expect(collectionCurationSchema.safeParse(bad).success).toBe(false);
  });

  it("requires a non-empty description", () => {
    const { description: _omitted, ...withoutDescription } = validCollection;
    expect(collectionCurationSchema.safeParse(withoutDescription).success).toBe(false);
    expect(collectionCurationSchema.safeParse({ ...validCollection, description: "" }).success).toBe(
      false,
    );
  });
});

const validConnection = {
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
};

const connections = { connections: [validConnection] };

describe("connectionSchema", () => {
  it("accepts a connection with evidence from both endpoint books", () => {
    expect(connectionSchema.safeParse(validConnection).success).toBe(true);
  });

  it("rejects evidence sources that are both from the same endpoint book", () => {
    // 「至少两条来源」不等于「两端各至少一条」：这里两条都来自 fixture-alpha，
    // fixture-beta 端点完全没有来源支持这个关系。
    const bad = {
      ...validConnection,
      evidenceSourceRefs: ["fixture-alpha/source-one", "fixture-alpha/source-two"],
    };
    const result = connectionSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(
        result.error.issues.some((issue) => issue.message.includes("两端各一条来源")) ||
          result.error.issues.some((issue) =>
            issue.message.includes("每个端点书籍的来源"),
          ),
      ).toBe(true);
    }
  });

  it("rejects an explanation with four sentences", () => {
    const bad = {
      ...validConnection,
      explanation: "第一句。第二句。第三句。第四句。",
    };
    expect(connectionSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an explanation with no sentence content", () => {
    const bad = { ...validConnection, explanation: "。！？" };
    expect(connectionSchema.safeParse(bad).success).toBe(false);
  });
});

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

  it("rejects duplicate connection keys", () => {
    const bad = {
      connections: [connections.connections[0]!, connections.connections[0]!],
    };
    expect(connectionsSchema.safeParse(bad).success).toBe(false);
  });
});
