from getpass import getpass

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.accounts.models import Role, User, UserRole
from apps.accounts.services import sync_permissions
from apps.core.services import audit


class Command(BaseCommand):
    help = "Create the initial Super Admin. Passwords are prompted, never command-line arguments."

    def add_arguments(self, parser):
        parser.add_argument("--email", required=True)
        parser.add_argument("--full-name", required=True)

    def handle(self, *args, **options):
        email = options["email"].strip().lower()
        if User.objects.filter(email=email).exists():
            raise CommandError("That email is already registered.")
        password = getpass("Password: ")
        if password != getpass("Confirm password: "):
            raise CommandError("Passwords do not match.")
        user = User(email=email, full_name=options["full_name"], is_staff=True, is_superuser=True)
        try:
            user.full_clean(exclude=["password"])
            validate_password(password, user)
        except ValidationError as exc:
            raise CommandError("; ".join(exc.messages)) from None
        with transaction.atomic():
            sync_permissions()
            user.set_password(password)
            user.save()
            UserRole.objects.create(user=user, role=Role.objects.get(code="super_admin"))
            audit("role_assigned", user, target=user, metadata={"role": "super_admin"})
        self.stdout.write(self.style.SUCCESS("Super Admin created. Sign in to enroll MFA."))
