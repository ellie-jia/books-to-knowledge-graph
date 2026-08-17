import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { derivedThemeDocumentSchema, scopedThemeKey } from "@bkg/schema";
import { hashCanonical } from "../fingerprint.js";
import { validateConnectionRetrievalFixture } from "./validate-connection-retrieval-fixture.js";
import {
  ConnectionThemePairBudgetExceededError,
  generateConnectionCandidates,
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
    expect(result.receipt.totalInputBytes).toBe(result.receipt.encodedInputBytes);
  });

  it("uses inverted lexical retrieval above the exhaustive threshold and preserves Agent supplements", () => {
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

    const result = generateConnectionCandidates({ documents, agentSupplement: supplement });

    expect(result.mode).toBe("retrieval");
    expect(result.receipt.crossBookThemePairCount).toBe(225);
    expect(result.candidates.some((candidate) => candidate.origin === "agent_supplement")).toBe(true);
    expect(result.documents).toHaveLength(30);
    expect(result.candidates.every((candidate) => candidate.themeRefs.every((ref) => scopedThemeKey(ref)))).toBe(true);
  });

  it("keeps Compiler retrieval facts authoritative when a supplement repeats the same pair", () => {
    const documents = [
      document("alpha", "first", "shared bridge"),
      document("beta", "second", "shared bridge"),
    ];
    const result = generateConnectionCandidates({
      documents,
      exhaustiveThemePairLimit: 0,
      agentSupplement: [{
        themeRefs: [
          { bookKey: "alpha", themeKey: "first" },
          { bookKey: "beta", themeKey: "second" },
        ],
        reason: "Agent confirms the already retrieved bridge",
      }],
    });

    expect(result.receipt.agentSupplementCount).toBe(1);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({ origin: "retrieval", supplementReason: null });
  });

  it("fails closed for malformed or out-of-scope supplements", () => {
    const documents = [document("alpha", "first", "alphaunique"), document("beta", "second", "betasolo")];
    expect(() => generateConnectionCandidates({
      documents,
      exhaustiveThemePairLimit: 0,
      agentSupplement: [{
        themeRefs: [{ bookKey: "gamma", themeKey: "missing" }, { bookKey: "beta", themeKey: "second" }],
        reason: "out of scope",
      }],
    })).toThrow(/不存在的主题文档/);
    expect(() => generateConnectionCandidates({
      documents,
      exhaustiveThemePairLimit: 0,
      agentSupplement: [{
        themeRefs: [{ bookKey: "alpha", themeKey: "first" }, { bookKey: "beta", themeKey: "second" }],
        reason: "",
      }],
    })).toThrow();
  });

  it("includes prior stage input in mode selection before exhaustive enumeration", () => {
    const documents = [
      document("alpha", "first", "alphaunique"),
      document("beta", "second", "betasolo"),
    ];
    const retrieval = generateConnectionCandidates({ documents, exhaustiveThemePairLimit: 0 });
    const result = generateConnectionCandidates({
      documents,
      priorInputBytes: 1,
      maxStageInputBytes: retrieval.receipt.encodedInputBytes + 1,
    });

    expect(result.mode).toBe("retrieval");
    expect(result.receipt.totalInputBytes).toBe(result.receipt.encodedInputBytes + 1);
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
    expect(retrieval.receipt.encodedInputBytes).toBeLessThan(exhaustive.receipt.encodedInputBytes);

    const result = generateConnectionCandidates({
      documents,
      maxStageInputBytes: retrieval.receipt.encodedInputBytes,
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
