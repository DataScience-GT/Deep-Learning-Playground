import uuid
from typing import Optional

from django.db import models

NAME_MAX_LENGTH = 255


class Trainspace(models.Model):
    """One training run, owned by the Firebase user who created it.

    status goes QUEUED (created) -> TRAINING (worker picked it up)
    -> SUCCESS (results saved) or ERROR (error saved).
    """

    STATUS_CHOICES = [
        ("QUEUED", "Queued"),
        ("TRAINING", "Training"),
        ("SUCCESS", "Success"),
        ("ERROR", "Error"),
    ]

    trainspace_id = models.UUIDField(primary_key=True, default=uuid.uuid4)
    uid = models.CharField(max_length=128, db_index=True)  # Firebase user id
    name = models.CharField(max_length=NAME_MAX_LENGTH)
    data_source = models.CharField(max_length=32)
    dataset = models.CharField(max_length=64)
    status = models.CharField(max_length=16, choices=STATUS_CHOICES, default="QUEUED")
    created = models.DateTimeField(auto_now_add=True)
    error = models.TextField(null=True, blank=True)
    # DetailedTrainResultsData (training/core/celery/train_types.py) as JSON
    results = models.JSONField(null=True, blank=True)

    # Declared so type checkers (pyright) know about it; Django adds it anyway.
    objects = models.Manager()

    def __str__(self) -> str:
        return f"{self.name} ({self.trainspace_id}, {self.status})"

    def reset_for_training(self) -> None:
        """Called before queueing a (re)training run, so polling sees QUEUED
        instead of a previous run's SUCCESS/ERROR and stale results."""
        self.status = "QUEUED"
        self.results = None
        self.error = None
        self.save(update_fields=["status", "results", "error"])

    def mark_error(self, message: str) -> None:
        self.status = "ERROR"
        self.error = message
        self.save(update_fields=["status", "error"])


def parse_trainspace_id(trainspace_id: str) -> Optional[uuid.UUID]:
    try:
        return uuid.UUID(str(trainspace_id))
    except ValueError:
        return None


def get_owned_trainspace(trainspace_id: str, uid: str) -> Optional[Trainspace]:
    """The trainspace, or None if the ID is malformed, unknown, or owned by
    someone else. Callers answer 404 in every None case, so nobody can tell
    another user's trainspace apart from one that does not exist."""
    pk = parse_trainspace_id(trainspace_id)
    if pk is None:
        return None
    return Trainspace.objects.filter(pk=pk, uid=uid).first()


def update_owned_trainspace(trainspace_id: str, uid: str, **fields) -> int:
    """Update the trainspace only if `uid` owns it (used by the Celery worker),
    so a run can never write into someone else's trainspace. Returns the
    number of rows updated (0 or 1)."""
    pk = parse_trainspace_id(trainspace_id)
    if pk is None:
        return 0
    return Trainspace.objects.filter(pk=pk, uid=uid).update(**fields)
