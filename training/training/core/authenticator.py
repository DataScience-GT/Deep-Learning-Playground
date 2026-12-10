import os

from django.http import HttpRequest
from ninja.security import HttpBearer
from cli import init_firebase
from training.core.emulator_guard import check_emulator_environment
import firebase_admin
import firebase_admin.auth
import logging

logger = logging.getLogger()


def _init_firebase_app():
    """
    Returns an initialized firebase_admin app.

    Local mode: if FIREBASE_AUTH_EMULATOR_HOST is set (for example 127.0.0.1:9099),
    the Admin SDK verifies the unsigned tokens issued by the Firebase Auth Emulator,
    so no AWS Secrets Manager key or real Firebase project is needed. The project ID
    must match the one the frontend uses (NEXT_PUBLIC_FIREBASE_PROJECT_ID).
    Emulator mode is only allowed when ENVIRONMENT is development or local.

    Otherwise the existing behavior applies (admin key from AWS Secrets Manager).
    """
    if os.environ.get("FIREBASE_AUTH_EMULATOR_HOST"):
        # Emulator tokens are unsigned, so accepting them outside local development
        # would let anyone log in. Also checked at startup in settings.py; checked
        # again here so a request can never slip through. Fails closed.
        check_emulator_environment()
        project_id = os.environ.get("FIREBASE_PROJECT_ID", "demo-dlp")
        return firebase_admin.initialize_app(options={"projectId": project_id})
    return init_firebase()


class FirebaseAuth(HttpBearer):
    def authenticate(self, request, token):
        if token is None or not token:
            return
        app = _init_firebase_app()
        try:
            user = firebase_admin.auth.verify_id_token(token)
        except Exception as e:
            logger.info(e)
            return
        finally:
            firebase_admin.delete_app(app)
        return user


class Request(HttpRequest):
    auth: dict
