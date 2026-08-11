import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SkillTreeNode } from "./skill-tree.js";

export type SkillTreeExpandRequest = {
  readonly path: string;
  readonly requestId: number;
};

function SkillTreeItem({
  node,
  currentPath,
  onSelectFile,
  expandRequest,
}: {
  node: SkillTreeNode;
  currentPath: string;
  onSelectFile: (path: string) => void;
  expandRequest: SkillTreeExpandRequest | null;
}) {
  const [open, setOpen] = useState(node.kind === "directory" && node.path === "modules");
  useEffect(() => {
    if (expandRequest?.path === node.path) setOpen(true);
  }, [expandRequest, node.path]);

  if (node.kind === "directory") {
    return (
      <li>
        <details
          className="skill-tree-directory"
          open={open}
          onToggle={(event) => setOpen(event.currentTarget.open)}
        >
          <summary className="skill-tree-directory-name">{node.name}</summary>
          <ul>
            {node.children.map((child) => (
              <SkillTreeItem
                key={child.path}
                node={child}
                currentPath={currentPath}
                onSelectFile={onSelectFile}
                expandRequest={expandRequest}
              />
            ))}
          </ul>
        </details>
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
  expandRequest = null,
}: {
  tree: readonly SkillTreeNode[];
  currentPath: string;
  onSelectFile: (path: string) => void;
  expandRequest?: SkillTreeExpandRequest | null;
}) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t("common:skill.fileTreeLabel")} className="skill-file-tree" data-testid="skill-file-tree">
      <ul>
        {tree.map((node) => (
          <SkillTreeItem
            key={node.path}
            node={node}
            currentPath={currentPath}
            onSelectFile={onSelectFile}
            expandRequest={expandRequest}
          />
        ))}
      </ul>
    </nav>
  );
}
