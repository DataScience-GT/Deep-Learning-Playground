"""
End-to-end tests for the trainspace routes (#17, contract on #14):
POST /api/trainspace -> POST /api/tabular -> Celery task -> GET /api/trainspace/{id}

The Celery task runs inline (no Redis), and Firebase auth is mocked.
"""
import math

import pytest
from django.test import Client

from training.core.authenticator import FirebaseAuth
from training.core.celery import worker
from training.routes.tabular import tabular as tabular_route
from training.trainspace.models import Trainspace

AUTH = {"HTTP_AUTHORIZATION": "Bearer test-token"}
EPOCHS = 5

# Same layer format the frontend sends (see DEFAULT_LAYERS in tabularConstants.ts)
DATASETS = {
    "IRIS": {
        "problem_type": "CLASSIFICATION",
        "criterion": "CELOSS",
        "user_arch": [
            {"value": "LINEAR", "parameters": [4, 10]},
            {"value": "RELU", "parameters": []},
            {"value": "LINEAR", "parameters": [10, 3]},
            {"value": "SOFTMAX", "parameters": [-1]},
        ],
    },
    "WINE": {
        "problem_type": "CLASSIFICATION",
        "criterion": "CELOSS",
        "user_arch": [
            {"value": "LINEAR", "parameters": [13, 10]},
            {"value": "RELU", "parameters": []},
            {"value": "LINEAR", "parameters": [10, 3]},
            {"value": "SOFTMAX", "parameters": [-1]},
        ],
    },
    "DIABETES": {
        "problem_type": "REGRESSION",
        "criterion": "MSELOSS",
        "user_arch": [
            {"value": "LINEAR", "parameters": [10, 10]},
            {"value": "RELU", "parameters": []},
            {"value": "LINEAR", "parameters": [10, 1]},
        ],
    },
}


def login_as(monkeypatch, uid):
    monkeypatch.setattr(
        FirebaseAuth, "authenticate", lambda self, request, token: {"uid": uid}
    )


@pytest.fixture
def run_training_inline(monkeypatch):
    """POST /api/tabular normally queues the task on Redis; run it right away."""

    def send_task(name, args):
        assert name == "tabularTrainTask"
        worker.tabularTrainTask(*args)

    monkeypatch.setattr(tabular_route.celery_app, "send_task", send_task)


def create_trainspace(client, dataset="IRIS"):
    response = client.post(
        "/api/trainspace",
        {
            "name": f"{dataset} test",
            "data_source": "TABULAR",
            "dataset_data": {"name": dataset, "isDefaultDataset": True},
            "review_data": {},
        },
        content_type="application/json",
        **AUTH,
    )
    assert response.status_code == 200, response.content
    return response.json()["trainspace_id"]


def train_body(trainspace_id, dataset, optimizer):
    config = DATASETS[dataset]
    return {
        "trainspace_id": trainspace_id,
        "name": f"{dataset} test",
        "target": "target",
        "features": [],
        "default": dataset,
        "problem_type": config["problem_type"],
        "criterion": config["criterion"],
        "optimizer_name": optimizer,
        "shuffle": True,
        "epochs": EPOCHS,
        "test_size": 0.2,
        "batch_size": 20,
        "user_arch": config["user_arch"],
    }


def assert_series(chart, y_names, low=-math.inf, high=math.inf):
    assert chart["chart_type"] == "LINE"
    assert [series["y_name"] for series in chart["time_series"]] == y_names
    for series in chart["time_series"]:
        assert series["x_values"] == list(range(EPOCHS))
        assert len(series["y_values"]) == EPOCHS
        for value in series["y_values"]:
            assert math.isfinite(value) and low <= value <= high, series


@pytest.mark.django_db
@pytest.mark.parametrize("optimizer", ["SGD", "ADAM"])
@pytest.mark.parametrize("dataset", ["IRIS", "WINE", "DIABETES"])
def test_train_and_read_results(monkeypatch, run_training_inline, dataset, optimizer):
    login_as(monkeypatch, "user-a")
    client = Client()
    trainspace_id = create_trainspace(client, dataset)

    queued = client.get(f"/api/trainspace/{trainspace_id}", **AUTH).json()
    assert queued["status"] == "QUEUED"
    assert queued["dataset"] == dataset
    assert queued["results"] is None

    response = client.post(
        "/api/tabular",
        train_body(trainspace_id, dataset, optimizer),
        content_type="application/json",
        **AUTH,
    )
    assert response.status_code == 200, response.content

    body = client.get(f"/api/trainspace/{trainspace_id}", **AUTH).json()
    assert body["status"] == "SUCCESS", body["error"]
    assert body["error"] is None
    # returned exactly as stored
    stored = Trainspace.objects.get(pk=trainspace_id).results
    assert body["results"] == stored
    assert body["results"]["basic_info"]["trainspaceId"] == trainspace_id

    charts = sorted(body["results"]["all_metrics"], key=lambda c: c["graph_index"])
    assert_series(charts[0], ["Train loss", "Test loss"])
    if DATASETS[dataset]["problem_type"] == "CLASSIFICATION":
        assert [c["chart_type"] for c in charts] == [
            "LINE",
            "LINE",
            "CONFUSION_MATRIX",
            "AUC/ROC",
        ]
        assert_series(charts[1], ["Train accuracy", "Test accuracy"], 0.0, 1.0)
    else:
        # regression: loss only, no accuracy
        assert len(charts) == 1


@pytest.mark.django_db
def test_other_users_get_404(monkeypatch, run_training_inline):
    login_as(monkeypatch, "user-a")
    client = Client()
    trainspace_id = create_trainspace(client)

    login_as(monkeypatch, "user-b")
    response = client.get(f"/api/trainspace/{trainspace_id}", **AUTH)
    assert response.status_code == 404
    assert response.json() == {"message": "Trainspace not found"}

    response = client.post(
        "/api/tabular",
        train_body(trainspace_id, "IRIS", "ADAM"),
        content_type="application/json",
        **AUTH,
    )
    assert response.status_code == 404
    assert Trainspace.objects.get(pk=trainspace_id).status == "QUEUED"


@pytest.mark.django_db
@pytest.mark.parametrize(
    "trainspace_id", ["00000000-0000-0000-0000-000000000000", "not-a-uuid"]
)
def test_unknown_trainspace_404(monkeypatch, trainspace_id):
    login_as(monkeypatch, "user-a")
    response = Client().get(f"/api/trainspace/{trainspace_id}", **AUTH)
    assert response.status_code == 404
    assert response.json() == {"message": "Trainspace not found"}


@pytest.mark.django_db
@pytest.mark.parametrize(
    "dataset_data",
    [
        {"name": "my_upload.csv", "isDefaultDataset": False},
        {"name": "NOT_A_DATASET", "isDefaultDataset": True},
    ],
)
def test_create_rejects_non_default_datasets(monkeypatch, dataset_data):
    login_as(monkeypatch, "user-a")
    response = Client().post(
        "/api/trainspace",
        {"name": "x", "data_source": "TABULAR", "dataset_data": dataset_data},
        content_type="application/json",
        **AUTH,
    )
    assert response.status_code == 400
    assert response.json() == {"message": "Only default datasets are supported"}
    assert Trainspace.objects.count() == 0


@pytest.mark.django_db
def test_create_validates_body(monkeypatch):
    login_as(monkeypatch, "user-a")
    response = Client().post(
        "/api/trainspace",
        {"name": "x", "data_source": "IMAGE"},
        content_type="application/json",
        **AUTH,
    )
    assert response.status_code == 422


@pytest.mark.django_db
def test_requires_token():
    client = Client()
    assert client.get("/api/trainspace/anything").status_code == 401
    assert (
        client.post("/api/trainspace", {}, content_type="application/json").status_code
        == 401
    )


@pytest.mark.django_db
def test_diverged_training_sets_error(monkeypatch):
    login_as(monkeypatch, "user-a")
    client = Client()
    trainspace_id = create_trainspace(client, "DIABETES")
    real_get_optimizer = worker.getOptimizer
    # an absurd learning rate makes the loss blow up to NaN/inf
    monkeypatch.setattr(
        worker,
        "getOptimizer",
        lambda model, name, lr: real_get_optimizer(model, name, 1e12),
    )

    with pytest.raises(ValueError, match="diverged"):
        worker.tabularTrainTask(train_body(trainspace_id, "DIABETES", "SGD"), "user-a")

    result = client.get(f"/api/trainspace/{trainspace_id}", **AUTH).json()
    assert result["status"] == "ERROR"
    assert "diverged" in result["error"]
    assert result["results"] is None


@pytest.mark.django_db
def test_failed_training_sets_error(monkeypatch):
    login_as(monkeypatch, "user-a")
    client = Client()
    trainspace_id = create_trainspace(client)
    body = train_body(trainspace_id, "IRIS", "ADAM")
    body["user_arch"] = [{"value": "NOT_A_LAYER", "parameters": []}]

    with pytest.raises(Exception):
        worker.tabularTrainTask(body, "user-a")

    result = client.get(f"/api/trainspace/{trainspace_id}", **AUTH).json()
    assert result["status"] == "ERROR"
    assert "NOT_A_LAYER" in result["error"]
    assert result["results"] is None
