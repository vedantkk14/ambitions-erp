from django.core.management.base import BaseCommand

from apps.catalog import services as catalog_services
from apps.core import services as core_services
from apps.sales import services as sales_services


class Command(BaseCommand):
    help = "Create the standard master records. Safe to run repeatedly; matches by code."

    def handle(self, *args, **options):
        for label, count in {
            **core_services.seed_masters(),
            **catalog_services.seed_masters(),
            **sales_services.seed_masters(),
        }.items():
            self.stdout.write(f"{label}: {count} created")
