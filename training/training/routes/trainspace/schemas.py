import datetime
from typing import Literal, Optional

from ninja import Field, Schema

from training.core.celery.train_types import TRAIN_STATUS, DetailedTrainResultsData
from training.trainspace.models import NAME_MAX_LENGTH


class DatasetData(Schema):
    # camelCase on purpose: this is the body the frontend already sends
    # (it used to go to /api/lambda/trainspace)
    name: str
    isDefaultDataset: bool


class CreateTrainspaceRequest(Schema):
    name: str = Field(..., max_length=NAME_MAX_LENGTH)  # longer -> 422
    data_source: Literal["TABULAR"]  # demo scope: tabular only
    dataset_data: DatasetData
    # review_data may be sent; unknown fields are ignored


class CreateTrainspaceResponse(Schema):
    trainspace_id: str


class TrainspaceResponse(Schema):
    trainspace_id: str
    name: str
    data_source: str
    dataset: str
    status: TRAIN_STATUS
    created: datetime.datetime
    error: Optional[str]
    # null until status is SUCCESS
    results: Optional[DetailedTrainResultsData]
