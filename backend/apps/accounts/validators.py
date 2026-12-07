import hashlib
import logging

import requests
from django.conf import settings
from django.core.exceptions import ValidationError

logger = logging.getLogger(__name__)


class BreachedPasswordValidator:
    def validate(self, password, user=None):
        if not settings.PWNED_CHECK_ENABLED:
            return
        digest = hashlib.sha1(password.encode(), usedforsecurity=False).hexdigest().upper()
        try:
            response = requests.get(
                f"https://api.pwnedpasswords.com/range/{digest[:5]}",
                headers={"Add-Padding": "true"},
                timeout=2,
            )
            response.raise_for_status()
            for line in response.text.splitlines():
                suffix, _, count = line.partition(":")
                if suffix == digest[5:] and int(count) > 0:
                    raise ValidationError(
                        "Choose a password that has not appeared in a data breach."
                    )
        except (requests.RequestException, ValueError):
            logger.warning("Breached-password service unavailable; password check skipped.")

    def get_help_text(self):
        return "Your password must not have appeared in a known data breach."
