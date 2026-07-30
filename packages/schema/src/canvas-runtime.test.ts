import { describe, expect, it } from "vitest";
import { canvasRuntimeGroupSchema } from "./canvas-runtime.js";

const semanticGroup = {
  id: "views-alpha/alpha-diagnosis",
  key: "alpha-diagnosis",
  bookKey: "views-alpha",
  parentGroupId: null,
  title: "停滞诊断与权限核验",
  order: 1,
  kind: "semantic",
  placement: null,
  nodeIds: ["n_abc123"],
};

describe("canvasRuntimeGroupSchema", () => {
  it("accepts a semantic leaf group with at least one node", () => {
    expect(canvasRuntimeGroupSchema.parse(semanticGroup)).toBeTruthy();
  });

  it("accepts an empty book container", () => {
    expect(
      canvasRuntimeGroupSchema.parse({ ...semanticGroup, kind: "book", nodeIds: [] }),
    ).toBeTruthy();
  });

  it("rejects a book container that holds nodes directly", () => {
    /** kind=book 是纯结构容器：知识节点只能挂在叶子分组上。 */
    expect(canvasRuntimeGroupSchema.safeParse({ ...semanticGroup, kind: "book" }).success).toBe(false);
  });

  it("rejects a non-book leaf group with no nodes", () => {
    expect(canvasRuntimeGroupSchema.safeParse({ ...semanticGroup, nodeIds: [] }).success).toBe(false);
  });

  it("accepts a system context group with a placement and no book or parent", () => {
    expect(
      canvasRuntimeGroupSchema.parse({
        ...semanticGroup,
        id: "system/context",
        key: "context",
        bookKey: null,
        kind: "context",
        placement: "context-periphery",
      }),
    ).toBeTruthy();
  });

  it("accepts a convergence group for synthesis nodes", () => {
    expect(
      canvasRuntimeGroupSchema.parse({
        ...semanticGroup,
        id: "system/convergence",
        key: "convergence",
        bookKey: null,
        kind: "convergence",
        placement: "below-convergence",
      }),
    ).toBeTruthy();
  });
});
