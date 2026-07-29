import { describe, expect, it } from "vitest";
import {
  semanticKeySchema,
  provenanceNodeSchema,
  provenanceEdgeSchema,
  titleSourceSchema,
  semanticRelationTypeSchema,
  structuralRelationTypeSchema,
  knowledgeEdgeTypeSchema,
  collectionConnectionStateSchema,
  chapterKeySchema,
  nodeTypeSchema,
} from "./primitives.js";

describe("semanticKeySchema", () => {
  it("accepts kebab-case semantic slugs", () => {
    expect(semanticKeySchema.parse("suspend-core-dispute")).toBe("suspend-core-dispute");
    expect(semanticKeySchema.parse("deadlock")).toBe("deadlock");
    expect(semanticKeySchema.parse("ch07-note2")).toBe("ch07-note2");
  });

  it("rejects ordinal keys with a specific message", () => {
    const result = semanticKeySchema.safeParse("A1");
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain("纯序号");
    }
  });

  it("rejects other ordinal shapes", () => {
    for (const key of ["H1", "1", "A12"]) {
      expect(semanticKeySchema.safeParse(key).success).toBe(false);
    }
  });

  it("rejects non-kebab-case keys", () => {
    for (const key of ["SuspendCore", "suspend_core", "-leading", "trailing-", "a--b"]) {
      expect(semanticKeySchema.safeParse(key).success).toBe(false);
    }
  });
});

describe("enums", () => {
  it("restricts node provenance to three values", () => {
    expect(provenanceNodeSchema.options).toEqual([
      "author_explicit",
      "author_implied",
      "ai_synthesis",
    ]);
    expect(provenanceNodeSchema.safeParse("agent_curated").success).toBe(false);
    expect(provenanceNodeSchema.safeParse("ai_summary").success).toBe(false);
  });

  it("restricts edge provenance to two values", () => {
    expect(provenanceEdgeSchema.options).toEqual(["author_explicit", "agent_curated"]);
  });

  it("restricts title source to two values", () => {
    expect(titleSourceSchema.options).toEqual(["author_term", "curated_label"]);
  });

  it("keeps SemanticRelationType at fourteen values", () => {
    expect(semanticRelationTypeSchema.options).toHaveLength(14);
    expect(semanticRelationTypeSchema.safeParse("complementary_combination").success).toBe(true);
  });

  it("keeps structural relations out of the semantic enum", () => {
    expect(semanticRelationTypeSchema.safeParse("followed_by").success).toBe(false);
    expect(structuralRelationTypeSchema.options).toEqual(["followed_by", "branches_to"]);
  });

  it("unions both into the knowledge edge type domain", () => {
    expect(knowledgeEdgeTypeSchema.safeParse("followed_by").success).toBe(true);
    expect(knowledgeEdgeTypeSchema.safeParse("supports").success).toBe(true);
  });

  it("never lets the collection state into an edge type", () => {
    expect(knowledgeEdgeTypeSchema.safeParse("no_reliable_connection").success).toBe(false);
    expect(collectionConnectionStateSchema.safeParse("no_reliable_connection").success).toBe(true);
  });

  it("covers the curated node types", () => {
    expect(nodeTypeSchema.safeParse("method").success).toBe(true);
    expect(nodeTypeSchema.safeParse("principle").success).toBe(true);
    expect(nodeTypeSchema.safeParse("nonsense").success).toBe(false);
  });
});

describe("chapterKeySchema", () => {
  it("accepts ch + at least two digits", () => {
    for (const key of ["ch01", "ch07", "ch99", "ch100", "ch1000"]) {
      expect(chapterKeySchema.safeParse(key).success).toBe(true);
    }
  });

  it("rejects unpadded and non-numeric forms", () => {
    for (const key of ["ch1", "ch", "chapter01", "ch01a", "CH01", "01"]) {
      expect(chapterKeySchema.safeParse(key).success).toBe(false);
    }
  });

  it("rejects slug-shaped keys — chapterKey is a derived address, not a content identity", () => {
    expect(chapterKeySchema.safeParse("deadlock-strategies").success).toBe(false);
  });

  it("blocks path traversal because chapterKey is interpolated into local-source paths", () => {
    for (const key of ["../ch01", "ch01/../..", "ch01/../../etc/passwd", "./ch01"]) {
      expect(chapterKeySchema.safeParse(key).success).toBe(false);
    }
  });
});
