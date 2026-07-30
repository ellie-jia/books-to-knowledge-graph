import { describe, expect, it } from "vitest";
import { countSentences } from "./sentences.js";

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
