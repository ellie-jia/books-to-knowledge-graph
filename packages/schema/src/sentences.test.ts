import { describe, expect, it } from "vitest";
import { countSentences, firstSentence } from "./sentences.js";

describe("countSentences", () => {
  it("counts one Chinese sentence", () => {
    expect(countSentences("先处理外围问题。")).toBe(1);
  });

  it("counts two Chinese sentences", () => {
    expect(countSentences("先处理外围问题。再确认核心争议！")).toBe(2);
  });

  it("counts ASCII-punctuated sentences", () => {
    expect(countSentences("Do this first. Then confirm the issue!")).toBe(2);
  });

  it("recognizes the Chinese question mark as a boundary", () => {
    expect(countSentences("双方是否接受新的表述？确认之后再继续。")).toBe(2);
  });

  it("ignores trailing whitespace", () => {
    expect(countSentences("先处理外围问题。   \n")).toBe(1);
  });

  it("rejects punctuation-only fragments", () => {
    expect(countSentences("。！？")).toBe(0);
  });

  it("returns zero for an empty string", () => {
    expect(countSentences("")).toBe(0);
  });

  it("counts a sentence with no trailing punctuation as one sentence", () => {
    expect(countSentences("没有句末标点的句子")).toBe(1);
  });
});

describe("firstSentence", () => {
  it.each([
    ["  先观察反馈。再调整管理。  ", "先观察反馈。"],
    ["Check the input. Then change the plan.", "Check the input."],
    ["真的可以吗？！当然可以。", "真的可以吗？！"],
    ["没有句末边界", "没有句末边界"],
  ])("extracts the presentation lead", (value, expected) => {
    expect(firstSentence(value)).toBe(expected);
  });
});
