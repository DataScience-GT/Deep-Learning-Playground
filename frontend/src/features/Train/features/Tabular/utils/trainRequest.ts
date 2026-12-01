import { NUM_CLASSES, STEP_SETTINGS } from "../constants/tabularConstants";
import { ParameterData, TrainspaceData } from "../types/tabularTypes";

type Layers = ParameterData["layers"];

export interface Architecture {
  /** The layers with every inferred size (Linear input) filled in. */
  layers: Layers;
  /** widths[i] is how many values come out of layer i. */
  widths: number[];
  /** Problems that would make training fail. Empty means OK to send. */
  errors: string[];
  /** Positions in the chain of the layers those problems are on. */
  badLayers: number[];
}

/** How many values the last layer must output, or undefined if unknown. */
export function expectedOutputSize(
  problemType: ParameterData["problemType"],
  criterion: ParameterData["criterion"],
  defaultDataset?: string
): number | undefined {
  if (problemType === "REGRESSION" || criterion === "BCELOSS") return 1;
  return defaultDataset ? NUM_CLASSES[defaultDataset] : undefined;
}

/**
 * Walks the layer chain, fills each Linear's input size from the layer
 * before it, and checks every size so a request Django accepts (200) does
 * not fail later in the Celery worker.
 */
export function inferArchitecture(
  chain: Layers,
  inputSize: number,
  outputSize?: number
): Architecture {
  const errors: string[] = [];
  const badLayers = new Set<number>();
  if (inputSize < 1) errors.push("Pick at least one feature column.");
  if (chain.length === 0) errors.push("Connect at least one layer to Start.");

  let width = inputSize;
  const widths: number[] = [];
  const layers = chain.map((layer, i) => {
    const spec = STEP_SETTINGS.PARAMETERS.layers[layer.value];
    const parameters = spec.parameters.map((param, j) => {
      if ("inferred" in param) return width;
      const value = layer.parameters[j];
      const name = `${spec.label} (layer ${i + 1}) ${param.label}`;
      if (!Number.isInteger(value) || value < param.min || value > param.max) {
        errors.push(
          `${name} must be a whole number from ${param.min} to ${param.max}.`
        );
        badLayers.add(i);
      } else if (param.label === "Dimension" && value !== -1 && value !== 1) {
        // Tabular batches are (rows, values); dim 0 would normalize across rows.
        errors.push(`${name} must be -1 or 1 for tabular data.`);
        badLayers.add(i);
      }
      return value;
    });
    if (layer.value === "LINEAR") width = parameters[1];
    widths.push(width);
    return { value: layer.value, parameters: parameters };
  });

  if (
    // Only once every size is valid, so one bad box gives one message.
    errors.length === 0 &&
    outputSize !== undefined &&
    width !== outputSize
  ) {
    errors.push(
      `The model outputs ${width} values but this problem needs ${outputSize}. Set the last Linear layer's Output Size to ${outputSize}.`
    );
    // The last Linear sets the output size; with none, the last layer.
    const lastLinear = chain.map((layer) => layer.value).lastIndexOf("LINEAR");
    if (chain.length > 0)
      badLayers.add(lastLinear >= 0 ? lastLinear : chain.length - 1);
  }
  return {
    layers: layers,
    widths: widths,
    errors: errors,
    badLayers: Array.from(badLayers).sort((a, b) => a - b),
  };
}

/** The body Django's POST /api/tabular expects (TabularParams in training/). */
export function toTabularTrainRequest(
  trainspaceData: TrainspaceData<"TRAIN">,
  trainspaceId: string
) {
  const { datasetData, parameterData } = trainspaceData;
  return {
    trainspace_id: trainspaceId,
    name: trainspaceData.name,
    data_source: trainspaceData.dataSource,
    target: parameterData.targetCol,
    features: parameterData.features,
    default: datasetData.isDefaultDataset ? datasetData.name : undefined,
    problem_type: parameterData.problemType,
    criterion: parameterData.criterion,
    optimizer_name: parameterData.optimizerName,
    shuffle: parameterData.shuffle,
    epochs: parameterData.epochs,
    test_size: parameterData.testSize,
    batch_size: parameterData.batchSize,
    user_arch: parameterData.layers,
  };
}
