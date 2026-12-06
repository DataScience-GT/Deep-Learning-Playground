import os

from django.http import HttpRequest
from ninja.security import HttpBearer
from cli import init_firebase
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

    Otherwise the existing behavior applies (admin key from AWS Secrets Manager).
    """
    if os.environ.get("FIREBASE_AUTH_EMULATOR_HOST"):
        if os.environ.get("ENVIRONMENT") == "production":
            # Emulator tokens are unsigned, so accepting them in production
            # would let anyone log in. Fail closed.
            raise RuntimeError(
                "FIREBASE_AUTH_EMULATOR_HOST must not be set when ENVIRONMENT=production"
            )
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
