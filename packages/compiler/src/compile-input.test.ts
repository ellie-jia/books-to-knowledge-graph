import { describe, expect, it } from "vitest";
import type { CollectionCuration } from "@bkg/schema";
import { curationToCompileInput, fixtureToCompileInput } from "./compile-input.js";
import { loadFixture } from "./load-fixture.js";
import type { LoadedCuration } from "./curation/load-curation.js";

const FIXTURE = "fixtures/ui/minimal";

/**
 * 结构上满足 LoadedCuration 即可：curationToCompileInput 只做字段映射，
 * 不在这里重新校验策展数据本身（那是 loadCuration 的职责）。
 */
function fakeLoadedCuration(): LoadedCuration {
  const collection: CollectionCuration = {
    id: "019c1e7a-4db2-7a68-bc37-12825b7b3c9a",
    name: "Fake Collection",
    description: "用于验证 compile-input 字段映射的合成 fixture Collection。",
    skill_name: "fake-collection",
    slug: "fake-collection",
    contentLocale: "zh-CN",
    bookKeys: ["fake-book"],
    sourceInputs: ["data/books/fake.epub"],
    skillOutputPath: ".agents/skills/fake-collection/",
    purpose: "synthesis",
    depth: "study",
    curationProfile: "standard",
    defaultCanvasPresetKey: "full-graph",
    releasePolicy: { minNodeCount: 1, minCrossBookEdgeCount: 0, minChapterDigestCoverageRatio: 0 },
  };
  return {
    routeKey: "fake-collection--f00099",
    collection,
    books: [],
    connections: { connections: [] },
    synthesis: { items: [] },
    views: { sourceFiles: [], presets: [], methodChains: [], overview: null },
    isolatedSourceRefs: [],
    anchorResolverFingerprint: "resolver_abcdef012345",
    bookPackageContentFingerprints: {},
    curationFingerprint: `sha256:${"0".repeat(64)}`,
  };
}

describe("compile input", () => {
  it("tags a fixture as synthetic so --release can still reject it", async () => {
    const input = fixtureToCompileInput(await loadFixture(FIXTURE));
    expect(input.dataOrigin).toBe("synthetic_fixture");
    expect(input.routeKey).toBe("fixture-collection--f00001");
  });

  it("carries the same field set from both adapters", async () => {
    /** 只跟硬编码列表比对会假通过：正式 adapter 漏一个字段时，列表照样匹配 fixture 那侧。
        两个 adapter 都真正调用，互相比对。 */
    const fromFixture = fixtureToCompileInput(await loadFixture(FIXTURE));
    const fromCuration = curationToCompileInput(fakeLoadedCuration());
    const shape = (value: object) => Object.keys(value).sort();
    expect(shape(fromCuration)).toEqual(shape(fromFixture));
    expect(fromCuration.dataOrigin).toBe("formal_curation");
  });

  it("marks only the fixture adapter as synthetic", async () => {
    /** dataOrigin 是 --release 拒绝 fixture 的唯一依据；两个 adapter 不能都给同一个值。 */
    expect(fixtureToCompileInput(await loadFixture(FIXTURE)).dataOrigin).not.toBe(
      curationToCompileInput(fakeLoadedCuration()).dataOrigin,
    );
  });
});
