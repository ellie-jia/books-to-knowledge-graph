import { describe, expect, it } from "vitest";
import {
  scopedNodeRefSchema,
  scopedEdgeRefSchema,
  scopedSourceRefSchema,
  scopedGroupRefSchema,
  parseScopedRef,
  RESERVED_COLLECTION_SCOPE,
} from "./refs.js";

describe("scoped refs", () => {
  it("accepts book scope and the reserved collection scope", () => {
    expect(scopedNodeRefSchema.parse("advantage/suspend-core-dispute")).toBeTruthy();
    expect(scopedNodeRefSchema.parse("collection/deadlock-combined-workflow")).toBeTruthy();
  });

  it("rejects unqualified refs — there is no implicit single-match resolution", () => {
    expect(scopedNodeRefSchema.safeParse("suspend-core-dispute").success).toBe(false);
  });

  it("rejects ordinal or non-kebab local keys", () => {
    for (const ref of ["advantage/A1", "advantage/Suspend", "advantage/a--b", "Advantage/x"]) {
      expect(scopedNodeRefSchema.safeParse(ref).success).toBe(false);
    }
  });

  it("forbids the collection scope for group refs", () => {
    expect(scopedGroupRefSchema.parse("advantage/preparation")).toBeTruthy();
    expect(scopedGroupRefSchema.safeParse("collection/preparation").success).toBe(false);
  });

  it("shares one syntax across node, edge and source refs", () => {
    for (const schema of [scopedNodeRefSchema, scopedEdgeRefSchema, scopedSourceRefSchema]) {
      expect(schema.safeParse("harvard/identify-interests").success).toBe(true);
    }
  });

  it("splits a ref into scope and local key", () => {
    expect(parseScopedRef("advantage/suspend-core-dispute")).toEqual({
      scope: "advantage",
      localKey: "suspend-core-dispute",
    });
    expect(parseScopedRef("collection/x").scope).toBe(RESERVED_COLLECTION_SCOPE);
  });
});
