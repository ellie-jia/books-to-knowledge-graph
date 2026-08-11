import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import type { SkillBuildInput } from "./build-skill.js";
import { renderOpenAIMetadata } from "./render-openai-metadata.js";

function input(skill_name = "negotiation-strategy"): SkillBuildInput {
  return { input: { collection: { name: "谈判策略", skill_name, bookKeys: ["advantage", "harvard"] } } } as unknown as SkillBuildInput;
}

describe("renderOpenAIMetadata", () => {
  it("matches the exact negotiation example and emits only quoted interface values", () => {
    const file = renderOpenAIMetadata(input());
    expect(file.path).toBe("agents/openai.yaml");
    expect(file.contents).toBe([
      "interface:",
      '  display_name: "谈判策略"',
      '  short_description: "基于两本谈判书的可追溯概念、方法、比较、证据与原文定位"',
      '  default_prompt: "使用 $negotiation-strategy 回答一个书单相关问题，并给出证据与原文位置。"',
      "",
    ].join("\n"));
    expect(parseYaml(file.contents)).toEqual({ interface: { display_name: "谈判策略", short_description: "基于两本谈判书的可追溯概念、方法、比较、证据与原文定位", default_prompt: "使用 $negotiation-strategy 回答一个书单相关问题，并给出证据与原文位置。" } });
  });
});
