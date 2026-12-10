import React from "react";
import { render, waitFor } from "@testing-library/react";
// Load the constants first, as the app does: they and TabularTrainspace import
// each other, and starting from TabularTrainspace hits that loop too early.
import "@/features/Train/features/Tabular/constants/tabularConstants";
import TabularTrainspace from "@/features/Train/features/Tabular/components/TabularTrainspace";
import { TrainspaceData } from "@/features/Train/features/Tabular/types/tabularTypes";
import { toast } from "react-toastify";

const mockState: { trainspace?: TrainspaceData } = {};
const mockDispatch = jest.fn();
const mockPush = jest.fn(() => Promise.resolve(true));
const mockCreate = jest.fn();
const mockTrain = jest.fn();

jest.mock("../../../../common/redux/hooks", () => ({
  useAppSelector: (select: (state: unknown) => unknown) =>
    select({ trainspace: { current: mockState.trainspace } }),
  useAppDispatch: () => mockDispatch,
}));
jest.mock("next/router", () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock("react-toastify", () => ({ toast: { error: jest.fn() } }));
jest.mock("../../../../features/Train/redux/trainspaceApi", () => ({
  useCreateTrainspaceMutation: () => [mockCreate],
}));
jest.mock(
  "../../../../features/Train/features/Tabular/redux/tabularApi",
  () => ({
    useTrainTabularMutation: () => [mockTrain],
  })
);
jest.mock(
  "../../../../features/Train/components/TrainspaceLayout",
  () =>
    ({ trainspaceStep }: { trainspaceStep: React.ReactNode }) =>
      trainspaceStep
);
// The step screens aren't under test here.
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

const result = (value: unknown) => ({ unwrap: () => Promise.resolve(value) });
const failure = (error: unknown) => ({ unwrap: () => Promise.reject(error) });

const trainspace = (step: number, dataset = "IRIS") =>
  ({
    name: "Iris demo",
    dataSource: "TABULAR",
    step: step,
    datasetData: { name: dataset, isDefaultDataset: true },
  } as TrainspaceData);

// The review step's Train button saves the trainspace with step 3, one past
// the last step, which is what starts training.
const clickTrain = () => {
  mockState.trainspace = trainspace(2);
  const view = render(<TabularTrainspace />);
  mockState.trainspace = trainspace(3);
  view.rerender(<TabularTrainspace />);
  // Clicking Train again saves a fresh copy of the trainspace.
  return (dataset = "IRIS") => {
    mockState.trainspace = trainspace(3, dataset);
    view.rerender(<TabularTrainspace />);
  };
};

beforeEach(() => jest.clearAllMocks());

describe("Train", () => {
  it("creates the trainspace in Django, then trains with the ID it returns", async () => {
    mockCreate.mockReturnValue(result({ trainspaceId: "django-id" }));
    mockTrain.mockReturnValue(result({ trainspace_id: "django-id" }));

    clickTrain();

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith({ pathname: "/train/django-id" })
    );
    expect(mockCreate).toHaveBeenCalledWith(mockState.trainspace);
    expect(mockTrain).toHaveBeenCalledWith({
      trainspaceData: mockState.trainspace,
      trainspaceId: "django-id",
    });
    expect(mockCreate.mock.invocationCallOrder[0]).toBeLessThan(
      mockTrain.mock.invocationCallOrder[0]
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("shows Django's message and does not train when the create call fails", async () => {
    mockCreate.mockReturnValue(
      failure({
        status: 400,
        data: { message: "Only default datasets are supported" },
      })
    );

    clickTrain();

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Only default datasets are supported"
      )
    );
    expect(mockTrain).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("shows Django's 404 when training is refused", async () => {
    mockCreate.mockReturnValue(result({ trainspaceId: "django-id" }));
    mockTrain.mockReturnValue(
      failure({ status: 404, data: { message: "Trainspace not found" } })
    );

    clickTrain();

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Trainspace not found")
    );
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("retries with the trainspace it already made, and makes a new one if the dataset changed", async () => {
    mockCreate
      .mockReturnValueOnce(result({ trainspaceId: "iris-id" }))
      .mockReturnValueOnce(result({ trainspaceId: "wine-id" }));
    mockTrain
      .mockReturnValueOnce(failure({ status: "FETCH_ERROR" }))
      .mockReturnValueOnce(failure({ status: "FETCH_ERROR" }))
      .mockReturnValue(result({}));

    const clickTrainAgain = clickTrain();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));

    clickTrainAgain();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockTrain.mock.calls[1][0].trainspaceId).toBe("iris-id");

    // Django would reject the Iris trainspace for Wine, so make a new one.
    clickTrainAgain("WINE");
    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith({ pathname: "/train/wine-id" })
    );
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it("says the backend may be down when there is no response", async () => {
    mockCreate.mockReturnValue(
      failure({ status: "FETCH_ERROR", error: "TypeError: Failed to fetch" })
    );

    clickTrain();

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Could not start training. Is the backend running?"
      )
    );
  });
});
