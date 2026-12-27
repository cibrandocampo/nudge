from django.core.management.base import BaseCommand, CommandError

from apps.users.accounts import restore_administrator
from apps.users.models import User
from apps.users.password_link import link_path


class Command(BaseCommand):
    help = "Lets an administrator who cannot sign in back in, with a password: prints the link to set it."

    def add_arguments(self, parser):
        parser.add_argument("email")

    def handle(self, *args, email, **options):
        try:
            user = restore_administrator(email)
        except User.DoesNotExist as exc:
            raise CommandError("No administrator has that email.") from exc
        self.stdout.write("Signing in with a password is on. Open this on the address of your Nudge, within 3 days:\n")
        self.stdout.write(link_path(user))
