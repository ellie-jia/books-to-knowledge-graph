import { describe, expect, it } from "vitest";
import { renderGroundedQueryProtocol, renderSkillDescription } from "./render-query-protocol.js";
import type { SkillBuildInput } from "./build-skill.js";

function input(bookKeys: string[], titles = bookKeys): SkillBuildInput {
  return {
    input: { collection: { bookKeys, contentLocale: "zh-CN", skill_name: "demo", name: "Demo" } },
    books: titles.map((title, index) => ({ key: bookKeys[index]!, title })),
  } as unknown as SkillBuildInput;
}

const capabilities = {
  fullChapterKnowledge: true,
  authoredReasoningModules: true,
  portableSourceQuotes: true,
  localSourceResolution: true,
  groundedQuestionAnswering: true,
  evidenceInsufficiency: true,
  crossBookRelations: true,
  crossBookComparison: true,
};

describe("renderGroundedQueryProtocol", () => {
  it("locks all question classes, routing order, claim labels and the unsupported response", () => {
    const output = renderGroundedQueryProtocol(input(["a", "b"], ["甲", "乙"]), capabilities);
    for (const term of ["authored reasoning", "definition", "method/action", "comparison", "overview/exhaustive listing", "open corpus question", "source lookup", "unsupported", "modules", "playbooks", "catalog", "chapter", "references", "直接结论", "证据边界", "ai_synthesis", "sourceKeys", "当前书单没有足够证据回答"]) {
      expect(output).toContain(term);
    }
    expect(output).toContain("书籍视角");
  });

  it("does not add a multi-book section for a single-book collection", () => {
    const output = renderGroundedQueryProtocol(input(["a"], ["甲"]), { ...capabilities, crossBookComparison: false, crossBookRelations: false });
    expect(output).not.toContain("书籍视角");
    expect(renderSkillDescription(input(["a"], ["甲"]))).toContain("单本书");
  });
});
