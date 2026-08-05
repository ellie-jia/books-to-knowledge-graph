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
      const sourceEscapeDistance = safeEndpointEscapeDistance(sourcePoint, descriptor.sourceSide, obstacles);
      const targetEscapeDistance = safeEndpointEscapeDistance(targetPoint, descriptor.targetSide, obstacles);
      const desiredCoordinate =
        (descriptor.orientation === "horizontal"
          ? (sourcePoint.y + targetPoint.y) / 2
          : (sourcePoint.x + targetPoint.x) / 2) + laneOffset;
      const corridorCoordinate = nearestFreeCorridor(
        descriptor,
        desiredCoordinate,
        sourcePoint,
        targetPoint,
        obstacles,
        reserved,
        sourceEscapeDistance,
        targetEscapeDistance,
      );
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

function removeDuplicatePoints(points: readonly CanvasPoint[]): CanvasPoint[] {
  return points.filter(
    (point, index) => index === 0 || point.x !== points[index - 1]!.x || point.y !== points[index - 1]!.y,
  );
}

function roundedOrthogonalPath(points: readonly CanvasPoint[], radius: number): string {
  const route = removeDuplicatePoints(points);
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
      label: { x: (sourceEscape.x + targetEscape.x) / 2, y: corridorY },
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
    label: { x: corridorX, y: (sourceEscape.y + targetEscape.y) / 2 },
  };
}
