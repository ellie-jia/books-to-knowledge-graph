import { describe, expect, it } from "vitest";
import {
  checkForbiddenMarkers,
  checkHeavyRenderersOutsideInitialChunk,
  type BundleChunk,
} from "./bundle-policy.js";

function chunk(overrides: Partial<BundleChunk>): BundleChunk {
  return { fileName: "assets/chunk.js", content: "", isInitial: false, ...overrides };
}

describe("checkForbiddenMarkers", () => {
  it("reports no violations when no chunk contains any forbidden marker", () => {
    const chunks = [chunk({ fileName: "assets/index.js", content: "const x = 1;" })];
    expect(checkForbiddenMarkers(chunks, ["elkjs", "elk.bundled"])).toEqual([]);
  });

  it("reports a violation naming the chunk and the exact marker that matched", () => {
    const chunks = [chunk({ fileName: "assets/index.js", content: "import 'elkjs/lib/elk.bundled.js';" })];
    const violations = checkForbiddenMarkers(chunks, ["elkjs", "elk.bundled"]);
    expect(violations).toEqual([
      { rule: "forbidden-marker", detail: 'assets/index.js contains forbidden marker "elkjs"' },
      { rule: "forbidden-marker", detail: 'assets/index.js contains forbidden marker "elk.bundled"' },
    ]);
  });

  it("does not flag ordinary UI text that merely happens to contain a short substring like 'ELK' would", () => {
    // Regression guard for "不要用过宽的裸 ELK 字符串匹配正常 UI 文案" — the caller is
    // responsible for passing specific markers (package names, not bare "ELK").
    const chunks = [chunk({ content: "点击这里选择书籍" })];
    expect(checkForbiddenMarkers(chunks, ["elkjs", "elk.bundled"])).toEqual([]);
  });

  it("checks every chunk, not just the first", () => {
    const chunks = [
      chunk({ fileName: "assets/a.js", content: "clean" }),
      chunk({ fileName: "assets/b.js", content: "has elkjs inside" }),
    ];
    expect(checkForbiddenMarkers(chunks, ["elkjs"])).toEqual([
      { rule: "forbidden-marker", detail: 'assets/b.js contains forbidden marker "elkjs"' },
    ]);
  });

  it("flags a local-source test fixture string leaking into a production chunk", () => {
    const fixtureParagraph = "示例章节第一段，用于填充正文长度以观察折行效果。";
    const chunks = [chunk({ fileName: "assets/index.js", content: `const p = "${fixtureParagraph}";` })];
    expect(checkForbiddenMarkers(chunks, [fixtureParagraph])).toEqual([
      { rule: "forbidden-marker", detail: `assets/index.js contains forbidden marker "${fixtureParagraph}"` },
    ]);
  });
});

describe("checkHeavyRenderersOutsideInitialChunk", () => {
  it("passes when the initial chunk contains none of the heavy renderer markers", () => {
    const chunks = [
      chunk({ fileName: "assets/index.js", isInitial: true, content: "const app = 1;" }),
      chunk({ fileName: "assets/canvas.js", isInitial: false, content: "@xyflow/react internals" }),
    ];
    expect(checkHeavyRenderersOutsideInitialChunk(chunks, ["@xyflow/react", "react-markdown"])).toEqual([]);
  });

  it("reports a violation when a heavy renderer marker leaks into an initial chunk", () => {
    const chunks = [chunk({ fileName: "assets/index.js", isInitial: true, content: "@xyflow/react bundled here" })];
    expect(checkHeavyRenderersOutsideInitialChunk(chunks, ["@xyflow/react", "react-markdown"])).toEqual([
      { rule: "heavy-renderer-in-initial-chunk", detail: 'assets/index.js (initial) contains "@xyflow/react"' },
    ]);
  });

  it("ignores heavy renderer markers in non-initial chunks", () => {
    const chunks = [
      chunk({ fileName: "assets/index.js", isInitial: true, content: "clean shell" }),
      chunk({ fileName: "assets/skill-document.js", isInitial: false, content: "react-markdown bundled here" }),
    ];
    expect(checkHeavyRenderersOutsideInitialChunk(chunks, ["@xyflow/react", "react-markdown"])).toEqual([]);
  });

  it("checks every initial chunk when there is more than one entry", () => {
    const chunks = [
      chunk({ fileName: "assets/index.js", isInitial: true, content: "clean" }),
      chunk({ fileName: "assets/other-entry.js", isInitial: true, content: "react-markdown here too" }),
    ];
    expect(checkHeavyRenderersOutsideInitialChunk(chunks, ["react-markdown"])).toEqual([
      { rule: "heavy-renderer-in-initial-chunk", detail: 'assets/other-entry.js (initial) contains "react-markdown"' },
    ]);
  });
});
