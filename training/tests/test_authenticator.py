import os
import subprocess
import sys
from pathlib import Path

import pytest
from django.http import HttpRequest

from training.core import authenticator
from training.core.authenticator import FirebaseAuth
from training.core.emulator_guard import check_emulator_environment

TRAINING_DIR = Path(__file__).resolve().parent.parent


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    monkeypatch.delenv("FIREBASE_AUTH_EMULATOR_HOST", raising=False)
    monkeypatch.delenv("FIREBASE_PROJECT_ID", raising=False)
    monkeypatch.delenv("ENVIRONMENT", raising=False)


def test_emulator_mode_skips_aws(monkeypatch):
    """With the emulator host set, no AWS Secrets Manager call is made."""
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")
    monkeypatch.setenv("ENVIRONMENT", "development")
    monkeypatch.setenv("FIREBASE_PROJECT_ID", "demo-test")

    def fail_if_called():
        raise AssertionError("init_firebase (AWS) must not be called in emulator mode")

    monkeypatch.setattr(authenticator, "init_firebase", fail_if_called)
    captured = {}

    def fake_initialize_app(*args, **kwargs):
        captured.update(kwargs)
        return "app"

    monkeypatch.setattr(
        authenticator.firebase_admin, "initialize_app", fake_initialize_app
    )

    assert authenticator._init_firebase_app() == "app"
    assert captured["options"] == {"projectId": "demo-test"}


def test_emulator_mode_default_project_id(monkeypatch):
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")
    monkeypatch.setenv("ENVIRONMENT", "development")
    captured = {}

    def fake_initialize_app(*args, **kwargs):
        captured.update(kwargs)
        return "app"

    monkeypatch.setattr(
        authenticator.firebase_admin, "initialize_app", fake_initialize_app
    )
    authenticator._init_firebase_app()
    assert captured["options"] == {"projectId": "demo-dlp"}


@pytest.mark.parametrize("environment", ["development", "local"])
def test_emulator_allowed_in_local_environments(monkeypatch, environment):
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")
    monkeypatch.setenv("ENVIRONMENT", environment)
    check_emulator_environment()  # does not raise


@pytest.mark.parametrize("environment", [None, "", "production", "staging", "dev"])
def test_emulator_refused_outside_local_environments(monkeypatch, environment):
    """Unset or unknown ENVIRONMENT must not allow emulator mode (fail closed)."""
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")
    if environment is not None:
        monkeypatch.setenv("ENVIRONMENT", environment)
    with pytest.raises(RuntimeError):
        check_emulator_environment()


@pytest.mark.parametrize("environment", [None, "production"])
def test_init_app_refuses_emulator_outside_local_environments(monkeypatch, environment):
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")
    if environment is not None:
        monkeypatch.setenv("ENVIRONMENT", environment)
    with pytest.raises(RuntimeError):
        authenticator._init_firebase_app()


def test_guard_does_nothing_without_emulator(monkeypatch):
    check_emulator_environment()
    monkeypatch.setenv("ENVIRONMENT", "production")
    check_emulator_environment()


def test_normal_mode_uses_aws_init(monkeypatch):
    monkeypatch.setattr(authenticator, "init_firebase", lambda: "aws-app")
    assert authenticator._init_firebase_app() == "aws-app"


def test_authenticate_returns_user_in_emulator_mode(monkeypatch):
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")
    monkeypatch.setenv("ENVIRONMENT", "development")
    deleted = []
    monkeypatch.setattr(
        authenticator.firebase_admin, "initialize_app", lambda **kw: "app"
    )
    monkeypatch.setattr(authenticator.firebase_admin, "delete_app", deleted.append)
    monkeypatch.setattr(
        authenticator.firebase_admin.auth,
        "verify_id_token",
        lambda token: {"uid": "u1", "email": "a@b.c"},
    )
    user = FirebaseAuth().authenticate(HttpRequest(), "some-token")
    assert user == {"uid": "u1", "email": "a@b.c"}
    assert deleted == ["app"]


def test_authenticate_rejects_bad_token(monkeypatch):
    monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")
    monkeypatch.setenv("ENVIRONMENT", "development")
    monkeypatch.setattr(
        authenticator.firebase_admin, "initialize_app", lambda **kw: "app"
    )
    monkeypatch.setattr(authenticator.firebase_admin, "delete_app", lambda app: None)

    def boom(token):
        raise ValueError("bad token")

    monkeypatch.setattr(authenticator.firebase_admin.auth, "verify_id_token", boom)
    assert FirebaseAuth().authenticate(HttpRequest(), "bad") is None
    assert FirebaseAuth().authenticate(HttpRequest(), "") is None


def _load_settings(**env_overrides):
    """Import Django settings in a fresh process, like starting the server does."""
    env = {
        k: v
        for k, v in os.environ.items()
        if k not in ("FIREBASE_AUTH_EMULATOR_HOST", "ENVIRONMENT")
    }
    env.update(env_overrides)
    env["DJANGO_SETTINGS_MODULE"] = "training.settings"
    return subprocess.run(
        [sys.executable, "-c", "from django.conf import settings; settings.DEBUG"],
        cwd=TRAINING_DIR,
        env=env,
        capture_output=True,
        text=True,
    )


@pytest.mark.parametrize("environment", [None, "production"])
def test_startup_refused_with_emulator_outside_local_environments(environment):
    """Django settings (loaded at startup) refuse emulator mode, not just requests."""
    overrides = {"FIREBASE_AUTH_EMULATOR_HOST": "127.0.0.1:9099"}
    if environment is not None:
        overrides["ENVIRONMENT"] = environment
    result = _load_settings(**overrides)
    assert result.returncode != 0
    assert "FIREBASE_AUTH_EMULATOR_HOST" in result.stderr


def test_startup_allowed_with_emulator_in_development():
    result = _load_settings(
        FIREBASE_AUTH_EMULATOR_HOST="127.0.0.1:9099", ENVIRONMENT="development"
    )
    assert result.returncode == 0, result.stderr


def test_startup_allowed_without_emulator():
    assert _load_settings(ENVIRONMENT="production").returncode == 0
    assert _load_settings().returncode == 0
