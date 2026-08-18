import { describe, expect, it } from "vitest";
import type { ViewIndex } from "@bkg/schema";
import { buildSkillModuleManifestEntries } from "./build-module-manifest.js";

function entry(overrides: Partial<ViewIndex["entries"][number]>): ViewIndex["entries"][number] {
  return {
    viewKey: "knowledge-canvas",
    presetKey: "full-graph",
    type: "canvas",
    kind: "full-graph",
    title: "全图",
    priority: 1,
    requiredForRelease: true,
    quickAccess: true,
    conclusion: null,
    reason: "全图",
    bookKeys: ["alpha", "beta"],
    nodeIds: ["node-a"],
    nodeCount: 1,
    relationTypes: [],
    ...overrides,
  };
}

function index(entries: ViewIndex["entries"], routeKey = "collection--abc123"): ViewIndex {
  return {
    schemaVersion: 2,
    routeKey,
    books: [
      { bookKey: "alpha", title: "Alpha", displayIndex: 1 },
      { bookKey: "beta", title: "Beta", displayIndex: 2 },
    ],
    totalNodeCount: 1,
    entries,
  };
}

describe("buildSkillModuleManifestEntries", () => {
  it("projects authored Canvas and MethodChain entries into the exact sorted delivery inventory", () => {
    const viewIndex = index([
      entry({
        presetKey: "full-graph",
        kind: "full-graph",
        priority: 1,
        conclusion: null,
      }),
      entry({
        presetKey: "shared-question",
        kind: "common-question",
        title: "共同问题",
        conclusion: "共同结论。",
        priority: 2,
      }),
      entry({
        presetKey: "layered-view",
        kind: "layered",
        title: "分层视角",
        conclusion: "分层结论。",
        priority: 3,
      }),
      entry({
        viewKey: "apply-method",
        presetKey: null,
        type: "method-chain",
        kind: null,
        title: "行动方法",
        conclusion: "行动结论。",
        priority: 4,
      }),
    ]);

    expect(buildSkillModuleManifestEntries({ routeKey: viewIndex.routeKey, viewIndex, sourceBookCount: 2 })).toEqual([
      {
        moduleKey: "apply-method",
        title: "行动方法",
        category: "method",
        conclusion: "行动结论。",
        webPath: "/collections/collection--abc123/explore/apply-method",
      },
      {
        moduleKey: "layered-view",
        title: "分层视角",
        category: "cross_book",
        conclusion: "分层结论。",
        webPath: "/collections/collection--abc123/explore/knowledge-canvas?preset=layered-view",
      },
      {
        moduleKey: "shared-question",
        title: "共同问题",
        category: "question",
        conclusion: "共同结论。",
        webPath: "/collections/collection--abc123/explore/knowledge-canvas?preset=shared-question",
      },
    ]);
  });

  it("omits full-graph, keeps single-book MethodChain modules offline, and rejects authored Canvas", () => {
    const fullGraph = entry({ presetKey: "full-graph", kind: "full-graph" });
    const method = entry({
      viewKey: "apply-method",
      presetKey: null,
      type: "method-chain",
      kind: null,
      title: "行动方法",
      conclusion: "行动结论。",
      priority: 2,
    });
    const multiBook = index([fullGraph, method]);
    const singleBook: ViewIndex = { ...multiBook, books: [multiBook.books[0]!] };
    expect(buildSkillModuleManifestEntries({ routeKey: singleBook.routeKey, viewIndex: singleBook, sourceBookCount: 1 })).toEqual([
      {
        moduleKey: "apply-method",
        title: "行动方法",
        category: "method",
        conclusion: "行动结论。",
        webPath: null,
      },
    ]);
    expect(() => buildSkillModuleManifestEntries({
      routeKey: singleBook.routeKey,
      viewIndex: index([fullGraph, entry({ presetKey: "question", kind: "common-question", conclusion: "结论。", priority: 2 })]),
      sourceBookCount: 1,
    })).toThrow(/single-book|Canvas/);
  });

  it("rejects mismatched routes, duplicate identities, and non-authored conclusions", () => {
    const valid = index([entry({}), entry({ presetKey: "question", kind: "common-question", conclusion: "结论。", priority: 2 })]);
    expect(() => buildSkillModuleManifestEntries({ routeKey: "other--abc123", viewIndex: valid, sourceBookCount: 2 })).toThrow(/routeKey/);
    expect(() => buildSkillModuleManifestEntries({ routeKey: valid.routeKey, viewIndex: index([entry({}), entry({}),]), sourceBookCount: 2 })).toThrow(/duplicate/);
    expect(() => buildSkillModuleManifestEntries({ routeKey: valid.routeKey, viewIndex: index([entry({ presetKey: "question", kind: "common-question", conclusion: null })]), sourceBookCount: 2 })).toThrow(/conclusion/);
  });
});
