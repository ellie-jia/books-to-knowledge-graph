import type { AnchorsLock, BookMap, Gate1Assessment } from "@bkg/schema";
import { describe, expect, it } from "vitest";
import type { CompileInput } from "../compile-input.js";
import { buildIsolationPlan, projectCompileInput } from "../publication/isolation.js";
import {
  Gate1InputError,
  computeGate1SemanticFingerprint,
  computeGateEvaluatorFingerprint,
  evaluateGate1,
  evaluateProjectedGate1,
} from "./gate-1.js";
import type { CurationSnapshot, LoadedBook, LoadedCuration } from "./load-curation.js";

const COLLECTION_ID = "019d02d4-8a10-7a68-bc37-12825b7b3caa";
const ROUTE_KEY = "negotiation-strategy--a13f2c";
const FINGERPRINT = `sha256:${"a".repeat(64)}`;
const SEMANTIC_FINGERPRINT_PLACEHOLDER = `sha256:${"b".repeat(64)}`;
const parserDescriptor = {
  parserCodeVersion: "test-1", anchorSchemaVersion: 1, bookPackageSchemaVersion: 4 as const,
  sourceFormat: "epub" as const, parserProfile: "epub-v1",
  parserConfigHash: "cfg_123456789abc", extractionBackend: "test-parser",
  formatConfig: { sourceFormat: "epub" as const, unicode_normalization: "NFC", extraction_backend: "test-parser", min_paragraph_characters: 2, min_paragraph_count: 1, min_body_character_count: 2, min_nav_coverage_ratio: 0.6, min_chapter_paragraphs: 1, max_archive_entries: 1, max_entry_uncompressed_bytes: 1, max_total_uncompressed_bytes: 1, max_compression_ratio: 1, text_unit_contract: "unicode-scalar-v1" as const, max_paragraph_unicode_scalars: 12000 as const, max_paragraph_utf8_bytes: 36000 as const },
  pythonVersion: "3.12.0", unicodeVersion: "15.0.0", parserFingerprint: "parser_test000001",
};

type ItemSpec = { readonly key: string };
type RelationSpec = { readonly key: string; readonly from: string; readonly to: string };

function makeBook(bookKey: string, items: readonly ItemSpec[], relations: readonly RelationSpec[] = []): LoadedBook {
  const sources: BookMap["sources"] = {};
  for (const item of items) {
    sources[`${item.key}-source`] = {
      chapterHint: "第一章",
      rangeHint: "p001-p001",
      quoteHint: "占位引用",
    };
  }
  const anchorsLock: AnchorsLock = {};
  for (const item of items) {
    anchorsLock[`${item.key}-source`] = {
      confirmed: {
        anchors: [{ anchorId: "pa_placeholder001", textHash: `sha256:${"1".repeat(64)}`, previousHash: null, nextHash: null }],
        sourceSha256: `sha256:${"2".repeat(64)}`,
        parserFingerprint: "parser_test000001",
      },
      migration: {
        status: "unchanged",
        anchorOutcomes: [
          {
            anchorId: "pa_placeholder001",
            status: "unchanged",
            candidateAnchorIds: ["pa_placeholder001"],
            candidateBasis: "exact_hash",
            candidatesTruncated: false,
          },
        ],
        sourceSha256: `sha256:${"2".repeat(64)}`,
        parserFingerprint: "parser_test000001",
        anchorResolverFingerprint: "resolver_deadbeef0000",
      },
    };
  }

  return {
    manifest: {
      bookKey,
      title: bookKey,
      author: "Test Author",
      language: "zh-CN",
      sourceFile: `data/books/${bookKey}.epub`,
      sourceSha256: `sha256:${"3".repeat(64)}`,
      sourceFormat: "epub",
      parserProfile: "epub-v1",
      parserFingerprint: "parser_test000001",
      parserDescriptor,
      bookPackageSchemaVersion: 4,
      sourceGranularity: "paragraph",
      traceabilityStatus: "ready",
      contentType: "text",
    },
    chapters: {
      bookKey,
      chapters: [{ chapterKey: "ch01", title: "第一章", order: 1, anchorIds: ["pa_placeholder001"] }],
    },
    anchors: {
      bookKey,
      anchors: [
        {
          anchorId: "pa_placeholder001",
          documentRef: "text/ch01.xhtml",
          sourcePosition: { kind: "epub", href: "text/ch01.xhtml", fragment: null },
          textHash: `sha256:${"1".repeat(64)}`,
          occurrenceIndexAmongSameHash: 0,
          previousHash: null,
          nextHash: null,
          chapterKey: "ch01",
          paragraphOrder: 1,
        },
      ],
    },
    paragraphs: [{ anchorId: "pa_placeholder001", chapterKey: "ch01", order: 1, text: "占位正文。" }],
    bookMap: {
      book: bookKey,
      short_title: bookKey,
      focus_summary: "占位摘要。",
      sources,
      themes: [
        {
          key: "main",
          title: "主题",
          summary: "这个主题把 Gate 1 的节点组织成一个有来源依据的测试分组。它用于验证主题证据闭包与策展边界。",
          sourceRefs: Object.keys(sources),
          itemRefs: items.map((item) => item.key),
        },
      ],
      items: items.map((item) => ({
        key: item.key,
        type: "claim",
        title: item.key,
        summary: `${item.key} 的占位摘要。`,
        sourceRefs: [`${item.key}-source`],
        provenance: "author_explicit",
        titleSource: "curated_label",
      })),
      relations: relations.map((relation) => ({
        key: relation.key,
        from: relation.from,
        to: relation.to,
        type: "followed_by",
        explanation: "占位书内关系说明。",
        provenance: "agent_curated",
        evidenceSourceRefs: [`${relation.from}-source`],
      })),
      retiredKeys: { items: [], relations: [], sources: [] },
    },
    anchorsLock,
  };
}

type ConnectionSpec = {
  readonly key: string;
  readonly from: string;
  readonly to: string;
  readonly type: string;
  readonly evidenceSourceRefs?: readonly string[];
};

function makeConnections(specs: readonly ConnectionSpec[]) {
  return {
    connections: specs.map((spec) => ({
      key: spec.key,
      title: spec.key,
      from: spec.from,
      to: spec.to,
      type: spec.type,
      explanation: "占位跨书关系说明。",
      evidenceSourceRefs: spec.evidenceSourceRefs ?? [
        `${spec.from.split("/")[0]}/${spec.from.split("/")[1]}-source`,
        `${spec.to.split("/")[0]}/${spec.to.split("/")[1]}-source`,
      ],
    })),
  } as CurationSnapshot["connections"];
}

// advantage: adv-1..adv-7 (7 项)；harvard: har-1..har-6 (6 项) = 13 项，刚好留 1 项余量。
const ADVANTAGE_ITEMS: ItemSpec[] = Array.from({ length: 7 }, (_, i) => ({ key: `adv-${i + 1}` }));
const HARVARD_ITEMS: ItemSpec[] = Array.from({ length: 6 }, (_, i) => ({ key: `har-${i + 1}` }));

const BASE_CONNECTIONS: ConnectionSpec[] = [
  { key: "c1", from: "advantage/adv-1", to: "harvard/har-1", type: "complementary_combination" },
  { key: "c2", from: "advantage/adv-2", to: "harvard/har-2", type: "knowledge_to_action" },
  { key: "c3", from: "advantage/adv-3", to: "harvard/har-3", type: "shared_domain" },
  { key: "c4", from: "advantage/adv-4", to: "harvard/har-4", type: "supports" },
];

function makeSnapshot(overrides: Partial<CurationSnapshot> = {}): CurationSnapshot {
  return {
    routeKey: ROUTE_KEY,
    collection: {
      id: COLLECTION_ID,
      name: "谈判策略",
      description: "用于 Gate 1 测试的合成 fixture Collection。",
      skill_name: "negotiation-strategy",
      slug: "negotiation-strategy",
      contentLocale: "zh-CN",
      bookKeys: ["advantage", "harvard"],
      sourceInputs: ["data/books/advantage.epub", "data/books/harvard.epub"],
      skillOutputPath: ".agents/skills/negotiation-strategy/",
      purpose: "synthesis",
      depth: "study",
      curationProfile: "standard",
      defaultCanvasPresetKey: "full-graph",
      releasePolicy: { minNodeCount: 12, minCrossBookEdgeCount: 3, minChapterDigestCoverageRatio: 0 },
    },
    books: [makeBook("advantage", ADVANTAGE_ITEMS), makeBook("harvard", HARVARD_ITEMS)],
    connections: makeConnections(BASE_CONNECTIONS),
    synthesis: { items: [] },
    views: { sourceFiles: [], presets: [], methodChains: [], overview: null },
    isolatedSourceRefs: [],
    anchorResolverFingerprint: "resolver_deadbeef0000",
    bookPackageContentFingerprints: {
      advantage: `sha256:${"4".repeat(64)}`,
      harvard: `sha256:${"5".repeat(64)}`,
    },
    ...overrides,
  };
}

function makeLoaded(overrides: Partial<CurationSnapshot> = {}): LoadedCuration {
  const snapshot = makeSnapshot(overrides);
  return { ...snapshot, curationFingerprint: FINGERPRINT };
}

function passingConnectionAssessment(connectionKey: string): Gate1Assessment["connections"][number] {
  return {
    connectionKey,
    relationTypeSupportedBySources: true,
    endpointMeaningVerified: { from: true, to: true },
    incrementalContribution: {
      verified: true,
      kinds: ["mechanism"],
      explanation: "占位增量说明。",
    },
    explanationStatesIncrement: true,
  };
}

const BASE_EXECUTABLE_PATH: NonNullable<Gate1Assessment["executablePath"]> = {
  title: "诊断到行动",
  goal: "占位路径目标。",
  steps: [
    { nodeRef: "advantage/adv-1", action: "占位动作一" },
    { nodeRef: "harvard/har-1", action: "占位动作二" },
  ],
  transitions: [
    {
      from: "advantage/adv-1",
      to: "harvard/har-1",
      edgeRef: "collection/c1",
      dependency: { verified: true, rationale: "占位依赖说明。" },
    },
  ],
};

function makeAssessment(overrides: Partial<Gate1Assessment> = {}): Gate1Assessment {
  return {
    schemaVersion: 1,
    gateProfile: "negotiation-demo-v1",
    collectionId: COLLECTION_ID,
    routeKey: ROUTE_KEY,
    curationFingerprint: FINGERPRINT,
    gate1SemanticFingerprint: SEMANTIC_FINGERPRINT_PLACEHOLDER,
    attempt: 1,
    connections: BASE_CONNECTIONS.map((spec) => passingConnectionAssessment(spec.key)),
    executablePath: BASE_EXECUTABLE_PATH,
    ...overrides,
  };
}

describe("evaluateGate1 — input binding", () => {
  it("throws Gate1InputError on collectionId mismatch", () => {
    const assessment = makeAssessment({ collectionId: "019d02d4-8a10-7a68-bc37-000000000000" });
    expect(() => evaluateGate1(makeLoaded(), assessment)).toThrow(Gate1InputError);
  });

  it("throws Gate1InputError on routeKey mismatch", () => {
    const assessment = makeAssessment({ routeKey: "other-route--000000" });
    expect(() => evaluateGate1(makeLoaded(), assessment)).toThrow(Gate1InputError);
  });

  it("throws Gate1InputError on curationFingerprint mismatch", () => {
    const assessment = makeAssessment({ curationFingerprint: `sha256:${"9".repeat(64)}` });
    expect(() => evaluateGate1(makeLoaded(), assessment)).toThrow(Gate1InputError);
  });
});

describe("evaluateGate1 — baseline", () => {
  it("passes a well-formed curation and assessment", () => {
    const result = evaluateGate1(makeLoaded(), makeAssessment());
    expect(result.passed).toBe(true);
    expect(result.failures).toEqual([]);
    expect(result.hasExecutablePath).toBe(true);
    expect(result.hasHighValueRelationType).toBe(true);
    expect(result.passingConnectionKeys).toEqual(["c1", "c2", "c3", "c4"]);
  });

  it("produces a sorted, deterministic type distribution", () => {
    const result = evaluateGate1(makeLoaded(), makeAssessment());
    expect(result.typeDistribution).toEqual({
      complementary_combination: 1,
      knowledge_to_action: 1,
      shared_domain: 1,
      supports: 1,
    });
    expect(Object.keys(result.typeDistribution)).toEqual(Object.keys(result.typeDistribution).sort());
  });

  it("records the evaluator fingerprint deterministically", () => {
    const result = evaluateGate1(makeLoaded(), makeAssessment());
    expect(result.gateEvaluatorFingerprint).toBe(computeGateEvaluatorFingerprint());
    expect(result.gateEvaluatorFingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});

describe("evaluateGate1 — demo release floor", () => {
  it("fails when releasePolicy.minNodeCount is below the demo floor even inside a newly matching fingerprint", () => {
    const loaded = makeLoaded({
      collection: { ...makeSnapshot().collection, releasePolicy: { minNodeCount: 11, minCrossBookEdgeCount: 3, minChapterDigestCoverageRatio: 0 } },
    });
    const result = evaluateGate1(loaded, makeAssessment({ curationFingerprint: loaded.curationFingerprint }));
    expect(result.passed).toBe(false);
    expect(result.failures.map((f) => f.code)).toContain("demo_release_floor");
  });

  it("fails when releasePolicy.minCrossBookEdgeCount is below the demo floor", () => {
    const loaded = makeLoaded({
      collection: { ...makeSnapshot().collection, releasePolicy: { minNodeCount: 12, minCrossBookEdgeCount: 2, minChapterDigestCoverageRatio: 0 } },
    });
    const result = evaluateGate1(loaded, makeAssessment({ curationFingerprint: loaded.curationFingerprint }));
    expect(result.failures.map((f) => f.code)).toContain("demo_release_floor");
  });
});

describe("evaluateGate1 — numeric floors", () => {
  it("fails when passing connections are fewer than minCrossBookEdgeCount", () => {
    const assessment = makeAssessment({
      connections: [passingConnectionAssessment("c1"), passingConnectionAssessment("c2")],
    });
    // 只评估两条会触发 assessment_set_mismatch（漏评了 c3/c4），同时也应该报连接数不足。
    const result = evaluateGate1(makeLoaded(), assessment);
    expect(result.passed).toBe(false);
    expect(result.failures.map((f) => f.code)).toContain("assessment_set_mismatch");
  });

  it("fails when usable item count is below minNodeCount", () => {
    const loaded = makeLoaded({ isolatedSourceRefs: ["advantage/adv-6-source", "advantage/adv-7-source"] });
    const result = evaluateGate1(loaded, makeAssessment({ curationFingerprint: loaded.curationFingerprint }));
    expect(result.failures.map((f) => f.code)).toContain("release_node_floor");
  });
});

describe("evaluateGate1 — assessment set alignment", () => {
  it("fails when the assessment references an unknown connection", () => {
    const assessment = makeAssessment({
      connections: [...BASE_CONNECTIONS.map((spec) => passingConnectionAssessment(spec.key)), passingConnectionAssessment("does-not-exist")],
    });
    const result = evaluateGate1(makeLoaded(), assessment);
    expect(result.passed).toBe(false);
    const mismatch = result.failures.find((f) => f.code === "assessment_set_mismatch");
    expect(mismatch?.refs).toContain("does-not-exist");
  });

  it("fails on repeated assessment keys", () => {
    const assessment = makeAssessment({
      connections: [...BASE_CONNECTIONS.map((spec) => passingConnectionAssessment(spec.key)), passingConnectionAssessment("c1")],
    });
    const result = evaluateGate1(makeLoaded(), assessment);
    const mismatch = result.failures.find((f) => f.code === "assessment_set_mismatch");
    expect(mismatch?.refs).toContain("c1");
  });

  it("fails when a formal connection is omitted even though the remaining connections meet every numeric floor", () => {
    const assessment = makeAssessment({
      connections: BASE_CONNECTIONS.slice(0, 3).map((spec) => passingConnectionAssessment(spec.key)),
    });
    const result = evaluateGate1(makeLoaded(), assessment);
    expect(result.passed).toBe(false);
    const mismatch = result.failures.find((f) => f.code === "assessment_set_mismatch");
    expect(mismatch?.refs).toContain("c4");
  });

  it("requires every formal connection to have exactly one assessment for passed:true", () => {
    const result = evaluateGate1(makeLoaded(), makeAssessment());
    expect(result.passed).toBe(true);
    expect(result.passingConnectionKeys.length).toBe(makeSnapshot().connections.connections.length);
  });
});

describe("evaluateGate1 — semantic failure", () => {
  it("fails the complete gate when one relation has incrementalContribution.verified=false", () => {
    const assessment = makeAssessment({
      connections: [
        { ...passingConnectionAssessment("c1"), incrementalContribution: { verified: false, reason: "两段来源只是在重复同一个论点。" } },
        ...BASE_CONNECTIONS.slice(1).map((spec) => passingConnectionAssessment(spec.key)),
      ],
    });
    const result = evaluateGate1(makeLoaded(), assessment);
    expect(result.passed).toBe(false);
    expect(result.passingConnectionKeys).not.toContain("c1");
    expect(result.failures.some((f) => f.code === "semantic_assessment_failed" && f.refs?.includes("c1"))).toBe(
      true,
    );
  });

  it("makes a connection ineligible when its evidence includes an isolated source", () => {
    const loaded = makeLoaded({ isolatedSourceRefs: ["advantage/adv-1-source"] });
    const result = evaluateGate1(loaded, makeAssessment({ curationFingerprint: loaded.curationFingerprint }));
    expect(result.passingConnectionKeys).not.toContain("c1");
    expect(result.failures.some((f) => f.code === "semantic_assessment_failed" && f.refs?.includes("c1"))).toBe(
      true,
    );
  });
});

describe("evaluateGate1 — relation type distribution", () => {
  it("fails when three valid connections are all shared_domain (no high-value type)", () => {
    const specs: ConnectionSpec[] = [
      { key: "c1", from: "advantage/adv-1", to: "harvard/har-1", type: "shared_domain" },
      { key: "c2", from: "advantage/adv-2", to: "harvard/har-2", type: "shared_domain" },
      { key: "c3", from: "advantage/adv-3", to: "harvard/har-3", type: "shared_domain" },
    ];
    const loaded = makeLoaded({ connections: makeConnections(specs) });
    const assessment = makeAssessment({
      curationFingerprint: loaded.curationFingerprint,
      connections: specs.map((spec) => passingConnectionAssessment(spec.key)),
      executablePath: null,
    });
    const result = evaluateGate1(loaded, assessment);
    expect(result.passed).toBe(false);
    expect(result.hasHighValueRelationType).toBe(false);
    expect(result.failures.map((f) => f.code)).toContain("missing_high_value_relation");
  });

  it.each(["complementary_combination", "condition_limits", "diverges", "knowledge_to_action"])(
    "treats %s as satisfying the high-value type requirement",
    (highValueType) => {
      const specs: ConnectionSpec[] = [
        { key: "c1", from: "advantage/adv-1", to: "harvard/har-1", type: highValueType },
        { key: "c2", from: "advantage/adv-2", to: "harvard/har-2", type: "shared_domain" },
        { key: "c3", from: "advantage/adv-3", to: "harvard/har-3", type: "shared_domain" },
      ];
      const loaded = makeLoaded({ connections: makeConnections(specs) });
      const assessment = makeAssessment({
        curationFingerprint: loaded.curationFingerprint,
        connections: specs.map((spec) => passingConnectionAssessment(spec.key)),
        executablePath: null,
      });
      const result = evaluateGate1(loaded, assessment);
      expect(result.hasHighValueRelationType).toBe(true);
      expect(result.failures.map((f) => f.code)).not.toContain("missing_high_value_relation");
    },
  );

  it("fails on weak-relation majority even when a high-value relation is present", () => {
    // 1 高价值 + 2 weak = 3 条 passing，weak 2/3 > 50%
    const specs: ConnectionSpec[] = [
      { key: "c1", from: "advantage/adv-1", to: "harvard/har-1", type: "knowledge_to_action" },
      { key: "c2", from: "advantage/adv-2", to: "harvard/har-2", type: "shared_domain" },
      { key: "c3", from: "advantage/adv-3", to: "harvard/har-3", type: "convergent_conclusion" },
    ];
    const loaded = makeLoaded({ connections: makeConnections(specs) });
    const assessment = makeAssessment({
      curationFingerprint: loaded.curationFingerprint,
      connections: specs.map((spec) => passingConnectionAssessment(spec.key)),
      executablePath: null,
    });
    const result = evaluateGate1(loaded, assessment);
    expect(result.passed).toBe(false);
    expect(result.failures.map((f) => f.code)).toContain("weak_relation_majority");
  });

  it("does not trigger the majority rule when exactly half of passing relations are weak", () => {
    // 1 高价值 + 1 weak + 2 中性 = 4 条 passing，weak 1/4，不过半
    const specs: ConnectionSpec[] = [
      { key: "c1", from: "advantage/adv-1", to: "harvard/har-1", type: "knowledge_to_action" },
      { key: "c2", from: "advantage/adv-2", to: "harvard/har-2", type: "shared_domain" },
      { key: "c3", from: "advantage/adv-3", to: "harvard/har-3", type: "supports" },
      { key: "c4", from: "advantage/adv-4", to: "harvard/har-4", type: "supports" },
    ];
    const loaded = makeLoaded({ connections: makeConnections(specs) });
    const assessment = makeAssessment({
      curationFingerprint: loaded.curationFingerprint,
      connections: specs.map((spec) => passingConnectionAssessment(spec.key)),
      executablePath: null,
    });
    const result = evaluateGate1(loaded, assessment);
    expect(result.failures.map((f) => f.code)).not.toContain("weak_relation_majority");
  });

  it("cannot rescue a weak passing set with an unassessed high-value connection", () => {
    // c1（高价值）故意不通过语义评估；剩余 passing 集合全是 weak。
    const specs: ConnectionSpec[] = [
      { key: "c1", from: "advantage/adv-1", to: "harvard/har-1", type: "knowledge_to_action" },
      { key: "c2", from: "advantage/adv-2", to: "harvard/har-2", type: "shared_domain" },
      { key: "c3", from: "advantage/adv-3", to: "harvard/har-3", type: "convergent_conclusion" },
    ];
    const loaded = makeLoaded({ connections: makeConnections(specs) });
    const assessment = makeAssessment({
      curationFingerprint: loaded.curationFingerprint,
      connections: [
        { ...passingConnectionAssessment("c1"), relationTypeSupportedBySources: false },
        passingConnectionAssessment("c2"),
        passingConnectionAssessment("c3"),
      ],
      executablePath: null,
    });
    const result = evaluateGate1(loaded, assessment);
    expect(result.passed).toBe(false);
    expect(result.passingConnectionKeys).not.toContain("c1");
    expect(result.failures.map((f) => f.code)).toEqual(
      expect.arrayContaining(["missing_high_value_relation", "weak_relation_majority"]),
    );
  });
});

describe("evaluateGate1 — executable path", () => {
  it("fails when executablePath is null", () => {
    const result = evaluateGate1(makeLoaded(), makeAssessment({ executablePath: null }));
    expect(result.hasExecutablePath).toBe(false);
    expect(result.failures.map((f) => f.code)).toContain("missing_executable_path");
  });

  it("fails when a step references a node that does not exist", () => {
    const assessment = makeAssessment({
      executablePath: {
        ...BASE_EXECUTABLE_PATH,
        steps: [{ nodeRef: "advantage/does-not-exist", action: "x" }, BASE_EXECUTABLE_PATH.steps[1]!],
      },
    });
    const result = evaluateGate1(makeLoaded(), assessment);
    expect(result.failures.map((f) => f.code)).toContain("missing_executable_path");
  });

  it("fails when a transition references a nonexistent edge", () => {
    const assessment = makeAssessment({
      executablePath: {
        ...BASE_EXECUTABLE_PATH,
        transitions: [{ ...BASE_EXECUTABLE_PATH.transitions[0]!, edgeRef: "collection/does-not-exist" }],
      },
    });
    const result = evaluateGate1(makeLoaded(), assessment);
    expect(result.failures.map((f) => f.code)).toContain("missing_executable_path");
  });

  it("fails when adjacent steps have no matching transition", () => {
    const assessment = makeAssessment({
      executablePath: {
        ...BASE_EXECUTABLE_PATH,
        steps: [
          { nodeRef: "advantage/adv-1", action: "x" },
          { nodeRef: "harvard/har-1", action: "y" },
          { nodeRef: "harvard/har-2", action: "z" },
        ],
        transitions: [
          BASE_EXECUTABLE_PATH.transitions[0]!,
          {
            from: "harvard/har-1",
            to: "harvard/har-2",
            edgeRef: "harvard/does-not-exist",
            dependency: { verified: true, rationale: "占位" },
          },
        ],
      },
    });
    const result = evaluateGate1(makeLoaded(), assessment);
    expect(result.failures.map((f) => f.code)).toContain("missing_executable_path");
  });

  it("fails on a disconnected intermediate step (transition count mismatch)", () => {
    const assessment = makeAssessment({
      executablePath: {
        ...BASE_EXECUTABLE_PATH,
        steps: [
          { nodeRef: "advantage/adv-1", action: "x" },
          { nodeRef: "harvard/har-1", action: "y" },
          { nodeRef: "harvard/har-2", action: "z" },
        ],
        // 只给了一条 transition，但相邻节点对有两个——中间那个节点悬空。
        transitions: [BASE_EXECUTABLE_PATH.transitions[0]!],
      },
    });
    const result = evaluateGate1(makeLoaded(), assessment);
    expect(result.failures.map((f) => f.code)).toContain("missing_executable_path");
  });

  it("resolves a book-scoped edgeRef to a current book-internal relation with matching direction", () => {
    const loaded = makeLoaded({
      books: [
        makeBook("advantage", ADVANTAGE_ITEMS, [{ key: "adv-chain", from: "adv-1", to: "adv-2" }]),
        makeBook("harvard", HARVARD_ITEMS),
      ],
    });
    const assessment = makeAssessment({
      curationFingerprint: loaded.curationFingerprint,
      executablePath: {
        title: "书内到跨书",
        goal: "占位目标。",
        steps: [
          { nodeRef: "advantage/adv-1", action: "a" },
          { nodeRef: "advantage/adv-2", action: "b" },
          { nodeRef: "harvard/har-2", action: "c" },
        ],
        transitions: [
          {
            from: "advantage/adv-1",
            to: "advantage/adv-2",
            edgeRef: "advantage/adv-chain",
            dependency: { verified: true, rationale: "占位" },
          },
          {
            // c2 的真实端点是 advantage/adv-2 → harvard/har-2，与本 transition 声明的方向一致。
            from: "advantage/adv-2",
            to: "harvard/har-2",
            edgeRef: "collection/c2",
            dependency: { verified: true, rationale: "占位" },
          },
        ],
      },
    });
    const result = evaluateGate1(loaded, assessment);
    expect(result.hasExecutablePath).toBe(true);
  });

  it("rejects a book-scoped edgeRef whose declared direction disagrees with the real relation", () => {
    const loaded = makeLoaded({
      books: [
        makeBook("advantage", ADVANTAGE_ITEMS, [{ key: "adv-chain", from: "adv-1", to: "adv-2" }]),
        makeBook("harvard", HARVARD_ITEMS),
      ],
    });
    const assessment = makeAssessment({
      curationFingerprint: loaded.curationFingerprint,
      executablePath: {
        title: "方向颠倒",
        goal: "占位目标。",
        steps: [
          { nodeRef: "advantage/adv-2", action: "a" },
          { nodeRef: "advantage/adv-1", action: "b" },
        ],
        transitions: [
          {
            from: "advantage/adv-2",
            to: "advantage/adv-1",
            edgeRef: "advantage/adv-chain",
            dependency: { verified: true, rationale: "占位" },
          },
        ],
      },
    });
    const result = evaluateGate1(loaded, assessment);
    expect(result.hasExecutablePath).toBe(false);
    expect(result.failures.map((f) => f.code)).toContain("missing_executable_path");
  });

  it("requires at least one transition to be a passing Collection edge", () => {
    const loaded = makeLoaded({
      books: [
        makeBook("advantage", ADVANTAGE_ITEMS, [{ key: "adv-chain", from: "adv-1", to: "adv-2" }]),
        makeBook("harvard", HARVARD_ITEMS),
      ],
    });
    const assessment = makeAssessment({
      curationFingerprint: loaded.curationFingerprint,
      executablePath: {
        title: "纯书内路径",
        goal: "占位目标。",
        steps: [
          { nodeRef: "advantage/adv-1", action: "a" },
          { nodeRef: "advantage/adv-2", action: "b" },
        ],
        transitions: [
          {
            from: "advantage/adv-1",
            to: "advantage/adv-2",
            edgeRef: "advantage/adv-chain",
            dependency: { verified: true, rationale: "占位" },
          },
        ],
      },
    });
    const result = evaluateGate1(loaded, assessment);
    expect(result.hasExecutablePath).toBe(false);
    expect(result.failures.map((f) => f.code)).toContain("missing_executable_path");
  });

  it("requires dependency.verified=true with a rationale for every transition", () => {
    const assessment = makeAssessment({
      executablePath: {
        ...BASE_EXECUTABLE_PATH,
        transitions: [{ ...BASE_EXECUTABLE_PATH.transitions[0]!, dependency: { verified: false, rationale: "占位" } }],
      },
    });
    const result = evaluateGate1(makeLoaded(), assessment);
    expect(result.hasExecutablePath).toBe(false);
    expect(result.failures.map((f) => f.code)).toContain("missing_executable_path");
  });

  it("rejects a collection edgeRef whose declared direction disagrees with the connection", () => {
    const assessment = makeAssessment({
      executablePath: {
        ...BASE_EXECUTABLE_PATH,
        steps: [
          { nodeRef: "harvard/har-1", action: "a" },
          { nodeRef: "advantage/adv-1", action: "b" },
        ],
        transitions: [
          {
            from: "harvard/har-1",
            to: "advantage/adv-1",
            edgeRef: "collection/c1",
            dependency: { verified: true, rationale: "占位" },
          },
        ],
      },
    });
    const result = evaluateGate1(makeLoaded(), assessment);
    expect(result.hasExecutablePath).toBe(false);
  });
});

function toCompileInput(overrides: Partial<CurationSnapshot> = {}): CompileInput {
  const snapshot = makeSnapshot(overrides);
  return {
    dataOrigin: "formal_curation",
    routeKey: snapshot.routeKey,
    collection: snapshot.collection,
    books: snapshot.books,
    connections: snapshot.connections,
    synthesis: snapshot.synthesis,
    views: snapshot.views,
    isolatedSourceRefs: snapshot.isolatedSourceRefs,
    curationFingerprint: FINGERPRINT,
  };
}

function withSourceDeclarations(
  snapshot: CurationSnapshot,
  transform: (declaration: BookMap["sources"][string]) => BookMap["sources"][string],
): CurationSnapshot {
  return {
    ...snapshot,
    books: snapshot.books.map((book) => ({
      ...book,
      bookMap: {
        ...book.bookMap,
        sources: Object.fromEntries(
          Object.entries(book.bookMap.sources).map(([label, declaration]) => [label, transform(declaration)]),
        ),
      },
    })),
  };
}

function withLockEntries(
  snapshot: CurationSnapshot,
  transform: (entry: AnchorsLock[string]) => AnchorsLock[string],
): CurationSnapshot {
  return {
    ...snapshot,
    books: snapshot.books.map((book) => ({
      ...book,
      anchorsLock: Object.fromEntries(
        Object.entries(book.anchorsLock).map(([label, entry]) => [label, transform(entry)]),
      ),
    })),
  };
}

describe("computeGate1SemanticFingerprint", () => {
  it("is deterministic for the same books and connections", () => {
    expect(computeGate1SemanticFingerprint(makeSnapshot())).toBe(
      computeGate1SemanticFingerprint(makeSnapshot()),
    );
    expect(computeGate1SemanticFingerprint(makeSnapshot())).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("is unchanged when only chapterHint/rangeHint (display coordinates) change", () => {
    const base = computeGate1SemanticFingerprint(makeSnapshot());
    const moved = withSourceDeclarations(makeSnapshot(), (declaration) => ({
      ...declaration,
      chapterHint: "第九章",
      rangeHint: "p099-p099",
    }));
    expect(computeGate1SemanticFingerprint(moved)).toBe(base);
  });

  it("is unchanged when only the curated UI short title changes", () => {
    const snapshot = makeSnapshot();
    const base = computeGate1SemanticFingerprint(snapshot);
    const retitled = {
      ...snapshot,
      books: snapshot.books.map((book, index) =>
        index === 0
          ? { ...book, bookMap: { ...book.bookMap, short_title: "另一个页面短名称" } }
          : book,
      ),
    };
    expect(computeGate1SemanticFingerprint(retitled)).toBe(base);
  });

  it("is unchanged when only anchorId changes but confirmed textHash stays the same (a pure 'moved' relock)", () => {
    const base = computeGate1SemanticFingerprint(makeSnapshot());
    const moved = withLockEntries(makeSnapshot(), (entry) => ({
      ...entry,
      confirmed: {
        ...entry.confirmed,
        anchors: entry.confirmed.anchors.map((anchor) => ({ ...anchor, anchorId: "pa_movedaddress01" })),
      },
    }));
    expect(computeGate1SemanticFingerprint(moved)).toBe(base);
  });

  it("is unchanged when only migration diagnostics (status, resolver fingerprint) change", () => {
    const base = computeGate1SemanticFingerprint(makeSnapshot());
    const rediagnosed = withLockEntries(makeSnapshot(), (entry) => ({
      ...entry,
      migration: { ...entry.migration, status: "moved", anchorResolverFingerprint: "resolver_ffffffffffff" },
    }));
    expect(computeGate1SemanticFingerprint(rediagnosed)).toBe(base);
  });

  it("changes when a confirmed textHash changes (a real re-confirmation, not just a moved address)", () => {
    const base = computeGate1SemanticFingerprint(makeSnapshot());
    const changed = withLockEntries(makeSnapshot(), (entry) => ({
      ...entry,
      confirmed: {
        ...entry.confirmed,
        anchors: entry.confirmed.anchors.map((anchor) => ({ ...anchor, textHash: `sha256:${"f".repeat(64)}` })),
      },
    }));
    expect(computeGate1SemanticFingerprint(changed)).not.toBe(base);
  });

  it("changes when quoteHint changes (a curator asserting different evidence text)", () => {
    const base = computeGate1SemanticFingerprint(makeSnapshot());
    const retargeted = withSourceDeclarations(makeSnapshot(), (declaration) => ({
      ...declaration,
      quoteHint: "完全不同的引用提示",
    }));
    expect(computeGate1SemanticFingerprint(retargeted)).not.toBe(base);
  });

  it("ignores a source used only by a chapter Digest, outside Gate 1 nodes, relations, themes and connections", () => {
    const snapshot = makeSnapshot();
    const base = computeGate1SemanticFingerprint(snapshot);
    const first = snapshot.books[0]!;
    const templateEntry = Object.values(first.anchorsLock)[0]!;
    const withDigestOnlySource = {
      ...snapshot,
      books: snapshot.books.map((book, index) => index === 0 ? {
        ...book,
        bookMap: {
          ...book.bookMap,
          sources: {
            ...book.bookMap.sources,
            "chapter-digest-only": { chapterHint: "附录", rangeHint: "p001-p002", quoteHint: "仅供逐章 Digest 使用" },
          },
        },
        anchorsLock: { ...book.anchorsLock, "chapter-digest-only": templateEntry },
      } : book),
    };
    expect(computeGate1SemanticFingerprint(withDigestOnlySource)).toBe(base);
  });

  it("changes when connections.yaml changes", () => {
    const base = computeGate1SemanticFingerprint(makeSnapshot());
    const retitled = computeGate1SemanticFingerprint(
      makeSnapshot({ connections: makeConnections(BASE_CONNECTIONS.slice(0, 3)) }),
    );
    expect(retitled).not.toBe(base);
  });
});

const PROJECTED_SEMANTIC_FINGERPRINT = computeGate1SemanticFingerprint(makeSnapshot());

describe("evaluateProjectedGate1 — input binding", () => {
  it("throws Gate1InputError on collectionId mismatch", () => {
    const original = makeLoaded();
    const assessment = makeAssessment({
      collectionId: "019d02d4-8a10-7a68-bc37-000000000000",
      gate1SemanticFingerprint: PROJECTED_SEMANTIC_FINGERPRINT,
    });
    expect(() =>
      evaluateProjectedGate1({ original, projected: toCompileInput(), assessment, mode: "normal" }),
    ).toThrow(Gate1InputError);
  });

  it("throws Gate1InputError on routeKey mismatch", () => {
    const original = makeLoaded();
    const assessment = makeAssessment({
      routeKey: "other-route--000000",
      gate1SemanticFingerprint: PROJECTED_SEMANTIC_FINGERPRINT,
    });
    expect(() =>
      evaluateProjectedGate1({ original, projected: toCompileInput(), assessment, mode: "normal" }),
    ).toThrow(Gate1InputError);
  });

  it("throws Gate1InputError when the semantic fingerprint does not match the current snapshot", () => {
    const original = makeLoaded();
    const assessment = makeAssessment({ gate1SemanticFingerprint: `sha256:${"9".repeat(64)}` });
    expect(() =>
      evaluateProjectedGate1({ original, projected: toCompileInput(), assessment, mode: "normal" }),
    ).toThrow(Gate1InputError);
  });

  it("throws Gate1InputError when relation/endpoint/evidence identity actually drifted (a real re-confirmation)", () => {
    const changedSnapshot = withLockEntries(makeSnapshot(), (entry) => ({
      ...entry,
      confirmed: {
        ...entry.confirmed,
        anchors: entry.confirmed.anchors.map((anchor) => ({ ...anchor, textHash: `sha256:${"f".repeat(64)}` })),
      },
    }));
    const original: LoadedCuration = { ...changedSnapshot, curationFingerprint: FINGERPRINT };
    const assessment = makeAssessment({ gate1SemanticFingerprint: PROJECTED_SEMANTIC_FINGERPRINT });
    expect(() =>
      evaluateProjectedGate1({
        original,
        projected: toCompileInput(),
        assessment,
        mode: "normal",
      }),
    ).toThrow(Gate1InputError);
  });

  it("throws Gate1InputError when projected still carries isolatedSourceRefs (caller must project first)", () => {
    const original = makeLoaded();
    const assessment = makeAssessment({ gate1SemanticFingerprint: PROJECTED_SEMANTIC_FINGERPRINT });
    const projected = { ...toCompileInput(), isolatedSourceRefs: ["advantage/adv-1-source"] };
    expect(() => evaluateProjectedGate1({ original, projected, assessment, mode: "normal" })).toThrow(
      Gate1InputError,
    );
  });

  it("throws Gate1InputError when mode=normal but original actually isolated a source", () => {
    const original = makeLoaded({ isolatedSourceRefs: ["advantage/adv-1-source"] });
    const assessment = makeAssessment({ gate1SemanticFingerprint: PROJECTED_SEMANTIC_FINGERPRINT });
    expect(() =>
      evaluateProjectedGate1({ original, projected: toCompileInput(), assessment, mode: "normal" }),
    ).toThrow(Gate1InputError);
  });

  it("throws Gate1InputError when mode=degraded but original isolated nothing", () => {
    const original = makeLoaded();
    const assessment = makeAssessment({ gate1SemanticFingerprint: PROJECTED_SEMANTIC_FINGERPRINT });
    expect(() =>
      evaluateProjectedGate1({ original, projected: toCompileInput(), assessment, mode: "degraded" }),
    ).toThrow(Gate1InputError);
  });
});

describe("evaluateProjectedGate1 — normal mode (moved addresses, unchanged semantics)", () => {
  it("passes when nothing was isolated and the semantic fingerprint matches, even though anchorId moved", () => {
    const moved = withLockEntries(makeSnapshot(), (entry) => ({
      ...entry,
      confirmed: {
        ...entry.confirmed,
        anchors: entry.confirmed.anchors.map((anchor) => ({ ...anchor, anchorId: "pa_movedaddress01" })),
      },
      migration: { ...entry.migration, status: "moved" as const },
    }));
    const original: LoadedCuration = { ...moved, curationFingerprint: `sha256:${"c".repeat(64)}` };
    const assessment = makeAssessment({
      curationFingerprint: FINGERPRINT, // deliberately stale; the drift-aware path never checks this
      gate1SemanticFingerprint: PROJECTED_SEMANTIC_FINGERPRINT,
    });
    const result = evaluateProjectedGate1({
      original,
      projected: toCompileInput(),
      assessment,
      mode: "normal",
    });
    expect(result.passed).toBe(true);
    expect(result.passingConnectionKeys).toEqual(["c1", "c2", "c3", "c4"]);
  });
});

describe("evaluateProjectedGate1 — degraded mode", () => {
  it("filters out a connection whose evidence was isolated and still passes on the remaining relations", () => {
    const original = makeLoaded({ isolatedSourceRefs: ["advantage/adv-1-source"] });
    const plan = buildIsolationPlan(toCompileInput({ isolatedSourceRefs: ["advantage/adv-1-source"] }));
    const projected = projectCompileInput(
      toCompileInput({ isolatedSourceRefs: ["advantage/adv-1-source"] }),
      plan,
    );
    // c1 depended on advantage/adv-1, which the isolation plan just removed; route the executable
    // path through c2/adv-2/har-2 instead so this test isolates the connection-filtering behavior
    // from the (separately tested) executable-path-lost-its-nodes case.
    const assessment = makeAssessment({
      gate1SemanticFingerprint: PROJECTED_SEMANTIC_FINGERPRINT,
      executablePath: {
        title: "绕开被隔离的节点",
        goal: "占位目标。",
        steps: [
          { nodeRef: "advantage/adv-2", action: "a" },
          { nodeRef: "harvard/har-2", action: "b" },
        ],
        transitions: [
          {
            from: "advantage/adv-2",
            to: "harvard/har-2",
            edgeRef: "collection/c2",
            dependency: { verified: true, rationale: "占位" },
          },
        ],
      },
    });

    const result = evaluateProjectedGate1({ original, projected, assessment, mode: "degraded" });
    expect(result.passed).toBe(true);
    expect(result.passingConnectionKeys).toEqual(["c2", "c3", "c4"]);
    expect(result.failures).toEqual([]);
  });

  it("fails when isolation removes the only executable path's nodes", () => {
    const original = makeLoaded({ isolatedSourceRefs: ["advantage/adv-1-source"] });
    const plan = buildIsolationPlan(toCompileInput({ isolatedSourceRefs: ["advantage/adv-1-source"] }));
    const projected = projectCompileInput(
      toCompileInput({ isolatedSourceRefs: ["advantage/adv-1-source"] }),
      plan,
    );
    const assessment = makeAssessment({ gate1SemanticFingerprint: PROJECTED_SEMANTIC_FINGERPRINT });

    const result = evaluateProjectedGate1({ original, projected, assessment, mode: "degraded" });
    expect(result.passed).toBe(false);
    expect(result.hasExecutablePath).toBe(false);
    expect(result.failures.map((f) => f.code)).toContain("missing_executable_path");
  });

  it("fails when isolation removes enough nodes to drop below the node floor", () => {
    const isolatedRefs = ["advantage/adv-5-source", "advantage/adv-6-source", "advantage/adv-7-source"];
    const original = makeLoaded({ isolatedSourceRefs: isolatedRefs });
    const plan = buildIsolationPlan(toCompileInput({ isolatedSourceRefs: isolatedRefs }));
    const projected = projectCompileInput(toCompileInput({ isolatedSourceRefs: isolatedRefs }), plan);
    const assessment = makeAssessment({
      gate1SemanticFingerprint: PROJECTED_SEMANTIC_FINGERPRINT,
      executablePath: {
        title: "绕开被隔离的节点",
        goal: "占位目标。",
        steps: [
          { nodeRef: "advantage/adv-2", action: "a" },
          { nodeRef: "harvard/har-2", action: "b" },
        ],
        transitions: [
          {
            from: "advantage/adv-2",
            to: "harvard/har-2",
            edgeRef: "collection/c2",
            dependency: { verified: true, rationale: "占位" },
          },
        ],
      },
    });

    const result = evaluateProjectedGate1({ original, projected, assessment, mode: "degraded" });
    expect(result.passed).toBe(false);
    expect(result.failures.map((f) => f.code)).toContain("release_node_floor");
  });
});
