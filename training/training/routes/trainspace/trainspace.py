from ninja import Router

from training.core.authenticator import FirebaseAuth, Request
from training.routes.schemas import BadRequestError, NotFoundError
from training.routes.trainspace.schemas import (
    CreateTrainspaceRequest,
    CreateTrainspaceResponse,
    TrainspaceResponse,
)
from training.trainspace.models import Trainspace, get_owned_trainspace

router = Router()

# The datasets the Dec 17 demo trains and tests (all 3 x SGD/Adam are covered
# by tests/test_trainspace.py). Other built-in datasets are not demo-ready.
DEMO_DATASETS = ("IRIS", "WINE", "DIABETES")


@router.post(
    "",
    response={200: CreateTrainspaceResponse, 400: BadRequestError},
    auth=FirebaseAuth(),
)
def createTrainspace(request: Request, body: CreateTrainspaceRequest):
    dataset = body.dataset_data
    if not dataset.isDefaultDataset or dataset.name not in DEMO_DATASETS:
        return 400, {
            "message": "Only the IRIS, WINE and DIABETES datasets are supported"
        }

    trainspace = Trainspace.objects.create(
        uid=request.auth["uid"],
        name=body.name,
        data_source=body.data_source,
        dataset=dataset.name,
    )
    return 200, {"trainspace_id": str(trainspace.trainspace_id)}


@router.get(
    "/{trainspace_id}",
    response={200: TrainspaceResponse, 404: NotFoundError},
    auth=FirebaseAuth(),
)
def getTrainspace(request: Request, trainspace_id: str):
    trainspace = get_owned_trainspace(trainspace_id, request.auth["uid"])
    if trainspace is None:
        return 404, {"message": "Trainspace not found"}
    return 200, {
        "trainspace_id": str(trainspace.trainspace_id),
        "name": trainspace.name,
        "data_source": trainspace.data_source,
        "dataset": trainspace.dataset,
        "status": trainspace.status,
        "created": trainspace.created,
        "error": trainspace.error,
        "results": trainspace.results,
    }
