import { describe, expect, it } from "vitest";
import { validatePresentations } from "./validate-presentations.js";

describe("presentation validator", () => {
  it("rejects a one-book bridge view before publication", () => {
    expect(() => validatePresentations({ profile: "quick", bookKeys: ["alpha"], nodeRefs: new Set(), guideRefs: new Set(), views: [{ type: "local-bridges", title: "bridge", bridges: [] }] })).toThrow();
  });
});

