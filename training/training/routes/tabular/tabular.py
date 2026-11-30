from ninja import Router, Schema

from training.routes.schemas import NotFoundError
from training.routes.tabular.schemas import TabularParams
from training.core.authenticator import FirebaseAuth, Request
from training.celery_app import celery_app
from training.trainspace.models import get_owned_trainspace

router = Router()


class TabularTrainResponse(Schema):
    trainspace_id: str


@router.post(
    "",
    response={200: TabularTrainResponse, 404: NotFoundError},
    auth=FirebaseAuth(),
)
def tabularTrain(request: Request, tabularParams: TabularParams):
    uid = request.auth["uid"]
    # Create the trainspace first with POST /api/trainspace; only its owner
    # can start training on it.
    if get_owned_trainspace(tabularParams.trainspace_id, uid) is None:
        return 404, {"message": "Trainspace not found"}

    celery_app.send_task("tabularTrainTask", [tabularParams.dict(), uid])

    return 200, {"trainspace_id": tabularParams.trainspace_id}
