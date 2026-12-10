from django.core.management.base import BaseCommand

from apps.catalog.services import seed_masters
from apps.inventory.services import seed_opening_stock
from apps.inventory.temp_mr.seed import seed_temp_requests


class Command(BaseCommand):
    help = "Create sample items and opening stock (safe to run again)."

    def handle(self, *args, **options):
        seed_masters()
        count = seed_opening_stock()
        requests = seed_temp_requests()
        self.stdout.write(
            self.style.SUCCESS(
                f"{count} opening movement(s) and {requests} temp request(s) created."
            )
        )
