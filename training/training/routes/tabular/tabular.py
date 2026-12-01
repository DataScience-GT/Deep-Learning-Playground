from ninja import Router

from training.routes.schemas import BadRequestError, NotFoundError
from training.routes.tabular.schemas import TabularParams
from training.routes.trainspace.queue import TrainResponse, queue_training
from training.core.authenticator import FirebaseAuth, Request

router = Router()


@router.post(
    "",
    response={200: TrainResponse, 400: BadRequestError, 404: NotFoundError},
    auth=FirebaseAuth(),
)
def tabularTrain(request: Request, tabularParams: TabularParams):
    # Create the trainspace first with POST /api/trainspace; only its owner
    # can train it, and only on the dataset it was created with.
    return queue_training(
        task_name="tabularTrainTask",
        params=tabularParams.dict(),
        uid=request.auth["uid"],
        trainspace_id=tabularParams.trainspace_id,
        data_source="TABULAR",
        dataset=tabularParams.default,
    )
