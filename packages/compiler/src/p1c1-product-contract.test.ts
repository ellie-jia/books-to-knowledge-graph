import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";

function section(doc: string, heading: string): string {
  const lines = doc.split("\n");
  const start = lines.findIndex((line) => line === heading);
  if (start === -1) throw new Error(`Missing heading: ${heading}`);

  const level = heading.match(/^#+/)?.[0].length ?? 1;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    const match = lines[i]?.match(/^(#+)\s/);
    if (match && match[1]!.length <= level) {
      end = i;
      break;
    }
  }

  return lines.slice(start, end).join("\n");
}

function snippet(doc: string, anchor: string, radius = 350): string {
  const index = doc.indexOf(anchor);
  if (index === -1) throw new Error(`Missing anchor: ${anchor}`);
  return doc.slice(Math.max(0, index - radius), Math.min(doc.length, index + anchor.length + radius));
}

function expectInOrder(text: string, tokens: readonly string[]): void {
  let cursor = -1;
  for (const token of tokens) {
    const next = text.indexOf(token, cursor + 1);
    expect(next, `Expected token in order: ${token}`).toBeGreaterThan(cursor);
    cursor = next;
  }
}

describe("P1-C1 theme summary product contract", () => {
  let productSpec = "";
  let workflow = "";

  beforeEach(() => {
    productSpec = readFileSync(new URL("../../../docs/product/product-spec.md", import.meta.url), "utf8");
    workflow = readFileSync(new URL("../../../docs/agent/curation-workflow.md", import.meta.url), "utf8");
  });

  describe("product spec section contracts", () => {
    it("anchors the overview summary source-of-truth and lead/disclosure UI contract to §6.2", () => {
      const overview = section(productSpec, "## 6.2 Collection 概览");

      expect(overview).toContain("themes[].summary");
      expect(overview).toContain("source closure");
      expect(overview).toContain("lead");
      expect(overview).toContain("disclosure");
      expect(overview).toContain("在知识全景中查看全部");
      expect(overview).toContain("查看完整主题说明");
      expect(overview).toContain("唯一允许发布到 Web、Collection Skill");

      expectInOrder(overview, [
        "themes[].summary",
        "source closure",
        "lead",
        "disclosure",
      ]);
    });

    it("anchors the single-book summary rendering and Canvas non-goal to §6.3", () => {
      const singleBook = section(productSpec, "## 6.3 单书知识地图");

      expect(singleBook).toContain("themes[].summary");
      expect(singleBook).toContain("2–3 句话");
      expect(singleBook).toContain("40–320 grapheme");
      expect(singleBook).toContain("查看完整主题说明");
      expect(singleBook).toContain("不得由标题或节点摘要自动拼接");
      expect(singleBook).toContain("不生成独立 Canvas");
      expect(singleBook).toContain("首句 lead");
      expect(singleBook).toContain("disclosure");
    });

    it("anchors the formal Book Map summary contract to §8.3", () => {
      const bookMap = section(productSpec, "## 8.3 阶段二：单书 Book Map");

      expect(bookMap).toContain("themes[].summary");
      expect(bookMap).toContain("2–3 句话");
      expect(bookMap).toContain("40–320 grapheme");
      expect(bookMap).toContain("theme-summary-grounding");
      expect(bookMap).toContain("overview preview selection");
      expect(bookMap).toContain("Collection Skill");
      expect(bookMap).toContain("runtime versions");
      expect(bookMap).toContain("不生成独立 Canvas");

      expectInOrder(bookMap, [
        "themes[].summary",
        "theme-summary-grounding",
        "Collection Skill",
        "overview preview selection",
        "runtime versions",
      ]);
    });

    it("anchors deterministic validation of summary grounding to §8.6", () => {
      const validation = section(productSpec, "## 8.6 阶段五：Agent 自检与确定性校验");

      expect(validation).toContain("themes[].summary");
      expect(validation).toContain("2–3 句话");
      expect(validation).toContain("40–320 grapheme");
      expect(validation).toContain("theme-summary-grounding");
      expect(validation).toContain("不得包含原文引用");
      expect(validation).toContain("成员节点 `summary`");
    });
  });

  describe("workflow and rollout contracts", () => {
    it("keeps theme summary authoring rules explicit in the agent workflow sections", () => {
      const selfCheck = section(workflow, "## 2. Book Map 自检");
      const genericSkill = section(workflow, "## 10. P1-C 通用 Skill 与六阶段协议");

      expect(selfCheck).toContain("主题摘要");
      expect(selfCheck).toContain("40–320 grapheme");
      expect(selfCheck).toContain("theme-summary-grounding");
      expect(selfCheck).toContain("不得由标题或节点摘要自动拼接");
      expect(selfCheck).toContain("证据闭包");

      expect(genericSkill).toContain("主题摘要");
      expect(genericSkill).toContain("theme-summary-grounding");
      expect(genericSkill).toContain("没有固定数量 quota");
    });

    it("keeps the P1-C narrative and decision appendix tied to the amended summary contract", () => {
      const p1c = section(productSpec, "#### P1-C / Plan B：通用 Agent 学习综合");
      const decision = snippet(productSpec, "101. 正式 Book Map 主题必须带 `themes[].summary`");

      expect(p1c).toContain("完整主题目录");
      expect(p1c).toContain("不再存在 `quick | standard | deep`");
      expect(p1c).toContain("可选 focus");

      expect(decision).toContain("themes[].summary");
      expect(decision).toContain("40–320 grapheme");
      expect(decision).toContain("theme-summary-grounding");
      expect(decision).toContain("lead + disclosure");
      expect(decision).toContain("不生成独立 Canvas");
      expect(decision).toContain("Node.js/ICU runtime versions");
    });
  });
});
