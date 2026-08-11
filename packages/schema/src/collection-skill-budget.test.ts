import { describe, expect, it } from "vitest";
import { COLLECTION_SKILL_BYTE_BUDGETS, assertCollectionSkillByteBudget, collectionSkillByteBudget } from "./collection-skill-budget.js";

describe("collection skill byte budgets", () => {
  it("uses UTF-8 bytes and rejects max+1", () => {
    const path = "SKILL.md";
    const max = COLLECTION_SKILL_BYTE_BUDGETS.entry;
    expect(collectionSkillByteBudget(path)).toBe(max);
    expect(() => assertCollectionSkillByteBudget(path, "a".repeat(max))).not.toThrow();
    expect(() => assertCollectionSkillByteBudget(path, "a".repeat(max + 1))).toThrow(/SKILL\.md.*actual=.*max=/);
  });

  it("does not impose the prose budgets on portable reference files", () => {
    expect(collectionSkillByteBudget("references/books/a.md")).toBeNull();
  });
});
