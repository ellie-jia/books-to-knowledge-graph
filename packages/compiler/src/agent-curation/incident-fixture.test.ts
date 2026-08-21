import { describe, expect, it } from "vitest";
import { loadShippedBookMap, loadShippedOutcome } from "./incident-fixture.js";

const expectedAcceptedConnections = [
  { key: "contract-drafting-vs-process-control", from: "advantage/advantage-ch29-method", to: "harvard/control-the-process-item" },
  { key: "culture-validation-vs-empathy", from: "advantage/advantage-ch48-method", to: "harvard/empathy-cuban-missile-crisis-item" },
  { key: "focus-problem-vs-separate-people", from: "advantage/advantage-ch33-method", to: "harvard/harvard-ch18-method" },
  { key: "impasse-third-party-vs-empathy", from: "advantage/impasse-third-party-item", to: "harvard/empathy-cuban-missile-crisis-item" },
  { key: "information-gathering-to-icap", from: "advantage/information-gathering-item", to: "harvard/icap-analysis-item" },
  { key: "mediation-choice-vs-process-reset", from: "advantage/advantage-ch35-method", to: "harvard/harvard-ch12-method" },
  { key: "opening-anchor-vs-early-framing", from: "advantage/high-opening-item", to: "harvard/first-mover-framing-item" },
  { key: "set-aside-and-audience-framing", from: "advantage/deadlock-set-aside-item", to: "harvard/audience-behind-the-table-item" },
  { key: "stalemate-momentum-and-process-control", from: "advantage/stalemate-rebuild-momentum-item", to: "harvard/control-the-process-item" },
  { key: "time-pressure-vs-next-step", from: "advantage/advantage-ch38-method", to: "harvard/harvard-ch10-method" },
  { key: "wording-signals-vs-strategic-ambiguity", from: "advantage/advantage-ch50-method", to: "harvard/strategic-ambiguity-item" },
] as const;

describe("2026-08-17 incident fixture", () => {
  it("parses as a real BookMap with all twelve items", () => {
    const map = loadShippedBookMap();
    expect(map.book).toBe("negotiation");
    expect(map.items).toHaveLength(12);
    expect(map.themes).toHaveLength(1);
    expect(map.relations).toHaveLength(0);
    expect(Object.keys(map.sources)).toHaveLength(12);
    expect(map.themes[0]!.itemRefs).toHaveLength(12);
  });

  it("has a theme summary of two sentences", () => {
    const summary = loadShippedBookMap().themes[0]!.summary;
    expect(summary.split("。").filter((part) => part.trim().length > 0)).toHaveLength(2);
  });

  it("reproduces the identical-summary shape that drives repeated_boilerplate", () => {
    expect(new Set(loadShippedBookMap().items.map((item) => item.summary)).size).toBe(1);
  });

  it("reproduces the chapter-numbered placeholder titles", () => {
    for (const [index, item] of loadShippedBookMap().items.entries()) {
      expect(item.title).toBe(`谈判第${index + 1}章核心概念`);
    }
  });

  it("validates the outcome fixture through a Schema rather than a cast", () => {
    const outcome = loadShippedOutcome();
    expect(outcome.collectionBookKeys).toEqual(["advantage", "harvard", "negotiation"]);
    expect(outcome.acceptedConnections).toEqual(expectedAcceptedConnections);
    expect(outcome.candidateCounts).toEqual({
      "advantage-harvard": 35,
      "advantage-negotiation": 7,
      "harvard-negotiation": 5,
    });
    expect(outcome.negotiationCandidateCount).toBe(12);
  });
});
