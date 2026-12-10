from django.db import migrations, models

# The warehouses the inventory screens were built around: code, name, type.
STOCK_LOCATIONS = [
    ("WH-A", "Warehouse A · Raw materials", "WAREHOUSE"),
    ("WH-B", "Warehouse B · Finished goods", "WAREHOUSE"),
    ("YARD", "Open yard", "STORE"),
    ("STORE", "Spares store", "STORE"),
    ("QC", "QC Hold", "QC_HOLD"),
]


def create_stock_locations(apps, schema_editor):
    Location = apps.get_model("core", "Location")
    for position, (code, name, kind) in enumerate(STOCK_LOCATIONS):
        if not Location.objects.filter(code__iexact=code).exists():
            Location.objects.create(
                code=code,
                name=name,
                location_type=kind,
                sort_order=1000 + position * 10,
                is_system=code == "QC",
            )


class Migration(migrations.Migration):
    dependencies = [("core", "0003_reference_masters")]

    operations = [
        migrations.AlterField(
            model_name="location",
            name="location_type",
            field=models.CharField(
                choices=[
                    ("ORGANISATION", "Organisation"),
                    ("STORE", "Store"),
                    ("WAREHOUSE", "Warehouse"),
                    ("QC_HOLD", "QC hold"),
                    ("WIP", "Work in progress"),
                    ("SCRAP", "Scrap"),
                ],
                default="STORE",
                max_length=20,
            ),
        ),
        migrations.RunPython(create_stock_locations, migrations.RunPython.noop),
    ]
