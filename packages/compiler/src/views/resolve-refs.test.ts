import { describe, expect, it } from "vitest";
import { fixtureToCompileInput, type CompileInput } from "../compile-input.js";
import { deriveEdgeId, deriveNodeId } from "../ids.js";
import { loadFixture } from "../load-fixture.js";
import {
  buildRefIndex,
  resolveEdgeRefs,
  resolveGroupRefs,
  resolveNodeRefs,
  type RefIndex,
} from "./resolve-refs.js";

const FIXTURE = "fixtures/ui/views";

async function loadInput(): Promise<CompileInput> {
  return fixtureToCompileInput(await loadFixture(FIXTURE));
}

async function loadIndex(): Promise<{ input: CompileInput; index: RefIndex }> {
  const input = await loadInput();
  return { input, index: buildRefIndex(input) };
}

describe("resolveNodeRefs", () => {
  it("resolves a book-scoped node ref to its runtime node id", async () => {
    const { index } = await loadIndex();
    expect(resolveNodeRefs(index, ["views-alpha/verify-authority"], "预设 x 的 focusNodeKeys")).toEqual([
      deriveNodeId("views-alpha", "verify-authority"),
    ]);
  });

  it("resolves a collection-scoped node ref to a synthesis node's runtime id", async () => {
    const { input, index } = await loadIndex();
    expect(
      resolveNodeRefs(index, ["collection/combined-authority-playbook"], "预设 x 的 focusNodeKeys"),
    ).toEqual([deriveNodeId(input.collection.id, "combined-authority-playbook")]);
  });

  it("names the field and the view when a node ref cannot be resolved", async () => {
    const { index } = await loadIndex();
    expect(() =>
      resolveNodeRefs(
        index,
        ["views-alpha/does-not-exist"],
        "预设 layered 的 grouping.groups[institution].nodeKeys",
      ),
    ).toThrow(/预设 layered 的 grouping\.groups\[institution\]\.nodeKeys 引用的节点不存在/);
  });

  it("rejects a syntactically valid edge ref placed in a node field", async () => {
    /** §7.2：引用对象类型与字段必须匹配。四个 ref schema 语法相同，只有解析器能区分。 */
    const { index } = await loadIndex();
    expect(() =>
      resolveNodeRefs(index, ["views-alpha/detect-before-verify"], "预设 x 的 focusNodeKeys"),
    ).toThrow(/不是节点/);
  });

  it("rejects an unknown scope even when the local key exists in some book", async () => {
    const { index } = await loadIndex();
    expect(() =>
      resolveNodeRefs(index, ["not-a-real-book/verify-authority"], "预设 x 的 focusNodeKeys"),
    ).toThrow(/scope/);
  });
});

describe("resolveEdgeRefs", () => {
  it("resolves a book-internal edge ref", async () => {
    const { index } = await loadIndex();
    expect(
      resolveEdgeRefs(index, ["views-alpha/detect-before-verify"], "预设 x 的 highlightEdgeKeys"),
    ).toEqual([deriveEdgeId("views-alpha", "detect-before-verify")]);
  });

  it("resolves a cross-book connection ref", async () => {
    const { input, index } = await loadIndex();
    expect(
      resolveEdgeRefs(index, ["collection/authority-to-decision-chain"], "预设 x 的 highlightEdgeKeys"),
    ).toEqual([deriveEdgeId(input.collection.id, "authority-to-decision-chain")]);
  });

  it("rejects a highlight edge ref pointing at a synthesis support link", async () => {
    /** 决定三：supportedBy 不是 KnowledgeEdge；静默接受会让 E2 去找一条不存在的边。 */
    const { index } = await loadIndex();
    expect(() =>
      resolveEdgeRefs(index, ["collection/combined-authority-playbook"], "预设 x 的 highlightEdgeKeys"),
    ).toThrow(/KnowledgeEdge/);
  });

  it("rejects an unknown scope", async () => {
    const { index } = await loadIndex();
    expect(() =>
      resolveEdgeRefs(index, ["not-a-real-book/detect-before-verify"], "预设 x 的 highlightEdgeKeys"),
    ).toThrow(/scope/);
  });
});

describe("resolveGroupRefs", () => {
  it("resolves a book theme ref to its book key and theme", async () => {
    const { index } = await loadIndex();
    const [group] = resolveGroupRefs(index, ["views-alpha/alpha-diagnosis"], "预设 x 的 grouping.groupRefs");
    expect(group!.bookKey).toBe("views-alpha");
    expect(group!.theme.key).toBe("alpha-diagnosis");
  });

  it("rejects a group ref in the reserved collection scope", async () => {
    const { index } = await loadIndex();
    expect(() =>
      resolveGroupRefs(index, ["collection/some-group"], "预设 x 的 grouping.groupRefs"),
    ).toThrow(/书籍 scope/);
  });

  it("names the field when a theme does not exist in the referenced book", async () => {
    const { index } = await loadIndex();
    expect(() =>
      resolveGroupRefs(index, ["views-alpha/no-such-theme"], "预设 x 的 grouping.groupRefs"),
    ).toThrow(/预设 x 的 grouping\.groupRefs 引用的分组不存在/);
  });
});
