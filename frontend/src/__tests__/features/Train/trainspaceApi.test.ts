/**
 * @jest-environment node
 */
// Node's own fetch/Request/Response; jsdom has none.
import { configureStore } from "@reduxjs/toolkit";
import { backendApi } from "@/common/redux/backendApi";
import "@/features/Train/redux/trainspaceApi";

// Signed out, so no token lookup.
jest.mock("../../../common/utils/firebase", () => ({
  auth: { currentUser: null },
}));

// The app calls relative URLs (/api/...); Node's Request needs a full one.
const NodeRequest = Request;
global.Request = class extends NodeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(
      typeof input === "string" ? new URL(input, "http://localhost") : input,
      init
    );
  }
} as typeof Request;

it("creates a trainspace with Django's route and reads its ID", async () => {
  const fetchMock = jest.fn<Promise<Response>, [Request]>(
    async () =>
      new Response(JSON.stringify({ trainspace_id: "3f6c1a2e" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
  );
  global.fetch = fetchMock as unknown as typeof fetch;
  const store = configureStore({
    reducer: { [backendApi.reducerPath]: backendApi.reducer },
    middleware: (getDefault) => getDefault().concat(backendApi.middleware),
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { createTrainspace } = backendApi.endpoints as any;

  const created = await store
    .dispatch(
      createTrainspace.initiate({
        name: "Iris demo",
        dataSource: "TABULAR",
        step: 3,
        datasetData: { name: "IRIS", isDefaultDataset: true },
        reviewData: {},
      })
    )
    .unwrap();

  expect(created).toEqual({ trainspaceId: "3f6c1a2e" });
  const request = fetchMock.mock.calls[0][0];
  expect(request.method).toBe("POST");
  expect(new URL(request.url).pathname).toBe("/api/training/trainspace");
  // The body the contract (#32) expects; Django ignores review_data.
  expect(await request.json()).toEqual({
    name: "Iris demo",
    data_source: "TABULAR",
    dataset_data: { name: "IRIS", isDefaultDataset: true },
    review_data: {},
  });
});
