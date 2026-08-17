import { describe, expect, it } from "vitest";
import {
  CONNECTIONS_CONTRACT_VERSION,
  EXHAUSTIVE_THEME_PAIR_LIMIT,
  MAX_CONNECTION_RETRIEVAL_UTF8_BYTES,
  derivedThemeDocumentSchema,
  scopedPriorRefSchema,
  scopedThemeKey,
  scopedThemeRefSchema,
  themeDocumentCatalogSchema,
} from "./connection-retrieval.js";

const SHA = `sha256:${"a".repeat(64)}`;
const OVERSIZED_UTF8 = "界".repeat(Math.floor(MAX_CONNECTION_RETRIEVAL_UTF8_BYTES / 3) + 1);

describe("connection retrieval contract", () => {
  it("defines bounded, scoped refs and one document per scoped theme", () => {
    expect(CONNECTIONS_CONTRACT_VERSION).toBe("2.0.0");
    expect(EXHAUSTIVE_THEME_PAIR_LIMIT).toBe(200);
    expect(scopedThemeRefSchema.safeParse({ bookKey: "alpha", themeKey: "shared" }).success).toBe(true);
    expect(scopedPriorRefSchema.safeParse({ routeKey: "route-a--a00001", connectionKey: "same", connectionHash: SHA }).success).toBe(true);

    const document = {
      themeRef: { bookKey: "alpha", themeKey: "shared" },
      title: "Shared theme",
      summary: "A durable summary.",
      itemRefs: ["alpha/item"],
      sourceRefs: ["alpha/source"],
      searchText: "durable retrieval terms",
      documentHash: SHA,
    };
    expect(derivedThemeDocumentSchema.safeParse(document).success).toBe(true);
    expect(derivedThemeDocumentSchema.safeParse({ ...document, itemRefs: ["beta/item"] }).success).toBe(false);
    expect(derivedThemeDocumentSchema.safeParse({ ...document, sourceRefs: ["beta/source"] }).success).toBe(false);
    expect(derivedThemeDocumentSchema.safeParse({ ...document, searchText: OVERSIZED_UTF8 }).success).toBe(false);
    expect(scopedThemeKey(document.themeRef)).toBe("alpha/shared");

    const catalog = {
      schemaVersion: 1 as const,
      runId: "run-1",
      curationRequestHash: SHA,
      collectionBookKeys: ["alpha"],
      documents: [document, { ...document, themeRef: { bookKey: "alpha", themeKey: "other" } }],
      priorConnections: [],
      priorAuthoritySnapshotHash: SHA,
      catalogHash: SHA,
    };
    expect(themeDocumentCatalogSchema.safeParse(catalog).success).toBe(true);
    expect(themeDocumentCatalogSchema.safeParse({ ...catalog, documents: [document, document] }).success).toBe(false);
    expect(themeDocumentCatalogSchema.safeParse({
      ...catalog,
      documents: [{ ...document, searchText: OVERSIZED_UTF8 }],
    }).success).toBe(false);
    expect(themeDocumentCatalogSchema.safeParse({
      ...catalog,
      documents: [{ ...document, itemRefs: ["beta/item"] }],
    }).success).toBe(false);
    expect(themeDocumentCatalogSchema.safeParse({
      ...catalog,
      documents: [{ ...document, sourceRefs: ["beta/source"] }],
    }).success).toBe(false);
    expect(themeDocumentCatalogSchema.safeParse({
      ...catalog,
      documents: [{ ...document, themeRef: { bookKey: "beta", themeKey: "shared" } }],
    }).success).toBe(false);
  });
});
