import logging
from urllib.parse import urlencode

from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.template.loader import render_to_string

logger = logging.getLogger(__name__)


def send_notice(email, subject, message, path=None, token=None):
    link = f"{settings.FRONTEND_URL}/{path}?{urlencode({'token': token})}" if path else ""
    context = {"subject": subject, "message": message, "link": link}
    mail = EmailMultiAlternatives(
        f"Ambitions ERP — {subject}",
        render_to_string("accounts/email.txt", context),
        settings.DEFAULT_FROM_EMAIL,
        [email],
    )
    mail.attach_alternative(render_to_string("accounts/email.html", context), "text/html")
    try:
        mail.send()
    except Exception:
        # Do not log exceptions: SMTP errors can contain the message or recipient.
        logger.warning("Security notification could not be delivered.")
