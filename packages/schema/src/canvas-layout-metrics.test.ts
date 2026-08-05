import { describe, expect, it } from "vitest";
import {
  CANVAS_CENTER_NODE_SIZE_PX,
  CANVAS_CONTAINER_PADDING_PX,
  CANVAS_FIT_PADDING_PX,
  CANVAS_GROUP_PADDING_PX,
  CANVAS_NODE_SIZE_PX,
} from "./canvas-layout-metrics.js";

function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

describe("canvas-layout-metrics", () => {
  it("fixes the CanvasNode box at 260x96 CSS px", () => {
    expect(CANVAS_NODE_SIZE_PX).toEqual({ width: 260, height: 96 });
  });

  it("fixes the radial center topic box at 160x64 CSS px", () => {
    expect(CANVAS_CENTER_NODE_SIZE_PX).toEqual({ width: 160, height: 64 });
  });

  it("fixes the fit padding at 48 CSS px", () => {
    expect(CANVAS_FIT_PADDING_PX).toBe(48);
  });

  it("fixes group boundary padding at 20 CSS px", () => {
    expect(CANVAS_GROUP_PADDING_PX).toBe(20);
    expect(CANVAS_GROUP_PADDING_PX).toBeLessThan(CANVAS_FIT_PADDING_PX);
  });

  it("uses a smaller 12px expansion for parent containers", () => {
    expect(CANVAS_CONTAINER_PADDING_PX).toBe(12);
    expect(CANVAS_CONTAINER_PADDING_PX).toBeLessThan(CANVAS_GROUP_PADDING_PX);
  });

  it("only exposes positive integer dimensions", () => {
    expect(isPositiveInteger(CANVAS_NODE_SIZE_PX.width)).toBe(true);
    expect(isPositiveInteger(CANVAS_NODE_SIZE_PX.height)).toBe(true);
    expect(isPositiveInteger(CANVAS_CENTER_NODE_SIZE_PX.width)).toBe(true);
    expect(isPositiveInteger(CANVAS_CENTER_NODE_SIZE_PX.height)).toBe(true);
    expect(isPositiveInteger(CANVAS_CONTAINER_PADDING_PX)).toBe(true);
    expect(isPositiveInteger(CANVAS_FIT_PADDING_PX)).toBe(true);
    expect(isPositiveInteger(CANVAS_GROUP_PADDING_PX)).toBe(true);
  });

  it("does not import any node: builtin (browser-safe entry point)", async () => {
    const modulePath = new URL("./canvas-layout-metrics.ts", import.meta.url);
    const source = await import("node:fs/promises").then((fs) => fs.readFile(modulePath, "utf8"));
    expect(source).not.toMatch(/from\s+["']node:/);
    expect(source).not.toMatch(/require\(["']node:/);
  });
});
