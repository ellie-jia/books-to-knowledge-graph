export type CanvasPoint = { readonly x: number; readonly y: number };

export type CanvasPortSide = "top" | "right" | "bottom" | "left";

export const CANVAS_PORT_OFFSETS_PX = [-24, 0, 24] as const;

export type CanvasEdgeRouteInput = {
  readonly id: string;
  readonly from: string;
  readonly to: string;
};

export type CanvasEdgeRoute = {
  readonly sourceHandle: string;
  readonly targetHandle: string;
  readonly sourceSide: CanvasPortSide;
  readonly targetSide: CanvasPortSide;
  readonly orientation: "horizontal" | "vertical";
  readonly laneOffset: number;
  readonly corridorCoordinate: number;
  readonly sourceEscapeDistance: number;
  readonly targetEscapeDistance: number;
  readonly labelPoint: CanvasPoint;
};

export type CanvasRoutingMetrics = {
  readonly nodeWidth: number;
  readonly nodeHeight: number;
  readonly obstacleClearance: number;
};

type RouteDescriptor = {
  readonly edge: CanvasEdgeRouteInput;
  readonly sourceSide: CanvasPortSide;
  readonly targetSide: CanvasPortSide;
  readonly orientation: "horizontal" | "vertical";
  readonly corridorCoordinate: number;
  readonly spanStart: number;
  readonly spanEnd: number;
};

const LANE_GAP_PX = 20;
const CORRIDOR_PROXIMITY_PX = 48;
const ENDPOINT_ESCAPE_PX = 18;
const OBSTACLE_BOUNDARY_GAP_PX = 1;
const CORRIDOR_SEARCH_STEP_PX = 12;
const MAX_CORRIDOR_SEARCH_STEPS = 80;
const RELATION_LABEL_WIDTH_PX = 120;
const RELATION_LABEL_HEIGHT_PX = 18;
const RELATION_LABEL_NODE_GAP_PX = 4;
const FACING_ENDPOINT_GAP_PX = 2;

type CanvasRect = {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
};

type ReservedCorridor = {
  readonly orientation: "horizontal" | "vertical";
  readonly coordinate: number;
  readonly spanStart: number;
  readonly spanEnd: number;
};

function describeRoute(
  edge: CanvasEdgeRouteInput,
  positions: ReadonlyMap<string, CanvasPoint>,
): RouteDescriptor | null {
  const from = positions.get(edge.from);
  const to = positions.get(edge.to);
  if (!from || !to) return null;

  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return {
      edge,
      sourceSide: dx >= 0 ? "right" : "left",
      targetSide: dx >= 0 ? "left" : "right",
      orientation: "horizontal",
      corridorCoordinate: (from.y + to.y) / 2,
      spanStart: Math.min(from.x, to.x),
      spanEnd: Math.max(from.x, to.x),
    };
  }

  return {
    edge,
    sourceSide: dy >= 0 ? "bottom" : "top",
    targetSide: dy >= 0 ? "top" : "bottom",
    orientation: "vertical",
    corridorCoordinate: (from.x + to.x) / 2,
    spanStart: Math.min(from.y, to.y),
    spanEnd: Math.max(from.y, to.y),
  };
}

function portIndexForLane(laneOffset: number): number {
  if (laneOffset < 0) return 0;
  if (laneOffset > 0) return 2;
  return 1;
}

function approximateHandlePoint(
  nodePosition: CanvasPoint,
  side: CanvasPortSide,
  portOffset: number,
  metrics: CanvasRoutingMetrics,
): CanvasPoint {
  switch (side) {
    case "top":
      return { x: nodePosition.x + metrics.nodeWidth / 2 + portOffset, y: nodePosition.y };
    case "right":
      return { x: nodePosition.x + metrics.nodeWidth, y: nodePosition.y + metrics.nodeHeight / 2 + portOffset };
    case "bottom":
      return {
        x: nodePosition.x + metrics.nodeWidth / 2 + portOffset,
        y: nodePosition.y + metrics.nodeHeight,
      };
    case "left":
      return { x: nodePosition.x, y: nodePosition.y + metrics.nodeHeight / 2 + portOffset };
  }
}

function expandedObstacles(
  positions: ReadonlyMap<string, CanvasPoint>,
  excludedNodeIds: ReadonlySet<string>,
  metrics: CanvasRoutingMetrics,
): CanvasRect[] {
  return [...positions]
    .filter(([nodeId]) => !excludedNodeIds.has(nodeId))
    .map(([, position]) => ({
      left: position.x - metrics.obstacleClearance,
      right: position.x + metrics.nodeWidth + metrics.obstacleClearance,
      top: position.y - metrics.obstacleClearance,
      bottom: position.y + metrics.nodeHeight + metrics.obstacleClearance,
    }));
}

function labelObstacles(
  positions: ReadonlyMap<string, CanvasPoint>,
  metrics: CanvasRoutingMetrics,
): CanvasRect[] {
  return [...positions.values()].map((position) => ({
    left: position.x - RELATION_LABEL_NODE_GAP_PX,
    right: position.x + metrics.nodeWidth + RELATION_LABEL_NODE_GAP_PX,
    top: position.y - RELATION_LABEL_NODE_GAP_PX,
    bottom: position.y + metrics.nodeHeight + RELATION_LABEL_NODE_GAP_PX,
  }));
}

function labelIntersectsRect(point: CanvasPoint, rect: CanvasRect): boolean {
  const halfWidth = RELATION_LABEL_WIDTH_PX / 2;
  const halfHeight = RELATION_LABEL_HEIGHT_PX / 2;
  return (
    point.x - halfWidth <= rect.right &&
    point.x + halfWidth >= rect.left &&
    point.y - halfHeight <= rect.bottom &&
    point.y + halfHeight >= rect.top
  );
}

function safeLabelPoint(
  points: readonly CanvasPoint[],
  obstacles: readonly CanvasRect[],
  fallback: CanvasPoint,
): CanvasPoint {
  const segments = points
    .slice(1)
    .map((point, index) => ({ from: points[index]!, to: point }))
    .filter(({ from, to }) => from.x !== to.x || from.y !== to.y)
    .sort(
      (left, right) =>
        Math.hypot(right.to.x - right.from.x, right.to.y - right.from.y) -
        Math.hypot(left.to.x - left.from.x, left.to.y - left.from.y),
    );

  for (const segment of segments) {
    for (const ratio of [0.5, 0.25, 0.75]) {
      const candidate = {
        x: segment.from.x + (segment.to.x - segment.from.x) * ratio,
        y: segment.from.y + (segment.to.y - segment.from.y) * ratio,
      };
      // A relation label is part of the line, not an annotation floating beside it. Search
      // other segments/ratios when a card blocks the preferred point, but never move the pill
      // perpendicular to its route. The opaque pill surface visually interrupts the line at its
      // centre and makes the attachment unambiguous.
      if (!obstacles.some((obstacle) => labelIntersectsRect(candidate, obstacle))) return candidate;
    }
  }
  return fallback;
}

function segmentIntersectsRect(from: CanvasPoint, to: CanvasPoint, rect: CanvasRect): boolean {
  if (from.y === to.y) {
    return (
      from.y >= rect.top &&
      from.y <= rect.bottom &&
      Math.max(Math.min(from.x, to.x), rect.left) <= Math.min(Math.max(from.x, to.x), rect.right)
    );
  }
  if (from.x === to.x) {
    return (
      from.x >= rect.left &&
      from.x <= rect.right &&
      Math.max(Math.min(from.y, to.y), rect.top) <= Math.min(Math.max(from.y, to.y), rect.bottom)
    );
  }
  return false;
}

function routePointsForCorridor(
  source: CanvasPoint,
  target: CanvasPoint,
  sourceSide: CanvasPortSide,
  targetSide: CanvasPortSide,
  orientation: "horizontal" | "vertical",
  corridorCoordinate: number,
  sourceEscapeDistance: number,
  targetEscapeDistance: number,
): CanvasPoint[] {
  const sourceDirection = sideVector(sourceSide);
  const targetDirection = sideVector(targetSide);
  const sourceEscape = {
    x: source.x + sourceDirection.x * sourceEscapeDistance,
    y: source.y + sourceDirection.y * sourceEscapeDistance,
  };
  const targetEscape = {
    x: target.x + targetDirection.x * targetEscapeDistance,
    y: target.y + targetDirection.y * targetEscapeDistance,
  };

  return orientation === "horizontal"
    ? [
        source,
        sourceEscape,
        { x: sourceEscape.x, y: corridorCoordinate },
        { x: targetEscape.x, y: corridorCoordinate },
        targetEscape,
        target,
      ]
    : [
        source,
        sourceEscape,
        { x: corridorCoordinate, y: sourceEscape.y },
        { x: corridorCoordinate, y: targetEscape.y },
        targetEscape,
        target,
      ];
}

function safeEndpointEscapeDistance(
  point: CanvasPoint,
  side: CanvasPortSide,
  obstacles: readonly CanvasRect[],
): number {
  const distances = obstacles.flatMap((obstacle): number[] => {
    switch (side) {
      case "top":
        return point.x >= obstacle.left && point.x <= obstacle.right && obstacle.bottom <= point.y
          ? [point.y - obstacle.bottom]
          : [];
      case "right":
        return point.y >= obstacle.top && point.y <= obstacle.bottom && obstacle.left >= point.x
          ? [obstacle.left - point.x]
          : [];
      case "bottom":
        return point.x >= obstacle.left && point.x <= obstacle.right && obstacle.top >= point.y
          ? [obstacle.top - point.y]
          : [];
      case "left":
        return point.y >= obstacle.top && point.y <= obstacle.bottom && obstacle.right <= point.x
          ? [point.x - obstacle.right]
          : [];
    }
  });
  const nearestObstacleDistance = distances.length > 0 ? Math.min(...distances) : Number.POSITIVE_INFINITY;
  return Math.max(0, Math.min(ENDPOINT_ESCAPE_PX, nearestObstacleDistance - OBSTACLE_BOUNDARY_GAP_PX));
}

function facingEndpointGap(
  source: CanvasPoint,
  target: CanvasPoint,
  sourceSide: CanvasPortSide,
  targetSide: CanvasPortSide,
): number | null {
  if (sourceSide === "right" && targetSide === "left") return target.x - source.x;
  if (sourceSide === "left" && targetSide === "right") return source.x - target.x;
  if (sourceSide === "bottom" && targetSide === "top") return target.y - source.y;
  if (sourceSide === "top" && targetSide === "bottom") return source.y - target.y;
  return null;
}

function capFacingEndpointEscapes(
  sourceEscapeDistance: number,
  targetEscapeDistance: number,
  source: CanvasPoint,
  target: CanvasPoint,
  sourceSide: CanvasPortSide,
  targetSide: CanvasPortSide,
): { readonly source: number; readonly target: number } {
  const gap = facingEndpointGap(source, target, sourceSide, targetSide);
  if (gap === null || gap < 0) {
    return { source: sourceEscapeDistance, target: targetEscapeDistance };
  }
  const available = Math.max(0, gap - FACING_ENDPOINT_GAP_PX);
  const requested = sourceEscapeDistance + targetEscapeDistance;
  if (requested <= available || requested === 0) {
    return { source: sourceEscapeDistance, target: targetEscapeDistance };
  }
  const scale = available / requested;
  return { source: sourceEscapeDistance * scale, target: targetEscapeDistance * scale };
}

function routeIntersectsObstacles(points: readonly CanvasPoint[], obstacles: readonly CanvasRect[]): boolean {
  return points.slice(1).some((point, index) =>
    obstacles.some((obstacle) => segmentIntersectsRect(points[index]!, point, obstacle)),
  );
}

function corridorConflictsWithReserved(
  descriptor: RouteDescriptor,
  coordinate: number,
  reserved: readonly ReservedCorridor[],
): boolean {
  return reserved.some(
    (candidate) =>
      candidate.orientation === descriptor.orientation &&
      candidate.spanStart <= descriptor.spanEnd &&
      descriptor.spanStart <= candidate.spanEnd &&
      Math.abs(candidate.coordinate - coordinate) < LANE_GAP_PX,
  );
}

function nearestFreeCorridor(
  descriptor: RouteDescriptor,
  desiredCoordinate: number,
  source: CanvasPoint,
  target: CanvasPoint,
  obstacles: readonly CanvasRect[],
  reserved: readonly ReservedCorridor[],
  sourceEscapeDistance: number,
  targetEscapeDistance: number,
): number {
  for (let step = 0; step <= MAX_CORRIDOR_SEARCH_STEPS; step += 1) {
    const offsets = step === 0 ? [0] : [-step * CORRIDOR_SEARCH_STEP_PX, step * CORRIDOR_SEARCH_STEP_PX];
    for (const offset of offsets) {
      const coordinate = desiredCoordinate + offset;
      const points = routePointsForCorridor(
        source,
        target,
        descriptor.sourceSide,
        descriptor.targetSide,
        descriptor.orientation,
        coordinate,
        sourceEscapeDistance,
        targetEscapeDistance,
      );
      if (
        !routeIntersectsObstacles(points, obstacles) &&
        !corridorConflictsWithReserved(descriptor, coordinate, reserved)
      ) {
        return coordinate;
      }
    }
  }
  return desiredCoordinate;
}

/**
 * Assigns deterministic ports and parallel orthogonal lanes to edges sharing a visual corridor.
 * Semantic endpoints never change; only the presentation route is distributed.
 */
export function assignCanvasEdgeRoutes(
  edges: readonly CanvasEdgeRouteInput[],
  positions: ReadonlyMap<string, CanvasPoint>,
  metrics: CanvasRoutingMetrics,
): ReadonlyMap<string, CanvasEdgeRoute> {
  const descriptors = edges
    .map((edge) => describeRoute(edge, positions))
    .filter((descriptor): descriptor is RouteDescriptor => descriptor !== null);
  descriptors.sort((left, right) =>
    left.orientation !== right.orientation
      ? left.orientation < right.orientation
        ? -1
        : 1
      : left.corridorCoordinate !== right.corridorCoordinate
        ? left.corridorCoordinate - right.corridorCoordinate
        : left.edge.id < right.edge.id
          ? -1
          : left.edge.id > right.edge.id
            ? 1
            : 0,
  );
  const groups: RouteDescriptor[][] = [];

  for (const descriptor of descriptors) {
    const group = groups.find((candidate) =>
      candidate.some(
        (member) =>
          member.orientation === descriptor.orientation &&
          Math.abs(member.corridorCoordinate - descriptor.corridorCoordinate) < CORRIDOR_PROXIMITY_PX &&
          member.spanStart <= descriptor.spanEnd &&
          descriptor.spanStart <= member.spanEnd,
      ),
    );
    if (group) group.push(descriptor);
    else groups.push([descriptor]);
  }

  const routes = new Map<string, CanvasEdgeRoute>();
  const reserved: ReservedCorridor[] = [];
  for (const group of groups) {
    group.sort((left, right) => (left.edge.id < right.edge.id ? -1 : left.edge.id > right.edge.id ? 1 : 0));
    const center = (group.length - 1) / 2;
    group.forEach((descriptor, index) => {
      const laneOffset = (index - center) * LANE_GAP_PX;
      const portIndex = portIndexForLane(laneOffset);
      const sourcePosition = positions.get(descriptor.edge.from)!;
      const targetPosition = positions.get(descriptor.edge.to)!;
      const portOffset = CANVAS_PORT_OFFSETS_PX[portIndex]!;
      const sourcePoint = approximateHandlePoint(sourcePosition, descriptor.sourceSide, portOffset, metrics);
      const targetPoint = approximateHandlePoint(targetPosition, descriptor.targetSide, portOffset, metrics);
      const obstacles = expandedObstacles(positions, new Set([descriptor.edge.from, descriptor.edge.to]), metrics);
      const unconstrainedSourceEscape = safeEndpointEscapeDistance(sourcePoint, descriptor.sourceSide, obstacles);
      const unconstrainedTargetEscape = safeEndpointEscapeDistance(targetPoint, descriptor.targetSide, obstacles);
      const cappedEscapes = capFacingEndpointEscapes(
        unconstrainedSourceEscape,
        unconstrainedTargetEscape,
        sourcePoint,
        targetPoint,
        descriptor.sourceSide,
        descriptor.targetSide,
      );
      const sourceEscapeDistance = cappedEscapes.source;
      const targetEscapeDistance = cappedEscapes.target;
      const desiredCoordinate =
        (descriptor.orientation === "horizontal"
          ? (sourcePoint.y + targetPoint.y) / 2
          : (sourcePoint.x + targetPoint.x) / 2) + laneOffset;
      const endpointGap = facingEndpointGap(
        sourcePoint,
        targetPoint,
        descriptor.sourceSide,
        descriptor.targetSide,
      );
      const usesDirectShortConnection =
        endpointGap !== null && endpointGap >= 0 && endpointGap < ENDPOINT_ESCAPE_PX * 2 + FACING_ENDPOINT_GAP_PX;
      const corridorCoordinate = usesDirectShortConnection
        ? descriptor.orientation === "horizontal"
          ? (sourcePoint.y + targetPoint.y) / 2
          : (sourcePoint.x + targetPoint.x) / 2
        : nearestFreeCorridor(
            descriptor,
            desiredCoordinate,
            sourcePoint,
            targetPoint,
            obstacles,
            reserved,
            sourceEscapeDistance,
            targetEscapeDistance,
          );
      const routePoints = routePointsForCorridor(
        sourcePoint,
        targetPoint,
        descriptor.sourceSide,
        descriptor.targetSide,
        descriptor.orientation,
        corridorCoordinate,
        sourceEscapeDistance,
        targetEscapeDistance,
      );
      const fallbackLabelPoint =
        descriptor.orientation === "horizontal"
          ? {
              x: (routePoints[2]!.x + routePoints[3]!.x) / 2,
              y: corridorCoordinate,
            }
          : {
              x: corridorCoordinate,
              y: (routePoints[2]!.y + routePoints[3]!.y) / 2,
            };
      const labelPoint = safeLabelPoint(routePoints, labelObstacles(positions, metrics), fallbackLabelPoint);
      routes.set(descriptor.edge.id, {
        sourceHandle: `${descriptor.sourceSide}-${portIndex}-source`,
        targetHandle: `${descriptor.targetSide}-${portIndex}-target`,
        sourceSide: descriptor.sourceSide,
        targetSide: descriptor.targetSide,
        orientation: descriptor.orientation,
        laneOffset,
        corridorCoordinate,
        sourceEscapeDistance,
        targetEscapeDistance,
        labelPoint,
      });
      reserved.push({
        orientation: descriptor.orientation,
        coordinate: corridorCoordinate,
        spanStart: descriptor.spanStart,
        spanEnd: descriptor.spanEnd,
      });
    });
  }

  return routes;
}

function sideVector(side: CanvasPortSide): CanvasPoint {
  switch (side) {
    case "top":
      return { x: 0, y: -1 };
    case "right":
      return { x: 1, y: 0 };
    case "bottom":
      return { x: 0, y: 1 };
    case "left":
      return { x: -1, y: 0 };
  }
}

function simplifyOrthogonalPoints(points: readonly CanvasPoint[]): CanvasPoint[] {
  const route: CanvasPoint[] = [];
  for (const point of points) {
    const previous = route.at(-1);
    if (previous && point.x === previous.x && point.y === previous.y) continue;

    while (route.length >= 2) {
      const beforePrevious = route.at(-2)!;
      const currentPrevious = route.at(-1)!;
      const sharesVerticalLine =
        beforePrevious.x === currentPrevious.x && currentPrevious.x === point.x;
      const sharesHorizontalLine =
        beforePrevious.y === currentPrevious.y && currentPrevious.y === point.y;
      if (!sharesVerticalLine && !sharesHorizontalLine) break;
      route.pop();
    }
    route.push(point);
  }
  return route;
}

function roundedOrthogonalPath(points: readonly CanvasPoint[], radius: number): string {
  const route = simplifyOrthogonalPoints(points);
  if (route.length < 2) return "";
  let path = `M ${route[0]!.x} ${route[0]!.y}`;

  for (let index = 1; index < route.length - 1; index += 1) {
    const previous = route[index - 1]!;
    const current = route[index]!;
    const next = route[index + 1]!;
    const incoming = Math.hypot(current.x - previous.x, current.y - previous.y);
    const outgoing = Math.hypot(next.x - current.x, next.y - current.y);
    const cornerRadius = Math.min(radius, incoming / 2, outgoing / 2);
    const before = {
      x: current.x + ((previous.x - current.x) / incoming) * cornerRadius,
      y: current.y + ((previous.y - current.y) / incoming) * cornerRadius,
    };
    const after = {
      x: current.x + ((next.x - current.x) / outgoing) * cornerRadius,
      y: current.y + ((next.y - current.y) / outgoing) * cornerRadius,
    };
    path += ` L ${before.x} ${before.y} Q ${current.x} ${current.y} ${after.x} ${after.y}`;
  }

  const last = route.at(-1)!;
  return `${path} L ${last.x} ${last.y}`;
}

export function buildCanvasEdgePath(
  source: CanvasPoint,
  target: CanvasPoint,
  route: CanvasEdgeRoute,
): { readonly path: string; readonly label: CanvasPoint } {
  const sourceDirection = sideVector(route.sourceSide);
  const targetDirection = sideVector(route.targetSide);
  const sourceEscape = {
    x: source.x + sourceDirection.x * route.sourceEscapeDistance,
    y: source.y + sourceDirection.y * route.sourceEscapeDistance,
  };
  const targetEscape = {
    x: target.x + targetDirection.x * route.targetEscapeDistance,
    y: target.y + targetDirection.y * route.targetEscapeDistance,
  };

  if (route.orientation === "horizontal") {
    const corridorY = route.corridorCoordinate;
    return {
      path: roundedOrthogonalPath(
        [
          source,
          sourceEscape,
          { x: sourceEscape.x, y: corridorY },
          { x: targetEscape.x, y: corridorY },
          targetEscape,
          target,
        ],
        10,
      ),
      label: route.labelPoint,
    };
  }

  const corridorX = route.corridorCoordinate;
  return {
    path: roundedOrthogonalPath(
      [
        source,
        sourceEscape,
        { x: corridorX, y: sourceEscape.y },
        { x: corridorX, y: targetEscape.y },
        targetEscape,
        target,
      ],
      10,
    ),
    label: route.labelPoint,
  };
}

/**
 * Draws one branch of a support-link bundle. Every branch terminates at the same junction;
 * exactly one branch also paints the short shared trunk from that junction to the synthesis
 * target. The published support links remain independent relations — bundling is visual only.
 */
export function buildBundledSupportEdgePath(
  source: CanvasPoint,
  target: CanvasPoint,
  route: CanvasEdgeRoute,
  junction: CanvasPoint,
  drawTrunk: boolean,
): string {
  const sourceDirection = sideVector(route.sourceSide);
  const sourceEscape = {
    x: source.x + sourceDirection.x * route.sourceEscapeDistance,
    y: source.y + sourceDirection.y * route.sourceEscapeDistance,
  };
  const branchPoints =
    route.orientation === "horizontal"
      ? [
          source,
          sourceEscape,
          { x: sourceEscape.x, y: route.corridorCoordinate },
          { x: junction.x, y: route.corridorCoordinate },
          junction,
        ]
      : [
          source,
          sourceEscape,
          { x: route.corridorCoordinate, y: sourceEscape.y },
          { x: route.corridorCoordinate, y: junction.y },
          junction,
        ];
  return roundedOrthogonalPath(drawTrunk ? [...branchPoints, target] : branchPoints, 10);
}
