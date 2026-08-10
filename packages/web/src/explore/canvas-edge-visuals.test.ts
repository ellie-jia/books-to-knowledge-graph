import { describe, expect, it } from "vitest";
import { crossBookEdgeStrokeWidth, shouldShowCrossBookRelationLabel } from "./canvas-edge-visuals.js";

describe("crossBookEdgeStrokeWidth", () => {
  it("scales normally at 100% zoom and strengthens an active cross-book focus", () => {
    expect(crossBookEdgeStrokeWidth(1, false)).toBe(1.5);
    expect(crossBookEdgeStrokeWidth(1, true)).toBe(2);
  });

  it("protects a minimum screen width at the formal 50% fit zoom", () => {
    expect(crossBookEdgeStrokeWidth(0.5, false) * 0.5).toBe(1);
    expect(crossBookEdgeStrokeWidth(0.5, true) * 0.5).toBe(1.5);
  });

  it("caps the rendered width when the user zooms in", () => {
    expect(crossBookEdgeStrokeWidth(2, false) * 2).toBe(2);
    expect(crossBookEdgeStrokeWidth(2, true) * 2).toBe(2.5);
  });

  it("handles an uninitialized zero zoom without producing infinity", () => {
    expect(Number.isFinite(crossBookEdgeStrokeWidth(0, true))).toBe(true);
  });
});

describe("shouldShowCrossBookRelationLabel", () => {
  it("hides the label below the formal 50% fit zoom", () => {
    expect(shouldShowCrossBookRelationLabel(0)).toBe(false);
    expect(shouldShowCrossBookRelationLabel(0.1)).toBe(false);
    expect(shouldShowCrossBookRelationLabel(0.49)).toBe(false);
  });

  it("shows the label at and above the threshold", () => {
    expect(shouldShowCrossBookRelationLabel(0.5)).toBe(true);
    expect(shouldShowCrossBookRelationLabel(1)).toBe(true);
    expect(shouldShowCrossBookRelationLabel(2)).toBe(true);
  });
});
