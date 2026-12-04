import Footer from "@/common/components/Footer";
import NavbarMain from "@/common/components/NavBarMain";
import { useAppSelector } from "@/common/redux/hooks";
import { isSignedIn } from "@/common/redux/userLogin";
import { useGetTrainspaceQuery } from "@/features/Train/redux/trainspaceApi";
import { DetailedTrainResultsData } from "@/features/Train/types/trainTypes";
import Container from "@mui/material/Container";
import Grid from "@mui/material/Grid";
import Paper from "@mui/material/Paper";
import { useRouter } from "next/router";
import React, { useEffect } from "react";
import {
  mapMetricToLinePlot,
  mapMetricToAucRocPlot,
  mapMetricToConfusionMatrixPlot,
} from "./metrics_to_charts";

const mapTrainResultsDataToCharts = (
  detailedTrainResultsData: DetailedTrainResultsData
) => {
  // sort by graph_index asc and ignore negative graph indices
  const sortedData = detailedTrainResultsData.all_metrics
    .filter((metric) => metric.graph_index >= 0)
    .sort((a, b) => a.graph_index - b.graph_index);
  const charts = [];
  let i = 0;
  while (i < sortedData.length) {
    const metric = sortedData[i];
    if (metric.chart_type === "LINE") {
      charts.push(mapMetricToLinePlot(metric));
    } else if (metric.chart_type === "AUC/ROC") {
      charts.push(mapMetricToAucRocPlot(metric));
    } else if (metric.chart_type === "CONFUSION_MATRIX") {
      charts.push(mapMetricToConfusionMatrixPlot(metric));
    } else {
      throw Error("Undefined chart type received");
    }
    i += 1;
  }

  return charts;
};

const TrainSpace = () => {
  const router = useRouter();
  const id = router.query.train_space_id;
  const user = useAppSelector((state) => state.currentUser.user);
  const { currentData: data, error, refetch, isFetching } = useGetTrainspaceQuery(
    typeof id === "string" ? id : "",
    { skip: !router.isReady || typeof id !== "string" || !isSignedIn(user) }
  );

  useEffect(() => {
    if (router.isReady && !user) void router.replace("/login");
  }, [router, user]);

  const running = data?.status === "QUEUED" || data?.status === "TRAINING";
  useEffect(() => {
    if (!running || error || isFetching) return;
    const timer = setTimeout(refetch, 2000);
    return () => clearTimeout(timer);
  }, [running, error, isFetching, refetch]);

  if (!isSignedIn(user)) return null;
  const charts = data?.status === "SUCCESS" && data.results
    ? mapTrainResultsDataToCharts(data.results)
    : [];
  return (
    <div style={{ height: "100vh" }}>
      <NavbarMain />
      <Container>
        <h1>{data?.name || "Training results"}</h1>
        {error ? <p role="alert">Could not load training results. <button onClick={() => refetch()}>Retry</button></p> :
          !data ? <p>Loading results…</p> :
          data.status === "ERROR" ? <p role="alert">{data.error || "Training failed."}</p> :
          running ? <p role="status">{data.status === "QUEUED" ? "Training queued…" : "Training in progress…"}</p> : null}
        <Grid container spacing={2}>
          {charts.map((chart, index) => (
            <Grid item key={index}>
              <Paper>{chart}</Paper>
            </Grid>
          ))}
        </Grid>
      </Container>
      <Footer />
    </div>
  );
};

export default TrainSpace;
