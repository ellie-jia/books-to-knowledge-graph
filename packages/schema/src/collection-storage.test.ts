import { describe, expect, it } from "vitest";
import {
  collectionBuildBookSchema,
  collectionBuildManifestSchema,
  collectionCurrentPointerSchema,
} from "./collection-storage.js";

const VALID_SHA256 = "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const VALID_PACKAGE_ID = "pkg_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const VALID_OCCURRENCE_ID = "occ_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const VALID_BUILD_ID = "build_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const VALID_COLLECTION_ID = "019c1e7a-4db2-7a68-bc37-12825b7b3c9a";
const VALID_ROUTE_KEY = "negotiation-strategy--a13f2c";

function pointer() {
  return {
    schemaVersion: 1 as const,
    collectionId: VALID_COLLECTION_ID,
    routeKey: VALID_ROUTE_KEY,
    buildId: VALID_BUILD_ID,
    manifestHash: VALID_SHA256,
  };
}

function buildBook() {
  return {
    bookKey: "advantage",
    relativePath: "books/advantage.epub",
    sourceSha256: VALID_SHA256,
    sourceFormat: "epub" as const,
    parserProfile: "epub-v4",
    parserFingerprint: VALID_SHA256,
    packageId: VALID_PACKAGE_ID,
    packageTreeHash: VALID_SHA256,
    occurrenceId: VALID_OCCURRENCE_ID,
  };
}

function manifest() {
  return {
    schemaVersion: 1 as const,
    collectionId: VALID_COLLECTION_ID,
    routeKey: VALID_ROUTE_KEY,
    curationDescriptorFingerprint: VALID_SHA256,
    sourceInputs: ["books"],
    books: [buildBook(), { ...buildBook(), bookKey: "harvard" }],
    artifacts: { authority: VALID_SHA256, runtime: VALID_SHA256, skill: VALID_SHA256 },
    validation: { passed: true as const, checkedRules: ["evidence", "runtime-schema"] },
  };
}

describe("collectionCurrentPointerSchema", () => {
  it("binds one current pointer to exact build bytes", () => {
    expect(collectionCurrentPointerSchema.parse(pointer())).toEqual(pointer());
    expect(collectionCurrentPointerSchema.safeParse({ ...pointer(), manifestHash: "bad" }).success).toBe(false);
  });
});

describe("collectionBuildBookSchema", () => {
  it("keeps source and package identity explicit", () => {
    const book = collectionBuildBookSchema.parse(buildBook());
    expect(book.sourceSha256).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(book.packageId).toMatch(/^pkg_[0-9a-f]{64}$/);
    expect(book.occurrenceId).toMatch(/^occ_[0-9a-f]{64}$/);
    expect(collectionBuildBookSchema.safeParse({ ...buildBook(), occurrenceId: undefined }).success).toBe(false);
    expect(collectionBuildBookSchema.safeParse({ ...buildBook(), bookKey: "../escape" }).success).toBe(false);
  });

  it("records an optional source-reuse decision without requiring it of existing builds", () => {
    expect(collectionBuildBookSchema.parse(buildBook()).sourceReuseDecision).toBeUndefined();
    expect(collectionBuildBookSchema.parse({ ...buildBook(), sourceReuseDecision: "reuse_explicitly" }).sourceReuseDecision).toBe(
      "reuse_explicitly",
    );
    expect(collectionBuildBookSchema.safeParse({ ...buildBook(), sourceReuseDecision: "kept" }).success).toBe(false);
  });
});

describe("collectionBuildManifestSchema", () => {
  it("accepts a manifest with sorted, unique book references", () => {
    expect(collectionBuildManifestSchema.safeParse(manifest()).success).toBe(true);
  });

  it("rejects books that are not sorted by bookKey", () => {
    const unsorted = { ...manifest(), books: [{ ...buildBook(), bookKey: "harvard" }, buildBook()] };
    expect(collectionBuildManifestSchema.safeParse(unsorted).success).toBe(false);
  });

  it("rejects a manifest that embeds its own buildId", () => {
    expect(collectionBuildManifestSchema.safeParse({ ...manifest(), buildId: VALID_BUILD_ID }).success).toBe(false);
  });
});
