from django.core.management.base import BaseCommand

from apps.catalog.services import seed_masters
from apps.inventory.services import seed_opening_stock


class Command(BaseCommand):
    help = "Create sample items and opening stock (safe to run again)."

    def handle(self, *args, **options):
        seed_masters()
        count = seed_opening_stock()
        self.stdout.write(self.style.SUCCESS(f"{count} opening movement(s) created."))
