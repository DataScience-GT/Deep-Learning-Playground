import HtmlTooltip from "@/common/components/HtmlTooltip";
import InfoIcon from "@mui/icons-material/Info";
import {
  Alert,
  Button,
  Card,
  Divider,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import React, { useEffect, useMemo, useState } from "react";
import ReactFlow, {
  Background,
  BackgroundVariant,
  Controls,
  Edge,
  Handle,
  Node,
  NodeTypes,
  Position,
  ReactFlowInstance,
  XYPosition,
  addEdge,
  useEdgesState,
  useNodesState,
} from "reactflow";
import "reactflow/dist/style.css";
import {
  ALL_LAYERS,
  DEFAULT_LAYERS,
  STEP_SETTINGS,
} from "../constants/tabularConstants";
import { ParameterData } from "../types/tabularTypes";
import { inferArchitecture } from "../utils/trainRequest";
import assert from "assert";
import { nanoid } from "nanoid/non-secure";

interface TabularFlowProps {
  setLayers?: (layers: ParameterData["layers"], errors: string[]) => void;
  /** Number of feature columns, i.e. the width going into the first layer. */
  inputSize: number;
  /** Width the last layer must output, when known. */
  outputSize?: number;
}

const DRAG_TYPE = "application/dlp-layer";
const EDGE_LABEL_STYLE = { fontSize: 16, fontWeight: 600 };
const showWidth = (width: number | undefined) =>
  width !== undefined && Number.isInteger(width) && width > 0
    ? String(width)
    : "?";

export default function TabularFlow(props: TabularFlowProps) {
  const { setLayers, inputSize, outputSize } = props;

  const initialNodes: Node<LayerNodeData>[] = [
    ROOT_NODE,
    ...DEFAULT_LAYERS.IRIS.map((layer, i) => ({
      id: `${layer.value}-${i}`,
      type: "textUpdater",
      position: {
        x: DEFAULT_X_POSITION,
        y: (i + 1) * 130,
      },
      data: {
        label: STEP_SETTINGS.PARAMETERS.layers[layer.value].label,
        value: layer.value,
        parameters: layer.parameters.slice(),
        onChange: onChange,
      },
    })),
  ];
  const initialEdges: Edge[] = createInitialEdges();

  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);
  const [flow, setFlow] = useState<ReactFlowInstance>();

  const { chain, cycle } = useMemo(
    () => followChain(nodes, edges),
    [nodes, edges]
  );
  const architecture = useMemo(
    () =>
      inferArchitecture(
        chain.map((link) => link.layer),
        inputSize,
        outputSize
      ),
    [chain, inputSize, outputSize]
  );
  const errors = cycle
    ? ["The layers form a loop. Remove one of the connections."]
    : architecture.errors;

  useEffect(() => {
    setLayers?.(architecture.layers, errors);
  }, [architecture, cycle]);

  // Each connector shows how many values flow through it, so a Linear layer
  // only asks for its output size.
  const labeledEdges = useMemo(() => {
    const labels = new Map(
      chain.map((link, i) => [
        link.edgeId,
        showWidth(i === 0 ? inputSize : architecture.widths[i - 1]),
      ])
    );
    return edges.map((edge) =>
      labels.has(edge.id)
        ? { ...edge, label: labels.get(edge.id), labelStyle: EDGE_LABEL_STYLE }
        : edge
    );
  }, [edges, chain, architecture, inputSize]);

  function onChange(args: OnChangeArgs) {
    setNodes((nds) =>
      nds.map((node) => {
        if (node.id !== args.id) return node;
        if (!node.data.parameters) return node;

        const parameters = node.data.parameters.slice();
        parameters[args.parameterIndex] = args.newValue;
        return { ...node, data: { ...node.data, parameters } };
      })
    );
  }

  function addLayer(value: ALL_LAYERS, position: XYPosition) {
    setNodes((cur) => [
      ...cur,
      {
        id: `${value}-${nanoid()}`,
        type: "textUpdater",
        position: position,
        data: {
          label: STEP_SETTINGS.PARAMETERS.layers[value].label,
          value: value,
          onChange: onChange,
          parameters: STEP_SETTINGS.PARAMETERS.layers[value].parameters.map(
            (param) => ("default" in param ? param.default : 0)
          ),
        },
      },
    ]);
  }

  return (
    <>
      <Paper sx={{ mb: 2 }}>
        <Stack alignItems="center" spacing={2} padding={2}>
          <Typography variant="h2" fontSize={25}>
            Layers
          </Typography>
          <Stack
            direction="row"
            gap={1}
            flexWrap="wrap"
            justifyContent="space-between"
          >
            {STEP_SETTINGS.PARAMETERS.layerValues.map((value) => (
              <Button
                key={value}
                variant="outlined"
                color="primary"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(DRAG_TYPE, value);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onClick={() =>
                  addLayer(value, {
                    x: DEFAULT_X_POSITION,
                    y: Math.random() * 50,
                  })
                }
              >
                {value}
              </Button>
            ))}
          </Stack>
          <Typography variant="body2">
            Drag a layer onto the canvas (or click it), then connect it from
            Start.
          </Typography>
        </Stack>
      </Paper>
      <div style={{ width: "100%", height: 500 }}>
        <ReactFlow
          nodes={nodes}
          edges={labeledEdges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={(params) => setEdges((eds) => addEdge(params, eds))}
          nodeTypes={nodeTypes}
          onInit={setFlow}
          fitView
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
          }}
          onDrop={(e) => {
            e.preventDefault();
            const value = e.dataTransfer.getData(DRAG_TYPE) as ALL_LAYERS;
            // Only our own layer names; ignores anything else dropped here.
            if (!flow || !STEP_SETTINGS.PARAMETERS.layerValues.includes(value))
              return;
            const bounds = e.currentTarget.getBoundingClientRect();
            addLayer(
              value,
              flow.project({
                x: e.clientX - bounds.left,
                y: e.clientY - bounds.top,
              })
            );
          }}
        >
          <Controls />
          <Background gap={12} size={1} variant={BackgroundVariant.Dots} />
        </ReactFlow>
      </div>
      <Stack spacing={1} padding={2}>
        <Typography>
          {`Input: ${showWidth(inputSize)} features → Output: ${showWidth(
            architecture.widths[architecture.widths.length - 1]
          )} values${outputSize ? ` (needs ${outputSize})` : ""}`}
        </Typography>
        {errors.map((error) => (
          <Alert severity="warning" key={error}>
            {error}
          </Alert>
        ))}
      </Stack>
    </>
  );
}

interface TextUpdaterNodeProps {
  id: string;
  data: LayerNodeData;
  isConnectable: boolean;
}

function TextUpdaterNode(props: TextUpdaterNodeProps) {
  const { data, isConnectable, id } = props;
  assert(data.value !== "root");
  const layer = STEP_SETTINGS.PARAMETERS.layers[data.value];

  return (
    <>
      <Handle
        type="target"
        position={Position.Top}
        isConnectable={isConnectable}
      />
      <div>
        <Card sx={{ p: 3 }}>
          <Stack
            direction="row"
            justifyContent="space-between"
            alignItems="center"
            spacing={3}
          >
            <HtmlTooltip
              title={
                <React.Fragment>
                  <Typography color="inherit">{layer.label}</Typography>
                  {layer.description}
                </React.Fragment>
              }
            >
              <InfoIcon>Info</InfoIcon>
            </HtmlTooltip>

            <Typography variant="h3" fontSize={18}>
              {layer.label}
            </Typography>
            <Stack direction="row" alignItems="center" spacing={3}>
              <Stack
                direction="row"
                alignItems="center"
                justifyContent="flex-end"
                spacing={2}
                divider={<Divider orientation="vertical" flexItem />}
              >
                {layer.parameters.map((parameter, index) =>
                  "inferred" in parameter ? null : (
                    <TextField
                      onChange={(e) =>
                        data.onChange({
                          id: id,
                          newValue: Number(e.target.value),
                          parameterIndex: index,
                        })
                      }
                      key={index}
                      label={parameter.label}
                      defaultValue={data.parameters?.[index] || ""}
                      size="small"
                      type={parameter.type}
                      required
                    />
                  )
                )}
              </Stack>
            </Stack>
          </Stack>
        </Card>
      </div>
      <Handle
        type="source"
        position={Position.Bottom}
        id="b"
        isConnectable={isConnectable}
      />
    </>
  );
}

interface OnChangeArgs {
  id: string;
  newValue: number;
  parameterIndex: number;
}

interface LayerNodeData {
  label:
    | (typeof STEP_SETTINGS.PARAMETERS.layers)[ALL_LAYERS]["label"]
    | "Start";
  value: ALL_LAYERS | "root";
  parameters?: number[];
  onChange: (args: OnChangeArgs) => void;
}

const DEFAULT_X_POSITION = 10;

const ROOT_NODE: Node<LayerNodeData> = {
  id: `root`,
  type: "input",
  position: { x: DEFAULT_X_POSITION, y: 0 },
  deletable: false,
  data: {
    label: "Start",
    value: "root",
    parameters: [],
    onChange: () => undefined,
  },
};
const nodeTypes: NodeTypes = { textUpdater: TextUpdaterNode };

function createInitialEdges(): Edge[] {
  const edges: Edge[] = [];
  const defaultLayers = DEFAULT_LAYERS.IRIS;

  // connecting root to first layer
  edges.push({
    id: `eroot-0`,
    source: "root",
    target: `${defaultLayers[0].value}-0`,
  });

  // connecting all layers
  for (let i = 0; i < defaultLayers.length - 1; i++) {
    edges.push({
      id: `e${i}-${i + 1}`,
      source: `${defaultLayers[i].value}-${i}`,
      target: `${defaultLayers[i + 1].value}-${i + 1}`,
    });
  }
  return edges;
}

/** Follows connections from Start, one edge per node (the last one wins). */
function followChain(nodes: Node<LayerNodeData>[], edges: Edge[]) {
  const nextEdge: Record<string, Edge> = {};
  edges.forEach((edge) => {
    nextEdge[edge.source] = edge;
  });
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const visited = new Set<string>(["root"]);
  const chain: { layer: ParameterData["layers"][number]; edgeId: string }[] =
    [];

  let edge = nextEdge["root"];
  while (edge) {
    const node = byId.get(edge.target);
    if (!node || node.data.value === "root") break;
    if (visited.has(node.id)) return { chain: chain, cycle: true };
    visited.add(node.id);
    chain.push({
      layer: { value: node.data.value, parameters: node.data.parameters ?? [] },
      edgeId: edge.id,
    });
    edge = nextEdge[node.id];
  }
  return { chain: chain, cycle: false };
}
