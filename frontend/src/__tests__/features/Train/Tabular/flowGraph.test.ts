import {
  Box,
  followChain,
  kickAway,
} from "@/features/Train/features/Tabular/utils/flowGraph";

const node = (id: string, value = "RELU") => ({
  id: id,
  data: { value: value as "RELU", parameters: [] },
});
const start = { id: "root", data: { value: "root" as const } };
const edge = (source: string, target: string) => ({
  id: `${source}>${target}`,
  source: source,
  target: target,
});

describe("followChain", () => {
  it("follows Start through every layer in order", () => {
    const chain = followChain(
      [start, node("a"), node("b")],
      [edge("root", "a"), edge("a", "b")]
    );
    expect(chain.links.map((link) => link.nodeId)).toEqual(["a", "b"]);
    expect(chain.links.map((link) => link.edgeId)).toEqual(["root>a", "a>b"]);
    expect(chain.loopEdgeIds).toEqual([]);
    expect(chain.unconnectedNodeIds).toEqual([]);
  });

  it("names the layers and connectors in a loop", () => {
    const chain = followChain(
      [start, node("a"), node("b"), node("c")],
      [edge("root", "a"), edge("a", "b"), edge("b", "c"), edge("c", "b")]
    );
    expect(chain.loopNodeIds).toEqual(["b", "c"]);
    expect(chain.loopEdgeIds).toEqual(["b>c", "c>b"]);
  });

  it("lists layers with no path from Start, including a dropped branch", () => {
    const chain = followChain(
      [start, node("a"), node("b"), node("c"), node("d"), node("e")],
      // a has two connections: the last one (to c) wins, so b is left out.
      // d -> e is its own island.
      [edge("root", "a"), edge("a", "b"), edge("a", "c"), edge("d", "e")]
    );
    expect(chain.links.map((link) => link.nodeId)).toEqual(["a", "c"]);
    expect(chain.unconnectedNodeIds).toEqual(["b", "d", "e"]);
  });

  it("reports every layer as loose when Start has no connection", () => {
    expect(followChain([start, node("a")], []).unconnectedNodeIds).toEqual([
      "a",
    ]);
  });
});

describe("kickAway", () => {
  const box = (id: string, x: number, y: number): Box => ({
    id: id,
    x: x,
    y: y,
    width: 100,
    height: 50,
  });
  const apart = (a: Box, b: Box, gap: number) =>
    a.x >= b.x + b.width + gap ||
    b.x >= a.x + a.width + gap ||
    a.y >= b.y + b.height + gap ||
    b.y >= a.y + a.height + gap;

  it("leaves a box that is already far enough from the others", () => {
    expect(kickAway([box("a", 0, 0), box("me", 0, 100)], "me", 24)).toEqual({
      x: 0,
      y: 100,
    });
  });

  it("moves an overlapping box the shortest way out", () => {
    expect(kickAway([box("a", 0, 0), box("me", 0, 40)], "me", 24)).toEqual({
      x: 0,
      y: 74,
    });
  });

  it("finds a free spot when squeezed between two boxes", () => {
    // Pushing out of one box at a time bounced between these two forever.
    const boxes = [box("above", 0, 0), box("below", 0, 100), box("me", 0, 40)];
    const to = kickAway(boxes, "me", 24);
    expect(to).toBeDefined();
    const moved = { ...box("me", 0, 0), ...to };
    expect(apart(moved, boxes[0], 24)).toBe(true);
    expect(apart(moved, boxes[1], 24)).toBe(true);
  });
});
