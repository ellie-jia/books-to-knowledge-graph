import { describe, expect, it } from "vitest";
import { createVerifiedPublishedSnapshot, servePublishedSnapshot } from "./serve-snapshot.js";

describe("serve snapshot", () => {
  it("exports locked snapshot and serving entry points", () => {
    expect(createVerifiedPublishedSnapshot).toBeTypeOf("function");
    expect(servePublishedSnapshot).toBeTypeOf("function");
  });
});
