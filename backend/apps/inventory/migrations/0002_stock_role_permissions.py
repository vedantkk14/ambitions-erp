from django.db import migrations

PERMISSIONS = {"inventory.view": "View stock", "inventory.value": "View inventory values"}

# role code, role name, grants
ROLES = [
    ("super_admin", "Super Admin", ["inventory.view", "inventory.value"]),
    ("director_gm", "Director/GM", ["inventory.view", "inventory.value"]),
    ("finance", "Finance", ["inventory.value"]),
    ("procurement_officer", "Procurement Officer", ["inventory.view", "inventory.value"]),
    ("store_keeper", "Store Keeper", ["inventory.view"]),
    ("production_manager", "Production Manager", ["inventory.view"]),
    ("production_supervisor", "Production Supervisor", ["inventory.view"]),
    ("sales_manager", "Sales Manager", ["inventory.view"]),
    ("logistics_dispatch", "Logistics/Dispatch", ["inventory.view"]),
]


def grant(apps, schema_editor):
    """Add missing roles and grants. Existing roles and grants are left as they are."""
    Role = apps.get_model("accounts", "Role")
    Permission = apps.get_model("accounts", "Permission")
    RolePermission = apps.get_model("accounts", "RolePermission")
    # `sync_permissions` runs after migrations, so these may not exist yet.
    permissions = {
        code: Permission.objects.get_or_create(
            code=code, defaults={"module": "inventory", "description": description}
        )[0]
        for code, description in PERMISSIONS.items()
    }
    for code, name, grants in ROLES:
        role = (
            Role.objects.filter(code=code).first()
            or Role.objects.filter(name__iexact=name).first()
            or Role.objects.create(
                code=code, name=name, is_system=code == "super_admin",
                requires_mfa=code == "super_admin",
            )
        )
        for permission in grants:
            RolePermission.objects.get_or_create(role=role, permission=permissions[permission])


class Migration(migrations.Migration):
    dependencies = [
        ("inventory", "0001_initial"),
        ("accounts", "0002_backupcode_invitation_passwordresettoken_permission_and_more"),
    ]

    operations = [migrations.RunPython(grant, migrations.RunPython.noop)]
