import type { KnowledgeNode } from "@bkg/schema";
import type { PanoramaTheme } from "./knowledge-panorama-model.js";

export function ThemeDetails({
  theme,
  nodes,
  onOpenNode,
}: {
  readonly theme: PanoramaTheme;
  readonly nodes: readonly KnowledgeNode[];
  readonly onOpenNode: (nodeId: string) => void;
}) {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  return (
    <section className="panorama-theme-details" aria-labelledby="panorama-theme-details-heading" data-testid="panorama-theme-details">
      <p className="panorama-kicker">{theme.bookTitle}</p>
      <h2 id="panorama-theme-details-heading">{theme.title}</h2>
      <p className="panorama-theme-summary">{theme.summary}</p>
      <div className="panorama-theme-nodes">
        {theme.nodeIds.map((nodeId) => {
          const node = nodeById.get(nodeId);
          if (!node) return null;
          return <button type="button" key={node.id} onClick={() => onOpenNode(node.id)}>{node.title}</button>;
        })}
      </div>
    </section>
  );
}
