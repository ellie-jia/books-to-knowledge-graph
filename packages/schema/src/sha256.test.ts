import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "./sha256.js";

function nodeSha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

describe("sha256Hex", () => {
  it("matches Node's crypto.createHash for known test vectors", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("matches Node's crypto.createHash across a range of ASCII, Unicode, empty, and multi-block inputs", () => {
    const cases = [
      "",
      "a",
      "abc",
      "hello world",
      "结构感知解析实践",
      "比较 A & B 两种方案时，作者写道—“结论未定”—并使用 控制间距。",
      "🎉emoji test 🚀",
      "x".repeat(55), // exactly at the single-block padding boundary (55 + 1 + 8 = 64)
      "x".repeat(56), // one byte past — forces a second block
      "x".repeat(63),
      "x".repeat(64),
      "x".repeat(65),
      "x".repeat(1_000),
      "第一章 结构感知解析".repeat(200), // multi-byte UTF-8, multiple 64-byte blocks
      JSON.stringify({ a: 1, b: [1, 2, 3], c: "中文测试" }),
    ];
    for (const text of cases) {
      expect(sha256Hex(text), `mismatch for input of length ${text.length}`).toBe(nodeSha256Hex(text));
    }
  });
});
