const NORMAL_BASE_WIDTH = 1.5;
const NORMAL_MIN_SCREEN_WIDTH = 1;
const NORMAL_MAX_SCREEN_WIDTH = 2;

const FOCUSED_BASE_WIDTH = 2;
const FOCUSED_MIN_SCREEN_WIDTH = 1.5;
const FOCUSED_MAX_SCREEN_WIDTH = 2.5;

/**
 * Returns graph-space stroke width. React Flow later multiplies it by `zoom`, so the rendered
 * width scales with the canvas until it reaches a legibility floor or visual-weight ceiling.
 */
export function crossBookEdgeStrokeWidth(zoom: number, relationFocused: boolean): number {
  const safeZoom = Math.max(zoom, 0.01);
  const base = relationFocused ? FOCUSED_BASE_WIDTH : NORMAL_BASE_WIDTH;
  const minimum = relationFocused ? FOCUSED_MIN_SCREEN_WIDTH : NORMAL_MIN_SCREEN_WIDTH;
  const maximum = relationFocused ? FOCUSED_MAX_SCREEN_WIDTH : NORMAL_MAX_SCREEN_WIDTH;
  return Math.min(maximum / safeZoom, Math.max(base, minimum / safeZoom));
}

/** Matches the "formal 50% fit zoom" reference point `crossBookEdgeStrokeWidth` already tests
 * against — below it the label's ~11px text renders too small to read. */
const CROSS_BOOK_LABEL_MIN_ZOOM = 0.5;

/**
 * F-09: at the default full-graph overview zoom, every cross-book edge's relation-type label
 * used to render regardless of scale, overlapping into illegible clutter. The line itself (color,
 * dash pattern) and the full text stay available at every zoom via `AccessibleRelationList`; only
 * this on-canvas text label is gated, and zooming in past the threshold reveals it again.
 */
export function shouldShowCrossBookRelationLabel(zoom: number): boolean {
  return zoom >= CROSS_BOOK_LABEL_MIN_ZOOM;
}
