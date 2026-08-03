import type { SkillBrowseFile } from "@bkg/schema/src/collection-skill-manifest.js";

export type SkillTreeFileNode = {
  readonly kind: "file";
  readonly name: string;
  readonly path: string;
  readonly mediaType: SkillBrowseFile["mediaType"];
};

export type SkillTreeDirectoryNode = {
  readonly kind: "directory";
  readonly name: string;
  readonly path: string;
  readonly children: readonly SkillTreeNode[];
};

export type SkillTreeNode = SkillTreeFileNode | SkillTreeDirectoryNode;

type MutableDirectory = { readonly name: string; readonly path: string; readonly children: Map<string, MutableNode> };
type MutableNode = MutableDirectory | SkillTreeFileNode;

function isDirectory(node: MutableNode): node is MutableDirectory {
  return "children" in node;
}

function finalize(children: ReadonlyMap<string, MutableNode>): readonly SkillTreeNode[] {
  const nodes: SkillTreeNode[] = [...children.values()].map((node) =>
    isDirectory(node)
      ? { kind: "directory", name: node.name, path: node.path, children: finalize(node.children) }
      : node,
  );
  nodes.sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === "directory" ? -1 : 1;
    return left.name.localeCompare(right.name);
  });
  return nodes;
}

/**
 * 从已校验的 `CollectionSkillManifest.files`（唯一按 path 排序的白名单）建一棵稳定目录树：
 * 每一层目录都排在文件之前，同类内部按名称字典序——前端不做目录探测，只重新分组这份已经
 * 验证过的清单（规格 §6.9「文件树只由已校验的 CollectionSkillManifest.files 生成」）。
 */
export function buildSkillTree(files: readonly SkillBrowseFile[]): readonly SkillTreeNode[] {
  const root = new Map<string, MutableNode>();

  for (const file of files) {
    const segments = file.path.split("/");
    let currentChildren = root;
    let currentPath = "";
    for (let index = 0; index < segments.length - 1; index += 1) {
      const segment = segments[index]!;
      currentPath = currentPath === "" ? segment : `${currentPath}/${segment}`;
      const existing = currentChildren.get(segment);
      const directory: MutableDirectory =
        existing && isDirectory(existing) ? existing : { name: segment, path: currentPath, children: new Map() };
      currentChildren.set(segment, directory);
      currentChildren = directory.children;
    }
    const fileName = segments[segments.length - 1]!;
    currentChildren.set(fileName, { kind: "file", name: fileName, path: file.path, mediaType: file.mediaType });
  }

  return finalize(root);
}
