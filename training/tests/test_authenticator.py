import pytest
from django.http import HttpRequest

from training.core import authenticator
from training.core.authenticator import FirebaseAuth


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    monkeypatch.delenv("FIREBASE_AUTH_EMULATOR_HOST", raising=False)
    monkeypatch.delenv("FIREBASE_PROJECT_ID", raising=False)
    monkeypatch.delenv("ENVIRONMENT", raising=False)


def test_emulator_mode_skips_aws(monkeypatch):
    """With the emulator host set, no AWS Secrets Manager call is made."""
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")
    monkeypatch.setenv("FIREBASE_PROJECT_ID", "demo-test")

    def fail_if_called():
        raise AssertionError("init_firebase (AWS) must not be called in emulator mode")

    monkeypatch.setattr(authenticator, "init_firebase", fail_if_called)
    captured = {}

    def fake_initialize_app(*args, **kwargs):
        captured.update(kwargs)
        return "app"

    monkeypatch.setattr(authenticator.firebase_admin, "initialize_app", fake_initialize_app)

    assert authenticator._init_firebase_app() == "app"
    assert captured["options"] == {"projectId": "demo-test"}


def test_emulator_mode_default_project_id(monkeypatch):
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")
    captured = {}

    def fake_initialize_app(*args, **kwargs):
        captured.update(kwargs)
        return "app"

    monkeypatch.setattr(authenticator.firebase_admin, "initialize_app", fake_initialize_app)
    authenticator._init_firebase_app()
    assert captured["options"] == {"projectId": "demo-dlp"}


def test_emulator_mode_refused_in_production(monkeypatch):
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")
    monkeypatch.setenv("ENVIRONMENT", "production")
    with pytest.raises(RuntimeError):
        authenticator._init_firebase_app()


def test_normal_mode_uses_aws_init(monkeypatch):
    monkeypatch.setattr(authenticator, "init_firebase", lambda: "aws-app")
    assert authenticator._init_firebase_app() == "aws-app"


def test_authenticate_returns_user_in_emulator_mode(monkeypatch):
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")
    deleted = []
    monkeypatch.setattr(authenticator.firebase_admin, "initialize_app", lambda **kw: "app")
    monkeypatch.setattr(authenticator.firebase_admin, "delete_app", deleted.append)
    monkeypatch.setattr(
        authenticator.firebase_admin.auth,
        "verify_id_token",
        lambda token: {"uid": "u1", "email": "a@b.c"},
    )
    assert FirebaseAuth().authenticate(HttpRequest(), "some-token") == {"uid": "u1", "email": "a@b.c"}
    assert deleted == ["app"]


def test_authenticate_rejects_bad_token(monkeypatch):
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")
    monkeypatch.setattr(authenticator.firebase_admin, "initialize_app", lambda **kw: "app")
    monkeypatch.setattr(authenticator.firebase_admin, "delete_app", lambda app: None)

    def boom(token):
        raise ValueError("bad token")

    monkeypatch.setattr(authenticator.firebase_admin.auth, "verify_id_token", boom)
    assert FirebaseAuth().authenticate(HttpRequest(), "bad") is None
    assert FirebaseAuth().authenticate(HttpRequest(), "") is None
