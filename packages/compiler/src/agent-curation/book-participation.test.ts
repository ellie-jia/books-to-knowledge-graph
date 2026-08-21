import { describe, expect, it } from "vitest";
import { loadShippedOutcome } from "./incident-fixture.js";
import { computeBookParticipation } from "./book-participation.js";

const CANDIDATE_COUNTS = {
  advantage: 42,
  harvard: 40,
  negotiation: 12,
} as const;

describe("computeBookParticipation", () => {
  it("reproduces the incident outcome with asymmetric isolation", () => {
    const shipped = loadShippedOutcome();

    const result = computeBookParticipation({
      collectionBookKeys: shipped.collectionBookKeys,
      acceptedConnections: shipped.acceptedConnections,
      candidateCountsByBook: CANDIDATE_COUNTS,
    });

    expect(result.byBook).toEqual({
      advantage: 11,
      harvard: 11,
      negotiation: 0,
    });
    expect(result.candidateCountsByBook).toEqual(CANDIDATE_COUNTS);
    expect(result.isolatedBookKeys).toEqual(["negotiation"]);
    expect(result.asymmetric).toBe(true);
    expect(Object.keys(result)).toEqual([
      "byBook",
      "candidateCountsByBook",
      "isolatedBookKeys",
      "asymmetric",
    ]);
    expect("waiver" in result).toBe(false);
  });

  it("accepts an all-zero multi-book collection without marking it asymmetric", () => {
    const result = computeBookParticipation({
      collectionBookKeys: ["advantage", "harvard", "negotiation"],
      acceptedConnections: [],
      candidateCountsByBook: {
        advantage: 0,
        harvard: 0,
        negotiation: 0,
      },
    });

    expect(result.byBook).toEqual({
      advantage: 0,
      harvard: 0,
      negotiation: 0,
    });
    expect(result.isolatedBookKeys).toEqual(["advantage", "harvard", "negotiation"]);
    expect(result.asymmetric).toBe(false);
  });

  it("does not report isolation for a single-book collection", () => {
    const result = computeBookParticipation({
      collectionBookKeys: ["solo"],
      acceptedConnections: [{
        key: "solo-self-loop",
        from: "solo/method-a",
        to: "solo/method-b",
      }],
      candidateCountsByBook: { solo: 3 },
    });

    expect(result.byBook).toEqual({ solo: 1 });
    expect(result.isolatedBookKeys).toEqual([]);
    expect(result.asymmetric).toBe(false);
  });

  it("rejects candidateCountsByBook key mismatches", () => {
    expect(() => computeBookParticipation({
      collectionBookKeys: ["advantage", "harvard", "negotiation"],
      acceptedConnections: [],
      candidateCountsByBook: {
        advantage: 42,
        harvard: 40,
      },
    })).toThrow(/candidateCountsByBook keys do not match collectionBookKeys/);
  });

  it("rejects negative candidate counts", () => {
    expect(() => computeBookParticipation({
      collectionBookKeys: ["advantage", "harvard"],
      acceptedConnections: [],
      candidateCountsByBook: {
        advantage: -1,
        harvard: 0,
      },
    })).toThrow(/non-negative safe integer/);
  });

  it("rejects accepted endpoints outside the collection", () => {
    expect(() => computeBookParticipation({
      collectionBookKeys: ["advantage", "harvard"],
      acceptedConnections: [{
        key: "outside-endpoint",
        from: "advantage/method-a",
        to: "negotiation/method-b",
      }],
      candidateCountsByBook: {
        advantage: 1,
        harvard: 1,
      },
    })).toThrow(/acceptedConnections\[0\]\.to endpoint book 不属于当前 collection：negotiation/);
  });
});
