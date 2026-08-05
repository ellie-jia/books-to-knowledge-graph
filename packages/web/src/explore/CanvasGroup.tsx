export type CanvasGroupData = {
  readonly title: string;
  /** Any group owned by a book uses that book's stable color for its title accent. */
  readonly colorToken: string | null;
  /** Book identity is already carried by node color + legend; only semantic titles stay visible. */
  readonly showTitle: boolean;
};

export type CanvasGroupProps = {
  readonly id: string;
  readonly data: CanvasGroupData;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

/**
 * A purely geometric background surface (规格 §6.4「关键设计决定 5」): its bounds come from
 * `buildCanvasModel()`'s bounding box over already-placed nodes, never from its own layout pass.
 * It carries the group's title as plain readable text (layered bands and multi-perspective
 * viewpoints are real structural information, not decoration). It is rendered through a
 * `ViewportPortal` below React Flow's edge and knowledge-node layers, so an opaque grouping
 * surface can never conceal relations or intercept interaction.
 */
export function CanvasGroup({ id, data, x, y, width, height }: CanvasGroupProps) {
  return (
    <div
      data-id={`group-${id}`}
      className={`canvas-group${data.colorToken !== null ? ` canvas-group--${data.colorToken}` : ""}`}
      style={{ transform: `translate(${x}px, ${y}px)`, width, height }}
    >
      {data.showTitle ? <span className="canvas-group-title">{data.title}</span> : null}
    </div>
  );
}
