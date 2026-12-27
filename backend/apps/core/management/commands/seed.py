"""Wipe business data and seed the unified Nudge demo fixture (T137).

One single seed command that replaces both `seed_e2e` and `seed_demo`. The
fixture is shaped to:

1. Cover every dimension the app models — never-started / due / overdue /
   upcoming / blocked routines · fixed and phase-based schedules ·
   per-user stock group overrides on a shared stock ·
   out / low / ok stock severities ·
   reached / soon / ok expiry severities · owner-only / shared-by-me /
   shared-with-me / private sharing modes · multi-lot FEFO · bulk_create
   to bypass `delete_empty_lot` · mixed lot-number/no-lot-number/no-expiry
   shapes · GS1-serialised packs (scanned boxes) next to anonymous counts ·
   single-unit packs consumed by serial (CGM sensors) ·
   a scanned pack whose code carries no serial · a mixed stock (expired +
   valid lot) · an opened box next to a full one · consumed-lot snapshots in
   history with a serial, without one, and in the pre-serial legacy shape ·
   product identity (GTIN / default lot quantity) fully known, half known
   and unknown · regulatory data from real recorded AEMPS answers: an active
   supply problem with an official-name offer pending (Fast-acting insulin),
   safety notices on a typed national code (Hidroferol), an ordinary
   medicine linked through its NTIN (Ibuprofen) and a foreign GTIN with no
   regulatory link (Metformin).

2. Read like a real person's life rather than a QA matrix. The chosen
   protagonist is `cibran` (the maintainer): type-1 diabetes management
   (Hidroferol, pump cannulas, glucose sensors), home medicine cabinet
   (ibuprofen, paracetamol, antihistamine), travel (Biodramina), and
   shared household routines (Brita filter, orchid fertilizer, cactus,
   descale coffee — the last one owned by `maria`). `laura` is a third
   mutual contact with no resources, used by `unshare.spec.js`.

3. Be deterministic across runs. Every `created_at` is anchored to
   `now()` minus a fixed offset, never to wall-clock dates.

Triple gate identical to the previous seeds: refuses to run unless
DEBUG is True OR `E2E_SEED_ALLOWED=true`. Destructive — wipes every
non-admin user and all business data.

Single password env var: `DEMO_USERS_PASSWORD` (default `change-me`).
Applied to all three users.
"""

import os
from datetime import time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from apps.idempotency.models import IdempotencyRecord
from apps.notifications.models import NotificationState, PushSubscription
from apps.regulatory import services as regulatory
from apps.regulatory.clients import aemps
from apps.regulatory.models import Medicine, MedicineLeaflet, Presentation, SafetyNotice, SupplyProblem
from apps.routines.models import (
    LevelReading,
    OpenContainer,
    Routine,
    RoutineEntry,
    Stock,
    StockConsumption,
    StockGroup,
    StockLot,
    UserStockGroup,
    UserStockPin,
    set_user_stock_groups,
)
from apps.users.models import ExternalIdentity, SignInMethod

User = get_user_model()

# A GS1 DataMatrix as printed on an EU medicine box: AI 01 (GTIN, check digit
# valid), AI 17 (expiry YYMMDD), AI 10 (batch), AI 21 (serial). The batch is
# variable-length so it is terminated by GS (ASCII 29) before the serial —
# exactly the shape `utils/gs1.js` parses.
_DEMO_GTIN = "09506000134376"


def _gs1_payload(lot_number, expiry_date, serial_number=None):
    """The decoded payload of a scanned pack.

    `serial_number=None` reproduces a real and common shape: a box whose code
    carries no AI 21 at all. Two of the three packs photographed while designing
    this feature were like that, so the demo data must contain one — the app
    still stores the payload for its GTIN, and the lot ends up unserialised.
    """
    payload = f"01{_DEMO_GTIN}17{expiry_date:%y%m%d}10{lot_number}"
    return payload if serial_number is None else f"{payload}\x1d21{serial_number}"


# Real CIMA answers recorded for the regulatory tests (see that directory's
# README). The seed applies them through the same parser and service as a live
# fetch, so the demo data is real data and the seed never touches the network.
_CIMA_FIXTURES = Path(__file__).resolve().parents[3] / "regulatory" / "test_data" / "aemps"


def _consumed(lot_number, expiry_date, quantity, serial_number=None):
    """A `consumed_lots` snapshot entry, shaped like `_lot_consumed_dict`."""
    return {
        "lot_number": lot_number,
        "expiry_date": expiry_date.isoformat() if expiry_date else None,
        "serial_number": serial_number,
        "quantity": quantity,
    }


# Demo users sign in with a password: accounts with another method are real people.
MAX_REAL_USERS_TO_WIPE = 10


class Command(BaseCommand):
    help = "Wipes business data and seeds the unified Nudge demo fixture."

    def add_arguments(self, parser):
        parser.add_argument("--force", action="store_true", help="Seed even if the database looks real.")
        parser.add_argument(
            "--setup-pending", action="store_true", help="Leave the first administrator as `ensure_admin` makes it."
        )

    def handle(self, *args, **options):
        self._assert_gate()
        if not options["force"]:
            self._assert_not_real_database()
        self.stdout.write(self.style.WARNING("⚠ WIPING DATABASE — DEV/DEMO ONLY"))

        with transaction.atomic():
            self._wipe()
            self._reset_administrator(options["setup_pending"])
            self._set_sign_in_methods()
            users = self._create_users()
            self._create_contacts(users)
            self._create_other_accounts()
            groups = self._create_groups(users)
            stocks = self._create_stocks(users, groups)
            self._create_regulatory(stocks)
            routines = self._create_routines(users, stocks)
            self._create_history(users, routines, stocks)

        self.stdout.write(self.style.SUCCESS("Seed complete."))

    # ── Gate ────────────────────────────────────────────────────────────────

    def _assert_gate(self):
        if settings.DEBUG:
            return
        if os.environ.get("E2E_SEED_ALLOWED", "").lower() == "true":
            return
        raise CommandError("seed refused to run: DEBUG is False and E2E_SEED_ALLOWED is not 'true'.")

    def _assert_not_real_database(self):
        real_users = User.objects.exclude(auth_method="password").count()
        if real_users > MAX_REAL_USERS_TO_WIPE:
            raise CommandError(
                f"Refusing to seed: {real_users} users with a PIN or SSO found, this looks like a real database. "
                "Pass --force to override."
            )

    # ── Wipe ────────────────────────────────────────────────────────────────

    def _wipe(self):
        # FK-respecting order. Same as the previous seeds.
        StockConsumption.objects.all().delete()
        RoutineEntry.objects.all().delete()
        NotificationState.objects.all().delete()
        StockLot.objects.all().delete()
        Routine.objects.all().delete()
        # Before Stock, whose cascade would take these anyway — explicit so the
        # order stays obvious to the next reader rather than implied.
        UserStockGroup.objects.all().delete()
        UserStockPin.objects.all().delete()
        Stock.objects.all().delete()
        # The regulatory catalogue after the stocks: `Stock.presentation` is
        # SET_NULL, so nothing points at it any more; then in FK order
        # (`Presentation.medicine` is PROTECT).
        SupplyProblem.objects.all().delete()
        Presentation.objects.all().delete()
        SafetyNotice.objects.all().delete()
        MedicineLeaflet.objects.all().delete()
        Medicine.objects.all().delete()
        StockGroup.objects.all().delete()
        PushSubscription.objects.all().delete()
        IdempotencyRecord.objects.all().delete()
        # The first administrator stays (created by `ensure_admin` at boot).
        admin = User.objects.filter(is_superuser=True).order_by("pk").first()
        User.objects.exclude(pk=admin and admin.pk).delete()

    def _reset_administrator(self, setup_pending):
        """As `.env` says: the specs sign in with that password, and the one that
        sets the account up changes it."""
        admin = User.objects.filter(is_superuser=True).first()
        if admin is None:
            return
        admin.setup_pending, admin.is_active, admin.auth_method = setup_pending, True, User.PASSWORD
        admin.language = "en"  # the specs read the screen in English
        if os.environ.get("ADMIN_EMAIL") and os.environ.get("ADMIN_PASSWORD"):
            admin.email = os.environ["ADMIN_EMAIL"].lower()
            if not admin.check_password(os.environ["ADMIN_PASSWORD"]):
                admin.set_password(os.environ["ADMIN_PASSWORD"])
        admin.save()

    # ── Sign-in methods ─────────────────────────────────────────────────────

    def _set_sign_in_methods(self):
        SignInMethod.objects.all().delete()
        # Anybody can register with a PIN; with SSO, they wait for an administrator.
        SignInMethod.objects.create(method=User.PIN, level="signup_access")
        SignInMethod.objects.create(method=User.SSO, level="signup")

    # ── Users ───────────────────────────────────────────────────────────────

    def _create_users(self):
        password = os.environ.get("DEMO_USERS_PASSWORD", "change-me")
        # Demo users are created with `auth_method="password"` so the
        # post-T193 wizard accepts the seeded `DEMO_USERS_PASSWORD`
        # directly — no SMTP/Celery dance required to get past the
        # login screen in dev. Locale spread mirrors the previous E2E
        # seed (en / es / gl) so `i18n.spec.js` has a `gl` baseline to
        # flip to `en` from. First/last names are real so the UI
        # renders display labels (chips, profile header, history
        # author) accurately.
        specs = [
            {
                "username": "cibran",
                "email": "cibran@nudge.test",
                "first_name": "Cibrán",
                "last_name": "Docampo",
                "auth_method": "password",
                "timezone": "Europe/Madrid",
                "language": "en",
                "daily_notification_time": time(8, 0),
                # Quiet hours enabled on cibran so the demo data exercises
                # the per-recipient gate on routines with respect_quiet_hours=True.
                "quiet_hours_enabled": True,
                "quiet_hours_start": time(22, 0),
                "quiet_hours_end": time(7, 0),
            },
            {
                "username": "maria",
                "email": "maria@nudge.test",
                "first_name": "María",
                "last_name": "García",
                "auth_method": "password",
                "timezone": "Europe/Madrid",
                "language": "es",
                "daily_notification_time": time(9, 0),
            },
            {
                "username": "laura",
                "email": "laura@nudge.test",
                "first_name": "Laura",
                "last_name": "Vázquez",
                "auth_method": "password",
                "timezone": "Europe/Madrid",
                "language": "gl",
                "daily_notification_time": time(8, 30),
            },
        ]
        users = {}
        for spec in specs:
            user = User.objects.create_user(is_active=True, **spec)
            user.set_password(password)
            user.save(update_fields=["password"])
            users[spec["username"]] = user
        return users

    def _create_other_accounts(self):
        # Two people wait for an administrator: one came from the dev stack's
        # identity provider, one by email.
        for username, hours, language in (("nerea", 3, "en"), ("xoan", 1, "gl")):
            user = User.objects.create_user(
                username=username,
                auth_method=User.SSO if username == "nerea" else User.PIN,
                email=f"{username}@nudge.test",
                first_name={"nerea": "Nerea", "xoan": "Xoán"}[username],
                last_name="Castro",
                language=language,
                is_active=False,
                approval_requested_at=timezone.now() - timedelta(hours=hours),
            )
            if username == "nerea":
                ExternalIdentity.objects.create(
                    user=user, issuer="http://oidc:9000", subject=username, username=username
                )
        # One has not chosen her password yet; the other was deactivated.
        User.objects.create_user(
            username="antia",
            email="antia@nudge.test",
            first_name="Antía",
            last_name="Lema",
            auth_method=User.PASSWORD,
            is_active=False,
            signup_pending=True,
        )
        User.objects.create_user(
            username="brais",
            email="brais@nudge.test",
            first_name="Brais",
            last_name="Souto",
            auth_method=User.PIN,
            is_active=False,
        )

    def _create_contacts(self, users):
        # User.contacts is symmetrical — adding u1→u2 also creates u2→u1.
        user_list = list(users.values())
        for i, u1 in enumerate(user_list):
            for u2 in user_list[i + 1 :]:
                u1.contacts.add(u2)

    # ── Stock groups ────────────────────────────────────────────────────────

    def _create_groups(self, users):
        # Owner-scoped. Maria's groups are independent rows from cibran's
        # despite sharing display names — `StockGroup` has no global unique.
        cibran, maria = users["cibran"], users["maria"]
        groups = {}
        for owner_username, name, order in [
            ("cibran", "Diabetes", 0),
            ("cibran", "Home", 1),
            ("cibran", "Medicine cabinet", 2),
            ("cibran", "Travel", 3),
            ("maria", "Home", 0),
            ("maria", "Medicine cabinet", 1),
            # Maria's own category with no counterpart in cibran's list. It
            # exists so a shared stock can be filed differently by each side
            # (see the UserStockGroup override on `brita` in `_create_stocks`).
            ("maria", "Kitchen", 2),
        ]:
            owner = cibran if owner_username == "cibran" else maria
            groups[(owner_username, name)] = StockGroup.objects.create(user=owner, name=name, display_order=order)
        return groups

    # ── Stocks ──────────────────────────────────────────────────────────────

    def _create_stocks(self, users, groups):
        cibran, maria = users["cibran"], users["maria"]
        today = timezone.localdate()
        stocks = {}

        # ── Cibran — Diabetes ───────────────────────────────────────────────

        # Hidroferol drops — three lots (two with a lot number + one without)
        # so the
        # E2E suite can exercise FEFO ordering and lot-dedup paths
        # (`stock-expiry.spec.js` asserts merge-by-(lot+expiry),
        # merge-by-(no-lot+expiry), and "a different lot or expiry creates a
        # new row"). HID-A is the FEFO front (closest expiry, still valid);
        # HID-B is far; the third lot has no lot number and a mid-range expiry.
        # Demo readout: `expiry_severity=soon` because HID-A expires in
        # 7 days.
        # Regulatory identity typed by hand, no GTIN: the national code of
        # Hidroferol 0,1 mg/ml gotas (10 ml), whose medicine has two AEMPS
        # safety notices about vitamin-D overdose (`_create_regulatory`).
        stocks["hidroferol"] = Stock.objects.create(
            user=cibran,
            name="Hidroferol drops",
            group=groups[("cibran", "Diabetes")],
            national_code="934554",
            national_code_source=aemps.SOURCE,
        )
        StockLot.objects.create(
            stock=stocks["hidroferol"],
            quantity=5,
            expiry_date=today + timedelta(days=7),
            lot_number="HID-A",
        )
        StockLot.objects.create(
            stock=stocks["hidroferol"],
            quantity=30,
            expiry_date=today + timedelta(days=180),
            lot_number="HID-B",
        )
        StockLot.objects.create(
            stock=stocks["hidroferol"],
            quantity=20,
            expiry_date=today + timedelta(days=60),
        )

        # Fast-acting insulin — the regulatory showcase: a real FIASP NTIN whose
        # presentation has an active AEMPS supply problem (type 1, "consult the
        # informative note"), and an official-name offer still pending — so
        # opening it asks whether to use the AEMPS name. Only `regulatory.spec`
        # opens it; the offer would cover the page in any other spec.
        stocks["fast_insulin"] = Stock.objects.create(
            user=cibran,
            name="Fast-acting insulin",
            group=groups[("cibran", "Diabetes")],
            gtin="08470007285144",
            national_code="728514",
            national_code_source=aemps.SOURCE,
            default_lot_quantity=5,
        )
        StockLot.objects.create(
            stock=stocks["fast_insulin"],
            quantity=5,
            expiry_date=today + timedelta(days=400),
            lot_number="FIA-1",
        )

        # Insulin pump cannulas — qty=0 (bulk_create bypasses delete_empty_lot
        # so the lot survives at zero). Drives the `blocked` routine state.
        stocks["pump_cannulas"] = Stock.objects.create(
            user=cibran,
            name="Insulin pump cannulas",
            group=groups[("cibran", "Diabetes")],
        )
        StockLot.objects.bulk_create(
            [
                StockLot(
                    stock=stocks["pump_cannulas"],
                    quantity=0,
                    expiry_date=today + timedelta(days=90),
                    lot_number="CAN-A",
                ),
            ]
        )

        # Glucose monitor sensors — the MIXED stock: an expired lot (kept by
        # bulk_create, which bypasses `delete_empty_lot`) next to a fresh one.
        # Demo case: `expiry_severity='reached'` while there is still stock to
        # use. A real diabetic kept the old sensor and has since bought a new
        # box. Consumption rules (T124): confirming `Replace glucose sensor`
        # takes SEN-NEW and never SEN-OLD, and asks nothing — the expired lot
        # is not a choice (`consumption-rules.spec.js`).
        stocks["glucose_sensors"] = Stock.objects.create(
            user=cibran,
            name="Glucose monitor sensors",
            group=groups[("cibran", "Diabetes")],
        )
        StockLot.objects.bulk_create(
            [
                StockLot(
                    stock=stocks["glucose_sensors"],
                    quantity=1,
                    expiry_date=today - timedelta(days=3),
                    lot_number="SEN-OLD",
                ),
                StockLot(
                    stock=stocks["glucose_sensors"],
                    quantity=2,
                    expiry_date=today + timedelta(days=120),
                    lot_number="SEN-NEW",
                ),
            ]
        )

        # CGM sensors — one unit per pack (`default_lot_quantity` 1), so each
        # box is a sensor and consuming one asks the lot, then its serial
        # (`Stock.asks_for_serial`, `serial-choice.spec.js`). CGM-A holds three
        # scanned sensors and one typed by hand without a serial (the "No
        # serial" option); CGM-B a single sensor. No routine uses it.
        stocks["cgm_sensors"] = Stock.objects.create(
            user=cibran,
            name="CGM sensors",
            group=groups[("cibran", "Diabetes")],
            default_lot_quantity=1,
        )
        cgm_a_expiry = today + timedelta(days=200)
        for serial in ("CGM0000A01", "CGM0000A02", "CGM0000A03"):
            StockLot.objects.create(
                stock=stocks["cgm_sensors"],
                quantity=1,
                expiry_date=cgm_a_expiry,
                lot_number="CGM-A",
                serial_number=serial,
                raw_scan=_gs1_payload("CGM-A", cgm_a_expiry, serial),
            )
        StockLot.objects.create(stock=stocks["cgm_sensors"], quantity=1, expiry_date=cgm_a_expiry, lot_number="CGM-A")
        cgm_b_expiry = today + timedelta(days=400)
        StockLot.objects.create(
            stock=stocks["cgm_sensors"],
            quantity=1,
            expiry_date=cgm_b_expiry,
            lot_number="CGM-B",
            serial_number="CGM0000B01",
            raw_scan=_gs1_payload("CGM-B", cgm_b_expiry, "CGM0000B01"),
        )

        # ── Cibran — Medicine cabinet ───────────────────────────────────────

        # Ibuprofen — multi-lot same SKU, exercises FEFO ordering when picked
        # from the lot-selection modal. Product identity is deliberately HALF
        # known: a code but no default quantity. Reconciliation is field by
        # field, so adding a lot here fills the blank silently while a matching
        # code stays quiet — the mixed case that an all-or-nothing
        # implementation gets wrong.
        #
        # The GTIN is a real NTIN — Ibuprofeno Cinfa 600 mg, 40 comprimidos
        # (CN 661426.6) — so the stock derives its national code from it and is
        # linked to an ordinary, marketed medicine with no supply problem.
        stocks["ibuprofen"] = Stock.objects.create(
            user=cibran,
            name="Ibuprofen 600mg",
            group=groups[("cibran", "Medicine cabinet")],
            gtin="08470006614266",
            national_code="661426",
            national_code_source=aemps.SOURCE,
        )
        StockLot.objects.create(
            stock=stocks["ibuprofen"],
            quantity=12,
            expiry_date=today + timedelta(days=200),
            lot_number="IBU-1",
        )
        StockLot.objects.create(
            stock=stocks["ibuprofen"],
            quantity=8,
            expiry_date=today + timedelta(days=540),
            lot_number="IBU-2",
        )

        # Metformin — the scanned-pack fixture. Every lot here carries a GS1
        # serial, as if it had been read off the box with the camera, so the
        # demo data actually exercises what serials unlock:
        #   - MET-A ×3: three physical boxes of one batch. The detail list
        #     collapses them into a single row reading "3 packs" and expands to
        #     show each serial. A box holds many tablets (`default_lot_quantity`
        #     30), so the consumption modals ask the lot, never the box
        #     (`consumption-rules.spec.js`); CGM sensors is the product whose
        #     packs are asked by serial.
        #   - MET-A also holds an unserialized row, making it a MIXED group:
        #     identified boxes alongside an anonymous count.
        #   - MET-B: a lone pack, so a single-box group is on screen too.
        #   - MET-C: scanned from a code with NO serial (no AI 21). Real boxes
        #     like that exist — the payload is stored for its GTIN, but the lot
        #     is unserialised and behaves like an anonymous count.
        # Re-scanning any of these serials must be refused as a duplicate.
        #
        # `gtin` and `default_lot_quantity` are the product identity the app
        # learns from scans: this stock arrives already knowing both, so the
        # add-lot form prefills the quantity and a matching scan asks nothing.
        stocks["metformin"] = Stock.objects.create(
            user=cibran,
            name="Metformin 850mg",
            group=groups[("cibran", "Medicine cabinet")],
            gtin=_DEMO_GTIN,
            default_lot_quantity=30,
        )
        met_a_expiry = today + timedelta(days=300)
        for serial in ("A9F3K2M7QX", "A9F3K2M8RT", "A9F3K2M9SV"):
            StockLot.objects.create(
                stock=stocks["metformin"],
                quantity=1,
                expiry_date=met_a_expiry,
                lot_number="MET-A",
                serial_number=serial,
                raw_scan=_gs1_payload("MET-A", met_a_expiry, serial),
            )
        StockLot.objects.create(
            stock=stocks["metformin"],
            quantity=4,
            expiry_date=met_a_expiry,
            lot_number="MET-A",
        )
        met_b_expiry = today + timedelta(days=560)
        StockLot.objects.create(
            stock=stocks["metformin"],
            quantity=1,
            expiry_date=met_b_expiry,
            lot_number="MET-B",
            serial_number="B4T8L1N6WZ",
            raw_scan=_gs1_payload("MET-B", met_b_expiry, "B4T8L1N6WZ"),
        )
        # Scanned, but the code carried no AI 21: payload kept, no serial.
        met_c_expiry = today + timedelta(days=610)
        StockLot.objects.create(
            stock=stocks["metformin"],
            quantity=10,
            expiry_date=met_c_expiry,
            lot_number="MET-C",
            raw_scan=_gs1_payload("MET-C", met_c_expiry),
        )

        # Paracetamol — one lot, two boxes: a full one (created first) and an
        # OPENED one with fewer units left. Consumption rules (T124): a unit
        # comes out of the opened box first, although the full one is older —
        # `created_at` is only the last tie-break (`consumption-rules.spec.js`).
        stocks["paracetamol"] = Stock.objects.create(
            user=cibran,
            name="Paracetamol 1g",
            group=groups[("cibran", "Medicine cabinet")],
        )
        pct_expiry = today + timedelta(days=400)
        StockLot.objects.create(
            stock=stocks["paracetamol"],
            quantity=20,
            expiry_date=pct_expiry,
            lot_number="PCT-2028",
            serial_number="P7K2Q9M4XA",
        )
        StockLot.objects.create(
            stock=stocks["paracetamol"],
            quantity=8,
            expiry_date=pct_expiry,
            lot_number="PCT-2028",
            serial_number="P7K2Q9M5XB",
        )

        # Ebastine — backs the `Take antihistamine` routine (daily).
        # Three lots with lot numbers so the FEFO modal has something to pick
        # from and `offline-read.spec.js` can iterate the labels visible in
        # the cached lot list. EBA-1 is the FEFO front.
        # Name kept dose-free ("Ebastine" instead of "Ebastine 10mg") so
        # `readNumericValue(stockCard)` in `routine-completion.spec.js`
        # captures the aggregate quantity, not a digit from the SKU name.
        stocks["ebastine"] = Stock.objects.create(
            user=cibran,
            name="Ebastine",
            group=groups[("cibran", "Medicine cabinet")],
        )
        StockLot.objects.create(
            stock=stocks["ebastine"],
            quantity=10,
            expiry_date=today + timedelta(days=220),
            lot_number="EBA-1",
        )
        StockLot.objects.create(
            stock=stocks["ebastine"],
            quantity=10,
            expiry_date=today + timedelta(days=400),
            lot_number="EBA-2",
        )
        StockLot.objects.create(
            stock=stocks["ebastine"],
            quantity=10,
            expiry_date=today + timedelta(days=540),
            lot_number="EBA-3",
        )

        # ── Cibran — Travel ─────────────────────────────────────────────────

        # Biodramina — no SN (single lot without lot_number). Owner-only.
        stocks["biodramina"] = Stock.objects.create(user=cibran, name="Biodramina", group=groups[("cibran", "Travel")])
        StockLot.objects.create(
            stock=stocks["biodramina"],
            quantity=6,
            expiry_date=today + timedelta(days=300),
        )

        # ── Cibran — Home (shared with maria) ───────────────────────────────

        # Brita filter cartridges — single lot with no SN and no expiry
        # (qty=1). This shape is the canary for two specs:
        #   * `stock-expiry.spec.js` — "lot without expiry_date is not
        #     flagged" needs a lot with no expiry.
        #   * `routine-completion.spec.js` — the Undo flow needs a stock
        #     that drops to qty=0 after one Done click and back to 1
        #     after Undo.
        # Shared with maria so the spec ecosystem also exercises the
        # shared-stock path through this stock.
        stocks["brita"] = Stock.objects.create(
            user=cibran,
            name="Brita filter cartridges",
            group=groups[("cibran", "Home")],
        )
        stocks["brita"].shared_with.add(maria)
        StockLot.objects.create(stock=stocks["brita"], quantity=1)
        # Per-user group override: cibran files the cartridges under "Home",
        # maria under her own "Kitchen". The owner's choice lives on
        # `Stock.group`; every other viewer's lives here. This is the only
        # override in the fixture, and it is what makes the two inventories
        # render the same stock under different headings.
        UserStockGroup.objects.create(
            user=maria,
            stock=stocks["brita"],
            group=groups[("maria", "Kitchen")],
        )

        # Orchid fertilizer — no SN (single lot without lot_number). Shared
        # with maria.
        stocks["orchid"] = Stock.objects.create(user=cibran, name="Orchid fertilizer", group=groups[("cibran", "Home")])
        stocks["orchid"].shared_with.add(maria)
        StockLot.objects.create(
            stock=stocks["orchid"],
            quantity=12,
            expiry_date=today + timedelta(days=365),
        )

        # ── Maria — Home (shared with cibran) ───────────────────────────────

        # Descaler tablets — qty=2 → 'low'. No SN, no expiry. Maria owns and
        # shares with cibran. Backs `Descale coffee machine` (also maria's).
        stocks["descaler"] = Stock.objects.create(user=maria, name="Descaler tablets", group=groups[("maria", "Home")])
        stocks["descaler"].shared_with.add(cibran)
        StockLot.objects.create(stock=stocks["descaler"], quantity=2)

        # Cibran's Featured products, chosen to span the states the row can show:
        # one healthy with a consumption rate, one with a batch expiring soon,
        # one out of stock. Pinning is per user — maria's inventory is
        # unaffected, which is the point of `UserStockPin` existing at all.
        for stock_key in ("metformin", "hidroferol", "pump_cannulas"):
            UserStockPin.objects.create(user=cibran, stock=stocks[stock_key])

        # ── Maria — Medicine cabinet (PRIVATE — NOT shared) ─────────────────

        # Birth control pills — maria-only. The privacy contract: cibran's
        # session must never see this stock or its consuming routine. No
        # `shared_with.add()` call.
        stocks["birth_control"] = Stock.objects.create(
            user=maria,
            name="Birth control pills",
            group=groups[("maria", "Medicine cabinet")],
        )
        StockLot.objects.create(
            stock=stocks["birth_control"],
            quantity=21,
            expiry_date=today + timedelta(days=90),
            lot_number="BCP-2026",
        )

        # Emadine eye drops — a bottle product (docs/plans/container-stocks.md):
        # counted by bottle, used within 28 days of opening. Two bottles open
        # ("Home" at 3/4, an unnamed one on Reserve and 4 days from its
        # discard-by date) and one sealed. Readings over three weeks give it a
        # run-out estimate. Linked to its CIMA record in `_create_regulatory`.
        stocks["emadine"] = Stock.objects.create(
            user=cibran,
            name="Emadine eye drops",
            group=groups[("cibran", "Medicine cabinet")],
            national_code="753608",
            national_code_source=aemps.SOURCE,
            kind=Stock.Kind.CONTAINER,
            default_lot_quantity=1,
            use_within_days=28,
            use_within_set=True,
        )
        StockLot.objects.create(
            stock=stocks["emadine"], quantity=1, expiry_date=today + timedelta(days=300), lot_number="EMA-1"
        )
        for label, opened_days_ago, level in (
            ("Home", 9, OpenContainer.Level.THREE_QUARTERS),
            ("", 24, OpenContainer.Level.RESERVE),
        ):
            OpenContainer.objects.create(
                stock=stocks["emadine"],
                label=label,
                opened_on=today - timedelta(days=opened_days_ago),
                level=level,
                lot_number="EMA-1",
                expiry_date=today + timedelta(days=300),
                opened_by=cibran,
            )
        now = timezone.now()
        for days_ago, quarters in ((21, "11.5"), (14, "10"), (7, "9"), (0, "7.5")):
            LevelReading.objects.create(
                stock=stocks["emadine"],
                remaining_quarters=quarters,
                recorded_by=cibran,
                recorded_at=now - timedelta(days=days_ago),
            )

        # Avancort nasal spray — a bottle product with one sealed bottle whose
        # period after opening is not set yet: CIMA's suggestion ("2 months once
        # opened", quoting its summary of product characteristics) is pending.
        stocks["avancort"] = Stock.objects.create(
            user=cibran,
            name="Avancort nasal spray",
            group=groups[("cibran", "Medicine cabinet")],
            national_code="765607",
            national_code_source=aemps.SOURCE,
            kind=Stock.Kind.CONTAINER,
            default_lot_quantity=1,
        )
        StockLot.objects.create(
            stock=stocks["avancort"], quantity=1, expiry_date=today + timedelta(days=500), lot_number="AVC-1"
        )

        # Each owner's category also lives in UserStockGroup, the source of truth.
        # Medicines and medical devices are `medical` whether or not they carry
        # a national code; the Brita filters, the fertiliser and the descaler
        # stay `other` (docs/plans/guided-stock-creation.md).
        Stock.objects.filter(pk__in=[stock.pk for stock in stocks.values()]).exclude(
            pk__in=[stocks[key].pk for key in ("brita", "orchid", "descaler")]
        ).update(category=Stock.Category.MEDICAL)

        for stock in stocks.values():
            if stock.group_id:
                set_user_stock_groups(stock.user, stock, [stock.group_id])
        # A product in two categories. Diabetes comes first in cibran's order,
        # so the single-category API keeps reporting it there.
        set_user_stock_groups(
            cibran,
            stocks["hidroferol"],
            [groups[("cibran", "Diabetes")].id, groups[("cibran", "Medicine cabinet")].id],
        )

        return stocks

    # ── Regulatory data ─────────────────────────────────────────────────────

    def _create_regulatory(self, stocks):
        """Link five stocks to real AEMPS data, without the network.

        Each recorded answer goes through the client's parser and
        `apply_presentation`, the path a live fetch takes, so `fetched_at` is
        set: there is a baseline and nothing stays pending.

        - Fast-acting insulin: active supply problem, official-name offer pending.
        - Hidroferol drops: two safety notices, typed national code.
        - Ibuprofen 600mg: ordinary marketed medicine, code from its NTIN.
        - Emadine eye drops: a bottle product, its period after opening
          confirmed (4 weeks, as its summary of product characteristics says).
        - Avancort nasal spray: a bottle product with no period after opening
          yet, so the container offer ("2 months once opened") is raised by the
          same path a real fetch takes.

        Every medicine also gets its recorded shelf-life section (6.3) where
        there is one, which is what raises that offer.

        The insulin and Hidroferol also get their recorded leaflets; the others
        have none, so theirs is fetched the first time they are refreshed.
        """
        for key in ("fast_insulin", "hidroferol", "ibuprofen", "emadine", "avancort"):
            code = stocks[key].national_code
            data = aemps.parse_recorded(code, _CIMA_FIXTURES)
            presentation = Presentation.objects.create(source=aemps.SOURCE, code=code)
            # No background leaflet fetch: the seed must never reach the agency.
            presentation = regulatory.apply_presentation(presentation.pk, data, enqueue_leaflet=False)
            if key in ("fast_insulin", "hidroferol"):
                medicine = presentation.medicine
                regulatory.apply_leaflet(medicine.pk, aemps.parse_recorded_leaflet(medicine.code, _CIMA_FIXTURES))
            # Background-style write: the seeded `updated_at` stays as created.
            Stock.objects.filter(pk=stocks[key].pk).update(presentation=presentation)
            # After the link, as a live fetch of the documents would land.
            medicine = presentation.medicine
            regulatory.apply_shelf_life(medicine.pk, aemps.parse_recorded_shelf_life(medicine.code, _CIMA_FIXTURES))

        # Exactly one pending offer, on a stock only `regulatory.spec` opens.
        Stock.objects.filter(pk=stocks["fast_insulin"].pk).update(name_offer_pending=True)

    # ── Routines ────────────────────────────────────────────────────────────

    def _create_routines(self, users, stocks):
        cibran, maria = users["cibran"], users["maria"]
        routines = {}

        # ── Cibran — Diabetes ───────────────────────────────────────────────

        # Take Vitamin D — overdue (history places last entry 35d ago,
        # interval 28d → 7d overdue).
        routines["take_vitamin_d"] = Routine.objects.create(
            user=cibran,
            name="Take Vitamin D",
            interval_hours=672,
            stock=stocks["hidroferol"],
            stock_usage=1,
        )

        # Change pump cannula — due today + blocked (cannulas qty=0). The
        # latest entry is placed 70h ago so due lands +2h from now: today's
        # date is >= due_date but `now < due` → is_due=True, is_overdue=False.
        routines["change_cannula"] = Routine.objects.create(
            user=cibran,
            name="Change pump cannula",
            interval_hours=72,
            stock=stocks["pump_cannulas"],
            stock_usage=1,
        )

        # Replace glucose sensor — upcoming.
        routines["replace_sensor"] = Routine.objects.create(
            user=cibran,
            name="Replace glucose sensor",
            interval_hours=360,
            stock=stocks["glucose_sensors"],
            stock_usage=1,
        )

        # ── Cibran — Medicine cabinet ───────────────────────────────────────

        # Take antihistamine — daily, due today. Latest entry placed at
        # interval-2h so due is in +2h.
        # Demo of the "urgent medication" combo: intensive reminders every
        # hour, ignoring quiet hours (so it would fire at 03:00 if overdue).
        routines["take_antihistamine"] = Routine.objects.create(
            user=cibran,
            name="Take antihistamine",
            interval_hours=24,
            stock=stocks["ebastine"],
            stock_usage=1,
            reminder_mode="intensive",
            reminder_interval_minutes=60,
            respect_quiet_hours=False,
        )

        # Eye drops — every 12 hours from the Emadine bottle: completing it
        # takes nothing off the stock and offers "How much is left?".
        routines["eye_drops"] = Routine.objects.create(
            user=cibran,
            name="Eye drops",
            interval_hours=12,
            stock=stocks["emadine"],
            stock_usage=1,
        )

        # ── Cibran — shared with maria ──────────────────────────────────────

        # Change Brita filter — due today, shared.
        routines["change_brita"] = Routine.objects.create(
            user=cibran,
            name="Change Brita filter",
            interval_hours=1008,  # 6 weeks
            stock=stocks["brita"],
            stock_usage=1,
        )
        routines["change_brita"].shared_with.add(maria)

        # Fertilize orchid — upcoming, shared.
        routines["fertilize_orchid"] = Routine.objects.create(
            user=cibran,
            name="Fertilize orchid",
            interval_hours=2160,  # 90 days ≈ 3 months
            stock=stocks["orchid"],
            stock_usage=1,
        )
        routines["fertilize_orchid"].shared_with.add(maria)

        # Water cactus — due today, no stock, shared.
        # Demo of the "non-urgent" combo: daily mode, no recurring reminders,
        # covered only by the morning heads-up.
        routines["water_cactus"] = Routine.objects.create(
            user=cibran,
            name="Water cactus",
            interval_hours=504,  # 3 weeks
            reminder_mode="daily",
        )
        routines["water_cactus"].shared_with.add(maria)

        # ── Cibran — aesthetic ──────────────────────────────────────────────

        # IPL hair removal — never-started (no entries → is_due() short-
        # circuits to True regardless of when the seed runs) and the fixture's
        # only phase-based schedule, which is how a real IPL course runs: six
        # sessions a fortnight apart, then maintenance every couple of months.
        #
        # `interval_phases[0].interval_hours` deliberately equals
        # `interval_hours`, so the routine behaves exactly as it did when it
        # was a fixed schedule. That matters: four specs
        # (`routine-completion`, `offline-sync`, `offline-mutations`,
        # `pendingbadge-mobile-visual`) mark this routine done and assert
        # where it lands. With one entry the walk picks phase 0, giving the
        # same +336h as before; the maintenance phase only comes into play
        # after six completions, which no spec reaches.
        routines["ipl"] = Routine.objects.create(
            user=cibran,
            name="IPL hair removal",
            interval_hours=336,
            interval_phases=[
                {"count": 6, "interval_hours": 336},
                {"interval_hours": 1344},
            ],
        )

        # ── Maria — shares with cibran ──────────────────────────────────────

        # Descale coffee machine — upcoming, shared with cibran (cibran sees
        # this routine as `shared-with-me`, the only such case in the seed).
        routines["descale_coffee"] = Routine.objects.create(
            user=maria,
            name="Descale coffee machine",
            interval_hours=1440,  # 60 days ≈ 2 months
            stock=stocks["descaler"],
            stock_usage=1,
        )
        routines["descale_coffee"].shared_with.add(cibran)

        # ── Maria — PRIVATE ─────────────────────────────────────────────────

        # Take birth control pill — daily, NOT shared. Cibran must never see
        # this routine in his queries (querysets filter by user|shared_with).
        routines["take_birth_control"] = Routine.objects.create(
            user=maria,
            name="Take birth control pill",
            interval_hours=24,
            stock=stocks["birth_control"],
            stock_usage=1,
        )

        return routines

    # ── History ─────────────────────────────────────────────────────────────

    def _create_history(self, users, routines, stocks):
        """Place RoutineEntry rows so `is_due / is_overdue` match the plan.

        Strategy: each schedule declares `(routine, completed_by, status,
        count)`. The most recent entry is placed `_latest_offset(interval,
        status)` ago; prior entries land at multiples of the interval before
        that anchor.
        """

        cibran, maria = users["cibran"], users["maria"]
        now = timezone.now()
        # Snapshots quote the expiry of the lot they came from, so this has to
        # match the anchor `_create_stocks` used.
        today = timezone.localdate()

        schedules = [
            (routines["take_vitamin_d"], cibran, "overdue", 6),
            (routines["change_cannula"], cibran, "due", 8),
            (routines["replace_sensor"], cibran, "upcoming", 2),
            (routines["take_antihistamine"], cibran, "due", 14),
            # One entry: enough to be upcoming without filling the history screenshot.
            (routines["eye_drops"], cibran, "upcoming", 1),
            (routines["change_brita"], cibran, "due", 2),
            (routines["fertilize_orchid"], cibran, "upcoming", 2),
            (routines["water_cactus"], cibran, "due", 1),
            (routines["descale_coffee"], maria, "upcoming", 1),
            # IPL has no entries (never-started).
            (routines["take_birth_control"], maria, "due", 14),
        ]

        # Routines whose entries should be tagged with a recurring note.
        # `Take antihistamine` carries "morning dose" every third entry —
        # enough density that `/history` always shows the note within the
        # default 15-day filter, and the inline-edit spec has a stable
        # target.
        notes_pattern = {
            routines["take_antihistamine"]: ("morning dose", 3),
        }

        # The consumptions' `consumed_lots` snapshots make the history show *which* lot each
        # completion took from — and, for a scanned pack, which physical box.
        # Three shapes coexist on purpose, because `HistoryEntryCard` renders
        # each differently and all three exist in real data:
        #
        #   1. lot number, no serial      → "EBA-1"        (anonymous count)
        #   2. lot number + serial        → "MET-A · A9F…" (identified box)
        #   3. no snapshot at all         → nothing        (routine with no stock)
        #
        # A fourth, legacy shape — a snapshot written before serials existed,
        # with **no `serial_number` key at all** — is seeded further down as a
        # direct consumption. The model documents that readers must treat a
        # missing key as "no serial", and only real data proves they do.
        eba_1_expiry = today + timedelta(days=220)
        lots_pattern = {
            routines["take_antihistamine"]: [_consumed("EBA-1", eba_1_expiry, 1)],
        }

        for routine, completed_by, status, count in schedules:
            latest = self._latest_offset(routine, status, now)
            note_text, note_every = notes_pattern.get(routine, ("", 1))
            consumed = lots_pattern.get(routine, [])
            for i in range(count):
                offset = latest + timedelta(hours=routine.interval_hours * i)
                timestamp = now - offset
                entry = RoutineEntry.objects.create(
                    routine=routine,
                    completed_by=completed_by,
                    created_at=timestamp,
                    client_created_at=timestamp,
                    notes=note_text if (note_text and i % note_every == 0) else "",
                )
                # What a log writes: the entry's use of its product is a
                # consumption — its lots, or 0 units for a dose from a bottle.
                bottle = routine.stock is not None and routine.stock.kind == Stock.Kind.CONTAINER
                if consumed or bottle:
                    StockConsumption.objects.create(
                        stock=routine.stock,
                        routine_entry=entry,
                        consumed_by=completed_by,
                        quantity=0 if bottle else sum(lot["quantity"] for lot in consumed),
                        consumed_lots=[] if bottle else consumed,
                        created_at=timestamp,
                        client_created_at=timestamp,
                    )

        # Direct StockConsumption rows surface a "consumption"-typed row in
        # `/history` and exercise the Stock filter on the History page.
        # - Pump cannulas: the consumption that drove the stock to qty=0.
        # - Hidroferol: a couple of standalone consumptions so the stock
        #   filter for `Hidroferol drops` has something to show.
        cannula_consumed_at = now - timedelta(days=1, hours=2)
        StockConsumption.objects.create(
            stock=stocks["pump_cannulas"],
            consumed_by=cibran,
            quantity=1,
            created_at=cannula_consumed_at,
            client_created_at=cannula_consumed_at,
        )
        for days_ago in (4, 9):
            consumed_at = now - timedelta(days=days_ago, hours=2)
            StockConsumption.objects.create(
                stock=stocks["hidroferol"],
                consumed_by=cibran,
                quantity=1,
                created_at=consumed_at,
                client_created_at=consumed_at,
            )

        # Metformin — the two history shapes that only serialised stock can
        # produce. Both consume a box that is NOT in `stocks` any more, which is
        # the normal end state: `delete_empty_lot` removes a lot once it hits
        # zero, and the snapshot is all that survives of it.
        #
        #   1. An identified box: renders as "MET-A · A9F3K2M0PP".
        #   2. A pre-serial snapshot with **no `serial_number` key at all**,
        #      exactly as rows written before T023 look. Readers must treat the
        #      missing key as "no serial" (see `Stock.consume_lots`), and this
        #      is the only fixture that proves they do.
        met_a_expiry_iso = (today + timedelta(days=300)).isoformat()
        serialised_consumed_at = now - timedelta(days=2, hours=5)
        StockConsumption.objects.create(
            stock=stocks["metformin"],
            consumed_by=cibran,
            quantity=1,
            consumed_lots=[_consumed("MET-A", today + timedelta(days=300), 1, "A9F3K2M0PP")],
            created_at=serialised_consumed_at,
            client_created_at=serialised_consumed_at,
        )
        legacy_consumed_at = now - timedelta(days=11, hours=3)
        StockConsumption.objects.create(
            stock=stocks["metformin"],
            consumed_by=cibran,
            quantity=2,
            consumed_lots=[{"lot_number": "MET-OLD", "expiry_date": met_a_expiry_iso, "quantity": 2}],
            created_at=legacy_consumed_at,
            client_created_at=legacy_consumed_at,
        )

        # Ibuprofen — 3 direct consumptions (no linked routine) so the demo
        # exercises the "estimated from past usage" branch added in T141:
        # 2 in the last 30 days + 1 in the prior 30 days satisfies trigger
        # B (`last_30d ≥ 1 AND prev_30d ≥ 1`), yielding daily ≈ 3/60 = 0.05.
        # The Ibuprofen card then shows `≈ Until <date>` with the lucide
        # `equal-approximately` glyph rendered by the frontend.
        for days_ago, hours_ago in ((5, 2), (18, 4), (40, 1)):
            consumed_at = now - timedelta(days=days_ago, hours=hours_ago)
            StockConsumption.objects.create(
                stock=stocks["ibuprofen"],
                consumed_by=cibran,
                quantity=1,
                created_at=consumed_at,
                client_created_at=consumed_at,
            )

    @staticmethod
    def _latest_offset(routine, status, now):
        """How long ago the most recent entry should land for a given status.

        - `overdue`: last entry placed past one full interval, comfortably
          beyond — 7 days past the cycle end so it reads as overdue regardless
          of seed-run time-of-day.
        - `due`: last entry placed so the next due time is in the future but
          still on today's local date in the routine owner's timezone.
          `is_due()` rounds to local date, so a naive "+2h from now" offset
          flakes when seed runs late in the local day and the +2h crosses
          midnight (next_due_at lands on tomorrow's date → is_due=False).
          Aim for now+2h, but cap the target so it never crosses midnight
          in the user's TZ — leaves a 10-min buffer before end of day.
        - `upcoming`: last entry placed at one third of the interval ago — a
          comfortable mid-cycle anchor that never reads as due.
        """
        interval_hours = routine.interval_hours
        if status == "overdue":
            return timedelta(hours=interval_hours + 24 * 7)
        if status == "due":
            user_tz = ZoneInfo(routine.user.timezone)
            now_local = now.astimezone(user_tz)
            end_of_today_local = now_local.replace(hour=23, minute=59, second=0, microsecond=0) - timedelta(minutes=10)
            target_next_due = min(now + timedelta(hours=2), end_of_today_local)
            # Guarantee the target is in the future so is_overdue=False holds.
            target_next_due = max(target_next_due, now + timedelta(minutes=1))
            # In the day's last minute, now+1min is already tomorrow and the
            # routine would read as upcoming. "Due today, not yet overdue"
            # can't hold there; overdue by a minute keeps it in Today, which
            # is what the specs that reseed per test rely on.
            if target_next_due.astimezone(user_tz).date() != now_local.date():
                target_next_due = now - timedelta(minutes=1)
            return timedelta(hours=interval_hours) - (target_next_due - now)
        if status == "upcoming":
            return timedelta(hours=interval_hours // 3)
        raise ValueError(f"unknown status: {status}")
