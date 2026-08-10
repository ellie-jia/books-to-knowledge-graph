import { describe, expect, it } from "vitest";
import { parseWorkflowInvocation } from "./cli.js";

describe("P1-C profile/recuration CLI grammar", () => {
  it("accepts build profile and preserves standard as the coordinator default", () => {
    const explicit = parseWorkflowInvocation("build", ["--input", "books", "--skill-name", "generic", "--profile", "deep", "--workspace", "/tmp/work"]);
    expect(explicit).toMatchObject({ profile: "deep" });
    const implicit = parseWorkflowInvocation("build", ["--input", "books", "--skill-name", "generic", "--workspace", "/tmp/work"]);
    expect(implicit).not.toHaveProperty("profile");
  });

  it("accepts update recurate/profile and rejects them on resume", () => {
    expect(parseWorkflowInvocation("update", ["--target", "fixture-collection--f00001", "--profile", "quick", "--recurate", "--workspace", "/tmp/work"])).toMatchObject({ profile: "quick", recurate: true });
    expect(() => parseWorkflowInvocation("update", ["--resume", "run_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "--recurate", "--workspace", "/tmp/work"])).toThrow(/resume/);
    expect(() => parseWorkflowInvocation("build", ["--input", "books", "--skill-name", "generic", "--profile", "wide", "--workspace", "/tmp/work"])).toThrow();
  });
});

