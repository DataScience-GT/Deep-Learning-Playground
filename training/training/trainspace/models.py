import uuid
from typing import Optional

from django.db import models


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
    name = models.CharField(max_length=255)
    data_source = models.CharField(max_length=32)
    dataset = models.CharField(max_length=64)
    status = models.CharField(max_length=16, choices=STATUS_CHOICES, default="QUEUED")
    created = models.DateTimeField(auto_now_add=True)
    error = models.TextField(null=True, blank=True)
    # DetailedTrainResultsData (training/core/celery/train_types.py) as JSON
    results = models.JSONField(null=True, blank=True)

    def __str__(self) -> str:
        return f"{self.name} ({self.trainspace_id}, {self.status})"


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
