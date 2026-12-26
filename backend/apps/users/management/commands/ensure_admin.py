import os

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand
from django.db.models import Q


class Command(BaseCommand):
    help = (
        "Creates the first administrator from ADMIN_EMAIL and ADMIN_PASSWORD if there is none. "
        "That password only serves to set the account up, on the first sign-in."
    )

    def handle(self, *args, **kwargs):
        User = get_user_model()

        if User.objects.filter(Q(is_superuser=True) | Q(is_staff=True)).exists():
            self.stdout.write("Superuser already exists — skipping.")
            return

        username = os.environ.get("ADMIN_USERNAME", "admin")
        email = os.environ.get("ADMIN_EMAIL", "").lower()
        password = os.environ.get("ADMIN_PASSWORD")

        if not password:
            self.stdout.write(self.style.WARNING("ADMIN_PASSWORD env var not set — skipping admin creation."))
            return

        # Email is required: it backs the unique email constraint and the
        # OTP/password identity model. Without it the seed admin cannot be
        # created and the migration that adds unique(email) would fail later.
        if not email:
            self.stdout.write(self.style.ERROR("ADMIN_EMAIL env var not set — skipping admin creation."))
            return

        User.objects.create_superuser(
            username=username,
            email=email,
            password=password,
            auth_method="password",
            setup_pending=True,
        )
        self.stdout.write(self.style.SUCCESS(f'Superuser "{username}" created.'))
