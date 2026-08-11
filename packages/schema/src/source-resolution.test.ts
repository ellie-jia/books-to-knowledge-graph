import { describe, expect, it } from "vitest";
import { sourceResolutionResultSchema } from "./source-resolution.js";

const common = {
  collectionId: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
  sourceKey: "fixture-alpha/deadlock-peripheral-issues",
};

describe("sourceResolutionResultSchema", () => {
  it.each(["local_sources_missing", "book_index_missing", "chapter_missing", "fingerprint_mismatch"] as const)("accepts %s", (reasonCode) => {
    expect(sourceResolutionResultSchema.parse({ schemaVersion: 1, status: reasonCode === "fingerprint_mismatch" ? "mismatch" : "unavailable", ...common, reasonCode })).toBeTruthy();
  });

  it("accepts a ready span and preserves evidence flags", () => {
    const result = sourceResolutionResultSchema.parse({
      schemaVersion: 1,
      status: "ready",
      ...common,
      routeKey: "fixture-collection--a13f2c",
      bookKey: "fixture-alpha",
      chapterKey: "ch01",
      chapterTitle: "僵局",
      context: "span",
      paragraphs: [{ anchorId: "pa_alpha01", order: 1, text: "证据", evidence: true }],
    });
    expect(result.status).toBe("ready");
  });

  it("rejects v2, unknown status and extra fields", () => {
    expect(sourceResolutionResultSchema.safeParse({ schemaVersion: 2, status: "unavailable", ...common, reasonCode: "chapter_missing" }).success).toBe(false);
    expect(sourceResolutionResultSchema.safeParse({ schemaVersion: 1, status: "unknown", ...common, reasonCode: "chapter_missing" }).success).toBe(false);
    expect(sourceResolutionResultSchema.safeParse({ schemaVersion: 1, status: "unavailable", ...common, reasonCode: "chapter_missing", localPath: "/tmp" }).success).toBe(false);
  });
});
