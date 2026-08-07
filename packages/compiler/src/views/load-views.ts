import { parse as parseYaml } from "yaml";
import {
  viewCurationFileSchema,
  type BridgeEntry,
  type CanvasPresetFile,
  type MethodChain,
  type OverviewFile,
} from "@bkg/schema";
import { CURATION_COLLECTIONS_DIR } from "../paths.js";
import {
  createFilesystemReader,
  isMissingPathError,
  type AuthorityReader,
} from "../publication/authority-inventory.js";

/**
 * overview/index 会撞运行时文件；knowledge-canvas 会让统一探索路由的 viewKey 同时指向
 * Canvas 与 MethodChain。三者都不能作为方法链 key。
 */
const RESERVED_METHOD_CHAIN_KEYS = new Set(["overview", "index", "knowledge-canvas"]);

export type AuthoredCanvasPreset = Readonly<{ authoring: "canvas-preset" } & Omit<CanvasPresetFile, "type">>;
export type AuthoredBridgePreset = Readonly<{
  authoring: "local-bridge";
  key: string;
  title: string;
  reason: string;
  priority: number;
  requiredForRelease: boolean;
  coreEdgeKeys: BridgeEntry["coreEdgeKeys"];
  defaultContext: BridgeEntry["defaultContext"];
  guide: BridgeEntry["guide"];
}>;

/** `local-bridges` 文件在这里被拆平：每个 bridge 独立成一个预设条目，与直写的 canvas-preset 共用同一个 key 命名空间。 */
export type ViewPreset = AuthoredCanvasPreset | AuthoredBridgePreset;

export type LoadedViews = {
  readonly sourceFiles: readonly string[];
  readonly presets: readonly ViewPreset[];
  readonly methodChains: readonly MethodChain[];
  /** `null`（不是 `undefined`）：这份结构会整体喂给 canonicalJson 参与指纹计算，
   *  它拒绝 `undefined`（会被 JSON.stringify 静默丢弃）但接受显式的 `null`。 */
  readonly overview: OverviewFile | null;
};

function bridgeToPreset(bridge: BridgeEntry): AuthoredBridgePreset {
  return {
    authoring: "local-bridge",
    key: bridge.key,
    title: bridge.title,
    reason: bridge.reason,
    priority: bridge.priority,
    requiredForRelease: bridge.requiredForRelease,
    coreEdgeKeys: bridge.coreEdgeKeys,
    defaultContext: bridge.defaultContext,
    guide: bridge.guide,
  };
}

/**
 * 读取 `curation/collections/<routeKey>/views/*.yaml`，按文件名顺序解析并聚合。
 * 目录缺失代表这个 Collection 还没有任何视图草稿，不是错误（`fixtures/ui/minimal` 就是这样）。
 *
 * 只做结构性检查（预设 key 在本次加载中互不相同、方法链 key 不撞保留路径）；
 * 引用是否真实解析、展示 key 是否与合成的 full-graph 冲突，分别是 resolve-refs.ts
 * 与 Task 9 的职责。
 *
 * 只通过 `reader` 读盘：省略时默认绑定 `root` 的文件系统行为，与 staging 路径的既有行为
 * 完全一致；publish 路径传入 immutable inventory reader，读到的必须是同一份 byte snapshot。
 */
export async function loadViews(
  root: string,
  routeKey: string,
  options: { readonly reader?: AuthorityReader } = {},
): Promise<LoadedViews> {
  const reader = options.reader ?? createFilesystemReader(root);
  const viewsDir = `${CURATION_COLLECTIONS_DIR}/${routeKey}/views`;

  let sourceFiles: string[];
  try {
    sourceFiles = (await reader.list(viewsDir)).filter((name) => name.endsWith(".yaml")).sort();
  } catch (error) {
    if (isMissingPathError(error)) {
      return { sourceFiles: [], presets: [], methodChains: [], overview: null };
    }
    throw error;
  }

  const presets: ViewPreset[] = [];
  const methodChains: MethodChain[] = [];
  let overview: OverviewFile | null = null;

  for (const fileName of sourceFiles) {
    const raw = parseYaml(await reader.readText(`${viewsDir}/${fileName}`));
    const file = viewCurationFileSchema.parse(raw);

    switch (file.type) {
      case "canvas-preset": {
        const { type: _type, ...preset } = file;
        presets.push({ authoring: "canvas-preset", ...preset });
        break;
      }
      case "local-bridges": {
        presets.push(...file.bridges.map(bridgeToPreset));
        break;
      }
      case "method-chain": {
        if (RESERVED_METHOD_CHAIN_KEYS.has(file.key)) {
          throw new Error(
            `${fileName}：方法链 key「${file.key}」是保留字，会与 views/${file.key}.json 撞路径`,
          );
        }
        methodChains.push(file);
        break;
      }
      case "overview": {
        if (overview) {
          throw new Error(`${fileName}：一个 Collection 只能声明一份 views/overview.yaml`);
        }
        overview = file;
        break;
      }
    }
  }

  const seenPresetKeys = new Set<string>();
  for (const preset of presets) {
    if (seenPresetKeys.has(preset.key)) {
      throw new Error(`预设 key 重复：${preset.key}`);
    }
    seenPresetKeys.add(preset.key);
  }

  return { sourceFiles, presets, methodChains, overview };
}
