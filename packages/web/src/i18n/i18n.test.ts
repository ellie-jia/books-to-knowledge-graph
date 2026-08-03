import { semanticRelationTypeSchema, structuralRelationTypeSchema } from "@bkg/schema/src/primitives.js";
import { describe, expect, it } from "vitest";
import i18next, { LOCALES, NAMESPACES, i18nReady, resources, missingKeys } from "./index.js";
import { RELATION_TYPE_KEYS, STRUCTURAL_RELATION_KEYS } from "./relation-keys.js";

describe("i18n resources", () => {
  it("ships both locales", () => {
    expect(LOCALES).toEqual(["zh-CN", "en-US"]);
  });

  it("initializes with a supported locale and keeps <html lang> in sync", async () => {
    await i18nReady;
    expect(LOCALES).toContain(i18next.language);
    expect(document.documentElement.lang).toBe(i18next.language);
  });

  it("has no missing keys in any locale", () => {
    expect(missingKeys()).toEqual([]);
  });

  it("maps all fourteen semantic relation types to translation keys", () => {
    expect(Object.keys(RELATION_TYPE_KEYS)).toHaveLength(14);
    for (const key of Object.values(RELATION_TYPE_KEYS)) {
      expect(resources["zh-CN"].relations).toHaveProperty(key.replace("relations.", ""));
      expect(resources["en-US"].relations).toHaveProperty(key.replace("relations.", ""));
    }
  });

  it("keeps the collection state out of the relation map", () => {
    expect(Object.keys(RELATION_TYPE_KEYS)).not.toContain("no_reliable_connection");
  });

  it("maps both structural relation types to translation keys present in both locales", () => {
    expect(Object.keys(STRUCTURAL_RELATION_KEYS)).toEqual(["followed_by", "branches_to"]);
    for (const key of Object.values(STRUCTURAL_RELATION_KEYS)) {
      expect(resources["zh-CN"].relations).toHaveProperty(key.replace("relations.", ""));
      expect(resources["en-US"].relations).toHaveProperty(key.replace("relations.", ""));
    }
  });

  it("covers every KnowledgeEdgeType — semantic and structural together, no gaps or overlaps", () => {
    const allEdgeTypes = [...semanticRelationTypeSchema.options, ...structuralRelationTypeSchema.options];
    const covered = new Set([...Object.keys(RELATION_TYPE_KEYS), ...Object.keys(STRUCTURAL_RELATION_KEYS)]);
    expect(covered.size).toBe(allEdgeTypes.length);
    for (const type of allEdgeTypes) {
      expect(covered.has(type)).toBe(true);
    }
  });

  it("covers every namespace in both locales", () => {
    for (const locale of LOCALES) {
      for (const namespace of NAMESPACES) {
        expect(resources[locale]).toHaveProperty(namespace);
      }
    }
  });
});
