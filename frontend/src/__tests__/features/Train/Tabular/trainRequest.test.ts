import {
  DEFAULT_LAYERS,
  STEP_SETTINGS,
} from "@/features/Train/features/Tabular/constants/tabularConstants";
import { TrainspaceData } from "@/features/Train/features/Tabular/types/tabularTypes";
import {
  expectedOutputSize,
  inferArchitecture,
  toTabularTrainRequest,
} from "@/features/Train/features/Tabular/utils/trainRequest";

// tabularConstants imports the step components, which pull in reactflow (ESM
// that Jest can't load). The logic under test doesn't need them.
jest.mock(
  "../../../../features/Train/features/Tabular/components/TabularDatasetStep",
  () => () => null
);
jest.mock(
  "../../../../features/Train/features/Tabular/components/TabularParametersStep",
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

const IRIS_FEATURES = [
  "sepal length (cm)",
  "sepal width (cm)",
  "petal length (cm)",
  "petal width (cm)",
];

describe("inferArchitecture", () => {
  it("accepts Linear -> ReLU -> Linear -> Softmax on Iris", () => {
    const { layers, widths, errors } = inferArchitecture(
      DEFAULT_LAYERS.IRIS,
      4,
      expectedOutputSize("CLASSIFICATION", "CELOSS", "IRIS")
    );
    expect(errors).toEqual([]);
    expect(widths).toEqual([10, 10, 3, 3]);
    expect(layers).toEqual([
      { value: "LINEAR", parameters: [4, 10] },
      { value: "RELU", parameters: [] },
      { value: "LINEAR", parameters: [10, 3] },
      { value: "SOFTMAX", parameters: [-1] },
    ]);
  });

  it("fills each Linear input from the layer before it", () => {
    const { layers } = inferArchitecture(
      [
        { value: "LINEAR", parameters: [0, 8] },
        { value: "LINEAR", parameters: [0, 3] },
      ],
      4,
      3
    );
    expect(layers.map((l) => l.parameters)).toEqual([
      [4, 8],
      [8, 3],
    ]);
  });

  it("rejects sizes that would fail in the worker", () => {
    const errorsFor = (layers: Parameters<typeof inferArchitecture>[0]) =>
      inferArchitecture(layers, 4, 3).errors;
    expect(errorsFor([{ value: "LINEAR", parameters: [0, 0] }])).toHaveLength(
      1
    );
    expect(errorsFor([{ value: "LINEAR", parameters: [0, 5] }])[0]).toMatch(
      /needs 3/
    );
    expect(
      errorsFor([
        { value: "LINEAR", parameters: [0, 3] },
        { value: "SOFTMAX", parameters: [0] },
      ])[0]
    ).toMatch(/-1 or 1/);
    expect(inferArchitecture([], 0).errors).toHaveLength(2);
  });

  it("says which layers the problems are on, so they can be outlined in red", () => {
    const badLayers = (layers: Parameters<typeof inferArchitecture>[0]) =>
      inferArchitecture(layers, 4, 3).badLayers;
    expect(badLayers(DEFAULT_LAYERS.IRIS)).toEqual([]);
    // A bad size is on its own layer.
    expect(
      badLayers([
        { value: "LINEAR", parameters: [0, 10] },
        { value: "RELU", parameters: [] },
        { value: "LINEAR", parameters: [0, 0] },
      ])
    ).toEqual([2]);
    // A wrong output size is on the last Linear, even with layers after it.
    expect(
      badLayers([
        { value: "LINEAR", parameters: [0, 5] },
        { value: "SOFTMAX", parameters: [-1] },
      ])
    ).toEqual([0]);
  });
});

describe("expectedOutputSize", () => {
  it("needs one value for regression and binary loss, one per class otherwise", () => {
    expect(expectedOutputSize("REGRESSION", "MSELOSS", "DIABETES")).toBe(1);
    expect(expectedOutputSize("CLASSIFICATION", "BCELOSS", "IRIS")).toBe(1);
    expect(expectedOutputSize("CLASSIFICATION", "CELOSS", "IRIS")).toBe(3);
    expect(expectedOutputSize("CLASSIFICATION", "CELOSS", "WINE")).toBe(3);
    // Uploaded data: the class count isn't known, so it isn't checked.
    expect(expectedOutputSize("CLASSIFICATION", "CELOSS")).toBeUndefined();
  });
});

describe("optimizers", () => {
  it("only offers names the worker knows (OPTIMIZER_MAPPING in training/)", () => {
    expect(
      STEP_SETTINGS.PARAMETERS.optimizers.map((option) => option.value)
    ).toEqual(["SGD", "ADAM"]);
  });
});

describe("toTabularTrainRequest", () => {
  it("builds the body Django's TabularParams expects", () => {
    const trainspace: TrainspaceData<"TRAIN"> = {
      name: "Iris demo",
      dataSource: "TABULAR",
      step: 3,
      datasetData: { name: "IRIS", isDefaultDataset: true },
      parameterData: {
        targetCol: "target",
        features: IRIS_FEATURES,
        problemType: "CLASSIFICATION",
        criterion: "CELOSS",
        optimizerName: "SGD",
        shuffle: true,
        epochs: 5,
        testSize: 0.2,
        batchSize: 20,
        layers: inferArchitecture(DEFAULT_LAYERS.IRIS, 4, 3).layers,
      },
      reviewData: {},
    };
    expect(toTabularTrainRequest(trainspace, "abc123")).toEqual({
      trainspace_id: "abc123",
      name: "Iris demo",
      data_source: "TABULAR",
      target: "target",
      features: IRIS_FEATURES,
      default: "IRIS",
      problem_type: "CLASSIFICATION",
      criterion: "CELOSS",
      optimizer_name: "SGD",
      shuffle: true,
      epochs: 5,
      test_size: 0.2,
      batch_size: 20,
      user_arch: [
        { value: "LINEAR", parameters: [4, 10] },
        { value: "RELU", parameters: [] },
        { value: "LINEAR", parameters: [10, 3] },
        { value: "SOFTMAX", parameters: [-1] },
      ],
    });
  });
});
