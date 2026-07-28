import { describe, expect, it } from "vitest";
import { LOCALES, NAMESPACES, resources, missingKeys } from "./index.js";
import { RELATION_TYPE_KEYS } from "./relation-keys.js";

describe("i18n resources", () => {
  it("ships both locales", () => {
    expect(LOCALES).toEqual(["zh-CN", "en-US"]);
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

  it("covers every namespace in both locales", () => {
    for (const locale of LOCALES) {
      for (const namespace of NAMESPACES) {
        expect(resources[locale]).toHaveProperty(namespace);
      }
    }
  });
});
