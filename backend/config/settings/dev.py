"""Local development settings."""

from .base import *  # noqa: F403
from .base import REST_FRAMEWORK

DEV_ACTOR_HEADERS = True
DEBUG = True
REST_FRAMEWORK = {
    **REST_FRAMEWORK,
    "DEFAULT_RENDERER_CLASSES": [
        "rest_framework.renderers.JSONRenderer",
        "rest_framework.renderers.BrowsableAPIRenderer",
    ],
}
