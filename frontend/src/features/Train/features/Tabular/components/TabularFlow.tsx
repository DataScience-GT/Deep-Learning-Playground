import HtmlTooltip from "@/common/components/HtmlTooltip";
import CloseIcon from "@mui/icons-material/Close";
import FullscreenIcon from "@mui/icons-material/Fullscreen";
import FullscreenExitIcon from "@mui/icons-material/FullscreenExit";
import InfoIcon from "@mui/icons-material/Info";
import {
  Alert,
  Box,
  Button,
  Card,
  Divider,
  IconButton,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import React, { useEffect, useMemo, useRef, useState } from "react";
import ReactFlow, {
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  Edge,
  EdgeLabelRenderer,
  EdgeProps,
  EdgeTypes,
  Handle,
  MarkerType,
  Node,
  NodeProps,
  NodeTypes,
  Position,
  ReactFlowInstance,
  XYPosition,
  addEdge,
  getBezierPath,
  useEdgesState,
  useNodesState,
  useReactFlow,
} from "reactflow";
import "reactflow/dist/style.css";
import {
  ALL_LAYERS,
  DEFAULT_LAYERS,
  STEP_SETTINGS,
} from "../constants/tabularConstants";
import { ParameterData } from "../types/tabularTypes";
import { followChain, kickAway } from "../utils/flowGraph";
import { inferArchitecture } from "../utils/trainRequest";
import { nanoid } from "nanoid/non-secure";

interface TabularFlowProps {
  setLayers?: (layers: ParameterData["layers"], errors: string[]) => void;
  /** Number of feature columns, i.e. the width going into the first layer. */
  inputSize: number;
  /** Width the last layer must output, when known. */
  outputSize?: number;
}

const DRAG_TYPE = "application/dlp-layer";
const ERROR_COLOR = "#d32f2f"; // MUI's error red
const EDGE_COLOR = "#555";
/** Smallest space allowed between two layer boxes, in canvas pixels. */
const MIN_GAP = 24;
/** The overlap "kick": a short slide that overshoots a little. */
const KICK_MS = 350;
const KICK_TRANSITION = `transform ${KICK_MS}ms cubic-bezier(0.2, 1.4, 0.4, 1)`;
/** How far right of the layers a connector going back up curves. */
const LOOP_OFFSET = 280;
const LOOP_ERROR = "The layers form a loop. Remove one of the connections.";

const showWidth = (width: number | undefined) =>
  width !== undefined && Number.isInteger(width) && width > 0
    ? String(width)
    : "?";
const defaultParameters = (value: ALL_LAYERS) =>
  STEP_SETTINGS.PARAMETERS.layers[value].parameters.map((param) =>
    "default" in param ? param.default : 0
  );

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
  const [expanded, setExpanded] = useState(false);
  // Hidden copies of each layer box, used as the faded image while dragging.
  const previews = useRef<Partial<Record<ALL_LAYERS, HTMLElement | null>>>({});
  const dragSize = useRef({ width: 0, height: 0 });
  // A new layer is kicked clear of others once ReactFlow has measured it.
  const pendingKick = useRef<string>();

  const graph = useMemo(() => followChain(nodes, edges), [nodes, edges]);
  const architecture = useMemo(
    () =>
      inferArchitecture(
        graph.links.map((link) => link.layer),
        inputSize,
        outputSize
      ),
    [graph, inputSize, outputSize]
  );
  const errors = useMemo(() => {
    if (graph.loopEdgeIds.length > 0) return [LOOP_ERROR];
    const loose = graph.unconnectedNodeIds.map(
      (id) => nodes.find((node) => node.id === id)?.data.label
    );
    const looseError =
      loose.length === 1
        ? `1 layer isn't connected to Start: ${loose[0]}. Connect it or delete it.`
        : `${loose.length} layers aren't connected to Start: ${loose.join(
            ", "
          )}. Connect them or delete them.`;
    return [...(loose.length > 0 ? [looseError] : []), ...architecture.errors];
  }, [graph, architecture, nodes]);

  // Only tell the step when the layers or warnings change, not on every
  // frame of dragging a box around.
  const report = JSON.stringify([architecture.layers, errors]);
  useEffect(() => {
    setLayers?.(architecture.layers, errors);
  }, [report]);

  // Red outlines: layers in a loop, not connected, or with a bad size, and
  // connectors in a loop or touching a layer that isn't connected.
  const badNodes = useMemo(
    () =>
      new Set([
        ...graph.loopNodeIds,
        ...graph.unconnectedNodeIds,
        ...architecture.badLayers.map((i) => graph.links[i].nodeId),
      ]),
    [graph, architecture]
  );
  const displayNodes = useMemo(
    () =>
      nodes.map((node) => ({
        ...node,
        data: { ...node.data, error: badNodes.has(node.id) },
      })),
    [nodes, badNodes]
  );
  // Each connector shows how many values flow through it (so a Linear layer
  // only asks for its output size) and ends in an arrow.
  const displayEdges = useMemo(() => {
    const loose = new Set(graph.unconnectedNodeIds);
    const loop = new Set(graph.loopEdgeIds);
    const labels = new Map(
      graph.links.map((link, i) => [
        link.edgeId,
        showWidth(i === 0 ? inputSize : architecture.widths[i - 1]),
      ])
    );
    return edges.map((edge) => {
      const error =
        loop.has(edge.id) || loose.has(edge.source) || loose.has(edge.target);
      const color = error ? ERROR_COLOR : EDGE_COLOR;
      return {
        ...edge,
        type: "layer",
        label: labels.get(edge.id),
        data: { error },
        style: { stroke: color, strokeWidth: error ? 3 : 2 },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: color,
          width: 18,
          height: 18,
        },
      };
    });
  }, [edges, graph, architecture, inputSize]);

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
    const id = `${value}-${nanoid()}`;
    pendingKick.current = id;
    setNodes((cur) => [
      ...cur,
      {
        id: id,
        type: "textUpdater",
        position: position,
        data: {
          label: STEP_SETTINGS.PARAMETERS.layers[value].label,
          value: value,
          onChange: onChange,
          parameters: defaultParameters(value),
        },
      },
    ]);
  }

  /** Slides a layer clear of any box it overlaps (keeps MIN_GAP). */
  function kick(id: string) {
    setNodes((nds) => {
      const boxes = nds
        .filter((node) => node.width && node.height)
        .map((node) => ({
          id: node.id,
          x: node.position.x,
          y: node.position.y,
          width: node.width as number,
          height: node.height as number,
        }));
      const to = kickAway(boxes, id, MIN_GAP);
      const me = nds.find((node) => node.id === id);
      if (!to || !me || (to.x === me.position.x && to.y === me.position.y))
        return nds;
      return nds.map((node) =>
        node.id === id
          ? {
              ...node,
              position: to,
              style: { ...node.style, transition: KICK_TRANSITION },
            }
          : node
      );
    });
    // Drop the transition afterwards, or dragging the layer would lag.
    setTimeout(
      () =>
        setNodes((nds) =>
          nds.map((node) =>
            node.id === id && node.style?.transition
              ? { ...node, style: { ...node.style, transition: undefined } }
              : node
          )
        ),
      KICK_MS
    );
  }

  useEffect(() => {
    const id = pendingKick.current;
    const node = nodes.find((n) => n.id === id);
    if (!id || !node?.width || !node.height) return;
    pendingKick.current = undefined;
    kick(id);
  }, [nodes]);

  // Full-screen mode: Esc leaves it, the page behind doesn't scroll, and the
  // view refits to the new size.
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [expanded]);
  useEffect(() => {
    // After ReactFlow has noticed its new size.
    const timer = setTimeout(() => flow?.fitView({ duration: 200 }), 100);
    return () => clearTimeout(timer);
  }, [expanded]);

  return (
    <Box
      data-testid="builder"
      sx={[
        // Bigger connection dots, easier to grab.
        { "& .react-flow__handle": { width: 16, height: 16 } },
        expanded && {
          position: "fixed",
          inset: 0,
          zIndex: 1300,
          bgcolor: "background.paper",
          display: "flex",
          flexDirection: "column",
          overflow: "auto",
        },
      ]}
    >
      <Paper sx={{ mb: 2 }}>
        <Stack alignItems="center" spacing={2} padding={2}>
          <Stack
            direction="row"
            alignItems="center"
            justifyContent="center"
            width="100%"
            position="relative"
          >
            <Typography variant="h2" fontSize={25}>
              Layers
            </Typography>
            <IconButton
              aria-label={expanded ? "Exit full screen" : "Full screen builder"}
              title={expanded ? "Exit full screen (Esc)" : "Full screen"}
              aria-pressed={expanded}
              onClick={() => setExpanded(!expanded)}
              sx={{ position: "absolute", right: 0 }}
            >
              {expanded ? <FullscreenExitIcon /> : <FullscreenIcon />}
            </IconButton>
          </Stack>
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
                  const preview = previews.current[value];
                  if (preview) {
                    const { width, height } = preview.getBoundingClientRect();
                    dragSize.current = { width, height };
                    // The browser shows this box, faded, under the cursor,
                    // held by its middle.
                    e.dataTransfer.setDragImage(preview, width / 2, height / 2);
                  }
                }}
                onClick={() =>
                  // Below the lowest layer, so it rarely lands on another.
                  addLayer(value, {
                    x: DEFAULT_X_POSITION,
                    y: Math.max(
                      ...nodes.map(
                        (node) => node.position.y + (node.height ?? 0) + MIN_GAP
                      )
                    ),
                  })
                }
              >
                {value}
              </Button>
            ))}
          </Stack>
          <Typography variant="body2">
            Drag a layer onto the canvas (or click it), then connect it from
            Start. Select a layer or connection and press Delete (or its ×) to
            remove it.
          </Typography>
        </Stack>
      </Paper>
      <div
        style={
          expanded
            ? { width: "100%", flex: 1, minHeight: 400 }
            : { width: "100%", height: 500 }
        }
      >
        <ReactFlow
          nodes={displayNodes}
          edges={displayEdges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={(params) => setEdges((eds) => addEdge(params, eds))}
          onNodeDragStop={(_, node) => kick(node.id)}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          deleteKeyCode={["Delete", "Backspace"]}
          connectionRadius={30}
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
            const point = flow.project({
              x: e.clientX - bounds.left,
              y: e.clientY - bounds.top,
            });
            // Centre the new box on the cursor, where its faded image was.
            addLayer(value, {
              x: point.x - dragSize.current.width / 2,
              y: point.y - dragSize.current.height / 2,
            });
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
      <div
        aria-hidden
        style={{
          position: "fixed",
          top: -10000,
          left: -10000,
          pointerEvents: "none",
        }}
      >
        {STEP_SETTINGS.PARAMETERS.layerValues.map((value) => (
          <div
            key={value}
            ref={(el) => {
              previews.current[value] = el;
            }}
            style={{ display: "inline-block" }}
          >
            <LayerCard value={value} parameters={defaultParameters(value)} />
          </div>
        ))}
      </div>
    </Box>
  );
}

/** A small round × that turns red on hover. */
function DeleteButton(props: { label: string; onClick: () => void }) {
  return (
    <IconButton
      aria-label={props.label}
      title={props.label}
      size="small"
      className="nodrag nopan"
      onClick={props.onClick}
      sx={{
        bgcolor: "background.paper",
        border: 1,
        borderColor: "divider",
        boxShadow: 1,
        "&:hover": { bgcolor: ERROR_COLOR, color: "common.white" },
      }}
    >
      <CloseIcon fontSize="small" />
    </IconButton>
  );
}

/** A layer's box. Also used, read-only, as the drag image. */
function LayerCard(props: {
  value: ALL_LAYERS;
  parameters?: number[];
  error?: boolean;
  selected?: boolean;
  onParameterChange?: (index: number, value: number) => void;
}) {
  const layer = STEP_SETTINGS.PARAMETERS.layers[props.value];
  const borderColor = props.error
    ? ERROR_COLOR
    : props.selected
    ? "primary.main"
    : "transparent";
  return (
    <Card
      data-error={props.error ? "true" : undefined}
      sx={{ p: 3, border: 2, borderColor: borderColor }}
    >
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
                    props.onParameterChange?.(index, Number(e.target.value))
                  }
                  key={index}
                  label={parameter.label}
                  defaultValue={props.parameters?.[index] || ""}
                  size="small"
                  type={parameter.type}
                  required
                  inputProps={
                    props.onParameterChange
                      ? undefined
                      : { readOnly: true, tabIndex: -1 }
                  }
                />
              )
            )}
          </Stack>
        </Stack>
      </Stack>
    </Card>
  );
}

function LayerNode(props: NodeProps<LayerNodeData>) {
  const { data, isConnectable, id, selected } = props;
  const { deleteElements } = useReactFlow();
  if (data.value === "root") return null;
  return (
    <>
      <Handle
        type="target"
        position={Position.Top}
        isConnectable={isConnectable}
      />
      <Box position="relative">
        <LayerCard
          value={data.value}
          parameters={data.parameters}
          error={data.error}
          selected={selected}
          onParameterChange={(index, value) =>
            data.onChange({ id: id, newValue: value, parameterIndex: index })
          }
        />
        {selected ? (
          <Box position="absolute" top={-16} right={-16}>
            <DeleteButton
              label={`Delete ${data.label} layer`}
              onClick={() => deleteElements({ nodes: [{ id }] })}
            />
          </Box>
        ) : null}
      </Box>
      <Handle
        type="source"
        position={Position.Bottom}
        id="b"
        isConnectable={isConnectable}
      />
    </>
  );
}

function LayerEdge(props: EdgeProps<{ error: boolean }>) {
  const { id, sourceX, sourceY, targetX, targetY, label, selected, data } =
    props;
  const { deleteElements } = useReactFlow();
  let path: string, labelX: number, labelY: number;
  if (targetY < sourceY) {
    // Going back up (a loop): curve around the right of the layers instead
    // of running back over the connectors going down.
    const side = Math.max(sourceX, targetX) + LOOP_OFFSET;
    const midY = (sourceY + targetY) / 2;
    path =
      `M ${sourceX},${sourceY} C ${sourceX},${sourceY + 80} ${side},${
        sourceY + 80
      } ${side},${midY}` +
      ` S ${targetX},${targetY - 80} ${targetX},${targetY}`;
    labelX = side;
    labelY = midY;
  } else {
    [path, labelX, labelY] = getBezierPath(props);
  }
  return (
    <>
      <BaseEdge
        path={path}
        markerEnd={props.markerEnd}
        style={props.style}
        interactionWidth={24}
      />
      <EdgeLabelRenderer>
        <Stack
          direction="row"
          alignItems="center"
          spacing={0.5}
          className="nodrag nopan"
          sx={{
            position: "absolute",
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            pointerEvents: "all",
          }}
        >
          {label ? (
            <Typography
              fontSize={16}
              fontWeight={600}
              sx={{
                bgcolor: "background.paper",
                px: 0.5,
                borderRadius: 1,
                color: data?.error ? ERROR_COLOR : "text.primary",
              }}
            >
              {label}
            </Typography>
          ) : null}
          {selected ? (
            <DeleteButton
              label="Delete connection"
              onClick={() => deleteElements({ edges: [{ id }] })}
            />
          ) : null}
        </Stack>
      </EdgeLabelRenderer>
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
  /** Set for display only: this layer has a problem to show in red. */
  error?: boolean;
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
const nodeTypes: NodeTypes = { textUpdater: LayerNode };
const edgeTypes: EdgeTypes = { layer: LayerEdge };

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
