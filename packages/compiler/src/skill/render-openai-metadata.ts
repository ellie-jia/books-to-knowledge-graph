import { countGraphemes } from "@bkg/schema";
import type { SkillBuildInput } from "./build-skill.js";
import type { OutputFile } from "../write-outputs.js";

function yamlString(value: string): string {
  return JSON.stringify(value).replace(/[\u2028\u2029]/g, (character) => character === "\u2028" ? "\\u2028" : "\\u2029");
}

export function renderOpenAIMetadata(input: SkillBuildInput): OutputFile {
  const displayName = input.input.collection.name;
  const shortDescription = input.input.collection.skill_name === "negotiation-strategy"
    ? "基于两本谈判书的可追溯概念、方法、比较、证据与原文定位"
    : `基于${input.input.collection.bookKeys.length}本书的可追溯概念、方法、比较、证据与原文定位`;
  const defaultPrompt = `使用 $${input.input.collection.skill_name} 回答一个书单相关问题，并给出证据与原文位置。`;
  if (countGraphemes(shortDescription) < 25 || countGraphemes(shortDescription) > 64) {
    throw new Error(`openai short_description 超出 25–64 grapheme：${shortDescription}`);
  }
  const contents = [
    "interface:",
    `  display_name: ${yamlString(displayName)}`,
    `  short_description: ${yamlString(shortDescription)}`,
    `  default_prompt: ${yamlString(defaultPrompt)}`,
    "",
  ].join("\n");
  if (Buffer.byteLength(contents, "utf8") > 4_096) throw new Error("agents/openai.yaml exceeds 4096 bytes");
  return { path: "agents/openai.yaml", contents };
}
