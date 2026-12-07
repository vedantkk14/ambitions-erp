from django.apps import AppConfig


class AccountsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.accounts"
    label = "accounts"

    def ready(self):
        from django.db.models.signals import post_migrate

        from . import checks  # noqa: F401
        from .services import sync_permissions

        post_migrate.connect(
            sync_permissions, sender=self, dispatch_uid="accounts.sync_permissions"
        )
