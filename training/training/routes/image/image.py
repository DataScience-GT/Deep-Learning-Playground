from ninja import Router

from training.routes.schemas import BadRequestError, NotFoundError
from training.routes.image.schemas import ImageParams
from training.routes.trainspace.queue import TrainResponse, queue_training
from training.core.authenticator import FirebaseAuth, Request

router = Router()


@router.post(
    "",
    response={200: TrainResponse, 400: BadRequestError, 404: NotFoundError},
    auth=FirebaseAuth(),
)
def imageTrain(request: Request, imageParams: ImageParams):
    # Same rules as tabular training. POST /api/trainspace only creates
    # TABULAR trainspaces for the demo, so this returns 404 until image
    # trainspaces can be created.
    return queue_training(
        task_name="imageTrainTask",
        params=imageParams.dict(),
        uid=request.auth["uid"],
        trainspace_id=imageParams.trainspace_id,
        data_source="IMAGE",
        dataset=imageParams.default,
    )
