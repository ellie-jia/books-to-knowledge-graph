import { useTranslation } from "react-i18next";
import type { SkillTreeNode } from "./skill-tree.js";

function SkillTreeItem({
  node,
  currentPath,
  onSelectFile,
}: {
  node: SkillTreeNode;
  currentPath: string;
  onSelectFile: (path: string) => void;
}) {
  if (node.kind === "directory") {
    return (
      <li>
        <span className="skill-tree-directory-name">{node.name}</span>
        <ul>
          {node.children.map((child) => (
            <SkillTreeItem key={child.path} node={child} currentPath={currentPath} onSelectFile={onSelectFile} />
          ))}
        </ul>
      </li>
    );
  }
  return (
    <li>
      <button
        type="button"
        aria-current={node.path === currentPath ? "true" : undefined}
        onClick={() => onSelectFile(node.path)}
      >
        {node.name}
      </button>
    </li>
  );
}

/**
 * Skill 文件树导航。桌面和移动共用同一份内容——移动端由调用方（SkillBrowserPage）决定包进
 * 可关闭的 Overlay 还是直接渲染，本组件不关心自己被放在哪种容器里（同 BookOutline）。
 */
export function SkillFileTree({
  tree,
  currentPath,
  onSelectFile,
}: {
  tree: readonly SkillTreeNode[];
  currentPath: string;
  onSelectFile: (path: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t("common:skill.fileTreeLabel")} className="skill-file-tree" data-testid="skill-file-tree">
      <ul>
        {tree.map((node) => (
          <SkillTreeItem key={node.path} node={node} currentPath={currentPath} onSelectFile={onSelectFile} />
        ))}
      </ul>
    </nav>
  );
}
