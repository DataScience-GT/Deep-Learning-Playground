import os

# Firebase Auth Emulator tokens are unsigned, so emulator mode must never run anywhere
# except a developer machine. Only these ENVIRONMENT values allow it. An unset
# ENVIRONMENT does NOT allow it (fail closed).
ALLOWED_EMULATOR_ENVIRONMENTS = ("development", "local")


def check_emulator_environment():
    """
    Raises RuntimeError if FIREBASE_AUTH_EMULATOR_HOST is set while ENVIRONMENT is not
    one of ALLOWED_EMULATOR_ENVIRONMENTS. Does nothing when the emulator is not in use.

    Called at startup (training/settings.py) so Django refuses to start, and again
    for each login request (training/core/authenticator.py).
    """
    if not os.environ.get("FIREBASE_AUTH_EMULATOR_HOST"):
        return
    environment = os.environ.get("ENVIRONMENT")
    if environment not in ALLOWED_EMULATOR_ENVIRONMENTS:
        allowed = " or ".join(ALLOWED_EMULATOR_ENVIRONMENTS)
        raise RuntimeError(
            "FIREBASE_AUTH_EMULATOR_HOST is set, but ENVIRONMENT is "
            f"{environment!r}. Emulator mode is only allowed when ENVIRONMENT is "
            f"{allowed}. Set ENVIRONMENT=development for local work, or unset "
            "FIREBASE_AUTH_EMULATOR_HOST."
        )
