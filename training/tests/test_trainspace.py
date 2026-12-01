"""
End-to-end tests for the trainspace routes (#17, contract on #14):
POST /api/trainspace -> POST /api/tabular -> Celery task -> GET /api/trainspace/{id}

The Celery task runs inline (no Redis), and Firebase auth is mocked.
"""
import math
from typing import Any

import pytest
from django.test import Client

from training.celery_app import celery_app
from training.core.authenticator import FirebaseAuth
from training.core.celery import worker
from training.trainspace.models import Trainspace

AUTH = {"Authorization": "Bearer test-token"}
EPOCHS = 5
MISSING_ID = "00000000-0000-0000-0000-000000000000"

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


# Typed as Any: without Django type stubs, pyright thinks the test client
# returns a request object rather than a response.
def api_get(client: Client, path: str) -> Any:
    return client.get(path, headers=AUTH)


def api_post(client: Client, path: str, body: Any) -> Any:
    return client.post(path, body, content_type="application/json", headers=AUTH)


def login_as(monkeypatch, uid):
    monkeypatch.setattr(
        FirebaseAuth, "authenticate", lambda self, request, token: {"uid": uid}
    )


@pytest.fixture
def run_training_inline(monkeypatch):
    """Training routes normally queue the task on Redis; run it right away."""

    def send_task(name, args):
        assert name == "tabularTrainTask"
        worker.tabularTrainTask(*args)

    monkeypatch.setattr(celery_app, "send_task", send_task)


@pytest.fixture
def queued_tasks(monkeypatch):
    """Record queued tasks without running them."""
    tasks = []
    monkeypatch.setattr(
        celery_app, "send_task", lambda name, args: tasks.append((name, args))
    )
    return tasks


def create_trainspace(client, dataset="IRIS"):
    response = api_post(
        client,
        "/api/trainspace",
        {
            "name": f"{dataset} test",
            "data_source": "TABULAR",
            "dataset_data": {"name": dataset, "isDefaultDataset": True},
            "review_data": {},
        },
    )
    assert response.status_code == 200, response.content
    return response.json()["trainspace_id"]


def train_body(trainspace_id, dataset, optimizer, **overrides):
    config = DATASETS[dataset]
    body = {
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
    body.update(overrides)
    return body


def image_body(trainspace_id):
    return {
        "trainspace_id": trainspace_id,
        "name": "image test",
        "problem_type": "CLASSIFICATION",
        "default": "MNIST",
        "criterion": "CELOSS",
        "optimizer_name": "ADAM",
        "shuffle": True,
        "epochs": 1,
        "test_size": 0.2,
        "batch_size": 20,
        "user_arch": [],
    }


def assert_series(chart, y_names, low=-math.inf, high=math.inf):
    assert chart["chart_type"] == "LINE"
    assert [series["y_name"] for series in chart["time_series"]] == y_names
    for series in chart["time_series"]:
        assert series["x_values"] == list(range(EPOCHS))
        assert len(series["y_values"]) == EPOCHS
        for value in series["y_values"]:
            assert math.isfinite(value) and low <= value <= high, series


def train_and_get(client, dataset, optimizer, **overrides):
    trainspace_id = create_trainspace(client, dataset)
    response = api_post(
        client,
        "/api/tabular",
        train_body(trainspace_id, dataset, optimizer, **overrides),
    )
    assert response.status_code == 200, response.content
    return trainspace_id, api_get(client, f"/api/trainspace/{trainspace_id}").json()


@pytest.mark.django_db
@pytest.mark.parametrize("optimizer", ["SGD", "ADAM"])
@pytest.mark.parametrize("dataset", ["IRIS", "WINE", "DIABETES"])
def test_train_and_read_results(monkeypatch, run_training_inline, dataset, optimizer):
    login_as(monkeypatch, "user-a")
    client = Client()
    trainspace_id = create_trainspace(client, dataset)

    queued = api_get(client, f"/api/trainspace/{trainspace_id}").json()
    assert queued["status"] == "QUEUED"
    assert queued["dataset"] == dataset
    assert queued["results"] is None

    response = api_post(
        client, "/api/tabular", train_body(trainspace_id, dataset, optimizer)
    )
    assert response.status_code == 200, response.content

    body = api_get(client, f"/api/trainspace/{trainspace_id}").json()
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
@pytest.mark.parametrize(
    "dataset,overrides",
    [
        ("IRIS", {"shuffle": False}),  # used to put one class in the test set
        ("WINE", {"shuffle": False}),
        ("IRIS", {"batch_size": 1}),  # used to squeeze labels to 0-d
        ("IRIS", {"batch_size": 7}),  # uneven last batch
        ("IRIS", {"batch_size": 40}),  # > 30 test rows: used to divide by zero
        ("DIABETES", {"batch_size": 1}),
        ("DIABETES", {"shuffle": False}),
    ],
)
def test_ui_settings_that_used_to_crash(
    monkeypatch, run_training_inline, dataset, overrides
):
    login_as(monkeypatch, "user-a")
    _, body = train_and_get(Client(), dataset, "ADAM", **overrides)
    assert body["status"] == "SUCCESS", body["error"]

    charts = sorted(body["results"]["all_metrics"], key=lambda c: c["graph_index"])
    assert_series(charts[0], ["Train loss", "Test loss"])
    if DATASETS[dataset]["problem_type"] == "CLASSIFICATION":
        # every test row is used, and accuracy agrees with the confusion matrix
        matrix = charts[2]["values"]
        total = sum(map(sum, matrix))
        correct = sum(matrix[i][i] for i in range(len(matrix)))
        assert total == {"IRIS": 30, "WINE": 36}[dataset]
        assert charts[1]["time_series"][1]["y_values"][-1] == pytest.approx(
            correct / total
        )


@pytest.mark.django_db
def test_shuffle_off_gives_the_same_split(monkeypatch, run_training_inline):
    login_as(monkeypatch, "user-a")
    client = Client()
    _, first = train_and_get(client, "IRIS", "ADAM", shuffle=False, epochs=1)
    _, second = train_and_get(client, "IRIS", "ADAM", shuffle=False, epochs=1)
    # same test rows -> the same number of test rows per class
    first_matrix = first["results"]["all_metrics"][2]["values"]
    second_matrix = second["results"]["all_metrics"][2]["values"]
    assert [sum(row) for row in first_matrix] == [sum(row) for row in second_matrix]
    assert [sum(row) for row in first_matrix] == [10, 10, 10]  # stratified


@pytest.mark.django_db
def test_other_users_get_404(monkeypatch, queued_tasks):
    login_as(monkeypatch, "user-a")
    client = Client()
    trainspace_id = create_trainspace(client)

    login_as(monkeypatch, "user-b")
    response = api_get(client, f"/api/trainspace/{trainspace_id}")
    assert response.status_code == 404
    assert response.json() == {"message": "Trainspace not found"}

    for path, body in [
        ("/api/tabular", train_body(trainspace_id, "IRIS", "ADAM")),
        ("/api/image", image_body(trainspace_id)),
    ]:
        response = api_post(client, path, body)
        assert response.status_code == 404, path
        assert response.json() == {"message": "Trainspace not found"}

    assert queued_tasks == []
    assert Trainspace.objects.get(pk=trainspace_id).status == "QUEUED"


@pytest.mark.django_db
def test_worker_never_writes_to_another_users_trainspace(monkeypatch):
    login_as(monkeypatch, "user-a")
    client = Client()
    trainspace_id = create_trainspace(client)

    # a task queued by user-b for user-a's trainspace ID
    worker.tabularTrainTask(train_body(trainspace_id, "IRIS", "ADAM"), "user-b")

    body = api_get(client, f"/api/trainspace/{trainspace_id}").json()
    assert body["status"] == "QUEUED"
    assert body["results"] is None


@pytest.mark.django_db
def test_retraining_resets_to_queued(monkeypatch, run_training_inline):
    login_as(monkeypatch, "user-a")
    client = Client()
    trainspace_id, first = train_and_get(client, "IRIS", "ADAM")
    assert first["status"] == "SUCCESS"

    queued = []
    monkeypatch.setattr(celery_app, "send_task", lambda name, args: queued.append(name))
    response = api_post(
        client, "/api/tabular", train_body(trainspace_id, "IRIS", "SGD")
    )
    assert response.status_code == 200
    assert queued == ["tabularTrainTask"]

    # until the worker picks it up, polling sees QUEUED, not the old SUCCESS
    body = api_get(client, f"/api/trainspace/{trainspace_id}").json()
    assert body["status"] == "QUEUED"
    assert body["results"] is None
    assert body["error"] is None


@pytest.mark.django_db
@pytest.mark.parametrize("default", ["WINE", None])
def test_training_must_use_the_trainspace_dataset(monkeypatch, queued_tasks, default):
    login_as(monkeypatch, "user-a")
    client = Client()
    trainspace_id = create_trainspace(client, "IRIS")

    response = api_post(
        client,
        "/api/tabular",
        train_body(trainspace_id, "IRIS", "ADAM", default=default),
    )
    assert response.status_code == 400
    assert response.json() == {"message": "Dataset does not match the trainspace"}
    assert queued_tasks == []


@pytest.mark.django_db
def test_image_training_needs_an_image_trainspace(monkeypatch, queued_tasks):
    login_as(monkeypatch, "user-a")
    client = Client()
    trainspace_id = create_trainspace(client, "IRIS")  # a TABULAR trainspace

    response = api_post(client, "/api/image", image_body(trainspace_id))
    assert response.status_code == 400
    assert queued_tasks == []


@pytest.mark.django_db
def test_queue_failure_sets_error(monkeypatch):
    login_as(monkeypatch, "user-a")
    client = Client()
    trainspace_id = create_trainspace(client)

    def broker_down(name, args):
        raise ConnectionError("Redis is not running")

    monkeypatch.setattr(celery_app, "send_task", broker_down)
    with pytest.raises(ConnectionError):
        api_post(client, "/api/tabular", train_body(trainspace_id, "IRIS", "ADAM"))

    body = api_get(client, f"/api/trainspace/{trainspace_id}").json()
    assert body["status"] == "ERROR"
    assert "Redis" in body["error"]


@pytest.mark.django_db
@pytest.mark.parametrize("trainspace_id", [MISSING_ID, "not-a-uuid"])
def test_unknown_trainspace_404(monkeypatch, trainspace_id):
    login_as(monkeypatch, "user-a")
    response = api_get(Client(), f"/api/trainspace/{trainspace_id}")
    assert response.status_code == 404
    assert response.json() == {"message": "Trainspace not found"}


@pytest.mark.django_db
@pytest.mark.parametrize(
    "dataset_data",
    [
        {"name": "my_upload.csv", "isDefaultDataset": False},
        {"name": "NOT_A_DATASET", "isDefaultDataset": True},
        {"name": "BREAST_CANCER", "isDefaultDataset": True},  # built in, not demo
    ],
)
def test_create_allows_only_demo_datasets(monkeypatch, dataset_data):
    login_as(monkeypatch, "user-a")
    response = api_post(
        Client(),
        "/api/trainspace",
        {"name": "x", "data_source": "TABULAR", "dataset_data": dataset_data},
    )
    assert response.status_code == 400
    assert response.json() == {
        "message": "Only the IRIS, WINE and DIABETES datasets are supported"
    }
    assert Trainspace.objects.count() == 0


@pytest.mark.django_db
@pytest.mark.parametrize("length,status", [(255, 200), (256, 422)])
def test_create_limits_name_length(monkeypatch, length, status):
    login_as(monkeypatch, "user-a")
    response = api_post(
        Client(),
        "/api/trainspace",
        {
            "name": "n" * length,
            "data_source": "TABULAR",
            "dataset_data": {"name": "IRIS", "isDefaultDataset": True},
        },
    )
    assert response.status_code == status


@pytest.mark.django_db
def test_create_validates_body(monkeypatch):
    login_as(monkeypatch, "user-a")
    response = api_post(
        Client(), "/api/trainspace", {"name": "x", "data_source": "IMAGE"}
    )
    assert response.status_code == 422


@pytest.mark.django_db
def test_requires_token():
    client = Client()
    get_response: Any = client.get("/api/trainspace/anything")
    post_response: Any = client.post(
        "/api/trainspace", {}, content_type="application/json"
    )
    assert get_response.status_code == 401
    assert post_response.status_code == 401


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

    result = api_get(client, f"/api/trainspace/{trainspace_id}").json()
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

    result = api_get(client, f"/api/trainspace/{trainspace_id}").json()
    assert result["status"] == "ERROR"
    assert "NOT_A_LAYER" in result["error"]
    assert result["results"] is None
