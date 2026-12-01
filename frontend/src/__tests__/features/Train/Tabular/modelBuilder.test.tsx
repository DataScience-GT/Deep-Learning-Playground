import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import TabularFlow from "@/features/Train/features/Tabular/components/TabularFlow";
import TabularParametersStep from "@/features/Train/features/Tabular/components/TabularParametersStep";
import { TrainspaceData } from "@/features/Train/features/Tabular/types/tabularTypes";
import { toast } from "react-toastify";
import type {
  Connection,
  Edge,
  EdgeProps,
  Node,
  NodeChange,
  ReactFlowProps,
} from "reactflow";

// jsdom can't measure nodes, so the real ReactFlow canvas never draws edges
// or their labels. This stand-in renders the same nodes and connectors
// (with our node and connector components), applies select / move / size
// changes like ReactFlow does, and keeps the props so a test can connect
// layers or finish a drag the way a user would.
const mockFlow: { props?: ReactFlowProps } = {};
const mockDeleteElements = jest.fn();
const connect = (connection: Partial<Connection>) =>
  act(() => mockFlow.props?.onConnect?.(connection as Connection));
const changeNodes = (changes: NodeChange[]) =>
  act(() => mockFlow.props?.onNodesChange?.(changes));
const flowNodes = () => mockFlow.props?.nodes ?? [];
const flowEdges = () => mockFlow.props?.edges ?? [];
jest.mock("reactflow", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  type Item = {
    id: string;
    selected?: boolean;
    position?: unknown;
    width?: number;
    height?: number;
  };
  type Change = {
    id: string;
    type: string;
    selected?: boolean;
    position?: unknown;
    dimensions?: { width: number; height: number };
  };
  const useListState = (initial: Item[]) => {
    const [items, setItems] = React.useState(initial);
    const onChange = (changes: Change[]) =>
      setItems((current) =>
        current.map((item) =>
          changes
            .filter((change) => change.id === item.id)
            .reduce((next, change) => {
              if (change.type === "select")
                return { ...next, selected: change.selected };
              if (change.type === "position" && change.position)
                return { ...next, position: change.position };
              if (change.type === "dimensions" && change.dimensions)
                return { ...next, ...change.dimensions };
              return next;
            }, item)
        )
      );
    return [items, setItems, onChange];
  };
  const y = (nodes: Node[] | undefined, id: string) =>
    nodes?.find((node) => node.id === id)?.position.y ?? 0;
  return {
    __esModule: true,
    default: function ReactFlow(props: ReactFlowProps) {
      mockFlow.props = props;
      React.useEffect(
        () =>
          props.onInit?.({
            project: (p: unknown) => p,
            fitView: () => true,
          } as unknown as Parameters<NonNullable<ReactFlowProps["onInit"]>>[0]),
        []
      );
      return (
        <div
          data-testid="canvas"
          onDragOver={props.onDragOver}
          onDrop={props.onDrop}
        >
          {(props.nodes ?? []).map((node: Node) => {
            const NodeType = props.nodeTypes?.[node.type ?? ""];
            return (
              <div data-testid="node" data-node={node.id} key={node.id}>
                {NodeType ? (
                  <NodeType
                    id={node.id}
                    data={node.data}
                    selected={!!node.selected}
                    isConnectable
                  />
                ) : (
                  node.data.label
                )}
              </div>
            );
          })}
          {(props.edges ?? []).map((edge: Edge) => {
            const EdgeType = props.edgeTypes?.[edge.type ?? ""] as
              | React.ComponentType<EdgeProps>
              | undefined;
            return (
              <span
                data-testid={`edge-${edge.id}`}
                data-error={edge.data?.error ? "true" : undefined}
                key={edge.id}
              >
                {EdgeType ? (
                  <EdgeType
                    {...(edge as unknown as EdgeProps)}
                    sourceX={10}
                    targetX={10}
                    sourceY={y(props.nodes, edge.source)}
                    targetY={y(props.nodes, edge.target)}
                    selected={!!edge.selected}
                    markerEnd="url(#arrow)"
                  />
                ) : (
                  edge.label
                )}
              </span>
            );
          })}
        </div>
      );
    },
    useNodesState: useListState,
    useEdgesState: useListState,
    useReactFlow: () => ({ deleteElements: mockDeleteElements }),
    addEdge: (params: Connection, edges: Edge[]) => [
      ...edges,
      { ...params, id: `e-${params.source}-${params.target}` },
    ],
    BaseEdge: ({ path }: { path: string }) => (
      <svg>
        <path data-testid="edge-path" d={path} />
      </svg>
    ),
    EdgeLabelRenderer: ({ children }: { children: React.ReactNode }) =>
      children,
    getBezierPath: () => ["M 0,0", 0, 0],
    MarkerType: { ArrowClosed: "arrowclosed" },
    Handle: () => null,
    Controls: () => null,
    Background: () => null,
    Position: { Top: "top", Bottom: "bottom" },
    BackgroundVariant: { Dots: "dots" },
  };
});
// nanoid 5 ships ESM only, which Jest can't load.
jest.mock("nanoid/non-secure", () => {
  let count = 0;
  return { nanoid: () => `new${++count}` };
});
jest.mock("react-toastify", () => ({ toast: { error: jest.fn() } }));

// The step needs the store, the columns query and the step action; stub them.
const mockState: { trainspace?: TrainspaceData<"PARAMETERS"> } = {};
const mockDispatch = jest.fn();
jest.mock("../../../../common/redux/hooks", () => ({
  useAppSelector: (select: (state: unknown) => unknown) =>
    select({ trainspace: { current: mockState.trainspace } }),
  useAppDispatch: () => mockDispatch,
}));
jest.mock("../../../../features/Train/redux/trainspaceApi", () => ({
  useLazyGetColumnsFromDatasetQuery: () => [
    () => undefined,
    {
      data: [
        "sepal length (cm)",
        "sepal width (cm)",
        "petal length (cm)",
        "petal width (cm)",
        "target",
      ],
      error: undefined,
    },
  ],
}));
jest.mock(
  "../../../../features/Train/features/Tabular/redux/tabularActions",
  () => ({
    updateTabularTrainspaceData: (payload: unknown) => ({
      type: "update",
      payload: payload,
    }),
  })
);
// tabularConstants imports every step; only the parameters step is tested.
jest.mock(
  "../../../../features/Train/features/Tabular/components/TabularDatasetStep",
  () => () => null
);
jest.mock(
  "../../../../features/Train/features/Tabular/components/TabularReviewStep",
  () => () => null
);
jest.mock(
  "../../../../features/Train/features/Tabular/components/TabularTrainspace",
  () => () => null
);

// jsdom has no DragEvent, and a plain Event drops clientX/clientY.
class MockDragEvent extends MouseEvent {}
Object.defineProperty(window, "DragEvent", { value: MockDragEvent });

const IRIS_FEATURES = [
  "sepal length (cm)",
  "sepal width (cm)",
  "petal length (cm)",
  "petal width (cm)",
];

// Queries stay inside the canvas: the hidden drag images have fields too.
const canvas = () => within(screen.getByTestId("canvas"));
const nodeCount = () => screen.getAllByTestId("node").length;
const nodeEl = (id: string) =>
  screen
    .getAllByTestId("node")
    .find((el) => el.getAttribute("data-node") === id) as HTMLElement;
const isRed = (id: string) => !!nodeEl(id).querySelector("[data-error]");
const edgeEl = (id: string) => screen.getByTestId(`edge-${id}`);
const edgeLabel = (id: string) => edgeEl(id).textContent;
const outputSizeFields = () =>
  canvas().getAllByLabelText(/Output Size/) as HTMLInputElement[];
const lastCall = (fn: jest.Mock) => fn.mock.calls[fn.mock.calls.length - 1];
const alerts = () =>
  screen.queryAllByRole("alert").map((alert) => alert.textContent);
const drop = (value: string, at = { clientX: 0, clientY: 0 }) =>
  fireEvent.drop(screen.getByTestId("canvas"), {
    ...at,
    dataTransfer: { getData: () => value },
  });

beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.restoreAllMocks());

describe("TabularFlow (model builder)", () => {
  it("shows each Linear's input size on the connector instead of asking for it", () => {
    render(<TabularFlow inputSize={4} outputSize={3} />);
    // Start -> Linear -> ReLU -> Linear -> Softmax on Iris.
    expect(edgeLabel("eroot-0")).toBe("4");
    expect(edgeLabel("e0-1")).toBe("10");
    expect(edgeLabel("e1-2")).toBe("10");
    expect(edgeLabel("e2-3")).toBe("3");
    expect(canvas().queryByLabelText(/Input Size/)).toBeNull();
    expect(outputSizeFields()).toHaveLength(2);
    expect(screen.getByText(/Output: 3 values \(needs 3\)/)).toBeTruthy();
  });

  it("sends the full layers to the step, with no warnings for the Iris default", () => {
    const setLayers = jest.fn();
    render(<TabularFlow setLayers={setLayers} inputSize={4} outputSize={3} />);
    expect(lastCall(setLayers)).toEqual([
      [
        { value: "LINEAR", parameters: [4, 10] },
        { value: "RELU", parameters: [] },
        { value: "LINEAR", parameters: [10, 3] },
        { value: "SOFTMAX", parameters: [-1] },
      ],
      [],
    ]);
    expect(alerts()).toEqual([]);
    expect(["LINEAR-0", "RELU-1", "LINEAR-2", "SOFTMAX-3"].some(isRed)).toBe(
      false
    );
  });

  it("draws every connector as a thicker arrow", () => {
    render(<TabularFlow inputSize={4} outputSize={3} />);
    for (const edge of flowEdges()) {
      expect(edge.markerEnd).toMatchObject({ type: "arrowclosed" });
      expect(Number(edge.style?.strokeWidth)).toBeGreaterThanOrEqual(2);
    }
  });

  it("saves a size as you type and carries it down the chain", () => {
    const setLayers = jest.fn();
    render(<TabularFlow setLayers={setLayers} inputSize={4} outputSize={3} />);
    const nodesBefore = flowNodes();

    // No blur: the old builder only saved on blur.
    fireEvent.change(outputSizeFields()[0], { target: { value: "8" } });

    expect(edgeLabel("e0-1")).toBe("8");
    expect(edgeLabel("e1-2")).toBe("8");
    expect(lastCall(setLayers)[0][2]).toEqual({
      value: "LINEAR",
      parameters: [8, 3],
    });
    // The edit replaced the node's data instead of changing it in place.
    expect(nodesBefore[1].data.parameters).toEqual([4, 10]);
    expect(flowNodes()[1].data.parameters).toEqual([4, 8]);
  });

  it("warns, and outlines the layer in red, when the last layer doesn't match the classes", () => {
    const setLayers = jest.fn();
    render(<TabularFlow setLayers={setLayers} inputSize={4} outputSize={3} />);
    fireEvent.change(outputSizeFields()[1], { target: { value: "5" } });
    expect(alerts()).toEqual([expect.stringMatching(/outputs 5 values/)]);
    expect(lastCall(setLayers)[1]).toHaveLength(1);
    expect(isRed("LINEAR-2")).toBe(true);
    expect(isRed("LINEAR-0")).toBe(false);
  });

  it("warns about a loop, colours it red, and curves the connector going back up", () => {
    render(<TabularFlow inputSize={4} outputSize={3} />);
    connect({ source: "LINEAR-2", target: "LINEAR-0" });

    expect(alerts()).toEqual([expect.stringMatching(/form a loop/)]);
    for (const id of ["LINEAR-0", "RELU-1", "LINEAR-2"])
      expect(isRed(id)).toBe(true);
    for (const id of ["e0-1", "e1-2", "e-LINEAR-2-LINEAR-0"])
      expect(edgeEl(id).getAttribute("data-error")).toBe("true");
    expect(edgeEl("eroot-0").getAttribute("data-error")).toBeNull();
    // Down connectors use the normal curve; the one going up swings out to
    // the right (x = 10 + 280) instead of running back over them.
    const path = within(edgeEl("e-LINEAR-2-LINEAR-0"))
      .getByTestId("edge-path")
      .getAttribute("d");
    expect(path).toContain("290");
    expect(
      within(edgeEl("e0-1")).getByTestId("edge-path").getAttribute("d")
    ).toBe("M 0,0");
  });

  it("blocks training while a layer isn't connected to Start, and outlines it in red", () => {
    const setLayers = jest.fn();
    render(<TabularFlow setLayers={setLayers} inputSize={4} outputSize={3} />);
    fireEvent.click(screen.getByRole("button", { name: "TANH" }));
    const tanh = flowNodes()[flowNodes().length - 1].id;

    expect(alerts()).toEqual([
      "1 layer isn't connected to Start: Tanh. Connect it or delete it.",
    ]);
    expect(isRed(tanh)).toBe(true);
    expect(lastCall(setLayers)[1]).toHaveLength(1);

    // Connected after Softmax it is no longer loose; Tanh keeps 3 values.
    connect({ source: "SOFTMAX-3", target: tanh });
    expect(alerts()).toEqual([]);
    expect(isRed(tanh)).toBe(false);
  });

  it("adds a layer dropped from the palette and ignores anything else", () => {
    render(<TabularFlow inputSize={4} outputSize={3} />);
    expect(nodeCount()).toBe(5); // Start + 4 layers

    drop("RELU");
    expect(nodeCount()).toBe(6);

    // A plain object key, a made-up name, and an empty drop add nothing.
    drop("constructor");
    drop("CONV2D");
    drop("");
    expect(nodeCount()).toBe(6);
  });

  it("drags a faded copy of the layer box, held by its middle, and drops it centred on the cursor", () => {
    jest
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({ width: 200, height: 80, left: 0, top: 0 } as DOMRect);
    render(<TabularFlow inputSize={4} outputSize={3} />);

    const setData = jest.fn();
    const setDragImage = jest.fn();
    fireEvent.dragStart(screen.getByRole("button", { name: "LINEAR" }), {
      dataTransfer: { setData, setDragImage },
    });
    expect(setData).toHaveBeenCalledWith("application/dlp-layer", "LINEAR");
    const [image, offsetX, offsetY] = setDragImage.mock.calls[0];
    expect(image.textContent).toContain("Linear");
    expect([offsetX, offsetY]).toEqual([100, 40]);

    drop("LINEAR", { clientX: 300, clientY: 200 });
    expect(flowNodes()[flowNodes().length - 1].position).toEqual({
      x: 200,
      y: 160,
    });
  });

  it("adds a clicked layer below the lowest one", () => {
    render(<TabularFlow inputSize={4} outputSize={3} />);
    fireEvent.click(screen.getByRole("button", { name: "TANH" }));
    expect(nodeCount()).toBe(6);
    // Softmax sits at y 520; boxes aren't measured in jsdom (height 0).
    expect(flowNodes()[5].position).toEqual({ x: 10, y: 544 });
  });

  it("deletes with the Delete key or the × on a selected layer or connector", () => {
    render(<TabularFlow inputSize={4} outputSize={3} />);
    expect(mockFlow.props?.deleteKeyCode).toEqual(["Delete", "Backspace"]);
    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();

    changeNodes([{ type: "select", id: "RELU-1", selected: true }]);
    fireEvent.click(screen.getByRole("button", { name: "Delete ReLU layer" }));
    expect(mockDeleteElements).toHaveBeenCalledWith({
      nodes: [{ id: "RELU-1" }],
    });

    act(() =>
      mockFlow.props?.onEdgesChange?.([
        { type: "select", id: "e0-1", selected: true },
      ])
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete connection" }));
    expect(mockDeleteElements).toHaveBeenCalledWith({
      edges: [{ id: "e0-1" }],
    });
  });

  it("kicks a layer dropped on top of another clear of it, with a short animation", async () => {
    render(<TabularFlow inputSize={4} outputSize={3} />);
    changeNodes(
      flowNodes().map((node) => ({
        type: "dimensions",
        id: node.id,
        dimensions: { width: 200, height: 80 },
      }))
    );
    // Drag ReLU onto the first Linear and let go.
    changeNodes([
      { type: "position", id: "RELU-1", position: { x: 10, y: 140 } },
    ]);
    act(() =>
      mockFlow.props?.onNodeDragStop?.(
        {} as React.MouseEvent,
        flowNodes()[2],
        []
      )
    );

    const relu = flowNodes()[2];
    expect(relu.style?.transition).toMatch(/transform/);
    for (const other of flowNodes().filter((node) => node.id !== "RELU-1")) {
      const apart =
        relu.position.x >= other.position.x + 200 + 24 ||
        other.position.x >= relu.position.x + 200 + 24 ||
        relu.position.y >= other.position.y + 80 + 24 ||
        other.position.y >= relu.position.y + 80 + 24;
      expect(apart).toBe(true);
    }
    // The animation is removed afterwards so dragging doesn't lag.
    await waitFor(() => expect(flowNodes()[2].style?.transition).toBeFalsy());
  });

  it("opens a full-screen builder and closes it with the button or Esc", () => {
    render(<TabularFlow inputSize={4} outputSize={3} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Full screen builder" })
    );
    expect(
      screen
        .getByRole("button", { name: "Exit full screen" })
        .getAttribute("aria-pressed")
    ).toBe("true");
    expect(document.body.style.overflow).toBe("hidden");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Full screen builder" }));
    expect(document.body.style.overflow).toBe("");

    fireEvent.click(
      screen.getByRole("button", { name: "Full screen builder" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Exit full screen" }));
    expect(screen.getByRole("button", { name: "Full screen builder" }));
  });

  it("gives a new Softmax dimension -1 and blocks a new Linear until it has a size", () => {
    const setLayers = jest.fn();
    render(<TabularFlow setLayers={setLayers} inputSize={4} outputSize={3} />);

    drop("SOFTMAX");
    const dimensions = canvas().getAllByLabelText(
      /Dimension/
    ) as HTMLInputElement[];
    expect(dimensions[dimensions.length - 1].value).toBe("-1");

    // A new Linear starts empty; once connected it is an error, not a 0 sent to Django.
    drop("LINEAR");
    const newLinear = flowNodes()[flowNodes().length - 1].id;
    connect({ source: "SOFTMAX-3", target: newLinear });
    expect(alerts()).toContainEqual(
      expect.stringMatching(
        /Linear \(layer 5\) Output Size must be a whole number/
      )
    );
    expect(lastCall(setLayers)[1].length).toBeGreaterThan(0);
  });
});

describe("TabularParametersStep", () => {
  const trainspace = (features: string[]): TrainspaceData<"PARAMETERS"> => ({
    name: "Iris demo",
    dataSource: "TABULAR",
    step: 1,
    datasetData: { name: "IRIS", isDefaultDataset: true },
    parameterData: {
      targetCol: "target",
      features: features,
      problemType: "CLASSIFICATION",
      criterion: "CELOSS",
      optimizerName: "SGD",
      shuffle: true,
      epochs: 5,
      testSize: 0.2,
      batchSize: 20,
      layers: [],
    },
  });
  const renderStep = () =>
    render(
      <TabularParametersStep
        renderStepperButtons={(submit) => (
          <button onClick={() => submit(mockState.trainspace!)}>Next</button>
        )}
        setIsModified={jest.fn()}
        setStep={jest.fn()}
      />
    );

  it("saves the layers when the builder has no warnings", async () => {
    mockState.trainspace = trainspace(IRIS_FEATURES);
    renderStep();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(mockDispatch).toHaveBeenCalled());
    expect(toast.error).not.toHaveBeenCalled();
    expect(
      mockDispatch.mock.calls[0][0].payload.current.parameterData.layers[0]
    ).toEqual({ value: "LINEAR", parameters: [4, 10] });
  });

  it("blocks Next with the builder's first warning", async () => {
    mockState.trainspace = trainspace([]);
    renderStep();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(toast.error).toHaveBeenCalledWith(
      "Pick at least one feature column."
    );
    expect(mockDispatch).not.toHaveBeenCalled();
  });
});
