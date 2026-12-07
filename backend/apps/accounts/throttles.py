from rest_framework.throttling import SimpleRateThrottle

from apps.core.services import client_ip


class AuthThrottle(SimpleRateThrottle):
    scope = "login"

    def __init__(self, scope="login"):
        self.scope = scope
        super().__init__()

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": client_ip(request) or "unknown"}
