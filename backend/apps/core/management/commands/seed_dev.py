import importlib

from django.apps import apps
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.accounts.selectors import development_admin
from apps.core.seeding import SeedContext


def discover_seeds():
    seeds = []
    for app in apps.get_app_configs():
        if not app.name.startswith("apps."):
            continue
        name = f"{app.name}.seed"
        try:
            module = importlib.import_module(name)
        except ModuleNotFoundError as exc:
            if exc.name != name:
                raise
            continue
        if not isinstance(module.ORDER, int) or not callable(module.run):
            raise CommandError(f"Invalid seed module: {name}")
        seeds.append((module.ORDER, app.label, module))
    return sorted(seeds, key=lambda item: (item[0], item[1]))


class Command(BaseCommand):
    help = "Seed deterministic local development data without duplicating existing records."

    def add_arguments(self, parser):
        parser.add_argument(
            "--demo", action="store_true", help="Include labelled sample business documents."
        )
        parser.add_argument("--only", help="Comma-separated app labels, e.g. core,production")
        parser.add_argument(
            "--list", action="store_true", help="List discovered seeds without writes"
        )

    def handle(self, *args, **options):
        if not (settings.DEBUG or settings.SEED_DEV_ALLOWED):
            raise CommandError("seed_dev requires DEBUG=True or explicit SEED_DEV_ALLOWED=True.")
        seeds = discover_seeds()
        if options["only"]:
            wanted = {part.strip() for part in options["only"].split(",") if part.strip()}
            unknown = wanted - {label for _, label, _ in seeds}
            if unknown:
                raise CommandError(f"Unknown seed apps: {', '.join(sorted(unknown))}")
            seeds = [seed for seed in seeds if seed[1] in wanted]
        if options["list"]:
            self.stdout.write("App           ORDER")
            for order, label, _ in seeds:
                self.stdout.write(f"{label:<14}{order}")
            return
        context = SeedContext(
            user=development_admin(), stdout=self.stdout, style=self.style, options=options
        )
        results = []
        for order, label, module in seeds:
            with transaction.atomic():
                counts = module.run(context) or {"created": 0, "updated": 0}
            results.append((label, order, counts))
        self.stdout.write("App           ORDER  Created  Updated")
        for label, order, counts in results:
            self.stdout.write(
                f"{label:<14}{order:<7}{counts.get('created', 0):<9}{counts.get('updated', 0)}"
            )
