import { describe, expect, it } from "vitest";
import {
  assignCanvasEdgeRoutes,
  buildBundledSupportEdgePath,
  buildCanvasEdgePath,
} from "./canvas-edge-routing.js";

const metrics = { nodeWidth: 260, nodeHeight: 96, obstacleClearance: 12 };

const positions = new Map([
  ["left", { x: 0, y: 100 }],
  ["right-a", { x: 500, y: 100 }],
  ["right-b", { x: 620, y: 100 }],
  ["right-c", { x: 740, y: 100 }],
]);

const edges = [
  { id: "edge-c", from: "left", to: "right-c" },
  { id: "edge-a", from: "left", to: "right-a" },
  { id: "edge-b", from: "left", to: "right-b" },
];

describe("assignCanvasEdgeRoutes", () => {
  it("distributes relations sharing a corridor across stable parallel lanes and ports", () => {
    const routes = assignCanvasEdgeRoutes(edges, positions, metrics);

    expect(routes.get("edge-a")).toMatchObject({
      sourceHandle: "right-0-source",
      targetHandle: "left-0-target",
      laneOffset: -20,
    });
    expect(routes.get("edge-b")).toMatchObject({
      sourceHandle: "right-1-source",
      targetHandle: "left-1-target",
      laneOffset: 0,
    });
    expect(routes.get("edge-c")).toMatchObject({
      sourceHandle: "right-2-source",
      targetHandle: "left-2-target",
      laneOffset: 20,
    });
  });

  it("keeps assignments unchanged when input order changes", () => {
    const forward = assignCanvasEdgeRoutes(edges, positions, metrics);
    const reversed = assignCanvasEdgeRoutes([...edges].reverse(), positions, metrics);
    expect([...reversed]).toEqual([...forward]);
  });

  it("does not displace unrelated edges whose projected spans do not overlap", () => {
    const separatedPositions = new Map([
      ["a", { x: 0, y: 100 }],
      ["b", { x: 200, y: 100 }],
      ["c", { x: 500, y: 100 }],
      ["d", { x: 700, y: 100 }],
    ]);
    const routes = assignCanvasEdgeRoutes(
      [
        { id: "edge-left", from: "a", to: "b" },
        { id: "edge-right", from: "c", to: "d" },
      ],
      separatedPositions,
      metrics,
    );

    expect(routes.get("edge-left")?.laneOffset).toBe(0);
    expect(routes.get("edge-right")?.laneOffset).toBe(0);
  });

  it("gives each lane a distinct orthogonal path and label position", () => {
    const routes = assignCanvasEdgeRoutes(edges, positions, metrics);
    const source = { x: 260, y: 148 };
    const target = { x: 500, y: 148 };
    const routed = edges.map((edge) => buildCanvasEdgePath(source, target, routes.get(edge.id)!));

    expect(new Set(routed.map(({ path }) => path)).size).toBe(3);
    expect(new Set(routed.map(({ label }) => label.y)).size).toBe(3);
  });

  it("moves a corridor outside an unrelated node's expanded boundary", () => {
    const obstaclePositions = new Map([
      ["source", { x: 0, y: 100 }],
      ["obstacle", { x: 350, y: 100 }],
      ["target", { x: 700, y: 100 }],
    ]);
    const route = assignCanvasEdgeRoutes(
      [{ id: "edge", from: "source", to: "target" }],
      obstaclePositions,
      metrics,
    ).get("edge")!;

    const expandedTop = 100 - metrics.obstacleClearance;
    const expandedBottom = 100 + metrics.nodeHeight + metrics.obstacleClearance;
    expect(route.corridorCoordinate < expandedTop || route.corridorCoordinate > expandedBottom).toBe(true);
    expect(route.labelPoint.y + 9).toBeLessThan(100 - 4);
  });

  it("shortens the target stub when an adjacent card leaves less than the default turning space", () => {
    const adjacentPositions = new Map([
      ["stalemate", { x: 644, y: 548 }],
      ["control-process", { x: 340, y: 152 }],
      ["process-before-substance", { x: 340, y: 268 }],
    ]);
    const route = assignCanvasEdgeRoutes(
      [{ id: "cross-book", from: "stalemate", to: "control-process" }],
      adjacentPositions,
      metrics,
    ).get("cross-book")!;

    // Target bottom is y=248; the next card's expanded boundary starts at y=256.
    // Retaining one pixel of visual air leaves a seven-pixel perpendicular stub.
    expect(route.targetSide).toBe("bottom");
    expect(route.targetEscapeDistance).toBe(7);
  });

  it("prevents facing endpoint stubs from crossing into a loop between adjacent cards", () => {
    const adjacentPositions = new Map([
      ["upper", { x: 100, y: 100 }],
      ["lower", { x: 100, y: 216 }],
    ]);
    const route = assignCanvasEdgeRoutes(
      [{ id: "same-book", from: "upper", to: "lower" }],
      adjacentPositions,
      metrics,
    ).get("same-book")!;

    expect(route.sourceSide).toBe("bottom");
    expect(route.targetSide).toBe("top");
    expect(route.sourceEscapeDistance).toBe(9);
    expect(route.targetEscapeDistance).toBe(9);
    expect(route.sourceEscapeDistance + route.targetEscapeDistance).toBeLessThan(20);
    expect(buildCanvasEdgePath({ x: 230, y: 196 }, { x: 230, y: 216 }, route).path).toBe(
      "M 230 196 L 230 216",
    );
  });

  it("keeps short facing connections on their own ports instead of side-laning into a capsule", () => {
    const adjacentPositions = new Map([
      ["upper", { x: 100, y: 100 }],
      ["lower", { x: 100, y: 216 }],
    ]);
    const routes = assignCanvasEdgeRoutes(
      [
        { id: "edge-a", from: "upper", to: "lower" },
        { id: "edge-b", from: "upper", to: "lower" },
      ],
      adjacentPositions,
      metrics,
    );

    expect(routes.get("edge-a")?.corridorCoordinate).toBe(206);
    expect(routes.get("edge-b")?.corridorCoordinate).toBe(254);
  });
});

describe("buildBundledSupportEdgePath", () => {
  it("terminates every branch at one junction and paints the shared trunk only once", () => {
    const route = assignCanvasEdgeRoutes(
      [{ id: "support", from: "left", to: "right-a" }],
      positions,
      metrics,
    ).get("support")!;
    const source = { x: 260, y: 148 };
    const target = { x: 500, y: 148 };
    const junction = { x: 464, y: 148 };

    const branch = buildBundledSupportEdgePath(source, target, route, junction, false);
    const trunkOwner = buildBundledSupportEdgePath(source, target, route, junction, true);

    expect(branch).toContain("464 148");
    expect(branch).not.toContain("500 148");
    // The rounded-path simplifier may remove the junction token when junction and target are
    // perfectly collinear; ending at the target still proves this branch owns the shared trunk.
    expect(trunkOwner).toContain("500 148");
  });
});
