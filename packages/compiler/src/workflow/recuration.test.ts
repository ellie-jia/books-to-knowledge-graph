import { describe, expect, it } from "vitest";
import { assertProfileTransition, classifyRecuration, recurationRequiredStages } from "./recuration.js";

describe("semantic recuration precedence", () => {
  it("does not turn source changes into a second recuration confirmation", () => {
    expect(classifyRecuration({ sourceChanged: true, descriptorChanged: true, explicitRecurate: true })).toBe("source_changes");
    expect(classifyRecuration({ sourceChanged: false, descriptorChanged: true, explicitRecurate: false })).toBe("awaiting_recuration_confirmation");
    expect(classifyRecuration({ sourceChanged: false, descriptorChanged: false, explicitRecurate: false })).toBe("no_changes");
  });
  it("derives a narrower stage closure for profile-only drift", () => {
    expect(recurationRequiredStages({ digestContractChanged: false })).toEqual(["book-maps", "connections", "presentations", "guides", "quality-review"]);
    expect(() => assertProfileTransition("standard", "standard")).toThrow();
  });
});

