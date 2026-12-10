import { backendApi } from "@/common/redux/backendApi";
import { TrainspaceData } from "../types/tabularTypes";
import { toTabularTrainRequest } from "../utils/trainRequest";

const tabularApi = backendApi.injectEndpoints({
  endpoints: (builder) => ({
    trainTabular: builder.mutation<
      { trainspaceId: string },
      { trainspaceData: TrainspaceData<"TRAIN">; trainspaceId: string }
    >({
      query: ({ trainspaceData, trainspaceId }) => ({
        url: "/api/training/tabular",
        method: "POST",
        body: toTabularTrainRequest(trainspaceData, trainspaceId),
      }),
      transformResponse: (response: { trainspace_id: string }) => {
        return {
          trainspaceId: response.trainspace_id,
        };
      },
    }),
  }),
  overrideExisting: true,
});

export const { useTrainTabularMutation } = tabularApi;
