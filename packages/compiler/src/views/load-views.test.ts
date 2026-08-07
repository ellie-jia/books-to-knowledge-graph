import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { captureAuthorityInventory, createInventoryReader } from "../publication/authority-inventory.js";
import { loadViews } from "./load-views.js";

const FIXTURE = "fixtures/ui/views";
const ROUTE = "views-collection--f00002";

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
  tempRoot = "";
});

async function copyFixtureToTemp(): Promise<string> {
  tempRoot = await mkdtemp(join(tmpdir(), "bkg-views-"));
  await cp(FIXTURE, tempRoot, { recursive: true });
  return tempRoot;
}

function viewsDir(root: string): string {
  return join(root, "curation/collections", ROUTE, "views");
}

const SINGLE_NODE_GUIDE_YAML = [
  "guide:",
  "  summary: 验证视图加载。",
  "  conclusion: 验证目标错误仍优先报告。",
  "  steps:",
  "    - key: verify",
  "      title: 验证",
  "      explanation: 使用一个有效节点完成导读形状。",
  "      why: 避免缺失导读遮蔽目标错误。",
  "      how: [检查目标错误]",
  "      nodeKeys: [views-alpha/detect-stall]",
  "      edgeKeys: []",
  "      sourceRefs: [views-alpha/detect-stall-evidence]",
  "  conditions:",
  "    - text: 测试 fixture 可用。",
  "      sourceRefs: [views-alpha/detect-stall-evidence]",
  "  limitations:",
  "    - text: 仅用于加载测试。",
  "      sourceRefs: [views-alpha/detect-stall-evidence]",
];

describe("loadViews", () => {
  it("reads view files in filename order so the artifact is byte-stable", async () => {
    const views = await loadViews(FIXTURE, ROUTE);
    expect(views.sourceFiles).toEqual(views.sourceFiles.slice().sort());
    expect(views.sourceFiles.length).toBeGreaterThan(0);
  });

  it("treats a missing views directory as no views, not as an error", async () => {
    /** fixtures/ui/minimal 没有 views/；D1 的全部断言必须继续通过。 */
    const views = await loadViews("fixtures/ui/minimal", "fixture-collection--f00001");
    expect(views.presets).toEqual([]);
    expect(views.methodChains).toEqual([]);
    expect(views.overview).toBeNull();
    expect(views.sourceFiles).toEqual([]);
  });

  it("loads the fixture's four view file types into their respective buckets", async () => {
    const views = await loadViews(FIXTURE, ROUTE);
    // power-layers.yaml (canvas-preset) + local-bridges.yaml 的一个 bridge
    expect(views.presets.map((preset) => preset.key).sort()).toEqual([
      "authority-bridge",
      "power-layers",
    ]);
    expect(views.presets.find((preset) => preset.key === "authority-bridge")?.authoring).toBe(
      "local-bridge",
    );
    expect(views.presets.find((preset) => preset.key === "power-layers")?.authoring).toBe(
      "canvas-preset",
    );
    expect(views.methodChains.map((chain) => chain.key)).toEqual(["stalemate-chain"]);
    expect(views.overview?.recommendedConnectionKeys).toEqual([
      "authority-to-decision-chain",
      "power-vs-standards",
      "asymmetry-supports-interests",
    ]);
  });

  it("rejects the same preset key declared in two files", async () => {
    const root = await copyFixtureToTemp();
    await writeFile(
      join(viewsDir(root), "zzz-duplicate.yaml"),
      [
        "type: canvas-preset",
        "key: power-layers",
        "kind: multi-perspective",
        "title: 重复的 key",
        "reason: 用于验证重复 key 检测。",
        "priority: 5",
        "requiredForRelease: false",
        "subject: 重复测试",
        "grouping:",
        "  type: custom",
        "  groups:",
        "    - key: a",
        "      title: A",
        "      order: 1",
        "      nodeKeys: [views-alpha/perceived-power]",
        "    - key: b",
        "      title: B",
        "      order: 2",
        "      nodeKeys: [views-beta/objective-standards]",
        "layout: radial",
        ...SINGLE_NODE_GUIDE_YAML,
        "",
      ].join("\n"),
      "utf8",
    );

    await expect(loadViews(root, ROUTE)).rejects.toThrow(/预设 key 重复/);
  });

  it("rejects a method chain key that would collide with a reserved runtime file", async () => {
    /** 前两项撞文件；knowledge-canvas 会让统一探索路由的 viewKey 产生歧义。 */
    for (const key of ["overview", "index", "knowledge-canvas"]) {
      const root = await copyFixtureToTemp();
      await writeFile(
        join(viewsDir(root), "zzz-reserved.yaml"),
        [
          "type: method-chain",
          `key: ${key}`,
          "title: 保留字测试",
          "goal: 验证保留字检测。",
          "requiredForRelease: false",
          "entryNodeKeys: [views-alpha/detect-stall]",
          "steps:",
          "  - nodeKey: views-alpha/detect-stall",
          "    role: judgment",
          ...SINGLE_NODE_GUIDE_YAML,
          "",
        ].join("\n"),
        "utf8",
      );

      await expect(loadViews(root, ROUTE)).rejects.toThrow(/保留/);
      await rm(root, { recursive: true, force: true });
      tempRoot = "";
    }
  });
});

describe("loadViews bound to an AuthorityReader", () => {
  it("resolves views/ membership and file bytes from a captured inventory, ignoring a file added to disk afterward", async () => {
    const root = await copyFixtureToTemp();
    const inventory = await captureAuthorityInventory(root, [ROUTE], {
      getAnchorResolverFingerprint: async () => "resolver_aaaaaaaaaaaa",
    });
    const reader = createInventoryReader(inventory);
    const beforeCount = (await loadViews(root, ROUTE, { reader })).sourceFiles.length;

    await writeFile(
      join(viewsDir(root), "zzz-added-after-capture.yaml"),
      ["type: method-chain", "key: added-after-capture", "title: 之后添加", "goal: 验证 reader 隔离。", "requiredForRelease: false", "entryNodeKeys: [views-alpha/detect-stall]", "steps:", "  - nodeKey: views-alpha/detect-stall", "    role: judgment", ...SINGLE_NODE_GUIDE_YAML, ""].join("\n"),
      "utf8",
    );

    const fromDisk = await loadViews(root, ROUTE);
    const fromInventory = await loadViews(root, ROUTE, { reader });

    expect(fromDisk.sourceFiles.length).toBe(beforeCount + 1);
    expect(fromInventory.sourceFiles.length).toBe(beforeCount);
    expect(fromInventory.methodChains.some((chain) => chain.key === "added-after-capture")).toBe(false);
  });

  it("treats a views/ directory absent from the inventory as no views, matching filesystem behavior", async () => {
    const inventory = await captureAuthorityInventory("fixtures/ui/minimal", ["fixture-collection--f00001"], {
      getAnchorResolverFingerprint: async () => "resolver_aaaaaaaaaaaa",
    });
    const reader = createInventoryReader(inventory);

    const views = await loadViews("fixtures/ui/minimal", "fixture-collection--f00001", { reader });

    expect(views).toEqual({ sourceFiles: [], presets: [], methodChains: [], overview: null });
  });
});
