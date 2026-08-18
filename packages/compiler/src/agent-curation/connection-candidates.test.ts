import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { derivedThemeDocumentSchema, scopedThemeKey } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { validateConnectionRetrievalFixture } from "./validate-connection-retrieval-fixture.js";
import {
  ConnectionThemePairBudgetExceededError,
  encodeConnectionCandidateArtifact,
  generateConnectionCandidates,
  mergeConnectionSupplements,
} from "./connection-candidates.js";

const FIXTURE_URL = new URL("../../../../fixtures/p1c/connection-retrieval-golden.json", import.meta.url);
function document(bookKey: string, themeKey: string, searchText: string) {
  const content = {
    themeRef: { bookKey, themeKey },
    title: themeKey,
    summary: themeKey,
    itemRefs: [`${bookKey}/${themeKey}-item`],
    sourceRefs: [`${bookKey}/${themeKey}-source`],
    searchText,
  } as const;
  return derivedThemeDocumentSchema.parse({ ...content, documentHash: hashCanonical(content) });
}

describe("generateConnectionCandidates", () => {
  it("enumerates every cross-book theme pair in exhaustive mode with one document per theme", () => {
    const documents = [
      document("alpha", "first", "first theme"),
      document("alpha", "second", "second theme"),
      document("beta", "first", "first theme"),
    ];
    const result = generateConnectionCandidates({ documents });

    expect(result.mode).toBe("exhaustive");
    expect(result.candidates).toHaveLength(2);
    expect(result.documents).toEqual(documents);
    expect(new Set(result.documents.map((entry) => scopedThemeKey(entry.themeRef))).size).toBe(3);
    expect(result.candidates[0]).not.toHaveProperty("document");
    expect(result.receipt.themeDocumentRefs).toEqual([
      { bookKey: "alpha", themeKey: "first" },
      { bookKey: "alpha", themeKey: "second" },
      { bookKey: "beta", themeKey: "first" },
    ]);
    const exact = encodeConnectionCandidateArtifact({
      mode: result.mode,
      documents: result.documents,
      candidates: result.candidates,
      crossBookThemePairCount: result.receipt.crossBookThemePairCount,
      priorInputBytes: 0,
      stageInputBudgetBytes: result.receipt.stageInputBudgetBytes,
      totalInputBudgetBytes: result.receipt.totalInputBudgetBytes,
      agentSupplementCount: result.receipt.agentSupplementCount,
    });
    expect(result.receipt.totalInputBytes).toBe(exact.bytes);
  });

  it("uses inverted lexical retrieval above the exhaustive threshold, then merges Agent supplements", () => {
    const documents = Array.from({ length: 15 }, (_, index) => [
      document("alpha", `alpha-${index}`, `alpha ${index}`),
      document("beta", `beta-${index}`, `beta ${index}`),
    ]).flat();
    const supplement = [{
      themeRefs: [
        { bookKey: "alpha", themeKey: "alpha-0" },
        { bookKey: "beta", themeKey: "beta-14" },
      ] as const,
      reason: "Agent identified a cross-book bridge",
    }];

    const result = generateConnectionCandidates({ documents });
    const merged = mergeConnectionSupplements(result.candidates, supplement, result.documents);

    expect(result.mode).toBe("retrieval");
    expect(result.receipt.crossBookThemePairCount).toBe(225);
    expect(result.receipt.agentSupplementCount).toBe(0);
    expect(merged.some((candidate) => candidate.origin === "agent_supplement")).toBe(true);
    expect(result.documents).toHaveLength(30);
    expect(result.candidates.every((candidate) => candidate.themeRefs.every((ref) => scopedThemeKey(ref)))).toBe(true);
  });

  it("rejects a supplement that repeats a deterministic retrieval pair", () => {
    const documents = [
      document("alpha", "first", "shared rare bridge"),
      document("beta", "second", "shared rare bridge"),
    ];
    const generated = generateConnectionCandidates({ documents, exhaustiveThemePairLimit: 0 });
    expect(() => mergeConnectionSupplements(generated.candidates, [{
        themeRefs: [
          { bookKey: "alpha", themeKey: "first" },
          { bookKey: "beta", themeKey: "second" },
        ],
        reason: "Agent confirms the already retrieved bridge",
      }], generated.documents)).toThrow(/确定性候选重复/);
  });

  it("fails closed for malformed or out-of-scope supplements", () => {
    const documents = [document("alpha", "first", "alphaunique"), document("beta", "second", "betasolo")];
    const generated = generateConnectionCandidates({ documents, exhaustiveThemePairLimit: 0 });
    expect(() => mergeConnectionSupplements(generated.candidates, [{
        themeRefs: [{ bookKey: "gamma", themeKey: "missing" }, { bookKey: "beta", themeKey: "second" }],
        reason: "out of scope",
      }], generated.documents)).toThrow(/不存在的主题文档/);
    expect(() => mergeConnectionSupplements(generated.candidates, [{
        themeRefs: [{ bookKey: "alpha", themeKey: "first" }, { bookKey: "beta", themeKey: "second" }],
        reason: "",
      }], generated.documents)).toThrow();
  });

  it("rejects a supplement when exhaustive candidates already cover the pair", () => {
    const documents = [document("alpha", "first", "alpha unique"), document("beta", "second", "beta unique")];
    const generated = generateConnectionCandidates({ documents });
    expect(() => mergeConnectionSupplements(generated.candidates, [{
        themeRefs: [{ bookKey: "alpha", themeKey: "first" }, { bookKey: "beta", themeKey: "second" }],
        reason: "redundant exhaustive pair",
      }], generated.documents)).toThrow(/确定性候选重复/);
  });

  it("sorts supplement candidates by code points, independent of locale", () => {
    const documents = [
      document("alpha", "c", "q"),
      document("zulu", "a", "r"),
      document("eclair", "b", "s"),
    ];
    const result = generateConnectionCandidates({ documents, exhaustiveThemePairLimit: 0 });
    const merged = mergeConnectionSupplements(result.candidates, [
        { themeRefs: [{ bookKey: "alpha", themeKey: "c" }, { bookKey: "eclair", themeKey: "b" }], reason: "plain bridge" },
        { themeRefs: [{ bookKey: "alpha", themeKey: "c" }, { bookKey: "zulu", themeKey: "a" }], reason: "plain bridge" },
      ], result.documents);

    expect(merged.map((candidate) => candidate.themeRefs.map(scopedThemeKey).join("|"))).toEqual([
      "alpha/c|eclair/b",
      "alpha/c|zulu/a",
    ]);
  });

  it("includes prior stage input in mode selection before exhaustive enumeration", () => {
    const documents = [
      document("alpha", "first", "alphaunique"),
      document("beta", "second", "betasolo"),
    ];
    const retrieval = generateConnectionCandidates({ documents, exhaustiveThemePairLimit: 0 });
    const retrievalArtifact = encodeConnectionCandidateArtifact({
      mode: retrieval.mode,
      documents: retrieval.documents,
      candidates: retrieval.candidates,
      crossBookThemePairCount: retrieval.receipt.crossBookThemePairCount,
      priorInputBytes: 0,
      stageInputBudgetBytes: 10_000,
      totalInputBudgetBytes: 10_000,
      agentSupplementCount: retrieval.receipt.agentSupplementCount,
    });
    const result = generateConnectionCandidates({
      documents,
      priorInputBytes: 1,
      maxStageInputBytes: retrievalArtifact.bytes + 50,
    });

    expect(result.mode).toBe("retrieval");
    const exact = encodeConnectionCandidateArtifact({
      mode: result.mode,
      documents: result.documents,
      candidates: result.candidates,
      crossBookThemePairCount: result.receipt.crossBookThemePairCount,
      priorInputBytes: 1,
      stageInputBudgetBytes: retrievalArtifact.bytes + 50,
      totalInputBudgetBytes: result.receipt.totalInputBudgetBytes,
      agentSupplementCount: result.receipt.agentSupplementCount,
    });
    expect(result.receipt.totalInputBytes).toBe(exact.totalInputBytes);
  });

  it("uses exact newline-terminated artifact bytes at the exhaustive boundary", () => {
    const documents = [
      document("alpha", "first", "alphaunique"),
      document("beta", "second", "betasolo"),
    ];
    let boundary = 16_777_216;
    for (let iteration = 0; iteration < 8; iteration += 1) {
      const probe = generateConnectionCandidates({ documents, maxStageInputBytes: boundary, maxTotalInputBytes: boundary });
      const encoded = encodeConnectionCandidateArtifact({
        mode: probe.mode,
        documents: probe.documents,
        candidates: probe.candidates,
        crossBookThemePairCount: probe.receipt.crossBookThemePairCount,
        priorInputBytes: 0,
        stageInputBudgetBytes: boundary,
        totalInputBudgetBytes: boundary,
        agentSupplementCount: probe.receipt.agentSupplementCount,
      });
      if (encoded.bytes === boundary) break;
      boundary = encoded.bytes;
    }

    const atBoundary = generateConnectionCandidates({ documents, maxStageInputBytes: boundary, maxTotalInputBytes: boundary });
    const exact = encodeConnectionCandidateArtifact({
      mode: atBoundary.mode,
      documents: atBoundary.documents,
      candidates: atBoundary.candidates,
      crossBookThemePairCount: atBoundary.receipt.crossBookThemePairCount,
      priorInputBytes: 0,
      stageInputBudgetBytes: boundary,
      totalInputBudgetBytes: boundary,
      agentSupplementCount: atBoundary.receipt.agentSupplementCount,
    });
    const belowBoundary = generateConnectionCandidates({ documents, maxStageInputBytes: boundary - 1, maxTotalInputBytes: boundary - 1 });

    expect(atBoundary.mode).toBe("exhaustive");
    expect(belowBoundary.mode).toBe("retrieval");
    expect(exact.bytes).toBe(boundary);
    expect(atBoundary.receipt.totalInputBytes).toBe(exact.bytes);
    expect(exact.contents!.endsWith("\n")).toBe(true);
    expect(Buffer.byteLength(exact.contents!, "utf8")).toBe(exact.bytes);
  });

  it("uses the frozen fixture as a deterministic retrieval oracle", async () => {
    const fixture = validateConnectionRetrievalFixture(JSON.parse(await readFile(FIXTURE_URL, "utf8")) as unknown);
    const phrases: Record<string, string> = {
      "urban-balcony-gardening/water-observation": "water observation continuously",
      "soil-ecosystems/moisture-observation": "water observation continuously",
      "urban-balcony-gardening/harvest-feedback": "action feedback adjustment",
      "soil-ecosystems/disturbance-recovery": "action feedback adjustment",
      "urban-balcony-gardening/rotation-and-companion-planting": "system cycle",
      "soil-ecosystems/root-microbes": "root microbes",
    };
    const documents = Object.entries(phrases).map(([key, searchText]) => {
      const [bookKey, themeKey] = key.split("/");
      return document(bookKey!, themeKey!, searchText);
    });
    const result = generateConnectionCandidates({ documents, exhaustiveThemePairLimit: 1 });
    const candidatePairs = result.candidates.map((candidate) => candidate.themeRefs.map(scopedThemeKey).join("|"));
    const expectedPairs = fixture.cases
      .filter((entry) => entry.expected === "positive")
      .map((entry) => [scopedThemeKey(entry.left.themeRef), scopedThemeKey(entry.right.themeRef)].sort().join("|"))
      .sort();

    expect(result.mode).toBe("retrieval");
    expect(candidatePairs).toEqual(expectedPairs);
    expect(candidatePairs).not.toContain(["urban-balcony-gardening/rotation-and-companion-planting", "soil-ecosystems/root-microbes"].sort().join("|"));
  });

  it("uses overlapping CJK bigrams and drops corpus-wide features before recall", () => {
    const documents = [
      document("alpha", "first", "观察反馈调整"),
      document("beta", "second", "观察反馈循环"),
      document("gamma", "third", "观察反馈记录"),
      document("delta", "fourth", "完全无关内容"),
      document("epsilon", "fifth", "另一独立主题"),
      document("zeta", "sixth", "额外独立主题"),
      document("eta", "seventh", "继续独立主题"),
      document("theta", "eighth", "最后独立主题"),
    ];
    const result = generateConnectionCandidates({ documents, exhaustiveThemePairLimit: 0 });

    expect(result.mode).toBe("retrieval");
    // “观察/察反/反馈” occurs in three of eight documents and is therefore above max(2, floor(.3N)).
    expect(result.candidates.some((candidate) => candidate.themeRefs.some((ref) => ref.bookKey === "alpha"))).toBe(false);
  });

  it("switches from exhaustive to retrieval for a stage-sized input, then blocks structurally without truncation", () => {
    const documents = [
      document("alpha", "first", "shared words"),
      document("beta", "second", "shared words"),
    ];

    expect(() => generateConnectionCandidates({
      documents,
      maxStageInputBytes: 1,
      maxTotalInputBytes: 10_000,
    })).toThrow(ConnectionThemePairBudgetExceededError);
    try {
      generateConnectionCandidates({ documents, maxStageInputBytes: 1, maxTotalInputBytes: 10_000 });
    } catch (error) {
      expect(error).toMatchObject({ code: "connection_theme_pair_budget_exceeded", stage: "connections" });
    }
  });

  it("falls back to retrieval when only the exhaustive encoding crosses the stage budget", () => {
    const documents = [
      document("alpha", "first", "alphaone"),
      document("beta", "second", "betatwo"),
    ];
    const retrieval = generateConnectionCandidates({ documents, exhaustiveThemePairLimit: 0 });
    const exhaustive = generateConnectionCandidates({ documents });
    const retrievalArtifact = encodeConnectionCandidateArtifact({
      mode: retrieval.mode,
      documents: retrieval.documents,
      candidates: retrieval.candidates,
      crossBookThemePairCount: retrieval.receipt.crossBookThemePairCount,
      priorInputBytes: 0,
      stageInputBudgetBytes: 10_000,
      totalInputBudgetBytes: 10_000,
      agentSupplementCount: retrieval.receipt.agentSupplementCount,
    });
    const exhaustiveArtifact = encodeConnectionCandidateArtifact({
      mode: exhaustive.mode,
      documents: exhaustive.documents,
      candidates: exhaustive.candidates,
      crossBookThemePairCount: exhaustive.receipt.crossBookThemePairCount,
      priorInputBytes: 0,
      stageInputBudgetBytes: 10_000,
      totalInputBudgetBytes: 10_000,
      agentSupplementCount: exhaustive.receipt.agentSupplementCount,
    });
    expect(retrievalArtifact.bytes).toBeLessThan(exhaustiveArtifact.bytes);

    const result = generateConnectionCandidates({
      documents,
      maxStageInputBytes: retrievalArtifact.bytes + 50,
    });
    expect(result.mode).toBe("retrieval");
    expect(result.candidates).toHaveLength(0);
  });

  it("blocks on the total budget instead of silently dropping candidates", () => {
    const documents = [document("alpha", "first", "shared words"), document("beta", "second", "shared words")];
    expect(() => generateConnectionCandidates({ documents, maxTotalInputBytes: 1 })).toThrow(
      /connection_theme_pair_budget_exceeded|total.*budget/i,
    );
  });
});
