from typing import Optional

from ninja import Schema

from training.celery_app import celery_app
from training.trainspace.models import get_owned_trainspace


class TrainResponse(Schema):
    trainspace_id: str


def queue_training(
    task_name: str,
    params: dict,
    uid: str,
    trainspace_id: str,
    data_source: str,
    dataset: Optional[str],
):
    """Shared by POST /api/tabular and POST /api/image.

    404 unless `uid` owns the trainspace; 400 unless the request trains the
    same kind of data and dataset the trainspace was created with. Resets the
    trainspace to QUEUED (clearing old results and error) before queueing, so
    a retrain never shows the previous run's SUCCESS to a polling page.
    """
    trainspace = get_owned_trainspace(trainspace_id, uid)
    if trainspace is None:
        return 404, {"message": "Trainspace not found"}
    if trainspace.data_source != data_source or trainspace.dataset != dataset:
        return 400, {"message": "Dataset does not match the trainspace"}

    trainspace.reset_for_training()
    try:
        celery_app.send_task(task_name, [params, uid])
    except Exception:
        # e.g. Redis is not running: don't leave the trainspace QUEUED forever
        trainspace.mark_error("Could not queue the training run. Is Redis running?")
        raise

    return 200, {"trainspace_id": trainspace_id}
