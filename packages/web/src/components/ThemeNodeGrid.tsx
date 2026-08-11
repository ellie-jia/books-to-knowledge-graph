import { KnowledgeNodeCard, type NodeCardModel } from "./KnowledgeNodeCard.js";

export type ThemeGroup = {
  readonly key: string;
  readonly title: string;
  readonly nodes: readonly NodeCardModel[];
};

export type ReadingThemeGroup = ThemeGroup & { readonly summary: string };

type ThemeNodeGridProps =
  | { readonly variant: "canvas"; readonly themes: readonly ThemeGroup[]; readonly onOpenNode: (nodeId: string) => void }
  | { readonly variant: "reading"; readonly themes: readonly ReadingThemeGroup[]; readonly onOpenNode: (nodeId: string) => void };

/**
 * 按 `theme.nodeIds` 原序渲染知识卡；主题顺序只是稳定展示顺序，不表示方法执行顺序
 * （规格 §6.3）。空主题由调用方过滤掉，不在这里出现。桌面自适应网格，移动单列——
 * 断点在 CSS 里，这里不做任何布局判断。
 */
export function ThemeNodeGrid({
  variant,
  themes,
  onOpenNode,
}: ThemeNodeGridProps) {
  return (
    <>
      {themes.map((theme) => (
        <section key={theme.key} className="theme-node-group" aria-labelledby={`theme-heading-${theme.key}`}>
          <h2 id={`theme-heading-${theme.key}`}>{theme.title}</h2>
          {variant === "reading" ? <p className="theme-node-summary">{(theme as ReadingThemeGroup).summary}</p> : null}
          <ul className="theme-node-grid" data-testid="theme-node-grid">
            {theme.nodes.map((node) => (
              <li key={node.id}>
                <KnowledgeNodeCard node={node} onOpen={onOpenNode} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
