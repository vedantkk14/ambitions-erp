from django.core.management.base import BaseCommand

from apps.accounts.services import sync_permissions


class Command(BaseCommand):
    help = "Synchronize declared permissions and the system Super Admin role."

    def handle(self, *args, **options):
        sync_permissions()
        self.stdout.write(self.style.SUCCESS("Permissions synchronized."))
