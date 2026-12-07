// tabularConstants imports the step components, which pull in the whole app
// (reactflow, redux, a circular import back to the constants). The default
// layers need none of it, so stub the components out.
jest.mock(
  "../../../../features/Train/features/Tabular/components/TabularDatasetStep",
  () => () => null,
);
jest.mock(
  "../../../../features/Train/features/Tabular/components/TabularParametersStep",
  () => () => null,
);
jest.mock(
  "../../../../features/Train/features/Tabular/components/TabularReviewStep",
  () => () => null,
);
jest.mock(
  "../../../../features/Train/features/Tabular/components/TabularTrainspace",
  () => () => null,
);

import { DEFAULT_LAYERS } from "../../../../features/Train/features/Tabular/constants/tabularConstants";

// The classification loss is CrossEntropyLoss, which applies log-softmax
// itself. A Softmax as the last layer applies it twice (#40).
describe("default tabular model", () => {
  it("ends in a Linear layer that outputs raw scores, not a Softmax", () => {
    const layers = DEFAULT_LAYERS.IRIS;
    expect(layers[layers.length - 1].value).toBe("LINEAR");
    expect(layers.some((layer) => layer.value === "SOFTMAX")).toBe(false);
  });
});
