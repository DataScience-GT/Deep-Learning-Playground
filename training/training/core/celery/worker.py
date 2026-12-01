import json
import math
import os
from datetime import date
from typing import Optional

from celery import Celery
import django

# Load the project's settings so the worker can use Django's database
# (trainspace status and results live there, not in S3).
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "training.settings")
django.setup()

from training.core.celery.criterion import getCriterionHandler
from training.core.celery.dataset import SklearnDatasetCreator
from training.core.celery.dataset import ImageDefaultDatasetCreator
from training.core.celery.dl_model import DLModel
from torch.utils.data import DataLoader
from training.core.celery.optimizer import getOptimizer
from training.core.celery.trainer import ClassificationTrainer, RegressionTrainer
from training.routes.tabular.schemas import TabularParams
from training.routes.image.schemas import ImageParams
from training.core.celery.train_types import (
    DetailedTrainResultsData,
    TrainResultsData,
)
from training.trainspace.models import update_owned_trainspace

from training import celeryconfig

celery_app = Celery("celery")
celery_app.config_from_object(celeryconfig)


# Every write below is filtered by trainspace ID *and* owner uid, so a task can
# never change a trainspace that belongs to someone else.


def setTrainspaceStatus(
    trainspace_id: str, uid: str, status: str, error: Optional[str] = None
) -> None:
    update_owned_trainspace(trainspace_id, uid, status=status, error=error)


def saveDetailedTrainResultsData(
    detailedTrainResultsData: DetailedTrainResultsData,
) -> None:
    basic_info = detailedTrainResultsData.basic_info
    update_owned_trainspace(
        basic_info.trainspaceId,
        basic_info.uid,
        status="SUCCESS",
        error=None,
        results=json.loads(detailedTrainResultsData.json()),
    )


def runAndRecord(trainspace_id: str, uid: str, train) -> None:
    """TRAINING -> run `train()` -> save results (SUCCESS), or ERROR with the
    exception's message if anything fails."""
    setTrainspaceStatus(trainspace_id, uid, "TRAINING")
    try:
        saveDetailedTrainResultsData(train())
    except Exception as e:
        setTrainspaceStatus(trainspace_id, uid, "ERROR", str(e) or type(e).__name__)
        raise


def collectTrainingResults(trainer, basic_info, is_classification):
    trainTestLoss = [
        {
            "x_name": "Epoch",
            "y_name": "Train loss",
            "x_values": [],
            "y_values": [],
        },
        {
            "x_name": "Epoch",
            "y_name": "Test loss",
            "x_values": [],
            "y_values": [],
        },
    ]
    trainTestAccuracy = [
        {
            "x_name": "Epoch",
            "y_name": "Train accuracy",
            "x_values": [],
            "y_values": [],
        },
        {
            "x_name": "Epoch",
            "y_name": "Test accuracy",
            "x_values": [],
            "y_values": [],
        },
    ]
    for epoch_result in trainer:
        trainTestLoss[0]["x_values"].append(epoch_result.epoch_num)
        trainTestLoss[0]["y_values"].append(epoch_result.train_loss)
        trainTestLoss[1]["x_values"].append(epoch_result.epoch_num)
        trainTestLoss[1]["y_values"].append(epoch_result.test_loss)
        if is_classification:
            trainTestAccuracy[0]["x_values"].append(epoch_result.epoch_num)
            trainTestAccuracy[0]["y_values"].append(epoch_result.train_accuracy)
            trainTestAccuracy[1]["x_values"].append(epoch_result.epoch_num)
            trainTestAccuracy[1]["y_values"].append(epoch_result.test_accuracy)

    all_metrics = [
        {
            "name": "Train and test loss vs epoch",
            "time_series": trainTestLoss,
            "graph_index": 0,
            "chart_type": "LINE",
        }
    ]
    if is_classification:
        all_metrics.append(
            {
                "name": "Train and test accuracy vs epoch",
                "time_series": trainTestAccuracy,
                "graph_index": 1,
                "chart_type": "LINE",
            }
        )
        confusionMatrix = trainer.generate_confusion_matrix()
        aucRocCurve = trainer.generate_AUC_ROC_CURVE()
        all_metrics.append(
            {
                "name": "Confusion matrix",
                "values": confusionMatrix.tolist(),
                "chart_type": "CONFUSION_MATRIX",
                "graph_index": 2,
            }
        )
        all_metrics.append(
            {
                "name": "AUC/ROC curve",
                "values": aucRocCurve,
                "chart_type": "AUC/ROC",
                "graph_index": 3,
            }
        )

    detailedTrainResultsData = DetailedTrainResultsData(
        **{"basic_info": basic_info, "all_metrics": all_metrics}
    )
    return detailedTrainResultsData


def trainTabular(tabularParams: TabularParams, uid: str) -> DetailedTrainResultsData:
    basic_info = TrainResultsData(
        **{
            "name": tabularParams.name,
            "trainspaceId": tabularParams.trainspace_id,
            "dataSource": "TABULAR",
            "status": "SUCCESS",
            "created": date.today(),
            "uid": uid,
        }
    )

    if not tabularParams.default:
        raise ValueError("Only default datasets are supported")

    dataCreator = SklearnDatasetCreator.fromDefault(
        tabularParams.default, tabularParams.test_size, tabularParams.shuffle
    )
    if tabularParams.problem_type == "REGRESSION":
        dataCreator.standardizeTarget()
    # drop_last=False: a batch size larger than the test split used to leave
    # zero test batches (division by zero); now the last partial batch counts.
    train_loader = DataLoader(
        dataCreator.createTrainDataset(),
        batch_size=tabularParams.batch_size,
        shuffle=False,
        drop_last=False,
    )

    test_loader = DataLoader(
        dataCreator.createTestDataset(),
        batch_size=tabularParams.batch_size,
        shuffle=False,
        drop_last=False,
    )

    model = DLModel.fromLayerParamsList(tabularParams.user_arch)
    optimizer = getOptimizer(model, tabularParams.optimizer_name, 0.05)
    criterionHandler = getCriterionHandler(tabularParams.criterion)
    if tabularParams.problem_type == "CLASSIFICATION":
        trainer = ClassificationTrainer(
            train_loader,
            test_loader,
            model,
            optimizer,
            criterionHandler,
            tabularParams.epochs,
            dataCreator.getCategoryList(),
        )
    else:
        trainer = RegressionTrainer(
            train_loader,
            test_loader,
            model,
            optimizer,
            criterionHandler,
            tabularParams.epochs,
        )
    detailedTrainResultsData = collectTrainingResults(
        trainer, basic_info, tabularParams.problem_type == "CLASSIFICATION"
    )
    raiseIfLossDiverged(detailedTrainResultsData)
    return detailedTrainResultsData


def raiseIfLossDiverged(detailedTrainResultsData: DetailedTrainResultsData) -> None:
    # NaN/inf can't be stored as JSON (or read by the browser), so a run whose
    # loss blew up ends as ERROR with a readable message instead.
    for chart in detailedTrainResultsData.all_metrics:
        for series in getattr(chart, "time_series", []):
            if not all(math.isfinite(value) for value in series.y_values):
                raise ValueError(
                    "Training diverged: the loss became NaN or infinite. "
                    "Try Adam, fewer epochs, or a smaller model."
                )


@celery_app.task(name="tabularTrainTask")
def tabularTrainTask(input: dict, uid: str):
    tabularParams = TabularParams(**input)
    runAndRecord(
        tabularParams.trainspace_id, uid, lambda: trainTabular(tabularParams, uid)
    )


@celery_app.task(name="imageTrainTask")
def imageTrainTask(input: dict, uid: str):
    imageParams = ImageParams(**input)
    runAndRecord(imageParams.trainspace_id, uid, lambda: trainImage(imageParams, uid))


def trainImage(imageParams: ImageParams, uid: str) -> DetailedTrainResultsData:
    basic_info = TrainResultsData(
        **{
            "name": imageParams.name,
            "trainspaceId": imageParams.trainspace_id,
            "dataSource": "IMAGE",
            "status": "SUCCESS",
            "created": date.today(),
            "uid": uid,
        }
    )

    if not imageParams.default:
        raise ValueError("Only default datasets are supported")

    dataCreator = ImageDefaultDatasetCreator.fromDefault(imageParams.default)
    train_loader = dataCreator.createTrainDataset()
    test_loader = dataCreator.createTestDataset()
    model = DLModel.fromLayerParamsList(imageParams.user_arch)
    optimizer = getOptimizer(model, imageParams.optimizer_name, 0.05)
    criterionHandler = getCriterionHandler(imageParams.criterion)
    trainer = ClassificationTrainer(
        train_loader,
        test_loader,
        model,
        optimizer,
        criterionHandler,
        imageParams.epochs,
        dataCreator.getCategoryList(),
    )
    return collectTrainingResults(trainer, basic_info, True)
