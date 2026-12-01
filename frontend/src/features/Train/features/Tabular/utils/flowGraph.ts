import { ParameterData } from "../types/tabularTypes";

type Layer = ParameterData["layers"][number];

export interface GraphNode {
  id: string;
  data: { value: Layer["value"] | "root"; parameters?: number[] };
}
export interface GraphEdge {
  id: string;
  source: string;
  target: string;
}

export interface Chain {
  /** Layers in order from Start, each with the connector leading into it. */
  links: { nodeId: string; edgeId: string; layer: Layer }[];
  /** Layers and connectors that form a loop (empty when there is none). */
  loopNodeIds: string[];
  loopEdgeIds: string[];
  /** Layers with no path from Start. */
  unconnectedNodeIds: string[];
}

/**
 * Follows connections from Start, one per layer (if a layer has several,
 * the last one wins), and reports loops and layers left out of the chain.
 */
export function followChain(nodes: GraphNode[], edges: GraphEdge[]): Chain {
  const nextEdge = new Map<string, GraphEdge>();
  edges.forEach((edge) => nextEdge.set(edge.source, edge));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  // Where each layer sits in the chain (Start is before the first).
  const index = new Map<string, number>([["root", -1]]);
  const links: Chain["links"] = [];
  let loopNodeIds: string[] = [];
  let loopEdgeIds: string[] = [];

  let edge = nextEdge.get("root");
  while (edge) {
    const node = byId.get(edge.target);
    if (!node) break;
    const seen = index.get(node.id);
    if (seen !== undefined) {
      // Back at a layer already in the chain: from there on is the loop.
      const loop = links.slice(Math.max(seen, 0));
      loopNodeIds = loop.map((link) => link.nodeId);
      loopEdgeIds = [...loop.slice(1).map((link) => link.edgeId), edge.id];
      break;
    }
    index.set(node.id, links.length);
    links.push({
      nodeId: node.id,
      edgeId: edge.id,
      layer: {
        value: node.data.value as Layer["value"],
        parameters: node.data.parameters ?? [],
      },
    });
    edge = nextEdge.get(node.id);
  }

  return {
    links: links,
    loopNodeIds: loopNodeIds,
    loopEdgeIds: loopEdgeIds,
    unconnectedNodeIds: nodes
      .filter((node) => !index.has(node.id))
      .map((node) => node.id),
  };
}

export interface Box {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where box `id` should go so it is at least `gap` away from every other
 * box: the nearest free spot right beside, above or below another box.
 * Pushing it out of one box at a time can bounce it between two
 * neighbours forever, so this checks each spot against every box.
 */
export function kickAway(boxes: Box[], id: string, gap: number) {
  const me = boxes.find((box) => box.id === id);
  if (!me) return undefined;
  const others = boxes.filter((box) => box.id !== id);
  const fits = (x: number, y: number) =>
    others.every(
      (box) =>
        x >= box.x + box.width + gap ||
        box.x >= x + me.width + gap ||
        y >= box.y + box.height + gap ||
        box.y >= y + me.height + gap
    );
  if (fits(me.x, me.y)) return { x: me.x, y: me.y };

  const spots = others.flatMap((box) => [
    { x: box.x + box.width + gap, y: me.y }, // right of it
    { x: box.x - gap - me.width, y: me.y }, // left of it
    { x: me.x, y: box.y + box.height + gap }, // below it
    { x: me.x, y: box.y - gap - me.height }, // above it
  ]);
  const distance = (spot: { x: number; y: number }) =>
    Math.hypot(spot.x - me.x, spot.y - me.y);
  const free = spots
    .filter((spot) => fits(spot.x, spot.y))
    .sort((a, b) => distance(a) - distance(b));
  // Below everything always fits.
  const lowest = Math.max(...others.map((box) => box.y + box.height));
  return free[0] ?? { x: me.x, y: lowest + gap };
}
