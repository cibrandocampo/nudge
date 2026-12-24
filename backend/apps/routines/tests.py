import datetime as dt
import importlib
import json
from datetime import date, timedelta
from decimal import Decimal
from math import floor
from pathlib import Path
from unittest.mock import patch
from zoneinfo import ZoneInfo

import requests
from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, connection, transaction
from django.db.migrations.executor import MigrationExecutor
from django.db.models import Prefetch
from django.test import TestCase, TransactionTestCase, override_settings
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.exceptions import NotFound
from rest_framework.test import APITestCase

from apps.notifications.models import NotificationState
from apps.regulatory.models import Medicine, Presentation

from .clients import openfoodfacts
from .exceptions import InsufficientStock, InvalidLotSelection, LotExpired, LotUnavailable
from .models import (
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
from .serializers import RoutineSerializer, StockLotSerializer, StockSerializer
from .views import StockConsumptionViewSet, StockViewSet

User = get_user_model()


# ── Helpers ──────────────────────────────────────────────────────────────────


def make_user(username="user1", password="pass", email=None):
    return User.objects.create_user(
        username=username,
        password=password,
        email=email or f"{username}@example.com",
    )


def make_stock(user, name="Filter"):
    """Create a Stock without any lots (quantity=0 by default)."""
    return Stock.objects.create(user=user, name=name)


def make_lot(stock, quantity=10, expiry_date=None, lot_number="", serial_number=""):
    """Create a StockLot for a given stock.

    A non-empty `serial_number` makes it a serialized pack: unique within the
    stock and never merged (see `StockLot`).
    """
    return StockLot.objects.create(
        stock=stock,
        quantity=quantity,
        expiry_date=expiry_date,
        lot_number=lot_number,
        serial_number=serial_number,
    )


def make_routine(user, name="Oil change", interval_hours=24, stock=None, is_active=True):
    return Routine.objects.create(
        user=user,
        name=name,
        interval_hours=interval_hours,
        stock=stock,
        is_active=is_active,
    )


def make_entry(routine, offset_hours=0, notes=""):
    """Create a RoutineEntry at now + offset_hours.

    Both `created_at` and `client_created_at` are anchored to the same
    relative offset — the entry pretends to have been performed AND
    received by the server `offset_hours` ago. This matches the post-T151
    invariant that `client_created_at` is never NULL and tracks the
    user's action time.
    """
    entry = RoutineEntry.objects.create(routine=routine, notes=notes)
    if offset_hours:
        target = timezone.now() + timedelta(hours=offset_hours)
        RoutineEntry.objects.filter(pk=entry.pk).update(
            created_at=target,
            client_created_at=target,
        )
        entry.refresh_from_db()
    return entry


def make_stock_group(user, name="Diabetes", display_order=0):
    return StockGroup.objects.create(user=user, name=name, display_order=display_order)


def give_entry_lots(entry, lots):
    """The consumption a routine log makes: the entry's lots, on its routine's stock."""
    return StockConsumption.objects.create(
        stock=entry.routine.stock,
        routine_entry=entry,
        consumed_by=entry.completed_by,
        quantity=sum(lot["quantity"] for lot in lots),
        consumed_lots=lots,
    )


def make_stock_consumption(stock, quantity=1, notes=""):
    return StockConsumption.objects.create(stock=stock, quantity=quantity, notes=notes)


# ── StockGroup model ────────────────────────────────────────────────────────


class StockGroupModelTest(TestCase):
    def setUp(self):
        self.user = make_user()

    def test_str(self):
        group = make_stock_group(self.user, name="Diabetes")
        self.assertEqual(str(group), "Diabetes")

    def test_ordering_by_display_order_then_name(self):
        make_stock_group(self.user, name="Zzz", display_order=0)
        make_stock_group(self.user, name="Aaa", display_order=1)
        make_stock_group(self.user, name="Mmm", display_order=0)
        names = list(StockGroup.objects.filter(user=self.user).values_list("name", flat=True))
        self.assertEqual(names, ["Mmm", "Zzz", "Aaa"])

    def test_unique_name_per_user(self):
        make_stock_group(self.user, name="Diabetes")
        from django.db import IntegrityError

        with self.assertRaises(IntegrityError):
            make_stock_group(self.user, name="Diabetes")

    def test_same_name_different_user(self):
        other = make_user(username="other")
        make_stock_group(self.user, name="Diabetes")
        group2 = make_stock_group(other, name="Diabetes")
        self.assertEqual(group2.name, "Diabetes")


# ── Stock model ──────────────────────────────────────────────────────────────


class StockModelTest(TestCase):
    def setUp(self):
        self.user = make_user()
        self.stock = make_stock(self.user)
        make_lot(self.stock, quantity=10)

    def test_str(self):
        self.assertEqual(str(self.stock), "Filter (10)")

    def test_pin_str_names_user_and_stock(self):
        pin = UserStockPin.objects.create(user=self.user, stock=self.stock)
        self.assertEqual(str(pin), f"{self.user} → Filter (10)")

    def test_default_quantity_no_lots(self):
        s = Stock.objects.create(user=self.user, name="No lots")
        self.assertEqual(s.quantity, 0)

    def test_quantity_sums_all_lots(self):
        s = make_stock(self.user, name="Multi")
        make_lot(s, quantity=5)
        make_lot(s, quantity=3)
        self.assertEqual(s.quantity, 8)

    def test_ordering_by_name(self):
        Stock.objects.create(user=self.user, name="Zzz")
        Stock.objects.create(user=self.user, name="Aaa")
        names = list(Stock.objects.filter(user=self.user).values_list("name", flat=True))
        self.assertEqual(names, sorted(names))


# ── StockLot model ───────────────────────────────────────────────────────────


class StockLotModelTest(TestCase):
    def setUp(self):
        self.user = make_user()
        self.stock = make_stock(self.user)

    def test_str(self):
        lot = make_lot(self.stock, quantity=5, lot_number="LOT-A")
        self.assertIn("Filter", str(lot))
        self.assertIn("LOT-A", str(lot))
        self.assertIn("5", str(lot))

    def test_str_without_lot_number(self):
        lot = make_lot(self.stock, quantity=5)
        self.assertIn("Filter", str(lot))
        self.assertIn("5", str(lot))

    def test_negative_quantity_raises(self):
        from django.core.exceptions import ValidationError

        lot = StockLot(stock=self.stock, quantity=-1)
        with self.assertRaises(ValidationError):
            lot.full_clean()

    def test_fefo_ordering_expiry_before_no_expiry(self):
        """Lots with expiry_date come before lots without."""
        no_expiry = make_lot(self.stock, quantity=3)
        with_expiry = make_lot(self.stock, quantity=5, expiry_date=date.today() + timedelta(days=60))
        lots = list(self.stock.lots.all())
        self.assertEqual(lots[0], with_expiry)
        self.assertEqual(lots[1], no_expiry)

    def test_fefo_ordering_sooner_expiry_first(self):
        """Earlier expiry comes first."""
        late_lot = make_lot(self.stock, quantity=2, expiry_date=date.today() + timedelta(days=200))
        early_lot = make_lot(self.stock, quantity=2, expiry_date=date.today() + timedelta(days=30))
        lots = list(self.stock.lots.all())
        self.assertEqual(lots[0], early_lot)
        self.assertEqual(lots[1], late_lot)

    def test_lot_auto_deleted_when_quantity_reaches_zero(self):
        """Saving a lot with quantity=0 triggers post_save and deletes it."""
        lot = make_lot(self.stock, quantity=3)
        lot_id = lot.pk
        lot.quantity = 0
        lot.save(update_fields=["quantity"])
        self.assertFalse(StockLot.objects.filter(pk=lot_id).exists())

    def test_lot_not_deleted_when_quantity_positive(self):
        """Saving a lot with quantity>0 does not delete it."""
        lot = make_lot(self.stock, quantity=3)
        lot.quantity = 2
        lot.save(update_fields=["quantity"])
        self.assertTrue(StockLot.objects.filter(pk=lot.pk).exists())


# ── Routine model ────────────────────────────────────────────────────────────


class RoutineModelTest(TestCase):
    def setUp(self):
        self.user = make_user()

    def test_str(self):
        r = make_routine(self.user, name="Daily check")
        self.assertEqual(str(r), "Daily check")

    def test_last_entry_none_when_no_entries(self):
        r = make_routine(self.user)
        self.assertIsNone(r.last_entry())

    def test_last_entry_returns_most_recent(self):
        r = make_routine(self.user)
        make_entry(r, offset_hours=-5)
        e2 = make_entry(r)
        self.assertEqual(r.last_entry(), e2)

    def test_next_due_at_none_when_never_logged(self):
        r = make_routine(self.user, interval_hours=24)
        self.assertIsNone(r.next_due_at())

    def test_next_due_at_calculated_from_last_entry(self):
        r = make_routine(self.user, interval_hours=24)
        entry = make_entry(r)
        expected = entry.created_at + timedelta(hours=24)
        self.assertAlmostEqual(
            r.next_due_at().timestamp(),
            expected.timestamp(),
            delta=1,
        )

    def test_is_due_true_when_never_logged(self):
        r = make_routine(self.user, interval_hours=24)
        self.assertTrue(r.is_due())

    def test_is_due_true_when_interval_elapsed(self):
        r = make_routine(self.user, interval_hours=1)
        make_entry(r, offset_hours=-2)  # entry 2 hours ago
        self.assertTrue(r.is_due())

    def test_is_due_false_when_interval_not_elapsed(self):
        r = make_routine(self.user, interval_hours=24)
        make_entry(r)  # entry just now
        self.assertFalse(r.is_due())

    def test_is_due_true_when_due_today_but_not_yet_overdue(self):
        """Routine due later today should appear as is_due=True."""
        # Pin to 10:00 UTC so entry at 05:00 → due at 13:00 (same day)
        fixed_now = dt.datetime(2026, 3, 4, 10, 0, tzinfo=dt.timezone.utc)
        with patch("django.utils.timezone.now", return_value=fixed_now):
            r = make_routine(self.user, interval_hours=8)
            make_entry(r, offset_hours=-5)
            self.assertTrue(r.is_due())
            self.assertFalse(r.is_overdue())

    def test_is_overdue_true_when_time_passed(self):
        r = make_routine(self.user, interval_hours=1)
        make_entry(r, offset_hours=-2)  # entry 2 hours ago → overdue 1 hour
        self.assertTrue(r.is_overdue())

    def test_is_overdue_false_when_time_not_passed(self):
        r = make_routine(self.user, interval_hours=8)
        make_entry(r, offset_hours=-5)  # due in 3 hours
        self.assertFalse(r.is_overdue())

    def test_is_overdue_true_when_never_logged(self):
        r = make_routine(self.user, interval_hours=24)
        self.assertTrue(r.is_overdue())

    def test_ordering_by_name(self):
        make_routine(self.user, name="Zzz")
        make_routine(self.user, name="Aaa")
        names = list(Routine.objects.filter(user=self.user).values_list("name", flat=True))
        self.assertEqual(names, sorted(names))


# ── Routine interval phases ──────────────────────────────────────────────────


class RoutineIntervalPhasesTest(TestCase):
    """Tests for next_due_at() and entry_count() with interval_phases."""

    TWO_PHASE = [
        {"count": 4, "interval_hours": 360},  # 15 days x 4
        {"interval_hours": 720},  # 30 days, indefinite
    ]

    def setUp(self):
        self.user = make_user()

    def _make_phased(self, phases=None):
        r = make_routine(self.user, interval_hours=24)
        r.interval_phases = phases if phases is not None else self.TWO_PHASE
        r.save()
        return r

    def _clear_cache(self, routine):
        for attr in ("_last_entry_cache", "_entry_count_cache"):
            if hasattr(routine, attr):
                delattr(routine, attr)

    def test_null_phases_uses_interval_hours(self):
        r = make_routine(self.user, interval_hours=48)
        self.assertIsNone(r.interval_phases)
        entry = make_entry(r, offset_hours=-10)
        expected = entry.effective_created_at + timedelta(hours=48)
        self.assertAlmostEqual(r.next_due_at().timestamp(), expected.timestamp(), delta=1)

    def test_never_logged_returns_none_with_phases(self):
        r = self._make_phased()
        self.assertIsNone(r.next_due_at())

    def test_phase_1_used_with_one_entry(self):
        r = self._make_phased()
        entry = make_entry(r, offset_hours=-5)
        expected = entry.effective_created_at + timedelta(hours=360)
        self.assertAlmostEqual(r.next_due_at().timestamp(), expected.timestamp(), delta=1)

    def test_phase_1_used_with_three_entries(self):
        # 3 entries: remaining=3 < count=4 → still phase 1
        r = self._make_phased()
        make_entry(r, offset_hours=-30)
        make_entry(r, offset_hours=-20)
        last = make_entry(r, offset_hours=-5)
        expected = last.effective_created_at + timedelta(hours=360)
        self.assertAlmostEqual(r.next_due_at().timestamp(), expected.timestamp(), delta=1)

    def test_phase_2_starts_at_entry_count_4(self):
        # 4 entries: 4-4=0 → phase 2
        r = self._make_phased()
        make_entry(r, offset_hours=-40)
        make_entry(r, offset_hours=-30)
        make_entry(r, offset_hours=-20)
        last = make_entry(r, offset_hours=-5)
        expected = last.effective_created_at + timedelta(hours=720)
        self.assertAlmostEqual(r.next_due_at().timestamp(), expected.timestamp(), delta=1)

    def test_phase_2_persists_beyond_count(self):
        # Last phase repeats indefinitely — 10 entries still use phase 2
        r = self._make_phased()
        for i in range(9):
            make_entry(r, offset_hours=-(50 - i * 4))
        last = make_entry(r, offset_hours=-2)
        expected = last.effective_created_at + timedelta(hours=720)
        self.assertAlmostEqual(r.next_due_at().timestamp(), expected.timestamp(), delta=1)

    def test_boundary_at_phase_transition(self):
        # 3 entries → phase 1 (360h); 4 entries → phase 2 (720h)
        r = self._make_phased()
        make_entry(r, offset_hours=-30)
        make_entry(r, offset_hours=-20)
        make_entry(r, offset_hours=-10)
        last3 = r.last_entry()
        self.assertAlmostEqual(
            r.next_due_at().timestamp(),
            (last3.effective_created_at + timedelta(hours=360)).timestamp(),
            delta=1,
        )
        last4 = make_entry(r, offset_hours=-1)
        self._clear_cache(r)
        self.assertAlmostEqual(
            r.next_due_at().timestamp(),
            (last4.effective_created_at + timedelta(hours=720)).timestamp(),
            delta=1,
        )

    def test_three_phase_routine(self):
        phases = [
            {"count": 2, "interval_hours": 100},
            {"count": 3, "interval_hours": 200},
            {"interval_hours": 300},
        ]
        r = self._make_phased(phases=phases)
        # 1 entry → phase 1 (100h)
        last = make_entry(r, offset_hours=-10)
        self.assertAlmostEqual(
            r.next_due_at().timestamp(),
            (last.effective_created_at + timedelta(hours=100)).timestamp(),
            delta=1,
        )
        # 2nd entry → phase 2 (200h) starts
        last = make_entry(r, offset_hours=-8)
        self._clear_cache(r)
        self.assertAlmostEqual(
            r.next_due_at().timestamp(),
            (last.effective_created_at + timedelta(hours=200)).timestamp(),
            delta=1,
        )
        # 4th entry → still phase 2 (count=3, so entries 2-4 are phase 2)
        make_entry(r, offset_hours=-6)
        last = make_entry(r, offset_hours=-4)
        self._clear_cache(r)
        self.assertAlmostEqual(
            r.next_due_at().timestamp(),
            (last.effective_created_at + timedelta(hours=200)).timestamp(),
            delta=1,
        )
        # 5th entry → phase 3 (300h)
        last = make_entry(r, offset_hours=-2)
        self._clear_cache(r)
        self.assertAlmostEqual(
            r.next_due_at().timestamp(),
            (last.effective_created_at + timedelta(hours=300)).timestamp(),
            delta=1,
        )

    def test_entry_count_cache_bypasses_db(self):
        r = self._make_phased()
        e1 = make_entry(r, offset_hours=-3)
        make_entry(r, offset_hours=-2)
        make_entry(r, offset_hours=-1)
        # Simulate a 1-entry prefetch on a routine that has 3 DB entries
        r._prefetched_entries = [e1]
        with self.assertNumQueries(0):
            count = r.entry_count()
        self.assertEqual(count, 1)
        # Second call uses the _entry_count_cache — still 0 DB queries
        with self.assertNumQueries(0):
            self.assertEqual(r.entry_count(), 1)

    def test_empty_interval_phases_falls_back_to_interval_hours(self):
        # [] is falsy — treated the same as None (fixed schedule)
        r = make_routine(self.user, interval_hours=24)
        r.interval_phases = []
        r.save()
        entry = make_entry(r, offset_hours=-5)
        expected = entry.effective_created_at + timedelta(hours=24)
        self.assertAlmostEqual(r.next_due_at().timestamp(), expected.timestamp(), delta=1)


# ── RoutineEntry model ───────────────────────────────────────────────────────


class RoutineEntryModelTest(TestCase):
    def setUp(self):
        self.user = make_user()
        self.routine = make_routine(self.user, name="Test routine")

    def test_str(self):
        entry = make_entry(self.routine)
        expected = f"Test routine — {entry.created_at:%Y-%m-%d %H:%M}"
        self.assertEqual(str(entry), expected)

    def test_ordering_by_created_at_desc(self):
        e1 = make_entry(self.routine, offset_hours=-2)
        e2 = make_entry(self.routine)
        qs = list(RoutineEntry.objects.filter(routine=self.routine))
        self.assertEqual(qs[0], e2)  # most recent first
        self.assertEqual(qs[1], e1)


class StockAdminTest(TestCase):
    def test_total_quantity_display_returns_stock_quantity(self):
        from django.contrib.admin.sites import AdminSite

        from .admin import StockAdmin

        user = make_user()
        stock = make_stock(user)
        make_lot(stock, quantity=3)
        make_lot(stock, quantity=4)
        admin_inst = StockAdmin(Stock, AdminSite())
        self.assertEqual(admin_inst.total_quantity(stock), 7)


class ClientTimestampValidatorTest(TestCase):
    def test_client_timestamp_none_passes_through(self):
        # `LogInputSerializer.validate_client_created_at` short-circuits to
        # None when the value is None.
        from .serializers import LogInputSerializer

        s = LogInputSerializer(data={"client_created_at": None})
        self.assertTrue(s.is_valid(), s.errors)
        self.assertIsNone(s.validated_data.get("client_created_at"))


class ConsumeInputSerializerTest(TestCase):
    """The input checks themselves, apart from the model's last-defense copies."""

    def test_duplicate_lot_id_is_rejected_before_the_model(self):
        from .serializers import ConsumeInputSerializer

        s = ConsumeInputSerializer(
            data={"quantity": 2, "lot_selections": [{"lot_id": 7, "quantity": 1}, {"lot_id": 7, "quantity": 1}]}
        )
        self.assertFalse(s.is_valid())
        self.assertEqual(s.errors, {"lot_selections": ["Duplicate lot_id in selection."]})

    def test_null_and_empty_lot_selections_mean_fefo(self):
        from .serializers import ConsumeInputSerializer

        for value in (None, []):
            with self.subTest(lot_selections=value):
                s = ConsumeInputSerializer(data={"quantity": 2, "lot_selections": value})
                self.assertTrue(s.is_valid(), s.errors)
                self.assertIsNone(s.validated_data["lot_selections"])

    def test_log_input_has_no_quantity(self):
        """`log` takes the quantity from `routine.stock_usage`, never from the body."""
        from .serializers import LogInputSerializer

        s = LogInputSerializer(data={"quantity": 99})
        self.assertTrue(s.is_valid(), s.errors)
        self.assertNotIn("quantity", s.validated_data)


# ── StockLotSerializer ───────────────────────────────────────────────────────


class StockLotSerializerTest(TestCase):
    def test_negative_quantity_invalid(self):
        # The model field's MinValueValidator(0) is what rejects it.
        s = StockLotSerializer(data={"quantity": -1, "lot_number": "X"})
        self.assertFalse(s.is_valid())
        self.assertEqual(s.errors, {"quantity": ["Ensure this value is greater than or equal to 0."]})

    def test_zero_quantity_valid(self):
        s = StockLotSerializer(data={"quantity": 0})
        self.assertTrue(s.is_valid())

    def test_positive_quantity_valid(self):
        s = StockLotSerializer(data={"quantity": 5, "expiry_date": "2027-01-01"})
        self.assertTrue(s.is_valid())

    def test_past_expiry_date_invalid(self):
        past = (date.today() - timedelta(days=1)).isoformat()
        s = StockLotSerializer(data={"quantity": 1, "expiry_date": past})
        self.assertFalse(s.is_valid())
        self.assertIn("expiry_date", s.errors)


# ── StockSerializer ──────────────────────────────────────────────────────────


class StockSerializerTest(TestCase):
    def setUp(self):
        self.user = make_user()

    def test_quantity_reflects_lots_sum(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=4)
        make_lot(stock, quantity=6)
        data = StockSerializer(stock).data
        self.assertEqual(data["quantity"], 10)

    def test_quantity_zero_with_no_lots(self):
        stock = make_stock(self.user)
        data = StockSerializer(stock).data
        self.assertEqual(data["quantity"], 0)

    def test_lots_included_in_response(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=5, lot_number="L1")
        data = StockSerializer(stock).data
        self.assertEqual(len(data["lots"]), 1)
        self.assertEqual(data["lots"][0]["lot_number"], "L1")

    # ── expiry_severity (T104) ─────────────────────────────────────────────

    def test_expiry_severity_ok_when_no_lots(self):
        stock = make_stock(self.user)
        data = StockSerializer(stock).data
        self.assertEqual(data["expiry_severity"], "ok")

    def test_expiry_severity_ok_when_lot_no_expiry(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=10)  # no expiry_date
        data = StockSerializer(stock).data
        self.assertEqual(data["expiry_severity"], "ok")

    def test_expiry_severity_ok_when_far_future(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=10, expiry_date=date.today() + timedelta(days=200))
        data = StockSerializer(stock).data
        self.assertEqual(data["expiry_severity"], "ok")

    def test_expiry_severity_soon_when_within_30_days(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=5, expiry_date=date.today() + timedelta(days=10))
        data = StockSerializer(stock).data
        self.assertEqual(data["expiry_severity"], "soon")

    def test_expiry_severity_ok_when_exactly_30_days(self):
        # Boundary: get_expiry_severity uses '< 30 days' (strict). Day 30
        # falls into 'ok' for that method. NB: _expiring_lots uses '<= 30'
        # (inclusive) — discrepancy is intentional; the array can include
        # a +30d lot that does not flip the severity flag.
        stock = make_stock(self.user)
        make_lot(stock, quantity=5, expiry_date=date.today() + timedelta(days=30))
        data = StockSerializer(stock).data
        self.assertEqual(data["expiry_severity"], "ok")

    def test_expiry_severity_reached_when_today(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=5, expiry_date=date.today())
        data = StockSerializer(stock).data
        self.assertEqual(data["expiry_severity"], "reached")

    def test_expiry_severity_reached_when_past(self):
        # StockLotSerializer.validate_expiry_date forbids creating a lot
        # with a past date. Create with a future date and back-date via
        # queryset.update() to bypass model-level validators.
        stock = make_stock(self.user)
        lot = make_lot(stock, quantity=5, expiry_date=date.today() + timedelta(days=10))
        StockLot.objects.filter(pk=lot.pk).update(expiry_date=date.today() - timedelta(days=5))
        data = StockSerializer(stock).data
        self.assertEqual(data["expiry_severity"], "reached")

    def test_expiry_severity_reached_takes_precedence_over_soon(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=5, expiry_date=date.today() + timedelta(days=10))
        past_lot = make_lot(stock, quantity=3, expiry_date=date.today() + timedelta(days=10))
        StockLot.objects.filter(pk=past_lot.pk).update(expiry_date=date.today() - timedelta(days=5))
        data = StockSerializer(stock).data
        self.assertEqual(data["expiry_severity"], "reached")

    def test_expiry_severity_ignores_zero_quantity_lots(self):
        # The post_save signal `delete_empty_lot` would normally remove a
        # qty=0 lot; bypass with queryset.update() to test the safeguard
        # in the serializer itself.
        stock = make_stock(self.user)
        lot = make_lot(stock, quantity=5, expiry_date=date.today() + timedelta(days=10))
        StockLot.objects.filter(pk=lot.pk).update(quantity=0, expiry_date=date.today() - timedelta(days=5))
        data = StockSerializer(stock).data
        self.assertEqual(data["expiry_severity"], "ok")


# ── StockSerializer — quantity partition fields (T163) ──────────────────────


class StockQuantityFieldsTest(TestCase):
    """5 quantity-related fields published by StockSerializer.

    Buckets per the revised plan:
        expired:  expiry_date <= today
        soon:     today < expiry_date < today + 30d
        healthy:  expiry_date IS NULL or expiry_date >= today + 30d

    Invariants (always):
        quantity           == quantity_soon + quantity_healthy + quantity_expired
        quantity_available == quantity_soon + quantity_healthy
        quantity_available == quantity - quantity_expired
    """

    def setUp(self):
        self.user = make_user()

    def _backdate(self, lot, days_in_past):
        """Bypass StockLotSerializer.validate_expiry_date to set a past date."""
        StockLot.objects.filter(pk=lot.pk).update(expiry_date=date.today() - timedelta(days=days_in_past))

    # ── Empty / single-bucket cases ──────────────────────────────────────────

    def test_no_lots_all_zero(self):
        stock = make_stock(self.user)
        data = StockSerializer(stock).data
        self.assertEqual(data["quantity"], 0)
        self.assertEqual(data["quantity_available"], 0)
        self.assertEqual(data["quantity_soon"], 0)
        self.assertEqual(data["quantity_healthy"], 0)
        self.assertEqual(data["quantity_expired"], 0)

    def test_single_lot_no_expiry_is_healthy(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=7)
        data = StockSerializer(stock).data
        self.assertEqual(data["quantity"], 7)
        self.assertEqual(data["quantity_available"], 7)
        self.assertEqual(data["quantity_healthy"], 7)
        self.assertEqual(data["quantity_soon"], 0)
        self.assertEqual(data["quantity_expired"], 0)

    def test_single_lot_far_future_is_healthy(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=4, expiry_date=date.today() + timedelta(days=365))
        data = StockSerializer(stock).data
        self.assertEqual(data["quantity_healthy"], 4)
        self.assertEqual(data["quantity_soon"], 0)
        self.assertEqual(data["quantity_expired"], 0)

    def test_single_lot_within_30_days_is_soon(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=5, expiry_date=date.today() + timedelta(days=15))
        data = StockSerializer(stock).data
        self.assertEqual(data["quantity_soon"], 5)
        self.assertEqual(data["quantity_healthy"], 0)
        self.assertEqual(data["quantity_expired"], 0)
        self.assertEqual(data["quantity_available"], 5)

    def test_single_expired_lot(self):
        stock = make_stock(self.user)
        lot = make_lot(stock, quantity=7, expiry_date=date.today() + timedelta(days=10))
        self._backdate(lot, days_in_past=1)
        data = StockSerializer(stock).data
        self.assertEqual(data["quantity_expired"], 7)
        self.assertEqual(data["quantity_available"], 0)
        self.assertEqual(data["quantity"], 7)

    # ── Boundaries ──────────────────────────────────────────────────────────

    def test_boundary_30_days_is_healthy(self):
        # `< cutoff` is strict, so day +30 lands in healthy.
        stock = make_stock(self.user)
        make_lot(stock, quantity=5, expiry_date=date.today() + timedelta(days=30))
        data = StockSerializer(stock).data
        self.assertEqual(data["quantity_healthy"], 5)
        self.assertEqual(data["quantity_soon"], 0)

    def test_boundary_29_days_is_soon(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=5, expiry_date=date.today() + timedelta(days=29))
        data = StockSerializer(stock).data
        self.assertEqual(data["quantity_soon"], 5)
        self.assertEqual(data["quantity_healthy"], 0)

    def test_boundary_today_is_expired(self):
        # `expiry_date <= today` is inclusive; a lot expiring today counts as expired.
        stock = make_stock(self.user)
        lot = make_lot(stock, quantity=5, expiry_date=date.today() + timedelta(days=10))
        StockLot.objects.filter(pk=lot.pk).update(expiry_date=date.today())
        data = StockSerializer(stock).data
        self.assertEqual(data["quantity_expired"], 5)
        self.assertEqual(data["quantity_available"], 0)

    # ── Mixed + invariants ───────────────────────────────────────────────────

    def test_mixed_partition(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=3, expiry_date=date.today() + timedelta(days=200))  # healthy
        make_lot(stock, quantity=5, expiry_date=date.today() + timedelta(days=10))  # soon
        expired = make_lot(stock, quantity=2, expiry_date=date.today() + timedelta(days=10))
        self._backdate(expired, days_in_past=2)
        data = StockSerializer(stock).data
        self.assertEqual(data["quantity_healthy"], 3)
        self.assertEqual(data["quantity_soon"], 5)
        self.assertEqual(data["quantity_expired"], 2)
        self.assertEqual(data["quantity_available"], 8)
        self.assertEqual(data["quantity"], 10)

    def test_invariants_on_mixed_partition(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=3, expiry_date=date.today() + timedelta(days=200))
        make_lot(stock, quantity=5, expiry_date=date.today() + timedelta(days=10))
        expired = make_lot(stock, quantity=2, expiry_date=date.today() + timedelta(days=10))
        self._backdate(expired, days_in_past=2)
        data = StockSerializer(stock).data
        self.assertEqual(data["quantity"], data["quantity_soon"] + data["quantity_healthy"] + data["quantity_expired"])
        self.assertEqual(data["quantity_available"], data["quantity_soon"] + data["quantity_healthy"])
        self.assertEqual(data["quantity_available"], data["quantity"] - data["quantity_expired"])

    def test_mixed_with_no_expiry_lot_counts_as_healthy(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=4)  # no expiry_date → healthy
        make_lot(stock, quantity=2, expiry_date=date.today() + timedelta(days=10))  # soon
        data = StockSerializer(stock).data
        self.assertEqual(data["quantity_healthy"], 4)
        self.assertEqual(data["quantity_soon"], 2)
        self.assertEqual(data["quantity_expired"], 0)
        self.assertEqual(data["quantity_available"], 6)

    # ── Stock model @property (independent of serializer) ───────────────────

    def test_model_quantity_available_property_excludes_expired(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=4, expiry_date=date.today() + timedelta(days=200))
        expired = make_lot(stock, quantity=3, expiry_date=date.today() + timedelta(days=10))
        self._backdate(expired, days_in_past=5)
        # Refresh from DB to make sure the @property reads the persisted state
        # (the queryset.update() above doesn't update the in-memory instance).
        stock.refresh_from_db()
        self.assertEqual(stock.quantity, 7)
        self.assertEqual(stock.quantity_available, 4)

    def test_model_quantity_available_property_with_no_expiry(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=10)  # no expiry
        self.assertEqual(stock.quantity_available, 10)

    def test_model_quantity_available_property_no_lots(self):
        stock = make_stock(self.user)
        self.assertEqual(stock.quantity_available, 0)


# ── RoutineSerializer ────────────────────────────────────────────────────────


class RoutineSerializerTest(TestCase):
    def setUp(self):
        self.user = make_user()

    def test_computed_fields_never_logged(self):
        r = make_routine(self.user, interval_hours=24)
        data = RoutineSerializer(r).data
        self.assertIsNone(data["last_entry_at"])
        self.assertIsNone(data["next_due_at"])
        self.assertTrue(data["is_due"])
        self.assertIsNone(data["hours_until_due"])

    def test_computed_fields_with_recent_entry(self):
        r = make_routine(self.user, interval_hours=48)
        make_entry(r)
        data = RoutineSerializer(r).data
        self.assertIsNotNone(data["last_entry_at"])
        self.assertIsNotNone(data["next_due_at"])
        self.assertFalse(data["is_due"])
        self.assertIsNotNone(data["hours_until_due"])
        self.assertGreater(data["hours_until_due"], 0)

    def test_stock_name_and_quantity(self):
        stock = make_stock(self.user, name="Filters")
        make_lot(stock, quantity=5)
        r = make_routine(self.user, stock=stock)
        data = RoutineSerializer(r).data
        self.assertEqual(data["stock_name"], "Filters")
        self.assertEqual(data["stock_quantity"], 5)

    def test_stock_quantity_available_excludes_expired(self):
        """stock_quantity stays the total; stock_quantity_available drops expired."""
        stock = make_stock(self.user, name="Mixed")
        make_lot(stock, quantity=4, expiry_date=date.today() + timedelta(days=200))
        expired = make_lot(stock, quantity=3, expiry_date=date.today() + timedelta(days=10))
        StockLot.objects.filter(pk=expired.pk).update(expiry_date=date.today() - timedelta(days=2))
        r = make_routine(self.user, stock=stock)
        data = RoutineSerializer(r).data
        self.assertEqual(data["stock_quantity"], 7)
        self.assertEqual(data["stock_quantity_available"], 4)

    def test_stock_quantity_available_null_when_no_linked_stock(self):
        # `allow_null=True` on the new field surfaces `None` instead of
        # being omitted (the inconsistent legacy behaviour of the
        # `stock_quantity` field, kept for backwards compat). Frontend
        # consumers can rely on the key being present.
        r = make_routine(self.user, stock=None)
        data = RoutineSerializer(r).data
        self.assertNotIn("stock_quantity", data)  # legacy: omitted
        self.assertIn("stock_quantity_available", data)
        self.assertIsNone(data["stock_quantity_available"])

    def test_backdated_first_entry_at_creates_backdated_entry(self):
        """When backdated_first_entry_at is provided, a RoutineEntry is created with that timestamp."""
        backdated = timezone.now() - timedelta(hours=48)
        s = RoutineSerializer(
            data={
                "name": "Water cactus",
                "interval_hours": 336,
                "is_active": True,
                "backdated_first_entry_at": backdated.isoformat(),
            }
        )
        self.assertTrue(s.is_valid(), s.errors)
        routine = s.save(user=self.user)
        self.assertEqual(routine.entries.count(), 1)
        entry = routine.entries.first()
        self.assertAlmostEqual(entry.created_at.timestamp(), backdated.timestamp(), delta=1)

    def test_backdated_first_entry_at_omitted_creates_no_entry(self):
        """Without backdated_first_entry_at, no RoutineEntry is created on routine creation."""
        s = RoutineSerializer(data={"name": "Oil change", "interval_hours": 24, "is_active": True})
        self.assertTrue(s.is_valid(), s.errors)
        routine = s.save(user=self.user)
        self.assertEqual(routine.entries.count(), 0)

    def test_backdated_first_entry_at_null_creates_no_entry(self):
        """Explicit null backdated_first_entry_at also creates no entry."""
        s = RoutineSerializer(
            data={"name": "Oil change", "interval_hours": 24, "is_active": True, "backdated_first_entry_at": None}
        )
        self.assertTrue(s.is_valid(), s.errors)
        routine = s.save(user=self.user)
        self.assertEqual(routine.entries.count(), 0)

    def test_backdated_first_entry_at_future_is_invalid(self):
        """A future backdated_first_entry_at is rejected with a validation error."""
        future = timezone.now() + timedelta(hours=1)
        s = RoutineSerializer(
            data={
                "name": "Test",
                "interval_hours": 24,
                "is_active": True,
                "backdated_first_entry_at": future.isoformat(),
            }
        )
        self.assertFalse(s.is_valid())
        self.assertIn("backdated_first_entry_at", s.errors)

    def test_backdated_first_entry_at_not_in_read_response(self):
        """backdated_first_entry_at is write-only and does not appear in serialized output."""
        r = make_routine(self.user)
        data = RoutineSerializer(r).data
        self.assertNotIn("backdated_first_entry_at", data)
        # The legacy name is also absent — confirms the hard cutover (T177).
        self.assertNotIn("last_done_at", data)

    def test_stock_validation_rejects_other_users_stock(self):
        other_user = make_user(username="other")
        other_stock = make_stock(other_user)

        # FlexFieldsModelSerializer reads `.query_params` from the request
        # in __init__. Django's RequestFactory and DRF's APIRequestFactory
        # both return WSGIRequest objects — only DRF's `Request` wrapper
        # exposes `.query_params`. Build the wrapped request explicitly so
        # the serializer constructor can introspect query params (none here).
        from rest_framework.request import Request
        from rest_framework.test import APIRequestFactory

        factory = APIRequestFactory()
        request = Request(factory.post("/"))
        request.user = self.user

        s = RoutineSerializer(
            data={
                "name": "Test",
                "interval_hours": 24,
                "stock": other_stock.id,
                "stock_usage": 1,
                "is_active": True,
            },
            context={"request": request},
        )
        self.assertFalse(s.is_valid())
        self.assertIn("stock", s.errors)


# ── Interval phases serializer validation ────────────────────────────────────


class IntervalPhasesSerializerTest(TestCase):
    """Validates RoutineSerializer.validate_interval_phases()."""

    VALID_2_PHASE = [
        {"count": 4, "interval_hours": 360},
        {"interval_hours": 720},
    ]

    def setUp(self):
        self.user = make_user()

    def _base_data(self, phases):
        return {"name": "Test routine", "interval_hours": 24, "is_active": True, "interval_phases": phases}

    def _assert_valid(self, phases):
        s = RoutineSerializer(data=self._base_data(phases))
        self.assertTrue(s.is_valid(), s.errors)

    def _assert_invalid(self, phases, error_substring=None):
        s = RoutineSerializer(data=self._base_data(phases))
        self.assertFalse(s.is_valid())
        self.assertIn("interval_phases", s.errors)
        if error_substring:
            self.assertIn(error_substring, str(s.errors["interval_phases"]))

    def test_null_is_valid(self):
        self._assert_valid(None)

    def test_two_valid_phases_accepted(self):
        self._assert_valid(self.VALID_2_PHASE)

    def test_empty_list_is_invalid(self):
        self._assert_invalid([], "at least 2")

    def test_single_phase_is_invalid(self):
        self._assert_invalid([{"interval_hours": 360}], "at least 2")

    def test_last_phase_with_count_is_invalid(self):
        self._assert_invalid(
            [{"count": 3, "interval_hours": 360}, {"count": 2, "interval_hours": 720}],
            "last phase must not have",
        )

    def test_non_last_phase_missing_count_is_invalid(self):
        self._assert_invalid(
            [{"interval_hours": 360}, {"interval_hours": 720}],
            "must have a 'count'",
        )

    def test_interval_hours_zero_is_invalid(self):
        self._assert_invalid(
            [{"count": 4, "interval_hours": 0}, {"interval_hours": 720}],
            "interval_hours",
        )

    def test_interval_hours_negative_is_invalid(self):
        self._assert_invalid(
            [{"count": 4, "interval_hours": -10}, {"interval_hours": 720}],
            "interval_hours",
        )

    def test_count_zero_is_invalid(self):
        self._assert_invalid(
            [{"count": 0, "interval_hours": 360}, {"interval_hours": 720}],
            "count",
        )

    def test_phase_missing_interval_hours_is_invalid(self):
        self._assert_invalid(
            [{"count": 4}, {"interval_hours": 720}],
            "interval_hours",
        )

    def test_null_phases_creates_routine(self):
        s = RoutineSerializer(data=self._base_data(None))
        self.assertTrue(s.is_valid(), s.errors)
        r = s.save(user=self.user)
        self.assertIsNone(r.interval_phases)

    def test_valid_phases_creates_routine(self):
        s = RoutineSerializer(data=self._base_data(self.VALID_2_PHASE))
        self.assertTrue(s.is_valid(), s.errors)
        r = s.save(user=self.user)
        self.assertEqual(len(r.interval_phases), 2)
        self.assertEqual(r.interval_phases[0]["count"], 4)
        self.assertEqual(r.interval_phases[0]["interval_hours"], 360)
        self.assertEqual(r.interval_phases[1]["interval_hours"], 720)
        self.assertNotIn("count", r.interval_phases[1])


class ReminderCadenceFieldTest(APITestCase):
    """Routine.reminder_mode / reminder_interval_minutes / respect_quiet_hours
    field-level behavior: defaults, choices enforcement, API round-trip."""

    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(user=self.user)

    def test_defaults(self):
        r = make_routine(self.user)
        self.assertEqual(r.reminder_mode, "intensive")
        self.assertEqual(r.reminder_interval_minutes, 120)
        self.assertTrue(r.respect_quiet_hours)

    def test_invalid_mode_fails_full_clean(self):
        r = make_routine(self.user)
        r.reminder_mode = "weekly"
        with self.assertRaises(DjangoValidationError):
            r.full_clean()

    def test_invalid_interval_fails_full_clean(self):
        r = make_routine(self.user)
        r.reminder_interval_minutes = 45
        with self.assertRaises(DjangoValidationError):
            r.full_clean()

    def test_post_api_persists_three_fields(self):
        response = self.client.post(
            "/api/routines/",
            {
                "name": "Critical med",
                "interval_hours": 8,
                "reminder_mode": "intensive",
                "reminder_interval_minutes": 60,
                "respect_quiet_hours": False,
            },
        )
        self.assertEqual(response.status_code, 201, response.json())
        body = response.json()
        self.assertEqual(body["reminder_mode"], "intensive")
        self.assertEqual(body["reminder_interval_minutes"], 60)
        self.assertFalse(body["respect_quiet_hours"])
        r = Routine.objects.get(pk=body["id"])
        self.assertEqual(r.reminder_mode, "intensive")
        self.assertEqual(r.reminder_interval_minutes, 60)
        self.assertFalse(r.respect_quiet_hours)

    def test_patch_api_updates_three_fields(self):
        r = make_routine(self.user, name="Tweak me")
        response = self.client.patch(
            f"/api/routines/{r.id}/",
            {
                "reminder_mode": "daily",
                "reminder_interval_minutes": 480,
                "respect_quiet_hours": False,
            },
        )
        self.assertEqual(response.status_code, 200, response.json())
        body = response.json()
        self.assertEqual(body["reminder_mode"], "daily")
        self.assertEqual(body["reminder_interval_minutes"], 480)
        self.assertFalse(body["respect_quiet_hours"])

    def test_get_api_exposes_three_fields(self):
        r = make_routine(self.user)
        response = self.client.get(f"/api/routines/{r.id}/")
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertIn("reminder_mode", body)
        self.assertIn("reminder_interval_minutes", body)
        self.assertIn("respect_quiet_hours", body)

    def test_post_api_rejects_invalid_mode(self):
        response = self.client.post(
            "/api/routines/",
            {
                "name": "Bad mode",
                "interval_hours": 24,
                "reminder_mode": "weekly",
            },
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("reminder_mode", response.json())

    def test_post_api_rejects_invalid_interval(self):
        response = self.client.post(
            "/api/routines/",
            {
                "name": "Bad interval",
                "interval_hours": 24,
                "reminder_interval_minutes": 45,
            },
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("reminder_interval_minutes", response.json())


class SharedWithValidationTest(TestCase):
    """Covers the no-request bail-out branch of `validate_shared_with`
    in both StockSerializer and RoutineSerializer (inherited from
    SharedWithMixin). The non-owner enforcement lives at the viewset
    layer (manual 403 today, `IsOwner` permission post-T128) and is
    covered end-to-end by SharedRoutineTest / SharedStockTest.
    """

    def setUp(self):
        self.owner = make_user()
        self.other = make_user(username="other")

    def test_stock_shared_with_no_request_returns_value(self):
        s = StockSerializer()
        # Directly invoke the validator — without a request in context
        # the method must pass the value through unchanged.
        self.assertEqual(s.validate_shared_with([]), [])

    def test_routine_shared_with_no_request_returns_value(self):
        s = RoutineSerializer()
        self.assertEqual(s.validate_shared_with([]), [])


# ── Stock ViewSet ─────────────────────────────────────────────────────────────


class StockViewSetTest(APITestCase):
    def setUp(self):
        self.user = make_user()
        self.other = make_user(username="other")
        self.client.force_authenticate(user=self.user)

    def test_list_only_own_stocks(self):
        make_stock(self.user, name="Mine")
        make_stock(self.other, name="Theirs")
        response = self.client.get("/api/stock/")
        self.assertEqual(response.status_code, 200)
        names = [s["name"] for s in response.json()["results"]]
        self.assertIn("Mine", names)
        self.assertNotIn("Theirs", names)

    def test_create_stock(self):
        response = self.client.post("/api/stock/", {"name": "New item"})
        self.assertEqual(response.status_code, 201)
        self.assertTrue(Stock.objects.filter(name="New item", user=self.user).exists())

    def test_response_includes_lots_and_expiry_fields(self):
        response = self.client.post("/api/stock/", {"name": "Gadget"})
        self.assertEqual(response.status_code, 201)
        data = response.json()
        self.assertIn("lots", data)
        self.assertIn("stock_severity", data)
        self.assertIn("expiry_severity", data)

    def test_retrieve_own_stock(self):
        stock = make_stock(self.user)
        response = self.client.get(f"/api/stock/{stock.id}/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["name"], "Filter")

    def test_retrieve_other_users_stock_returns_404(self):
        stock = make_stock(self.other)
        response = self.client.get(f"/api/stock/{stock.id}/")
        self.assertEqual(response.status_code, 404)

    def test_update_stock_name(self):
        stock = make_stock(self.user)
        response = self.client.patch(f"/api/stock/{stock.id}/", {"name": "Renamed"})
        self.assertEqual(response.status_code, 200)
        stock.refresh_from_db()
        self.assertEqual(stock.name, "Renamed")

    def test_delete_stock(self):
        stock = make_stock(self.user)
        response = self.client.delete(f"/api/stock/{stock.id}/")
        self.assertEqual(response.status_code, 204)
        self.assertFalse(Stock.objects.filter(pk=stock.id).exists())

    def test_patch_other_users_stock_returns_404(self):
        stock = make_stock(self.other)
        response = self.client.patch(f"/api/stock/{stock.id}/", {"name": "Hacked"})
        self.assertEqual(response.status_code, 404)
        stock.refresh_from_db()
        self.assertNotEqual(stock.name, "Hacked")

    def test_delete_other_users_stock_returns_404(self):
        stock = make_stock(self.other)
        response = self.client.delete(f"/api/stock/{stock.id}/")
        self.assertEqual(response.status_code, 404)
        self.assertTrue(Stock.objects.filter(pk=stock.id).exists())

    def test_unauthenticated_returns_401(self):
        self.client.force_authenticate(user=None)
        response = self.client.get("/api/stock/")
        self.assertEqual(response.status_code, 401)


# ── StockLot ViewSet ──────────────────────────────────────────────────────────


class StockLotViewSetTest(APITestCase):
    def setUp(self):
        self.user = make_user()
        self.other = make_user(username="other")
        self.client.force_authenticate(user=self.user)
        self.stock = make_stock(self.user)

    def test_create_lot(self):
        response = self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 5, "lot_number": "LOT-1"},
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(self.stock.lots.count(), 1)
        self.assertEqual(self.stock.lots.first().quantity, 5)

    def test_create_lot_with_expiry(self):
        response = self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 3, "expiry_date": "2027-06-01"},
        )
        self.assertEqual(response.status_code, 201)
        lot = self.stock.lots.first()
        self.assertEqual(str(lot.expiry_date), "2027-06-01")

    def test_create_lot_negative_quantity_returns_400(self):
        response = self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": -1},
        )
        self.assertEqual(response.status_code, 400)

    def test_create_lot_other_users_stock_returns_404(self):
        """404, not 403: a stock nobody shared with you may as well not exist.

        This asserted 403 while creation demanded ownership. The rule is
        visibility now (see `SharedStockLotManagementTest`), and a stranger
        fails the same filter a missing row would — which is also the answer
        that does not confirm the row is there.
        """
        other_stock = make_stock(self.other, name="OtherStock")
        response = self.client.post(
            f"/api/stock/{other_stock.id}/lots/",
            {"quantity": 5},
        )
        self.assertEqual(response.status_code, 404)

    def test_delete_lot(self):
        lot = make_lot(self.stock, quantity=5)
        response = self.client.delete(f"/api/stock/{self.stock.id}/lots/{lot.id}/")
        self.assertEqual(response.status_code, 204)
        self.assertFalse(StockLot.objects.filter(pk=lot.id).exists())

    def test_unauthenticated_returns_401(self):
        self.client.force_authenticate(user=None)
        response = self.client.post(f"/api/stock/{self.stock.id}/lots/", {"quantity": 1})
        self.assertEqual(response.status_code, 401)

    # ── Lot dedup (T012) ────────────────────────────────────────────────────

    def test_create_lot_merges_same_lot_number_and_expiry(self):
        self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 5, "lot_number": "LOT-A", "expiry_date": "2027-06-01"},
        )
        self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 3, "lot_number": "LOT-A", "expiry_date": "2027-06-01"},
        )
        self.assertEqual(self.stock.lots.count(), 1)
        self.assertEqual(self.stock.lots.first().quantity, 8)

    def test_create_lot_different_expiry_creates_new(self):
        self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 5, "lot_number": "LOT-A", "expiry_date": "2027-06-01"},
        )
        self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 3, "lot_number": "LOT-A", "expiry_date": "2027-12-01"},
        )
        self.assertEqual(self.stock.lots.count(), 2)

    def test_create_lot_empty_lot_number_same_expiry_merges(self):
        self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 5, "expiry_date": "2027-06-01"},
        )
        self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 3, "expiry_date": "2027-06-01"},
        )
        self.assertEqual(self.stock.lots.count(), 1)
        self.assertEqual(self.stock.lots.first().quantity, 8)

    def test_create_lot_empty_lot_number_different_expiry_creates_new(self):
        self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 5, "expiry_date": "2027-06-01"},
        )
        self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 3, "expiry_date": "2027-12-01"},
        )
        self.assertEqual(self.stock.lots.count(), 2)

    def test_create_lot_empty_lot_number_null_expiry_merges(self):
        self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 5},
        )
        self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 3},
        )
        self.assertEqual(self.stock.lots.count(), 1)
        self.assertEqual(self.stock.lots.first().quantity, 8)

    def test_create_lot_same_lot_number_no_expiry_merges(self):
        self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 5, "lot_number": "LOT-A"},
        )
        self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 3, "lot_number": "LOT-A"},
        )
        self.assertEqual(self.stock.lots.count(), 1)
        self.assertEqual(self.stock.lots.first().quantity, 8)

    def test_create_lot_merge_returns_updated_data(self):
        res1 = self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 5, "lot_number": "LOT-A", "expiry_date": "2027-06-01"},
        )
        original_id = res1.data["id"]
        res2 = self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 3, "lot_number": "LOT-A", "expiry_date": "2027-06-01"},
        )
        self.assertEqual(res2.status_code, 201)
        self.assertEqual(res2.data["id"], original_id)
        self.assertEqual(res2.data["quantity"], 8)


# ── Serialized lots (T022) ───────────────────────────────────────────────────


class StockLotSerialTest(APITestCase):
    """A lot carrying a GS1 serial identifies one physical pack.

    It is unique within its stock and is never merged into — nor used as the
    merge target of — another lot.
    """

    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(user=self.user)
        self.stock = make_stock(self.user)
        self.other_stock = make_stock(self.user, name="Other")

    def test_create_lot_stores_serial_and_raw_scan(self):
        response = self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {
                "quantity": 1,
                "lot_number": "2G3F41A",
                "expiry_date": "2028-04-30",
                "serial_number": "987654321098",
                "raw_scan": "010950600013437617280430102G3F41A",
            },
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["serial_number"], "987654321098")
        lot = self.stock.lots.get()
        self.assertEqual(lot.serial_number, "987654321098")
        self.assertEqual(lot.raw_scan, "010950600013437617280430102G3F41A")

    def test_duplicate_serial_in_same_stock_returns_400(self):
        payload = {"quantity": 1, "serial_number": "SN-DUP"}
        first = self.client.post(f"/api/stock/{self.stock.id}/lots/", payload)
        self.assertEqual(first.status_code, 201)

        second = self.client.post(f"/api/stock/{self.stock.id}/lots/", payload)
        self.assertEqual(second.status_code, 400)
        self.assertIn("serial_number", second.data)
        self.assertEqual(self.stock.lots.count(), 1)

    def test_same_serial_in_different_stock_is_allowed(self):
        payload = {"quantity": 1, "serial_number": "SN-1"}
        self.client.post(f"/api/stock/{self.stock.id}/lots/", payload)
        response = self.client.post(f"/api/stock/{self.other_stock.id}/lots/", payload)
        self.assertEqual(response.status_code, 201)
        self.assertEqual(self.other_stock.lots.count(), 1)

    def test_two_serials_same_lot_and_expiry_create_two_rows(self):
        """The regression: scanning the second box of a lot must not merge."""
        base = {"quantity": 1, "lot_number": "LOT-A", "expiry_date": "2028-06-01"}
        self.client.post(f"/api/stock/{self.stock.id}/lots/", {**base, "serial_number": "SN-1"})
        self.client.post(f"/api/stock/{self.stock.id}/lots/", {**base, "serial_number": "SN-2"})

        self.assertEqual(self.stock.lots.count(), 2)
        self.assertEqual(
            sorted(self.stock.lots.values_list("serial_number", flat=True)),
            ["SN-1", "SN-2"],
        )
        for lot in self.stock.lots.all():
            self.assertEqual(lot.quantity, 1)

    def test_serialized_lot_is_never_a_merge_target(self):
        """An unserialized POST must not be absorbed by an existing pack."""
        base = {"quantity": 1, "lot_number": "LOT-A", "expiry_date": "2028-06-01"}
        self.client.post(f"/api/stock/{self.stock.id}/lots/", {**base, "serial_number": "SN-1"})
        self.client.post(f"/api/stock/{self.stock.id}/lots/", {**base, "quantity": 4})

        self.assertEqual(self.stock.lots.count(), 2)
        pack = self.stock.lots.get(serial_number="SN-1")
        self.assertEqual(pack.quantity, 1)
        bulk = self.stock.lots.get(serial_number="")
        self.assertEqual(bulk.quantity, 4)

    def test_unserialized_lots_still_merge(self):
        """The pre-existing dedup for hand-typed lots must not regress."""
        base = {"lot_number": "LOT-B", "expiry_date": "2028-06-01"}
        self.client.post(f"/api/stock/{self.stock.id}/lots/", {**base, "quantity": 5})
        self.client.post(f"/api/stock/{self.stock.id}/lots/", {**base, "quantity": 3})

        self.assertEqual(self.stock.lots.count(), 1)
        self.assertEqual(self.stock.lots.get().quantity, 8)

    def test_stock_payload_carries_serial_but_not_raw_scan(self):
        """Clients need the serial to group packs; the raw payload is forensic."""
        StockLot.objects.create(
            stock=self.stock,
            quantity=1,
            serial_number="SN-P",
            raw_scan="010950600013437617280430",
        )
        response = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertEqual(response.status_code, 200)
        lot = response.data["lots"][0]
        self.assertEqual(lot["serial_number"], "SN-P")
        self.assertNotIn("raw_scan", lot)

    def test_db_constraint_rejects_duplicate_serial(self):
        StockLot.objects.create(stock=self.stock, quantity=1, serial_number="SN-X")
        with self.assertRaises(IntegrityError), transaction.atomic():
            StockLot.objects.create(stock=self.stock, quantity=1, serial_number="SN-X")

    def test_db_constraint_allows_many_empty_serials(self):
        make_lot(self.stock, quantity=1)
        make_lot(self.stock, quantity=2)
        self.assertEqual(self.stock.lots.filter(serial_number="").count(), 2)

    def test_a_lot_may_be_posted_with_an_empty_serial(self):
        """The duplicate check must not fire on "no serial at all".

        Empty is the normal state for a hand-typed lot, and the DB constraint
        deliberately allows any number of them, so the serializer has to skip
        the lookup rather than treat "" as a value that can collide.
        """
        response = self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 3, "lot_number": "LOT-E", "serial_number": ""},
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(self.stock.lots.get(lot_number="LOT-E").serial_number, "")

    def test_serializer_used_without_the_nested_route_skips_the_lookup(self):
        """The stock is only knowable from the URL.

        `StockLotSerializer` reads `stock_pk` off the view kwargs because the
        viewset injects the stock on `save()`, not at validation time. Used
        standalone there is no stock to scope the query to, so checking
        uniqueness would mean scanning every stock in the database — a wrong
        answer, not a stricter one.
        """
        StockLot.objects.create(stock=self.stock, quantity=1, serial_number="SN-ELSEWHERE")
        serializer = StockLotSerializer(data={"quantity": 1, "serial_number": "SN-ELSEWHERE"})
        self.assertTrue(serializer.is_valid(), serializer.errors)


# ── Stock product identity (GTIN + default lot quantity) ─────────────────────


class StockProductIdentityTest(APITestCase):
    """`Stock.gtin` and `Stock.default_lot_quantity` (T029).

    A GS1 DataMatrix does not carry how many units a box holds, so the app
    learns it from the user and stores it on the product. Both fields are
    optional, writable, and validated.
    """

    # Real GTIN-14 from a scanned pack. The leading zero is the point: it is
    # significant, so the value must survive as a string end to end.
    VALID_GTIN = "05705244020856"

    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(user=self.user)

    def test_defaults_are_empty_when_not_provided(self):
        response = self.client.post("/api/stock/", {"name": "Plain item"})
        self.assertEqual(response.status_code, 201)
        stock = Stock.objects.get(name="Plain item")
        self.assertEqual(stock.gtin, "")
        self.assertIsNone(stock.default_lot_quantity)

    def test_serializes_both_fields_for_an_untouched_stock(self):
        stock = make_stock(self.user, name="Untouched")
        response = self.client.get(f"/api/stock/{stock.id}/")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["gtin"], "")
        self.assertIsNone(data["default_lot_quantity"])

    def test_patch_persists_gtin_with_its_leading_zero(self):
        stock = make_stock(self.user, name="Scanned item")
        response = self.client.patch(
            f"/api/stock/{stock.id}/",
            {"gtin": self.VALID_GTIN},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        stock.refresh_from_db()
        self.assertEqual(stock.gtin, self.VALID_GTIN)

        # Round-trip through the API: still a string, zero intact, never a number.
        read_back = self.client.get(f"/api/stock/{stock.id}/").json()["gtin"]
        self.assertIsInstance(read_back, str)
        self.assertEqual(read_back, self.VALID_GTIN)
        self.assertTrue(read_back.startswith("0"))

    def test_patch_rejects_a_bad_check_digit(self):
        stock = make_stock(self.user, name="Item")
        # Last digit altered, so the mod-10 check fails.
        response = self.client.patch(
            f"/api/stock/{stock.id}/",
            {"gtin": "05705244020857"},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("gtin", response.json())
        stock.refresh_from_db()
        self.assertEqual(stock.gtin, "")

    def test_patch_rejects_a_gtin_that_is_not_14_digits(self):
        stock = make_stock(self.user, name="Item")
        for bad in ("123", "0570524402085X"):
            with self.subTest(gtin=bad):
                response = self.client.patch(
                    f"/api/stock/{stock.id}/",
                    {"gtin": bad},
                    format="json",
                )
                self.assertEqual(response.status_code, 400)

    def test_patch_accepts_clearing_the_gtin(self):
        stock = make_stock(self.user, name="Item")
        stock.gtin = self.VALID_GTIN
        stock.save(update_fields=["gtin"])
        response = self.client.patch(f"/api/stock/{stock.id}/", {"gtin": ""}, format="json")
        self.assertEqual(response.status_code, 200)
        stock.refresh_from_db()
        self.assertEqual(stock.gtin, "")

    def test_patch_persists_default_lot_quantity(self):
        stock = make_stock(self.user, name="Item")
        response = self.client.patch(
            f"/api/stock/{stock.id}/",
            {"default_lot_quantity": 5},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        stock.refresh_from_db()
        self.assertEqual(stock.default_lot_quantity, 5)

    def test_patch_rejects_a_zero_default_lot_quantity(self):
        stock = make_stock(self.user, name="Item")
        response = self.client.patch(
            f"/api/stock/{stock.id}/",
            {"default_lot_quantity": 0},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("default_lot_quantity", response.json())
        stock.refresh_from_db()
        self.assertIsNone(stock.default_lot_quantity)

    def test_patch_can_clear_the_default_lot_quantity(self):
        stock = make_stock(self.user, name="Item")
        stock.default_lot_quantity = 5
        stock.save(update_fields=["default_lot_quantity"])
        response = self.client.patch(
            f"/api/stock/{stock.id}/",
            {"default_lot_quantity": None},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        stock.refresh_from_db()
        self.assertIsNone(stock.default_lot_quantity)

    def test_create_accepts_both_fields(self):
        response = self.client.post(
            "/api/stock/",
            {"name": "Known item", "gtin": self.VALID_GTIN, "default_lot_quantity": 10},
            format="json",
        )
        self.assertEqual(response.status_code, 201)
        stock = Stock.objects.get(name="Known item")
        self.assertEqual(stock.gtin, self.VALID_GTIN)
        self.assertEqual(stock.default_lot_quantity, 10)

    def test_two_stocks_may_share_a_gtin(self):
        """No uniqueness: this is user data, not a product catalogue."""
        for name in ("First", "Second"):
            response = self.client.post(
                "/api/stock/",
                {"name": name, "gtin": self.VALID_GTIN},
                format="json",
            )
            self.assertEqual(response.status_code, 201)
        self.assertEqual(Stock.objects.filter(gtin=self.VALID_GTIN).count(), 2)


class SharedStockProductIdentityTest(APITestCase):
    """Only the owner writes the product values.

    `StockViewSet.get_permissions` restricts every write on a stock to its
    owner (`IsOwner`): the product's own fields — its name, group, GTIN and
    default lot quantity — are the owner's to set. These two are no exception,
    so the learning flow is offered to the owner only, and clients gate on the
    `is_owner` field the serializer already exposes.

    That boundary is about the *product*, not its contents: a shared user
    manages lots freely — see `SharedStockLotManagementTest`.
    """

    def setUp(self):
        self.alice = make_user(username="alice")
        self.bob = make_user(username="bob")
        self.stock = make_stock(self.alice, name="Shared item")
        self.stock.shared_with.add(self.bob)

    def test_shared_non_owner_cannot_write_the_product_values(self):
        self.client.force_authenticate(user=self.bob)
        response = self.client.patch(
            f"/api/stock/{self.stock.id}/",
            {"gtin": "08470007285144", "default_lot_quantity": 5},
            format="json",
        )
        self.assertEqual(response.status_code, 403)
        self.stock.refresh_from_db()
        self.assertEqual(self.stock.gtin, "")
        self.assertIsNone(self.stock.default_lot_quantity)

    def test_shared_non_owner_still_reads_them(self):
        """Reading is what makes the quantity prefill work for guests."""
        self.stock.gtin = "08470007285144"
        self.stock.default_lot_quantity = 5
        self.stock.save(update_fields=["gtin", "default_lot_quantity"])
        self.client.force_authenticate(user=self.bob)
        response = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["gtin"], "08470007285144")
        self.assertEqual(data["default_lot_quantity"], 5)
        self.assertFalse(data["is_owner"])

    def test_owner_can_write_them(self):
        self.client.force_authenticate(user=self.alice)
        response = self.client.patch(
            f"/api/stock/{self.stock.id}/",
            {"gtin": "08470007285144", "default_lot_quantity": 5},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.stock.refresh_from_db()
        self.assertEqual(self.stock.default_lot_quantity, 5)


# ── Stock consume ────────────────────────────────────────────────────────────


class StockConsumeTest(APITestCase):
    def setUp(self):
        self.user = make_user()
        self.other = make_user(username="other")
        self.client.force_authenticate(user=self.user)
        self.stock = make_stock(self.user)

    # ── consume endpoint ──────────────────────────────────────────────────────

    def test_consume_fefo_single_lot(self):
        make_lot(self.stock, quantity=5)
        response = self.client.post(f"/api/stock/{self.stock.id}/consume/", {"quantity": 1})
        self.assertEqual(response.status_code, 200)
        self.stock.refresh_from_db()
        self.assertEqual(self.stock.quantity, 4)

    def test_consume_fefo_respects_expiry_order(self):
        soon = date.today() + timedelta(days=10)
        later = date.today() + timedelta(days=100)
        make_lot(self.stock, quantity=3, expiry_date=later)
        make_lot(self.stock, quantity=3, expiry_date=soon)
        self.client.post(f"/api/stock/{self.stock.id}/consume/", {"quantity": 1})
        lots = list(self.stock.lots.order_by("expiry_date"))
        # The lot expiring sooner should have been decremented
        self.assertEqual(lots[0].quantity, 2)
        self.assertEqual(lots[1].quantity, 3)

    def test_consume_fefo_nulls_last(self):
        make_lot(self.stock, quantity=3, expiry_date=None)
        make_lot(self.stock, quantity=3, expiry_date=date.today() + timedelta(days=30))
        self.client.post(f"/api/stock/{self.stock.id}/consume/", {"quantity": 1})
        no_expiry = self.stock.lots.get(expiry_date__isnull=True)
        with_expiry = self.stock.lots.get(expiry_date__isnull=False)
        # Lot with expiry should be consumed first (nulls last)
        self.assertEqual(with_expiry.quantity, 2)
        self.assertEqual(no_expiry.quantity, 3)

    def test_consume_fefo_spans_multiple_lots(self):
        make_lot(self.stock, quantity=1, expiry_date=date.today() + timedelta(days=5))
        make_lot(self.stock, quantity=5, expiry_date=date.today() + timedelta(days=50))
        response = self.client.post(f"/api/stock/{self.stock.id}/consume/", {"quantity": 3})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.stock.quantity, 3)

    def test_consume_with_lot_selections(self):
        lot = make_lot(self.stock, quantity=5, lot_number="LOT-A")
        response = self.client.post(
            f"/api/stock/{self.stock.id}/consume/",
            {"quantity": 1, "lot_selections": [{"lot_id": lot.id, "quantity": 1}]},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 4)

    def test_consume_lot_selections_wrong_total_returns_400(self):
        lot = make_lot(self.stock, quantity=5, lot_number="LOT-A")
        response = self.client.post(
            f"/api/stock/{self.stock.id}/consume/",
            {"quantity": 2, "lot_selections": [{"lot_id": lot.id, "quantity": 1}]},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), {"lot_selections": ["Total quantity must equal quantity."]})
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 5)

    def test_consume_lot_selections_invalid_lot_returns_400(self):
        other_stock = make_stock(self.other)
        other_lot = make_lot(other_stock, quantity=5)
        response = self.client.post(
            f"/api/stock/{self.stock.id}/consume/",
            {"quantity": 1, "lot_selections": [{"lot_id": other_lot.id, "quantity": 1}]},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), {"lot_selections": ["One or more lot_ids are invalid."]})

    def test_consume_zero_quantity_returns_400(self):
        lot = make_lot(self.stock, quantity=5)
        response = self.client.post(f"/api/stock/{self.stock.id}/consume/", {"quantity": 0}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), {"quantity": ["Ensure this value is greater than or equal to 1."]})
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 5)
        self.assertFalse(StockConsumption.objects.exists())

    def test_consume_negative_quantity_returns_400(self):
        lot = make_lot(self.stock, quantity=5)
        response = self.client.post(f"/api/stock/{self.stock.id}/consume/", {"quantity": -1}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), {"quantity": ["Ensure this value is greater than or equal to 1."]})
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 5)

    def test_consume_non_integer_quantity_returns_400(self):
        response = self.client.post(f"/api/stock/{self.stock.id}/consume/", {"quantity": "two"}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), {"quantity": ["A valid integer is required."]})

    def test_consume_without_quantity_defaults_to_one(self):
        lot = make_lot(self.stock, quantity=5)
        response = self.client.post(f"/api/stock/{self.stock.id}/consume/", {}, format="json")
        self.assertEqual(response.status_code, 200)
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 4)

    # ── consumed == requested invariant (T057) ────────────────────────────────

    def test_consume_fefo_insufficient_stock_returns_422_and_rolls_back(self):
        """FEFO asking for more than every lot holds: 422, and no lot is touched.

        Before T057 FEFO drained both lots, returned 200 and wrote a
        StockConsumption claiming 10 units out of the 5 that existed.
        """
        soon = make_lot(self.stock, quantity=2, expiry_date=date.today() + timedelta(days=10))
        later = make_lot(self.stock, quantity=3, expiry_date=date.today() + timedelta(days=100))
        response = self.client.post(f"/api/stock/{self.stock.id}/consume/", {"quantity": 10}, format="json")
        self.assertEqual(response.status_code, 422)
        self.assertEqual(
            response.json(),
            {"detail": "Insufficient stock.", "code": "insufficient_stock", "required": 10, "available": 5},
        )
        # Both lots keep their quantity: the partial FEFO decrements (which
        # would have emptied, and so deleted, them) are rolled back.
        soon.refresh_from_db()
        later.refresh_from_db()
        self.assertEqual(soon.quantity, 2)
        self.assertEqual(later.quantity, 3)
        self.assertFalse(StockConsumption.objects.exists())

    def test_consume_explicit_selection_insufficient_lot_returns_422_and_rolls_back(self):
        """A selection asking a lot for more than it holds: 422, nothing consumed.

        Before T057 `min()` clipped the selection to the lot's 1 unit in
        silence, and the audit row still said 3.
        """
        first = make_lot(self.stock, quantity=5, lot_number="FIRST")
        short = make_lot(self.stock, quantity=1, lot_number="SHORT")
        response = self.client.post(
            f"/api/stock/{self.stock.id}/consume/",
            {
                "quantity": 5,
                "lot_selections": [{"lot_id": first.id, "quantity": 2}, {"lot_id": short.id, "quantity": 3}],
            },
            format="json",
        )
        self.assertEqual(response.status_code, 422)
        self.assertEqual(
            response.json(),
            {"detail": "Insufficient stock.", "code": "insufficient_stock", "required": 3, "available": 1},
        )
        # FIRST was decremented before SHORT failed; the rollback undoes it.
        first.refresh_from_db()
        short.refresh_from_db()
        self.assertEqual(first.quantity, 5)
        self.assertEqual(short.quantity, 1)
        self.assertFalse(StockConsumption.objects.exists())

    def test_consume_duplicate_lot_id_returns_400(self):
        lot = make_lot(self.stock, quantity=1)
        response = self.client.post(
            f"/api/stock/{self.stock.id}/consume/",
            {"quantity": 2, "lot_selections": [{"lot_id": lot.id, "quantity": 1}, {"lot_id": lot.id, "quantity": 1}]},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), {"lot_selections": ["Duplicate lot_id in selection."]})
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 1)
        self.assertFalse(StockConsumption.objects.exists())

    def test_consume_a_lot_emptied_meanwhile_returns_422_lot_unavailable(self):
        """The picker offered a lot that someone else emptied (and so deleted) before Confirm."""
        kept = make_lot(self.stock, quantity=3, lot_number="KEPT")
        gone = make_lot(self.stock, quantity=1, lot_number="GONE")
        gone_id = gone.id
        gone.delete()
        response = self.client.post(
            f"/api/stock/{self.stock.id}/consume/",
            {"quantity": 1, "lot_selections": [{"lot_id": gone_id, "quantity": 1}]},
            format="json",
        )
        self.assertEqual(response.status_code, 422)
        self.assertEqual(
            response.json(),
            {"detail": "Lot no longer available.", "code": "lot_unavailable", "lot_ids": [gone_id]},
        )
        kept.refresh_from_db()
        self.assertEqual(kept.quantity, 3)
        self.assertFalse(StockConsumption.objects.exists())

    def test_consume_selection_with_zero_quantity_returns_400(self):
        lot = make_lot(self.stock, quantity=5)
        response = self.client.post(
            f"/api/stock/{self.stock.id}/consume/",
            {"quantity": 1, "lot_selections": [{"lot_id": lot.id, "quantity": 0}]},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.json(),
            # DRF keys a nested list's errors by item index.
            {"lot_selections": {"0": {"quantity": ["Ensure this value is greater than or equal to 1."]}}},
        )

    def test_consume_empty_lot_selections_falls_back_to_fefo(self):
        soon = make_lot(self.stock, quantity=3, expiry_date=date.today() + timedelta(days=10))
        response = self.client.post(
            f"/api/stock/{self.stock.id}/consume/", {"quantity": 2, "lot_selections": []}, format="json"
        )
        self.assertEqual(response.status_code, 200)
        soon.refresh_from_db()
        self.assertEqual(soon.quantity, 1)

    def test_consume_fefo_audit_records_exactly_requested_not_insufficient(self):
        """Happy FEFO path: the audit row's consumed lots add up to the request."""
        make_lot(self.stock, quantity=2, expiry_date=date.today() + timedelta(days=10))
        make_lot(self.stock, quantity=4, expiry_date=date.today() + timedelta(days=100))
        response = self.client.post(f"/api/stock/{self.stock.id}/consume/", {"quantity": 3}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["quantity"], 3)
        consumption = StockConsumption.objects.get()
        self.assertEqual(consumption.quantity, 3)
        self.assertEqual(sum(c["quantity"] for c in consumption.consumed_lots), 3)

    def test_consume_explicit_audit_records_exactly_requested_not_insufficient(self):
        """Happy explicit path: the audit row's consumed lots add up to the request."""
        a = make_lot(self.stock, quantity=2, lot_number="A")
        b = make_lot(self.stock, quantity=4, lot_number="B")
        response = self.client.post(
            f"/api/stock/{self.stock.id}/consume/",
            {"quantity": 5, "lot_selections": [{"lot_id": a.id, "quantity": 2}, {"lot_id": b.id, "quantity": 3}]},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["quantity"], 1)
        consumption = StockConsumption.objects.get()
        self.assertEqual(consumption.quantity, 5)
        self.assertEqual(sum(c["quantity"] for c in consumption.consumed_lots), 5)
        self.assertEqual([c["lot_number"] for c in consumption.consumed_lots], ["A", "B"])

    def test_consume_returns_updated_stock_data(self):
        make_lot(self.stock, quantity=10)
        response = self.client.post(f"/api/stock/{self.stock.id}/consume/", {"quantity": 3})
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["quantity"], 7)
        self.assertIn("lots", data)
        self.assertIn("requires_lot_selection", data)

    def test_consume_other_users_stock_returns_404(self):
        stock = make_stock(self.other)
        make_lot(stock, quantity=5)
        response = self.client.post(f"/api/stock/{stock.id}/consume/", {"quantity": 1})
        self.assertEqual(response.status_code, 404)

    def test_consume_unauthenticated_returns_401(self):
        self.client.force_authenticate(user=None)
        response = self.client.post(f"/api/stock/{self.stock.id}/consume/", {"quantity": 1})
        self.assertEqual(response.status_code, 401)

    # ── requires_lot_selection field ─────────────────────────────────────────

    def test_requires_lot_selection_false_with_no_lots(self):
        response = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertFalse(response.json()["requires_lot_selection"])

    def test_requires_lot_selection_false_with_blank_lot_numbers(self):
        make_lot(self.stock, quantity=5, lot_number="")
        response = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertFalse(response.json()["requires_lot_selection"])

    def test_requires_lot_selection_true_with_two_named_lots(self):
        # One lot is no choice (T124); two are.
        make_lot(self.stock, quantity=5, lot_number="LOT-1")
        make_lot(self.stock, quantity=5, lot_number="LOT-2")
        response = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertTrue(response.json()["requires_lot_selection"])

    def test_requires_lot_selection_false_when_named_lot_has_zero_quantity(self):
        make_lot(self.stock, quantity=0, lot_number="LOT-1")
        response = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertFalse(response.json()["requires_lot_selection"])


# ── Routine ViewSet ───────────────────────────────────────────────────────────


class RoutineViewSetTest(APITestCase):
    def setUp(self):
        self.user = make_user()
        self.other = make_user(username="other")
        self.client.force_authenticate(user=self.user)

    def test_list_only_own_routines(self):
        make_routine(self.user, name="Mine")
        make_routine(self.other, name="Theirs")
        response = self.client.get("/api/routines/")
        names = [r["name"] for r in response.json()["results"]]
        self.assertIn("Mine", names)
        self.assertNotIn("Theirs", names)

    def test_create_routine(self):
        response = self.client.post(
            "/api/routines/",
            {
                "name": "Morning run",
                "interval_hours": 24,
                "is_active": True,
            },
        )
        self.assertEqual(response.status_code, 201)
        self.assertTrue(Routine.objects.filter(name="Morning run", user=self.user).exists())

    def test_retrieve_own_routine(self):
        r = make_routine(self.user, name="My routine")
        response = self.client.get(f"/api/routines/{r.id}/")
        self.assertEqual(response.status_code, 200)

    def test_retrieve_other_users_routine_returns_404(self):
        r = make_routine(self.other)
        response = self.client.get(f"/api/routines/{r.id}/")
        self.assertEqual(response.status_code, 404)

    def test_update_routine(self):
        r = make_routine(self.user)
        response = self.client.patch(f"/api/routines/{r.id}/", {"interval_hours": 48})
        self.assertEqual(response.status_code, 200)
        r.refresh_from_db()
        self.assertEqual(r.interval_hours, 48)

    def test_delete_routine(self):
        r = make_routine(self.user)
        response = self.client.delete(f"/api/routines/{r.id}/")
        self.assertEqual(response.status_code, 204)

    def test_unauthenticated_returns_401(self):
        self.client.force_authenticate(user=None)
        response = self.client.get("/api/routines/")
        self.assertEqual(response.status_code, 401)

    def test_patch_other_users_routine_returns_404(self):
        r = make_routine(self.other)
        response = self.client.patch(f"/api/routines/{r.id}/", {"name": "Hacked"})
        self.assertEqual(response.status_code, 404)
        r.refresh_from_db()
        self.assertNotEqual(r.name, "Hacked")

    def test_delete_other_users_routine_returns_404(self):
        r = make_routine(self.other)
        response = self.client.delete(f"/api/routines/{r.id}/")
        self.assertEqual(response.status_code, 404)
        self.assertTrue(Routine.objects.filter(pk=r.id).exists())

    def test_create_with_backdated_first_entry_at_creates_backdated_entry(self):
        """POST /routines/ with backdated_first_entry_at creates a RoutineEntry with that timestamp."""
        backdated = timezone.now() - timedelta(hours=48)
        response = self.client.post(
            "/api/routines/",
            {
                "name": "Water cactus",
                "interval_hours": 336,
                "is_active": True,
                "backdated_first_entry_at": backdated.isoformat(),
            },
        )
        self.assertEqual(response.status_code, 201)
        routine = Routine.objects.get(pk=response.json()["id"])
        self.assertEqual(routine.entries.count(), 1)
        self.assertAlmostEqual(
            routine.entries.first().created_at.timestamp(),
            backdated.timestamp(),
            delta=1,
        )

    def test_create_with_recent_backdated_first_entry_at_not_due(self):
        """A new routine with a recent backdated_first_entry_at should not be immediately due."""
        recent = timezone.now() - timedelta(hours=2)
        response = self.client.post(
            "/api/routines/",
            {
                "name": "Water cactus",
                "interval_hours": 336,
                "is_active": True,
                "backdated_first_entry_at": recent.isoformat(),
            },
        )
        self.assertEqual(response.status_code, 201)
        self.assertFalse(response.json()["is_due"])

    def test_create_without_backdated_first_entry_at_is_due_immediately(self):
        """A new routine without backdated_first_entry_at is due immediately."""
        response = self.client.post(
            "/api/routines/",
            {"name": "Water cactus", "interval_hours": 336, "is_active": True},
        )
        self.assertEqual(response.status_code, 201)
        self.assertTrue(response.json()["is_due"])

    def test_create_with_future_backdated_first_entry_at_returns_400(self):
        """A future backdated_first_entry_at is rejected."""
        future = timezone.now() + timedelta(hours=1)
        response = self.client.post(
            "/api/routines/",
            {
                "name": "Water cactus",
                "interval_hours": 336,
                "is_active": True,
                "backdated_first_entry_at": future.isoformat(),
            },
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("backdated_first_entry_at", response.json())

    def test_create_with_old_field_name_last_done_at_is_silently_ignored(self):
        """Hard cutover (T177): the legacy field name is now an unknown key.

        DRF discards unknown keys silently rather than 400-ing, so the routine
        is still created successfully — but no backdated entry is materialised.
        Pinned here so a future re-introduction of `last_done_at` (e.g. an
        accidental backwards-compat alias) would fail this assertion.
        """
        backdated = timezone.now() - timedelta(hours=48)
        response = self.client.post(
            "/api/routines/",
            {
                "name": "Legacy payload",
                "interval_hours": 24,
                "is_active": True,
                "last_done_at": backdated.isoformat(),
            },
        )
        self.assertEqual(response.status_code, 201)
        routine = Routine.objects.get(pk=response.json()["id"])
        self.assertEqual(routine.entries.count(), 0)

    def test_log_other_users_routine_returns_404(self):
        r = make_routine(self.other)
        response = self.client.post(f"/api/routines/{r.id}/log/", {})
        self.assertEqual(response.status_code, 404)

    # ── log action ────────────────────────────────────────────────────────────

    def test_log_creates_entry(self):
        r = make_routine(self.user)
        response = self.client.post(f"/api/routines/{r.id}/log/", {"notes": "Done"})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(r.entries.count(), 1)
        self.assertEqual(r.entries.first().notes, "Done")

    def test_log_returns_entry_data(self):
        r = make_routine(self.user)
        response = self.client.post(f"/api/routines/{r.id}/log/", {})
        data = response.json()
        self.assertIn("id", data)
        self.assertIn("created_at", data)

    def test_log_decrements_stock_fefo(self):
        """FEFO: the lot with sooner expiry is consumed first."""
        stock = make_stock(self.user)
        early = make_lot(stock, quantity=5, expiry_date=date.today() + timedelta(days=30))
        late = make_lot(stock, quantity=10, expiry_date=date.today() + timedelta(days=120))
        r = make_routine(self.user, stock=stock)
        r.stock_usage = 3
        r.save()
        self.client.post(f"/api/routines/{r.id}/log/", {})
        early.refresh_from_db()
        late.refresh_from_db()
        self.assertEqual(early.quantity, 2)  # 5 - 3
        self.assertEqual(late.quantity, 10)  # untouched

    def test_log_fefo_spans_multiple_lots(self):
        """FEFO: continues into next lot when first is exhausted."""
        stock = make_stock(self.user)
        early = make_lot(stock, quantity=2, expiry_date=date.today() + timedelta(days=30))
        early_id = early.pk
        late = make_lot(stock, quantity=10, expiry_date=date.today() + timedelta(days=120))
        r = make_routine(self.user, stock=stock)
        r.stock_usage = 5
        r.save()
        self.client.post(f"/api/routines/{r.id}/log/", {})
        # early lot was fully consumed → auto-deleted
        self.assertFalse(StockLot.objects.filter(pk=early_id).exists())
        late.refresh_from_db()
        self.assertEqual(late.quantity, 7)  # 10 - 3 (remaining after early)

    def test_log_fefo_no_expiry_lots_consumed_last(self):
        """Lots without expiry are consumed only after lots with expiry."""
        stock = make_stock(self.user)
        no_expiry = make_lot(stock, quantity=10)
        with_expiry = make_lot(stock, quantity=3, expiry_date=date.today() + timedelta(days=60))
        with_expiry_id = with_expiry.pk
        r = make_routine(self.user, stock=stock)
        r.stock_usage = 3
        r.save()
        self.client.post(f"/api/routines/{r.id}/log/", {})
        # with_expiry lot was fully consumed → auto-deleted
        self.assertFalse(StockLot.objects.filter(pk=with_expiry_id).exists())
        no_expiry.refresh_from_db()
        self.assertEqual(no_expiry.quantity, 10)  # untouched

    def test_log_refuses_when_stock_insufficient(self):
        """T036: logging is refused when stock_usage exceeds available quantity.

        Previously the backend would silently cap consumption at the available
        amount, logging an entry while leaving the stock empty. That produced
        misleading history (the entry claims a consumption that didn't fully
        happen) and hid inventory problems from the user. The log action now
        returns 422 and leaves both the entries and the stock untouched.
        """
        stock = make_stock(self.user)
        lot = make_lot(stock, quantity=2)
        r = make_routine(self.user, stock=stock)
        r.stock_usage = 10
        r.save()
        response = self.client.post(f"/api/routines/{r.id}/log/", {})
        self.assertEqual(response.status_code, 422)
        body = response.json()
        self.assertEqual(body["code"], "insufficient_stock")
        self.assertEqual(body["required"], 10)
        self.assertEqual(body["available"], 2)
        # No entry created; lot untouched.
        self.assertEqual(r.entries.count(), 0)
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 2)

    def test_log_precheck_refuses_insufficient_when_stock_is_zero(self):
        """Pain-relief-like scenario: stock exists but every lot is 0.

        The view's pre-check answers before `consume_lots` runs (T057 kept it).
        """
        stock = make_stock(self.user)
        # A lot explicitly at 0 — normally wiped by `delete_empty_lot`, but
        # we bypass that via bulk_create to emulate the T073 seed state.
        StockLot.objects.bulk_create([StockLot(stock=stock, quantity=0, lot_number="IBU-1")])
        r = make_routine(self.user, stock=stock)
        response = self.client.post(f"/api/routines/{r.id}/log/", {})
        self.assertEqual(response.status_code, 422)
        # The pre-check's own body (its `detail` differs from the handler's).
        self.assertEqual(
            response.json(),
            {
                "detail": "Insufficient stock to log this routine.",
                "code": "insufficient_stock",
                "required": 1,
                "available": 0,
            },
        )
        self.assertEqual(r.entries.count(), 0)

    def test_log_resets_notification_state(self):
        r = make_routine(self.user)
        state = NotificationState.objects.create(
            routine=r,
            last_due_notification=timezone.now(),
            last_reminder=timezone.now(),
        )
        self.client.post(f"/api/routines/{r.id}/log/", {})
        state.refresh_from_db()
        self.assertIsNone(state.last_due_notification)
        self.assertIsNone(state.last_reminder)

    def test_log_no_stock_does_not_error(self):
        r = make_routine(self.user, stock=None)
        response = self.client.post(f"/api/routines/{r.id}/log/", {})
        self.assertEqual(response.status_code, 201)

    # ── requires_lot_selection ────────────────────────────────────────────────

    def test_requires_lot_selection_true(self):
        """Stock with two consumable lots → True (one lot is no choice, T124)."""
        stock = make_stock(self.user)
        make_lot(stock, quantity=5, lot_number="RTEW32")
        make_lot(stock, quantity=5, lot_number="RTEW33")
        r = make_routine(self.user, stock=stock)
        response = self.client.get(f"/api/routines/{r.id}/")
        self.assertTrue(response.json()["requires_lot_selection"])

    def test_requires_lot_selection_false_no_lot_number(self):
        """All lots without lot_number → False."""
        stock = make_stock(self.user)
        make_lot(stock, quantity=5)
        r = make_routine(self.user, stock=stock)
        response = self.client.get(f"/api/routines/{r.id}/")
        self.assertFalse(response.json()["requires_lot_selection"])

    def test_requires_lot_selection_false_no_stock(self):
        """Routine without stock → False."""
        r = make_routine(self.user, stock=None)
        response = self.client.get(f"/api/routines/{r.id}/")
        self.assertFalse(response.json()["requires_lot_selection"])

    def test_requires_lot_selection_false_zero_quantity_lot(self):
        """Lot with lot_number but quantity=0 → False."""
        stock = make_stock(self.user)
        make_lot(stock, quantity=0, lot_number="RTEW32")
        r = make_routine(self.user, stock=stock)
        response = self.client.get(f"/api/routines/{r.id}/")
        self.assertFalse(response.json()["requires_lot_selection"])

    # ── log with lot_selections ───────────────────────────────────────────────

    def test_log_with_lot_selections(self):
        """Specified lots are decremented by given quantities."""
        stock = make_stock(self.user)
        lot1 = make_lot(stock, quantity=5, lot_number="LOT-1")
        lot2 = make_lot(stock, quantity=5, lot_number="LOT-2")
        r = make_routine(self.user, stock=stock)
        r.stock_usage = 3
        r.save()
        response = self.client.post(
            f"/api/routines/{r.id}/log/",
            {"lot_selections": [{"lot_id": lot1.id, "quantity": 2}, {"lot_id": lot2.id, "quantity": 1}]},
            format="json",
        )
        self.assertEqual(response.status_code, 201)
        lot1.refresh_from_db()
        lot2.refresh_from_db()
        self.assertEqual(lot1.quantity, 3)
        self.assertEqual(lot2.quantity, 4)

    def test_log_with_lot_selections_stores_consumed_lots(self):
        """consumed_lots is saved with lot detail on manual selection."""
        stock = make_stock(self.user)
        lot = make_lot(stock, quantity=5, lot_number="RTEW32", expiry_date=date.today() + timedelta(days=60))
        r = make_routine(self.user, stock=stock)
        r.stock_usage = 2
        r.save()
        response = self.client.post(
            f"/api/routines/{r.id}/log/",
            {"lot_selections": [{"lot_id": lot.id, "quantity": 2}]},
            format="json",
        )
        self.assertEqual(response.status_code, 201)
        data = response.json()
        self.assertEqual(len(data["consumed_lots"]), 1)
        self.assertEqual(data["consumed_lots"][0]["lot_number"], "RTEW32")
        self.assertEqual(data["consumed_lots"][0]["quantity"], 2)

    def test_log_lot_selections_invalid_sum(self):
        """Sum of lot_selections quantities != stock_usage → 400."""
        stock = make_stock(self.user)
        lot = make_lot(stock, quantity=10, lot_number="LOT-1")
        r = make_routine(self.user, stock=stock)
        r.stock_usage = 3
        r.save()
        response = self.client.post(
            f"/api/routines/{r.id}/log/",
            {"lot_selections": [{"lot_id": lot.id, "quantity": 2}]},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), {"lot_selections": ["Total quantity must equal quantity."]})
        # The entry is created before the lots are consumed; the error must
        # roll it back with the rest of the transaction.
        self.assertFalse(RoutineEntry.objects.filter(routine=r).exists())

    def test_log_lot_selection_wrong_stock(self):
        """lot_id belonging to a different stock → 400."""
        stock = make_stock(self.user)
        # Give `stock` enough inventory so the insufficient-stock guard
        # (T036) doesn't fire first — the test is specifically about
        # rejecting a cross-stock lot_id, not about empty stock.
        make_lot(stock, quantity=5, lot_number="OWN")
        other_stock = make_stock(self.user, name="OtherStock")
        other_lot = make_lot(other_stock, quantity=10, lot_number="OTHER")
        r = make_routine(self.user, stock=stock)
        r.stock_usage = 1
        r.save()
        response = self.client.post(
            f"/api/routines/{r.id}/log/",
            {"lot_selections": [{"lot_id": other_lot.id, "quantity": 1}]},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), {"lot_selections": ["One or more lot_ids are invalid."]})
        self.assertFalse(RoutineEntry.objects.filter(routine=r).exists())
        other_lot.refresh_from_db()
        self.assertEqual(other_lot.quantity, 10)

    def test_log_duplicate_lot_id_returns_400(self):
        """`log` validates lot_selections too (before T057 it did not look at them)."""
        stock = make_stock(self.user)
        lot = make_lot(stock, quantity=5)
        r = make_routine(self.user, stock=stock)
        r.stock_usage = 2
        r.save()
        response = self.client.post(
            f"/api/routines/{r.id}/log/",
            {"lot_selections": [{"lot_id": lot.id, "quantity": 1}, {"lot_id": lot.id, "quantity": 1}]},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), {"lot_selections": ["Duplicate lot_id in selection."]})
        self.assertFalse(RoutineEntry.objects.filter(routine=r).exists())
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 5)

    def test_log_a_lot_emptied_meanwhile_returns_422_lot_unavailable(self):
        """The stock still covers the pre-check, but the lot the user picked is gone."""
        stock = make_stock(self.user)
        kept = make_lot(stock, quantity=5, lot_number="KEPT")
        gone = make_lot(stock, quantity=1, lot_number="GONE")
        gone_id = gone.id
        gone.delete()
        r = make_routine(self.user, stock=stock)
        response = self.client.post(
            f"/api/routines/{r.id}/log/",
            {"lot_selections": [{"lot_id": gone_id, "quantity": 1}]},
            format="json",
        )
        self.assertEqual(response.status_code, 422)
        self.assertEqual(
            response.json(),
            {"detail": "Lot no longer available.", "code": "lot_unavailable", "lot_ids": [gone_id]},
        )
        # The entry created before consume_lots ran is rolled back.
        self.assertFalse(RoutineEntry.objects.filter(routine=r).exists())
        kept.refresh_from_db()
        self.assertEqual(kept.quantity, 5)

    def test_log_explicit_selection_insufficient_lot_returns_422_and_rolls_back(self):
        """The stock total passes the pre-check, but the chosen lot is short.

        The entry is created before the lots are consumed; the domain error
        must roll it back along with the other lot's decrement.
        """
        stock = make_stock(self.user)
        big = make_lot(stock, quantity=10, lot_number="BIG")
        short = make_lot(stock, quantity=1, lot_number="SHORT")
        r = make_routine(self.user, stock=stock)
        r.stock_usage = 3
        r.save()
        response = self.client.post(
            f"/api/routines/{r.id}/log/",
            {"lot_selections": [{"lot_id": big.id, "quantity": 1}, {"lot_id": short.id, "quantity": 2}]},
            format="json",
        )
        self.assertEqual(response.status_code, 422)
        self.assertEqual(
            response.json(),
            {"detail": "Insufficient stock.", "code": "insufficient_stock", "required": 2, "available": 1},
        )
        self.assertFalse(RoutineEntry.objects.filter(routine=r).exists())
        big.refresh_from_db()
        short.refresh_from_db()
        self.assertEqual(big.quantity, 10)
        self.assertEqual(short.quantity, 1)

    def test_log_fefo_entry_records_exactly_stock_usage_not_insufficient(self):
        """Happy FEFO path: the entry's consumed lots add up to stock_usage."""
        stock = make_stock(self.user)
        make_lot(stock, quantity=1, expiry_date=date.today() + timedelta(days=10))
        make_lot(stock, quantity=5, expiry_date=date.today() + timedelta(days=100))
        r = make_routine(self.user, stock=stock)
        r.stock_usage = 3
        r.save()
        response = self.client.post(f"/api/routines/{r.id}/log/", {}, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(sum(c["quantity"] for c in response.json()["consumed_lots"]), 3)
        entry = RoutineEntry.objects.get(routine=r)
        self.assertEqual(sum(c["quantity"] for c in entry.consumption.consumed_lots), 3)
        self.assertEqual(stock.quantity, 3)

    def test_log_fefo_stores_consumed_lots(self):
        """FEFO auto-consumption also saves consumed_lots for traceability."""
        stock = make_stock(self.user)
        make_lot(stock, quantity=5, lot_number="LOT-1", expiry_date=date.today() + timedelta(days=30))
        r = make_routine(self.user, stock=stock)
        r.stock_usage = 2
        r.save()
        response = self.client.post(f"/api/routines/{r.id}/log/", {})
        self.assertEqual(response.status_code, 201)
        data = response.json()
        self.assertEqual(len(data["consumed_lots"]), 1)
        self.assertEqual(data["consumed_lots"][0]["lot_number"], "LOT-1")
        self.assertEqual(data["consumed_lots"][0]["quantity"], 2)

    # ── entries action ────────────────────────────────────────────────────────

    def test_entries_returns_list(self):
        r = make_routine(self.user)
        make_entry(r)
        make_entry(r)
        response = self.client.get(f"/api/routines/{r.id}/entries/")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        count = data.get("count", len(data))
        self.assertEqual(count, 2)

    def test_entries_only_for_own_routine(self):
        other_routine = make_routine(self.other)
        response = self.client.get(f"/api/routines/{other_routine.id}/entries/")
        self.assertEqual(response.status_code, 404)


# ── RoutineEntry ViewSet ──────────────────────────────────────────────────────


class RoutineEntryViewSetTest(APITestCase):
    def setUp(self):
        self.user = make_user()
        self.other = make_user(username="other")
        self.client.force_authenticate(user=self.user)

    def test_list_filters_by_routine(self):
        first = make_routine(self.user, name="First")
        second = make_routine(self.user, name="Second")
        kept = make_entry(first)
        make_entry(second)
        response = self.client.get(f"/api/entries/?routine={first.id}")
        self.assertEqual(response.status_code, 200)
        self.assertEqual([e["id"] for e in response.json()["results"]], [kept.id])

    def test_list_refuses_a_routine_filter_that_is_not_an_id(self):
        # #217: `int()` takes a Unicode digit, the database does not; both used to end in a 500.
        for value in ("abc", "\u00b2", "-1"):
            with self.subTest(value=value):
                response = self.client.get("/api/entries/", {"routine": value})
                self.assertEqual(response.status_code, 400)
                self.assertIn("routine", response.json())

    def test_list_returns_own_entries_only(self):
        my_routine = make_routine(self.user)
        other_routine = make_routine(self.other)
        make_entry(my_routine)
        make_entry(other_routine)
        response = self.client.get("/api/entries/")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        for entry in data.get("results", data):
            self.assertEqual(
                Routine.objects.get(pk=entry["routine"]).user_id,
                self.user.id,
            )

    def test_read_only_post_not_allowed(self):
        response = self.client.post("/api/entries/", {})
        self.assertEqual(response.status_code, 405)

    def test_unauthenticated_returns_401(self):
        self.client.force_authenticate(user=None)
        response = self.client.get("/api/entries/")
        self.assertEqual(response.status_code, 401)

    # ── destroy / undo ────────────────────────────────────────────────────────

    def test_destroy_entry_without_stock(self):
        """An entry with no stock reference just disappears on DELETE."""
        r = make_routine(self.user, stock=None)
        entry = make_entry(r, notes="to undo")
        response = self.client.delete(f"/api/entries/{entry.id}/")
        self.assertEqual(response.status_code, 204)
        self.assertFalse(RoutineEntry.objects.filter(pk=entry.pk).exists())

    def test_destroy_entry_restores_existing_lot_quantity(self):
        """Undoing a log increments the original lot's quantity back."""
        stock = make_stock(self.user)
        lot = make_lot(stock, quantity=10, lot_number="A1", expiry_date=date.today() + timedelta(days=30))
        r = make_routine(self.user, stock=stock)
        r.stock_usage = 1
        r.save()
        # Perform an actual log so consumed_lots is populated correctly.
        log_response = self.client.post(f"/api/routines/{r.id}/log/", {})
        self.assertEqual(log_response.status_code, 201)
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 9)
        entry_id = log_response.json()["id"]

        # Undo.
        response = self.client.delete(f"/api/entries/{entry_id}/")
        self.assertEqual(response.status_code, 204)
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 10)

    def test_destroy_entry_recreates_auto_deleted_lot(self):
        """When the last unit of a lot is consumed, the `delete_empty_lot`
        signal removes it. Undo must re-create the lot with the same
        lot_number + expiry_date and the original quantity.
        """
        stock = make_stock(self.user)
        make_lot(stock, quantity=1, lot_number="ONLY", expiry_date=date.today() + timedelta(days=10))
        r = make_routine(self.user, stock=stock)
        r.stock_usage = 1
        r.save()
        log_response = self.client.post(f"/api/routines/{r.id}/log/", {})
        self.assertEqual(log_response.status_code, 201)
        # Lot was auto-deleted because it hit zero.
        self.assertEqual(stock.lots.count(), 0)
        entry_id = log_response.json()["id"]

        response = self.client.delete(f"/api/entries/{entry_id}/")
        self.assertEqual(response.status_code, 204)
        # Lot is back.
        self.assertEqual(stock.lots.count(), 1)
        restored = stock.lots.first()
        self.assertEqual(restored.lot_number, "ONLY")
        self.assertEqual(restored.quantity, 1)

    def test_destroy_other_users_entry_returns_403_or_404(self):
        """Shared users (or strangers) can't undo the owner's log."""
        r_other = make_routine(self.other)
        entry = make_entry(r_other)
        response = self.client.delete(f"/api/entries/{entry.id}/")
        # get_queryset scopes to (own routines OR shared-with). Stranger
        # can't see the entry at all → 404.
        self.assertEqual(response.status_code, 404)


# ── Serialized lots: consumption snapshot + undo (T023) ──────────────────────


class UndoStockConsumptionTest(APITestCase):
    """DELETE /api/stock-consumptions/{id}/ (T128): only its author undoes it."""

    def setUp(self):
        self.owner = User.objects.create_user(username="undo-owner", password="pw", email="undo-owner@example.com")
        self.guest = User.objects.create_user(username="undo-guest", password="pw", email="undo-guest@example.com")
        self.stranger = User.objects.create_user(username="undo-other", password="pw", email="undo-other@example.com")
        self.stock = Stock.objects.create(user=self.owner, name="Undo stock")
        self.stock.shared_with.add(self.guest)
        self.expiry = date.today() + timedelta(days=60)

    def _consume(self, user, quantity=1):
        self.client.force_authenticate(user=user)
        response = self.client.post(f"/api/stock/{self.stock.id}/consume/", {"quantity": quantity}, format="json")
        self.assertEqual(response.status_code, 200)
        return response.data["consumption_id"]

    def _undo(self, user, consumption_id):
        self.client.force_authenticate(user=user)
        return self.client.delete(f"/api/stock-consumptions/{consumption_id}/")

    def test_consume_returns_the_id_of_the_consumption_it_created(self):
        StockLot.objects.create(stock=self.stock, quantity=3, expiry_date=self.expiry)
        consumption_id = self._consume(self.owner)
        self.assertEqual(StockConsumption.objects.get(stock=self.stock).id, consumption_id)

    def test_author_undoes_and_the_unit_returns_to_its_lot(self):
        lot = StockLot.objects.create(stock=self.stock, quantity=3, expiry_date=self.expiry, lot_number="A")
        consumption_id = self._consume(self.owner)
        response = self._undo(self.owner, consumption_id)
        self.assertEqual(response.status_code, 204)
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 3)
        self.assertFalse(StockConsumption.objects.filter(id=consumption_id).exists())

    def test_undo_bumps_the_stock_updated_at(self):
        StockLot.objects.create(stock=self.stock, quantity=3, expiry_date=self.expiry)
        consumption_id = self._consume(self.owner)
        Stock.objects.filter(pk=self.stock.pk).update(updated_at=timezone.now() - timedelta(days=1))
        before = Stock.objects.get(pk=self.stock.pk).updated_at
        self._undo(self.owner, consumption_id)
        self.assertGreater(Stock.objects.get(pk=self.stock.pk).updated_at, before)

    def test_a_lot_emptied_and_deleted_is_recreated(self):
        StockLot.objects.create(stock=self.stock, quantity=1, expiry_date=self.expiry, lot_number="LAST")
        consumption_id = self._consume(self.owner)
        self.assertFalse(StockLot.objects.filter(stock=self.stock).exists())
        self._undo(self.owner, consumption_id)
        lot = StockLot.objects.get(stock=self.stock)
        self.assertEqual((lot.lot_number, lot.expiry_date, lot.quantity), ("LAST", self.expiry, 1))

    def test_a_serialized_box_gets_its_unit_back(self):
        box = StockLot.objects.create(
            stock=self.stock, quantity=2, expiry_date=self.expiry, lot_number="A", serial_number="SN-1"
        )
        other = StockLot.objects.create(
            stock=self.stock, quantity=5, expiry_date=self.expiry, lot_number="A", serial_number="SN-2"
        )
        consumption_id = self._consume(self.owner)
        self._undo(self.owner, consumption_id)
        box.refresh_from_db()
        other.refresh_from_db()
        self.assertEqual((box.quantity, other.quantity), (2, 5))

    def test_a_guest_can_undo_their_own_consumption(self):
        lot = StockLot.objects.create(stock=self.stock, quantity=3, expiry_date=self.expiry)
        consumption_id = self._consume(self.guest)
        self.assertEqual(self._undo(self.guest, consumption_id).status_code, 204)
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 3)

    def test_a_guest_cannot_undo_someone_elses_and_nothing_changes(self):
        lot = StockLot.objects.create(stock=self.stock, quantity=3, expiry_date=self.expiry)
        consumption_id = self._consume(self.owner)
        response = self._undo(self.guest, consumption_id)
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.data["detail"], "Only whoever made this consumption can undo it.")
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 2)
        self.assertTrue(StockConsumption.objects.filter(id=consumption_id).exists())

    def test_the_stock_owner_cannot_undo_a_guests_consumption(self):
        StockLot.objects.create(stock=self.stock, quantity=3, expiry_date=self.expiry)
        consumption_id = self._consume(self.guest)
        self.assertEqual(self._undo(self.owner, consumption_id).status_code, 403)

    def test_a_stranger_gets_404(self):
        StockLot.objects.create(stock=self.stock, quantity=3, expiry_date=self.expiry)
        consumption_id = self._consume(self.owner)
        self.assertEqual(self._undo(self.stranger, consumption_id).status_code, 404)

    def test_a_second_undo_does_not_give_the_units_back_twice(self):
        lot = StockLot.objects.create(stock=self.stock, quantity=3, expiry_date=self.expiry)
        consumption_id = self._consume(self.owner)
        self._undo(self.owner, consumption_id)
        self.assertEqual(self._undo(self.owner, consumption_id).status_code, 404)
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 3)

    def test_a_row_gone_after_the_permission_check_is_not_restored(self):
        lot = StockLot.objects.create(stock=self.stock, quantity=3, expiry_date=self.expiry)
        consumption_id = self._consume(self.owner)
        instance = StockConsumption.objects.get(id=consumption_id)
        StockConsumption.objects.filter(id=consumption_id).delete()
        view = StockConsumptionViewSet()
        view.request = type("Request", (), {"user": self.owner})()
        with self.assertRaises(NotFound):
            view.perform_destroy(instance)
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 2)


class SerializedLotUndoTest(APITestCase):
    """Undo must restore the exact pack it consumed.

    Several serialized packs of the same lot and expiry are indistinguishable
    by `(lot_number, expiry_date)`, so matching on that alone would merge two
    physical boxes into one row.
    """

    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(user=self.user)
        self.stock = make_stock(self.user)
        self.expiry = date.today() + timedelta(days=90)
        self.routine = make_routine(self.user, stock=self.stock)
        self.routine.stock_usage = 1
        self.routine.save()

    def _log(self, lot_selections=None):
        body = {} if lot_selections is None else {"lot_selections": lot_selections}
        response = self.client.post(f"/api/routines/{self.routine.id}/log/", body, format="json")
        self.assertEqual(response.status_code, 201)
        return response.json()

    def test_snapshot_carries_serial(self):
        make_lot(self.stock, quantity=1, lot_number="LOT-A", expiry_date=self.expiry, serial_number="SN-1")
        data = self._log()
        self.assertEqual(data["consumed_lots"][0]["serial_number"], "SN-1")

    def test_snapshot_serial_is_none_for_unserialized_lot(self):
        make_lot(self.stock, quantity=5, lot_number="LOT-A", expiry_date=self.expiry)
        data = self._log()
        self.assertIsNone(data["consumed_lots"][0]["serial_number"])

    def test_undo_keeps_two_packs_of_the_same_lot_separate(self):
        """The regression: restoring must not fold pack A into pack B."""
        make_lot(self.stock, quantity=1, lot_number="LOT-A", expiry_date=self.expiry, serial_number="SN-1")
        make_lot(self.stock, quantity=1, lot_number="LOT-A", expiry_date=self.expiry, serial_number="SN-2")
        entry = self._log()
        # One pack was consumed and auto-deleted by `delete_empty_lot`.
        self.assertEqual(self.stock.lots.count(), 1)

        response = self.client.delete(f"/api/entries/{entry['id']}/")
        self.assertEqual(response.status_code, 204)

        self.assertEqual(self.stock.lots.count(), 2)
        self.assertEqual(
            sorted(self.stock.lots.values_list("serial_number", flat=True)),
            ["SN-1", "SN-2"],
        )
        for lot in self.stock.lots.all():
            self.assertEqual(lot.quantity, 1)

    def test_undo_recreates_wiped_pack_with_its_serial(self):
        make_lot(self.stock, quantity=1, lot_number="ONLY", expiry_date=self.expiry, serial_number="SN-ONLY")
        entry = self._log()
        self.assertEqual(self.stock.lots.count(), 0)

        response = self.client.delete(f"/api/entries/{entry['id']}/")
        self.assertEqual(response.status_code, 204)

        restored = self.stock.lots.get()
        self.assertEqual(restored.serial_number, "SN-ONLY")
        self.assertEqual(restored.lot_number, "ONLY")
        self.assertEqual(restored.quantity, 1)

    def test_undo_of_unserialized_lot_does_not_touch_a_pack(self):
        """A snapshot with no serial must only ever match unserialized rows."""
        pack = make_lot(self.stock, quantity=1, lot_number="LOT-A", expiry_date=self.expiry, serial_number="SN-1")
        bulk = make_lot(self.stock, quantity=5, lot_number="LOT-A", expiry_date=self.expiry)
        entry = self._log(lot_selections=[{"lot_id": bulk.id, "quantity": 1}])
        bulk.refresh_from_db()
        self.assertEqual(bulk.quantity, 4)

        response = self.client.delete(f"/api/entries/{entry['id']}/")
        self.assertEqual(response.status_code, 204)

        bulk.refresh_from_db()
        pack.refresh_from_db()
        self.assertEqual(bulk.quantity, 5)
        self.assertEqual(pack.quantity, 1)

    def test_undo_of_legacy_snapshot_without_serial_key(self):
        """Entries written before T023 have no `serial_number` key at all."""
        lot = make_lot(self.stock, quantity=3, lot_number="OLD", expiry_date=self.expiry)
        entry = make_entry(self.routine)
        give_entry_lots(entry, [{"lot_number": "OLD", "expiry_date": self.expiry.isoformat(), "quantity": 2}])

        response = self.client.delete(f"/api/entries/{entry.id}/")
        self.assertEqual(response.status_code, 204)

        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 5)

    def test_undo_skips_zero_quantity_snapshot_rows(self):
        """A snapshot row of quantity 0 restores nothing."""
        lot = make_lot(self.stock, quantity=3, lot_number="ZERO", expiry_date=self.expiry)
        entry = make_entry(self.routine)
        give_entry_lots(
            entry,
            [
                {
                    "lot_number": "ZERO",
                    "expiry_date": self.expiry.isoformat(),
                    "serial_number": None,
                    "quantity": 0,
                }
            ],
        )

        response = self.client.delete(f"/api/entries/{entry.id}/")
        self.assertEqual(response.status_code, 204)

        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 3)

    def test_shared_user_cannot_undo_owners_entry(self):
        """A recipient sees the entry but may not reverse the owner's action."""
        recipient = make_user(username="recipient")
        self.routine.shared_with.add(recipient)
        entry = make_entry(self.routine)

        self.client.force_authenticate(user=recipient)
        response = self.client.delete(f"/api/entries/{entry.id}/")

        self.assertEqual(response.status_code, 403)
        self.assertTrue(RoutineEntry.objects.filter(pk=entry.pk).exists())

    def test_shared_user_can_undo_their_own_entry(self):
        """A recipient who logged a shared routine can reverse that log."""
        recipient = make_user(username="recipient")
        self.routine.shared_with.add(recipient)
        entry = make_entry(self.routine)
        entry.completed_by = recipient
        entry.save(update_fields=["completed_by"])

        self.client.force_authenticate(user=recipient)
        response = self.client.delete(f"/api/entries/{entry.id}/")

        self.assertEqual(response.status_code, 204)
        self.assertFalse(RoutineEntry.objects.filter(pk=entry.pk).exists())


# ── Dashboard view ────────────────────────────────────────────────────────────


class DashboardViewTest(APITestCase):
    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(user=self.user)

    def test_dashboard_returns_due_and_upcoming(self):
        response = self.client.get("/api/dashboard/")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertIn("due", data)
        self.assertIn("upcoming", data)

    def test_never_logged_routine_in_due(self):
        make_routine(self.user, name="Never done", interval_hours=24)
        response = self.client.get("/api/dashboard/")
        due_names = [r["name"] for r in response.json()["due"]]
        self.assertIn("Never done", due_names)

    def test_recent_entry_routine_in_upcoming(self):
        r = make_routine(self.user, name="Just done", interval_hours=48)
        make_entry(r)
        response = self.client.get("/api/dashboard/")
        upcoming_names = [r["name"] for r in response.json()["upcoming"]]
        self.assertIn("Just done", upcoming_names)

    def test_inactive_routines_excluded(self):
        make_routine(self.user, name="Inactive", interval_hours=24, is_active=False)
        response = self.client.get("/api/dashboard/")
        data = response.json()
        all_names = [r["name"] for r in data["due"] + data["upcoming"]]
        self.assertNotIn("Inactive", all_names)

    def test_unauthenticated_returns_401(self):
        self.client.force_authenticate(user=None)
        response = self.client.get("/api/dashboard/")
        self.assertEqual(response.status_code, 401)

    def test_upcoming_sorted_by_next_due_at(self):
        r1 = make_routine(self.user, name="Soon", interval_hours=48)
        r2 = make_routine(self.user, name="Later", interval_hours=200)
        make_entry(r1)
        make_entry(r2)
        response = self.client.get("/api/dashboard/")
        upcoming = response.json()["upcoming"]
        names = [r["name"] for r in upcoming]
        self.assertLess(names.index("Soon"), names.index("Later"))

    def test_dashboard_only_shows_own_routines(self):
        other = make_user(username="other")
        make_routine(other, name="Not mine", interval_hours=1)
        response = self.client.get("/api/dashboard/")
        data = response.json()
        all_names = [r["name"] for r in data["due"] + data["upcoming"]]
        self.assertNotIn("Not mine", all_names)

    def test_due_today_before_time_appears_in_due(self):
        """A routine due later today should appear in 'due', not 'upcoming'."""
        # Pin to 10:00 UTC so due at 13:00 is still today
        fixed_now = dt.datetime(2026, 3, 4, 10, 0, tzinfo=dt.timezone.utc)
        with patch("django.utils.timezone.now", return_value=fixed_now):
            r = make_routine(self.user, name="Due later today", interval_hours=8)
            make_entry(r, offset_hours=-5)
            response = self.client.get("/api/dashboard/")
            data = response.json()
            due_names = [r["name"] for r in data["due"]]
            upcoming_names = [r["name"] for r in data["upcoming"]]
            self.assertIn("Due later today", due_names)
            self.assertNotIn("Due later today", upcoming_names)

    def test_due_today_has_is_overdue_false(self):
        """A routine due later today should have is_overdue=False."""
        # Pin to 10:00 UTC so due at 13:00 is still today
        fixed_now = dt.datetime(2026, 3, 4, 10, 0, tzinfo=dt.timezone.utc)
        with patch("django.utils.timezone.now", return_value=fixed_now):
            r = make_routine(self.user, name="Not yet overdue", interval_hours=8)
            make_entry(r, offset_hours=-5)  # due in 3 hours
            response = self.client.get("/api/dashboard/")
            routine_data = response.json()["due"][0]
            self.assertTrue(routine_data["is_due"])
            self.assertFalse(routine_data["is_overdue"])

    def test_overdue_has_is_overdue_true(self):
        """A routine past its due time should have is_overdue=True."""
        r = make_routine(self.user, name="Already overdue", interval_hours=1)
        make_entry(r, offset_hours=-3)  # due 2 hours ago
        response = self.client.get("/api/dashboard/")
        routine_data = response.json()["due"][0]
        self.assertTrue(routine_data["is_due"])
        self.assertTrue(routine_data["is_overdue"])

    def test_is_overdue_field_present_in_response(self):
        """The is_overdue field must be present in all routine responses."""
        make_routine(self.user, name="Test", interval_hours=24)
        response = self.client.get("/api/dashboard/")
        routine_data = response.json()["due"][0]
        self.assertIn("is_overdue", routine_data)


class RoutineEntryCountTest(APITestCase):
    """``entry_count`` lets an offline client pick the phase of the next interval."""

    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(user=self.user)

    def _log(self, routine, times):
        for i in range(times):
            make_entry(routine, offset_hours=-(times - i))

    def test_a_new_routine_has_no_entries(self):
        routine = make_routine(self.user, name="Fresh")
        self.assertEqual(self.client.get(f"/api/routines/{routine.id}/").json()["entry_count"], 0)

    def test_the_count_is_the_same_in_the_list_the_detail_and_the_dashboard(self):
        routine = make_routine(self.user, name="Counted", interval_hours=1)
        self._log(routine, 3)
        listed = self.client.get("/api/routines/").json()
        rows = listed["results"] if isinstance(listed, dict) else listed
        self.assertEqual(next(r for r in rows if r["id"] == routine.id)["entry_count"], 3)
        self.assertEqual(self.client.get(f"/api/routines/{routine.id}/").json()["entry_count"], 3)
        dashboard = self.client.get("/api/dashboard/").json()
        cards = dashboard["due"] + dashboard["upcoming"]
        self.assertEqual(next(r for r in cards if r["id"] == routine.id)["entry_count"], 3)

    def test_the_count_costs_no_extra_queries(self):
        # More routines, each with more entries: a count that queried per
        # routine would grow with the first, one that queried per entry with
        # the second.
        self._log(make_routine(self.user, name="Budget 0"), 1)
        with CaptureQueriesContext(connection) as list_few:
            self.client.get("/api/routines/")
        with CaptureQueriesContext(connection) as dashboard_few:
            self.client.get("/api/dashboard/")
        for i in range(1, 4):
            self._log(make_routine(self.user, name=f"Budget {i}"), 4)
        with CaptureQueriesContext(connection) as list_many:
            self.client.get("/api/routines/")
        with CaptureQueriesContext(connection) as dashboard_many:
            self.client.get("/api/dashboard/")
        self.assertEqual(len(list_many), len(list_few))
        self.assertEqual(len(dashboard_many), len(dashboard_few))


# ── StockGroup API ──────────────────────────────────────────────────────────


class StockGroupAPITest(APITestCase):
    def setUp(self):
        self.user = make_user()
        self.other = make_user(username="other")
        self.client.force_authenticate(user=self.user)

    def test_list_groups(self):
        make_stock_group(self.user, name="Mine")
        make_stock_group(self.other, name="Theirs")
        response = self.client.get("/api/stock-groups/")
        self.assertEqual(response.status_code, 200)
        names = [g["name"] for g in response.json()["results"]]
        self.assertIn("Mine", names)
        self.assertNotIn("Theirs", names)

    def test_create_group(self):
        response = self.client.post("/api/stock-groups/", {"name": "Household"})
        self.assertEqual(response.status_code, 201)
        self.assertTrue(StockGroup.objects.filter(name="Household", user=self.user).exists())

    def test_update_group(self):
        group = make_stock_group(self.user, name="Old name")
        response = self.client.patch(f"/api/stock-groups/{group.id}/", {"name": "New name"})
        self.assertEqual(response.status_code, 200)
        group.refresh_from_db()
        self.assertEqual(group.name, "New name")

    def test_delete_group_ungroups_stocks(self):
        group = make_stock_group(self.user, name="Deletable")
        stock = make_stock(self.user, name="Item")
        stock.group = group
        stock.save()
        response = self.client.delete(f"/api/stock-groups/{group.id}/")
        self.assertEqual(response.status_code, 204)
        stock.refresh_from_db()
        self.assertIsNone(stock.group)

    def test_cannot_access_other_users_groups(self):
        group = make_stock_group(self.other, name="Secret")
        response = self.client.get(f"/api/stock-groups/{group.id}/")
        self.assertEqual(response.status_code, 404)

    def test_assign_group_to_stock(self):
        group = make_stock_group(self.user, name="Diabetes")
        stock = make_stock(self.user, name="Insulin")
        response = self.client.patch(f"/api/stock/{stock.id}/", {"group": group.id})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["group"], group.id)
        self.assertEqual(response.json()["group_name"], "Diabetes")

    def test_assign_other_users_group_returns_400(self):
        group = make_stock_group(self.other, name="Not mine")
        stock = make_stock(self.user, name="Mine")
        response = self.client.patch(f"/api/stock/{stock.id}/", {"group": group.id})
        self.assertEqual(response.status_code, 400)

    def test_stock_without_group_returns_null(self):
        stock = make_stock(self.user, name="Ungrouped")
        response = self.client.get(f"/api/stock/{stock.id}/")
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.json()["group"])
        self.assertIsNone(response.json()["group_name"])

    def test_reorder_group(self):
        group = make_stock_group(self.user, name="Reorder me", display_order=0)
        response = self.client.patch(f"/api/stock-groups/{group.id}/", {"display_order": 5})
        self.assertEqual(response.status_code, 200)
        group.refresh_from_db()
        self.assertEqual(group.display_order, 5)


# ── StockConsumption model ─────────────────────────────────────────────────


class StockConsumptionModelTest(TestCase):
    def setUp(self):
        self.user = make_user()
        self.stock = make_stock(self.user)
        make_lot(self.stock, quantity=10)

    def test_str(self):
        c = make_stock_consumption(self.stock, quantity=2)
        self.assertIn("Filter", str(c))
        self.assertIn("consumed 2", str(c))

    def test_ordering_newest_first(self):
        c1 = make_stock_consumption(self.stock, quantity=1)
        c2 = make_stock_consumption(self.stock, quantity=2)
        # Force c1 to be older
        older = timezone.now() - timedelta(hours=1)
        StockConsumption.objects.filter(pk=c1.pk).update(created_at=older, client_created_at=older)
        qs = list(StockConsumption.objects.filter(stock=self.stock))
        self.assertEqual(qs[0], c2)
        self.assertEqual(qs[1], c1)

    def test_effective_created_at_prefers_client_timestamp(self):
        consumption = StockConsumption.objects.create(
            stock=self.stock,
            consumed_by=self.user,
            quantity=1,
            client_created_at=dt.datetime(2026, 1, 1, tzinfo=dt.timezone.utc),
        )
        self.assertEqual(
            consumption.effective_created_at,
            dt.datetime(2026, 1, 1, tzinfo=dt.timezone.utc),
        )

    def test_effective_created_at_defaults_to_server_now_when_client_omits(self):
        # Server-initiated consumption with no client timestamp now defaults
        # to `now()` (post-T151). The functional field is never NULL; the
        # `effective_created_at` property still returns it directly.
        consumption = StockConsumption.objects.create(
            stock=self.stock,
            consumed_by=self.user,
            quantity=1,
        )
        self.assertIsNotNone(consumption.client_created_at)
        self.assertEqual(consumption.effective_created_at, consumption.client_created_at)
        self.assertAlmostEqual(
            consumption.client_created_at.timestamp(),
            consumption.created_at.timestamp(),
            delta=1,
        )


# ── Stock consume audit trail ──────────────────────────────────────────────


class StockConsumeAuditTest(APITestCase):
    """Tests that consume() creates StockConsumption audit records."""

    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(user=self.user)
        self.stock = make_stock(self.user)

    def test_consume_creates_audit_record(self):
        make_lot(self.stock, quantity=10)
        self.client.post(f"/api/stock/{self.stock.id}/consume/", {"quantity": 2})
        self.assertEqual(StockConsumption.objects.count(), 1)
        c = StockConsumption.objects.first()
        self.assertEqual(c.stock, self.stock)
        self.assertEqual(c.quantity, 2)

    def test_consume_with_lot_selections_creates_audit_record(self):
        lot = make_lot(self.stock, quantity=5, lot_number="LOT-A", expiry_date=date.today() + timedelta(days=60))
        self.client.post(
            f"/api/stock/{self.stock.id}/consume/",
            {"quantity": 2, "lot_selections": [{"lot_id": lot.id, "quantity": 2}]},
            format="json",
        )
        self.assertEqual(StockConsumption.objects.count(), 1)
        c = StockConsumption.objects.first()
        self.assertEqual(c.quantity, 2)
        self.assertEqual(len(c.consumed_lots), 1)
        self.assertEqual(c.consumed_lots[0]["lot_number"], "LOT-A")
        self.assertEqual(c.consumed_lots[0]["quantity"], 2)

    def test_consume_fefo_creates_audit_record(self):
        soon = date.today() + timedelta(days=10)
        later = date.today() + timedelta(days=100)
        make_lot(self.stock, quantity=3, expiry_date=soon, lot_number="SOON")
        make_lot(self.stock, quantity=5, expiry_date=later, lot_number="LATER")
        self.client.post(f"/api/stock/{self.stock.id}/consume/", {"quantity": 4})
        c = StockConsumption.objects.first()
        self.assertEqual(c.quantity, 4)
        self.assertEqual(len(c.consumed_lots), 2)
        # FEFO: SOON consumed first (3 units), then LATER (1 unit)
        self.assertEqual(c.consumed_lots[0]["lot_number"], "SOON")
        self.assertEqual(c.consumed_lots[0]["quantity"], 3)
        self.assertEqual(c.consumed_lots[1]["lot_number"], "LATER")
        self.assertEqual(c.consumed_lots[1]["quantity"], 1)


# ── StockConsumption API ───────────────────────────────────────────────────


class StockConsumptionAPITest(APITestCase):
    def setUp(self):
        self.user = make_user()
        self.other = make_user(username="other")
        self.client.force_authenticate(user=self.user)
        self.stock = make_stock(self.user)

    def test_list_consumptions(self):
        make_stock_consumption(self.stock, quantity=1)
        make_stock_consumption(self.stock, quantity=2)
        response = self.client.get("/api/stock-consumptions/")
        self.assertEqual(response.status_code, 200)
        results = response.json()["results"]
        self.assertEqual(len(results), 2)

    def test_filter_by_stock(self):
        other_stock = make_stock(self.user, name="Other")
        make_stock_consumption(self.stock, quantity=1)
        make_stock_consumption(other_stock, quantity=1)
        response = self.client.get(f"/api/stock-consumptions/?stock={self.stock.id}")
        self.assertEqual(response.status_code, 200)
        results = response.json()["results"]
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["stock"], self.stock.id)

    def test_filter_refuses_a_stock_that_is_not_an_id(self):
        for value in ("abc", "\u00b2", "-1"):
            with self.subTest(value=value):
                response = self.client.get("/api/stock-consumptions/", {"stock": value})
                self.assertEqual(response.status_code, 400)
                self.assertIn("stock", response.json())

    def test_consumptions_scoped_to_user(self):
        other_stock = make_stock(self.other, name="Secret")
        make_stock_consumption(other_stock, quantity=1)
        response = self.client.get("/api/stock-consumptions/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.json()["results"]), 0)

    def test_patch_notes(self):
        c = make_stock_consumption(self.stock, quantity=1)
        response = self.client.patch(
            f"/api/stock-consumptions/{c.id}/",
            {"notes": "edited note"},
        )
        self.assertEqual(response.status_code, 200)
        c.refresh_from_db()
        self.assertEqual(c.notes, "edited note")

    def test_cannot_patch_quantity(self):
        c = make_stock_consumption(self.stock, quantity=3)
        self.client.patch(
            f"/api/stock-consumptions/{c.id}/",
            {"quantity": 999},
        )
        c.refresh_from_db()
        self.assertEqual(c.quantity, 3)

    def test_empty_consumptions(self):
        response = self.client.get("/api/stock-consumptions/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.json()["results"]), 0)

    def test_cannot_patch_other_users_consumption(self):
        other_stock = make_stock(self.other, name="Other")
        c = make_stock_consumption(other_stock, quantity=1)
        response = self.client.patch(
            f"/api/stock-consumptions/{c.id}/",
            {"notes": "hacked"},
        )
        self.assertEqual(response.status_code, 404)

    def test_stock_name_in_response(self):
        make_stock_consumption(self.stock, quantity=1)
        response = self.client.get("/api/stock-consumptions/")
        self.assertEqual(response.json()["results"][0]["stock_name"], "Filter")


# ── RoutineEntry notes editing ─────────────────────────────────────────────


class RoutineEntryNotesTest(APITestCase):
    def setUp(self):
        self.user = make_user()
        self.other = make_user(username="other")
        self.client.force_authenticate(user=self.user)
        self.routine = make_routine(self.user)

    def test_patch_notes(self):
        entry = make_entry(self.routine, notes="original")
        response = self.client.patch(
            f"/api/entries/{entry.id}/",
            {"notes": "edited"},
        )
        self.assertEqual(response.status_code, 200)
        entry.refresh_from_db()
        self.assertEqual(entry.notes, "edited")

    def test_cannot_patch_created_at(self):
        entry = make_entry(self.routine)
        original_ts = entry.created_at
        response = self.client.patch(
            f"/api/entries/{entry.id}/",
            {"created_at": "2020-01-01T00:00:00Z"},
        )
        self.assertEqual(response.status_code, 200)
        entry.refresh_from_db()
        self.assertAlmostEqual(entry.created_at.timestamp(), original_ts.timestamp(), delta=1)

    def test_cannot_patch_other_users_entry(self):
        other_routine = make_routine(self.other)
        entry = make_entry(other_routine)
        response = self.client.patch(
            f"/api/entries/{entry.id}/",
            {"notes": "hacked"},
        )
        self.assertEqual(response.status_code, 404)


# ── Shared Routines ─────────────────────────────────────────────────────────


class SharedRoutineTest(APITestCase):
    def setUp(self):
        self.alice = User.objects.create_user(username="alice", password="pass", email="alice@example.com")
        self.bob = User.objects.create_user(username="bob", password="pass", email="bob@example.com")
        self.carol = User.objects.create_user(username="carol", password="pass", email="carol@example.com")
        # alice and bob are contacts
        self.alice.contacts.add(self.bob)
        self.routine = make_routine(self.alice, name="Shared routine")
        self.stock = make_stock(self.alice, name="Shared filter")
        make_lot(self.stock, quantity=100)
        self.routine.stock = self.stock
        self.routine.save()
        self.routine.shared_with.add(self.bob)
        self.client.force_authenticate(user=self.bob)

    def test_list_includes_shared_routines(self):
        response = self.client.get("/api/routines/")
        self.assertEqual(response.status_code, 200)
        names = [r["name"] for r in response.json()["results"]]
        self.assertIn("Shared routine", names)

    def test_create_is_personal(self):
        response = self.client.post(
            "/api/routines/",
            {
                "name": "Bob's routine",
                "interval_hours": 24,
            },
        )
        self.assertEqual(response.status_code, 201)
        routine = Routine.objects.get(name="Bob's routine")
        self.assertEqual(routine.user, self.bob)

    def test_share_with_contact(self):
        self.client.force_authenticate(user=self.alice)
        routine = make_routine(self.alice, name="New shared")
        response = self.client.patch(
            f"/api/routines/{routine.id}/",
            {"shared_with": [self.bob.pk]},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertIn(self.bob, routine.shared_with.all())

    def test_share_with_non_contact(self):
        self.client.force_authenticate(user=self.alice)
        response = self.client.patch(
            f"/api/routines/{self.routine.id}/",
            {"shared_with": [self.carol.pk]},
            format="json",
        )
        self.assertEqual(response.status_code, 400)

    def test_owner_can_update(self):
        self.client.force_authenticate(user=self.alice)
        response = self.client.patch(
            f"/api/routines/{self.routine.id}/",
            {"name": "Updated name"},
        )
        self.assertEqual(response.status_code, 200)

    def test_shared_user_cannot_update(self):
        response = self.client.patch(
            f"/api/routines/{self.routine.id}/",
            {"name": "Hacked name"},
        )
        self.assertEqual(response.status_code, 403)

    def test_owner_can_delete(self):
        self.client.force_authenticate(user=self.alice)
        response = self.client.delete(f"/api/routines/{self.routine.id}/")
        self.assertEqual(response.status_code, 204)

    def test_shared_user_cannot_delete(self):
        response = self.client.delete(f"/api/routines/{self.routine.id}/")
        self.assertEqual(response.status_code, 403)

    def test_shared_user_can_log(self):
        response = self.client.post(f"/api/routines/{self.routine.id}/log/")
        self.assertEqual(response.status_code, 201)

    def test_log_sets_completed_by(self):
        self.client.post(f"/api/routines/{self.routine.id}/log/")
        entry = RoutineEntry.objects.filter(routine=self.routine).order_by("-created_at").first()
        self.assertEqual(entry.completed_by, self.bob)

    def test_dashboard_includes_shared_routines(self):
        response = self.client.get("/api/dashboard/")
        self.assertEqual(response.status_code, 200)
        all_names = [r["name"] for r in response.json()["due"] + response.json()["upcoming"]]
        self.assertIn("Shared routine", all_names)

    def test_entries_include_shared_routine_entries(self):
        RoutineEntry.objects.create(routine=self.routine, completed_by=self.alice)
        response = self.client.get("/api/entries/")
        self.assertEqual(response.status_code, 200)
        routine_ids = [e["routine"] for e in response.json()["results"]]
        self.assertIn(self.routine.id, routine_ids)


# ── Shared Stocks ────────────────────────────────────────────────────────────


class SharedStockTest(APITestCase):
    def setUp(self):
        self.alice = User.objects.create_user(username="alice", password="pass", email="alice@example.com")
        self.bob = User.objects.create_user(username="bob", password="pass", email="bob@example.com")
        self.carol = User.objects.create_user(username="carol", password="pass", email="carol@example.com")
        self.alice.contacts.add(self.bob)
        self.stock = make_stock(self.alice, name="Shared stock")
        make_lot(self.stock, quantity=50)
        self.stock.shared_with.add(self.bob)
        self.client.force_authenticate(user=self.bob)

    def test_list_includes_shared_stocks(self):
        response = self.client.get("/api/stock/")
        self.assertEqual(response.status_code, 200)
        names = [s["name"] for s in response.json()["results"]]
        self.assertIn("Shared stock", names)

    def test_share_with_contact(self):
        self.client.force_authenticate(user=self.alice)
        stock = make_stock(self.alice, name="New shared stock")
        response = self.client.patch(
            f"/api/stock/{stock.id}/",
            {"shared_with": [self.bob.pk]},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertIn(self.bob, stock.shared_with.all())

    def test_share_with_non_contact(self):
        self.client.force_authenticate(user=self.alice)
        response = self.client.patch(
            f"/api/stock/{self.stock.id}/",
            {"shared_with": [self.carol.pk]},
            format="json",
        )
        self.assertEqual(response.status_code, 400)

    def test_owner_can_update(self):
        self.client.force_authenticate(user=self.alice)
        response = self.client.patch(
            f"/api/stock/{self.stock.id}/",
            {"name": "Updated stock"},
        )
        self.assertEqual(response.status_code, 200)

    def test_shared_user_cannot_update(self):
        response = self.client.patch(
            f"/api/stock/{self.stock.id}/",
            {"name": "Hacked stock"},
        )
        self.assertEqual(response.status_code, 403)

    def test_owner_can_delete(self):
        self.client.force_authenticate(user=self.alice)
        response = self.client.delete(f"/api/stock/{self.stock.id}/")
        self.assertEqual(response.status_code, 204)

    def test_shared_user_cannot_delete(self):
        response = self.client.delete(f"/api/stock/{self.stock.id}/")
        self.assertEqual(response.status_code, 403)

    def test_shared_user_can_consume(self):
        response = self.client.post(
            f"/api/stock/{self.stock.id}/consume/",
            {"quantity": 1},
        )
        self.assertEqual(response.status_code, 200)

    def test_consume_sets_consumed_by(self):
        self.client.post(
            f"/api/stock/{self.stock.id}/consume/",
            {"quantity": 1},
        )
        consumption = StockConsumption.objects.filter(stock=self.stock).order_by("-created_at").first()
        self.assertEqual(consumption.consumed_by, self.bob)

    def test_consumptions_include_shared_stock(self):
        StockConsumption.objects.create(stock=self.stock, consumed_by=self.alice, quantity=1)
        response = self.client.get("/api/stock-consumptions/")
        self.assertEqual(response.status_code, 200)
        stock_ids = [c["stock"] for c in response.json()["results"]]
        self.assertIn(self.stock.id, stock_ids)


# ── UserStockGroup ───────────────────────────────────────────────────────────


class UserStockGroupTest(APITestCase):
    def setUp(self):
        self.owner = User.objects.create_user("usg_owner", password="pw", email="usg_owner@example.com")
        self.recipient = User.objects.create_user("usg_recipient", password="pw", email="usg_recipient@example.com")
        self.owner.contacts.add(self.recipient)
        self.group = StockGroup.objects.create(user=self.recipient, name="My Group")
        self.stock = Stock.objects.create(user=self.owner, name="Aspirin")
        self.stock.shared_with.add(self.recipient)

    def test_override_created_on_save(self):
        UserStockGroup.objects.create(user=self.recipient, stock=self.stock, group=self.group)
        self.assertEqual(UserStockGroup.objects.filter(stock=self.stock).count(), 1)

    def test_override_deleted_on_unshare(self):
        UserStockGroup.objects.create(user=self.recipient, stock=self.stock, group=self.group)
        self.stock.shared_with.remove(self.recipient)
        self.assertFalse(UserStockGroup.objects.filter(user=self.recipient, stock=self.stock).exists())

    def test_override_deleted_on_clear(self):
        UserStockGroup.objects.create(user=self.recipient, stock=self.stock, group=self.group)
        self.stock.shared_with.clear()
        self.assertFalse(UserStockGroup.objects.filter(stock=self.stock).exists())

    def test_owner_unshare_does_not_affect_other_overrides(self):
        other = User.objects.create_user("usg_other", password="pw", email="usg_other@example.com")
        self.owner.contacts.add(other)
        self.stock.shared_with.add(other)
        other_group = StockGroup.objects.create(user=other, name="Other Group")
        UserStockGroup.objects.create(user=other, stock=self.stock, group=other_group)
        UserStockGroup.objects.create(user=self.recipient, stock=self.stock, group=self.group)

        # Remove only the recipient — other's override must survive.
        self.stock.shared_with.remove(self.recipient)
        self.assertTrue(UserStockGroup.objects.filter(user=other, stock=self.stock).exists())
        self.assertFalse(UserStockGroup.objects.filter(user=self.recipient, stock=self.stock).exists())


# ── Several categories per product (T200) ───────────────────────────────────


class SetUserStockGroupsTest(APITestCase):
    def setUp(self):
        self.owner = User.objects.create_user(username="cat-owner", password="pw", email="cat-owner@example.com")
        self.guest = User.objects.create_user(username="cat-guest", password="pw", email="cat-guest@example.com")
        self.first = StockGroup.objects.create(user=self.owner, name="Zeta", display_order=0)
        self.second = StockGroup.objects.create(user=self.owner, name="Alpha", display_order=1)
        self.guest_first = StockGroup.objects.create(user=self.guest, name="Guest B", display_order=0)
        self.guest_second = StockGroup.objects.create(user=self.guest, name="Guest A", display_order=1)
        self.stock = Stock.objects.create(user=self.owner, name="Multi")
        self.stock.shared_with.add(self.guest)

    def _groups(self, user):
        return set(UserStockGroup.objects.filter(user=user, stock=self.stock).values_list("group_id", flat=True))

    def test_replaces_the_whole_set(self):
        set_user_stock_groups(self.owner, self.stock, [self.first.id])
        set_user_stock_groups(self.owner, self.stock, [self.second.id])
        self.assertEqual(self._groups(self.owner), {self.second.id})

    def test_keeps_several_categories(self):
        set_user_stock_groups(self.owner, self.stock, [self.first.id, self.second.id])
        self.assertEqual(self._groups(self.owner), {self.first.id, self.second.id})

    def test_an_empty_set_clears_them(self):
        set_user_stock_groups(self.owner, self.stock, [self.first.id])
        set_user_stock_groups(self.owner, self.stock, [])
        self.assertEqual(self._groups(self.owner), set())
        self.stock.refresh_from_db()
        self.assertIsNone(self.stock.group_id)

    def test_the_owner_mirrors_their_first_category_by_list_order(self):
        set_user_stock_groups(self.owner, self.stock, [self.second.id, self.first.id])
        self.stock.refresh_from_db()
        self.assertEqual(self.stock.group_id, self.first.id)

    def test_a_recipient_never_touches_the_owners_group(self):
        set_user_stock_groups(self.owner, self.stock, [self.first.id])
        set_user_stock_groups(self.guest, self.stock, [self.guest_first.id])
        self.stock.refresh_from_db()
        self.assertEqual(self.stock.group_id, self.first.id)
        self.assertEqual(self._groups(self.owner), {self.first.id})

    def test_the_same_assignment_cannot_exist_twice(self):
        UserStockGroup.objects.create(user=self.owner, stock=self.stock, group=self.first)
        with self.assertRaises(IntegrityError), transaction.atomic():
            UserStockGroup.objects.create(user=self.owner, stock=self.stock, group=self.first)

    def test_deleting_a_category_keeps_the_product(self):
        set_user_stock_groups(self.owner, self.stock, [self.first.id, self.second.id])
        self.first.delete()
        self.assertTrue(Stock.objects.filter(pk=self.stock.pk).exists())
        self.assertEqual(self._groups(self.owner), {self.second.id})

    def test_clearing_shared_with_keeps_the_owners_categories(self):
        set_user_stock_groups(self.owner, self.stock, [self.first.id])
        set_user_stock_groups(self.guest, self.stock, [self.guest_first.id])
        self.stock.shared_with.clear()
        self.assertEqual(self._groups(self.owner), {self.first.id})
        self.assertEqual(self._groups(self.guest), set())

    def test_creating_with_group_records_the_owners_assignment(self):
        self.client.force_authenticate(user=self.owner)
        res = self.client.post("/api/stock/", {"name": "New", "group": self.first.id}, format="json")
        self.assertEqual(res.status_code, 201)
        self.assertTrue(
            UserStockGroup.objects.filter(user=self.owner, stock_id=res.data["id"], group=self.first).exists()
        )

    def test_patching_group_replaces_the_owners_assignment(self):
        set_user_stock_groups(self.owner, self.stock, [self.first.id])
        self.client.force_authenticate(user=self.owner)
        res = self.client.patch(f"/api/stock/{self.stock.id}/", {"group": self.second.id}, format="json")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(self._groups(self.owner), {self.second.id})

    def test_the_owner_still_reads_no_personal_override(self):
        set_user_stock_groups(self.owner, self.stock, [self.first.id])
        self.client.force_authenticate(user=self.owner)
        res = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertEqual(res.data["group"], self.first.id)
        self.assertIsNone(res.data["my_group"])

    def test_a_recipient_reads_their_first_category(self):
        set_user_stock_groups(self.guest, self.stock, [self.guest_second.id, self.guest_first.id])
        self.client.force_authenticate(user=self.guest)
        res = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertEqual(res.data["my_group"], self.guest_first.id)
        self.assertEqual(res.data["my_group_name"], "Guest B")

    def test_my_group_replaces_the_recipients_set(self):
        set_user_stock_groups(self.guest, self.stock, [self.guest_first.id, self.guest_second.id])
        self.client.force_authenticate(user=self.guest)
        res = self.client.patch(f"/api/stock/{self.stock.id}/my-group/", {"group": self.guest_second.id}, format="json")
        self.assertEqual(res.data["my_group"], self.guest_second.id)
        self.assertEqual(self._groups(self.guest), {self.guest_second.id})


class MyGroupsApiTest(APITestCase):
    """`my_groups` and PUT my-groups (T201): each viewer's own categories."""

    def setUp(self):
        self.owner = User.objects.create_user(username="api-owner", password="pw", email="api-owner@example.com")
        self.guest = User.objects.create_user(username="api-guest", password="pw", email="api-guest@example.com")
        self.stranger = User.objects.create_user(username="api-other", password="pw", email="api-other@example.com")
        self.first = StockGroup.objects.create(user=self.owner, name="Zeta", display_order=0)
        self.second = StockGroup.objects.create(user=self.owner, name="Alpha", display_order=1)
        self.guest_group = StockGroup.objects.create(user=self.guest, name="Guest")
        self.stock = Stock.objects.create(user=self.owner, name="Shared")
        self.stock.shared_with.add(self.guest)
        self.url = f"/api/stock/{self.stock.id}/my-groups/"

    def _put(self, user, groups):
        self.client.force_authenticate(user=user)
        return self.client.put(self.url, {"groups": groups}, format="json")

    def test_the_owner_reads_their_categories_in_list_order(self):
        set_user_stock_groups(self.owner, self.stock, [self.second.id, self.first.id])
        self.client.force_authenticate(user=self.owner)
        res = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertEqual(res.data["my_groups"], [self.first.id, self.second.id])

    def test_a_recipient_does_not_see_the_owners_categories(self):
        set_user_stock_groups(self.owner, self.stock, [self.first.id])
        self.client.force_authenticate(user=self.guest)
        res = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertEqual(res.data["my_groups"], [])

    def test_put_replaces_the_set_and_answers_with_the_stock(self):
        set_user_stock_groups(self.owner, self.stock, [self.first.id])
        res = self._put(self.owner, [self.second.id])
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["my_groups"], [self.second.id])

    def test_put_with_an_empty_list_clears_them(self):
        set_user_stock_groups(self.owner, self.stock, [self.first.id])
        self.assertEqual(self._put(self.owner, []).data["my_groups"], [])

    def test_repeated_ids_count_once(self):
        res = self._put(self.owner, [self.first.id, self.first.id])
        self.assertEqual(res.data["my_groups"], [self.first.id])

    def test_a_recipient_can_file_a_shared_stock(self):
        res = self._put(self.guest, [self.guest_group.id])
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["my_groups"], [self.guest_group.id])

    def test_someone_elses_category_is_refused_and_nothing_changes(self):
        set_user_stock_groups(self.guest, self.stock, [self.guest_group.id])
        res = self._put(self.guest, [self.first.id])
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.data["groups"], ["Invalid group."])
        self.assertTrue(UserStockGroup.objects.filter(user=self.guest, group=self.guest_group).exists())

    def test_a_malformed_body_is_refused(self):
        for value in ("1", [True], ["1"], None):
            with self.subTest(value=value):
                self.assertEqual(self._put(self.owner, value).status_code, 400)

    def test_without_access_it_is_404(self):
        self.assertEqual(self._put(self.stranger, []).status_code, 404)

    def test_create_accepts_my_groups(self):
        self.client.force_authenticate(user=self.owner)
        body = {"name": "New", "my_groups": [self.first.id, self.second.id]}
        res = self.client.post("/api/stock/", body, format="json")
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.data["my_groups"], [self.first.id, self.second.id])

    def test_create_refuses_a_foreign_category_and_creates_nothing(self):
        self.client.force_authenticate(user=self.owner)
        res = self.client.post("/api/stock/", {"name": "Nope", "my_groups": [self.guest_group.id]}, format="json")
        self.assertEqual(res.status_code, 400)
        self.assertFalse(Stock.objects.filter(name="Nope").exists())

    def test_patch_does_not_write_my_groups(self):
        set_user_stock_groups(self.owner, self.stock, [self.first.id])
        self.client.force_authenticate(user=self.owner)
        self.client.patch(f"/api/stock/{self.stock.id}/", {"my_groups": [self.second.id]}, format="json")
        self.assertEqual(
            list(UserStockGroup.objects.filter(user=self.owner, stock=self.stock).values_list("group_id", flat=True)),
            [self.first.id],
        )

    def test_the_consume_response_keeps_the_viewers_own_fields(self):
        set_user_stock_groups(self.guest, self.stock, [self.guest_group.id])
        UserStockPin.objects.create(user=self.guest, stock=self.stock)
        StockLot.objects.create(stock=self.stock, quantity=2, expiry_date=date.today() + timedelta(days=30))
        self.client.force_authenticate(user=self.guest)
        res = self.client.post(f"/api/stock/{self.stock.id}/consume/", {"quantity": 1}, format="json")
        self.assertTrue(res.data["is_pinned"])
        self.assertEqual(res.data["my_groups"], [self.guest_group.id])

    def test_the_list_costs_the_same_with_more_assignments(self):
        for i in range(3):
            stock = Stock.objects.create(user=self.owner, name=f"Budget {i}")
            set_user_stock_groups(self.owner, stock, [self.first.id])
        self.client.force_authenticate(user=self.owner)
        with CaptureQueriesContext(connection) as few:
            self.client.get("/api/stock/")
        for stock in Stock.objects.filter(user=self.owner):
            set_user_stock_groups(self.owner, stock, [self.first.id, self.second.id])
        with CaptureQueriesContext(connection) as many:
            self.client.get("/api/stock/")
        self.assertEqual(len(many), len(few))


class MultiCategoryMigrationTest(TransactionTestCase):
    """0019, forwards and backwards, on the real schema."""

    before = [("routines", "0018_stock_name_offer_pending_stock_national_code_and_more")]
    after = [("routines", "0019_multi_category_assignments")]

    def setUp(self):
        self.owner = User.objects.create_user(username="mig-owner", password="pw", email="mig-owner@example.com")
        self.guest = User.objects.create_user(username="mig-guest", password="pw", email="mig-guest@example.com")

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.loader.build_graph()
        executor.migrate(executor.loader.graph.leaf_nodes())

    def _migrate(self, target):
        executor = MigrationExecutor(connection)
        executor.migrate(target)
        return MigrationExecutor(connection).loader.project_state(target).apps

    def _old_fixture(self):
        apps = self._migrate(self.before)
        Group, OldStock, Assignment = (apps.get_model("routines", n) for n in ("StockGroup", "Stock", "UserStockGroup"))
        owner_group = Group.objects.create(user_id=self.owner.id, name="Owner")
        guest_group = Group.objects.create(user_id=self.guest.id, name="Guest")
        filed = OldStock.objects.create(user_id=self.owner.id, name="Filed", group=owner_group)
        loose = OldStock.objects.create(user_id=self.owner.id, name="Loose")
        Assignment.objects.create(user_id=self.guest.id, stock=filed, group=guest_group)
        Assignment.objects.create(user_id=self.guest.id, stock=loose, group=None)
        return filed.id, loose.id, owner_group.id, guest_group.id

    def test_forwards_keeps_every_real_assignment_and_drops_empty_ones(self):
        filed, _, owner_group, guest_group = self._old_fixture()
        apps = self._migrate(self.after)
        rows = set(apps.get_model("routines", "UserStockGroup").objects.values_list("user_id", "stock_id", "group_id"))
        self.assertEqual(rows, {(self.owner.id, filed, owner_group), (self.guest.id, filed, guest_group)})

    def test_a_recipient_with_no_row_does_not_inherit_the_owners_category(self):
        filed, _, _, _ = self._old_fixture()
        apps = self._migrate(self.before)
        apps.get_model("routines", "UserStockGroup").objects.filter(user_id=self.guest.id).delete()
        apps = self._migrate(self.after)
        rows = apps.get_model("routines", "UserStockGroup").objects.filter(user_id=self.guest.id, stock_id=filed)
        self.assertFalse(rows.exists())

    def test_running_the_data_step_twice_does_not_duplicate(self):
        self._old_fixture()
        apps = self._migrate(self.after)
        Assignment = apps.get_model("routines", "UserStockGroup")
        count = Assignment.objects.count()
        module = importlib.import_module("apps.routines.migrations.0019_multi_category_assignments")
        with connection.schema_editor() as editor:
            module.to_assignments(apps, editor)
        self.assertEqual(Assignment.objects.count(), count)

    def test_backwards_leaves_one_category_per_person(self):
        filed, _, owner_group, guest_group = self._old_fixture()
        apps = self._migrate(self.after)
        Group, Assignment = (apps.get_model("routines", n) for n in ("StockGroup", "UserStockGroup"))
        late = Group.objects.create(user_id=self.owner.id, name="Late", display_order=9)
        guest_late = Group.objects.create(user_id=self.guest.id, name="Guest late", display_order=9)
        Assignment.objects.create(user_id=self.owner.id, stock_id=filed, group=late)
        Assignment.objects.create(user_id=self.guest.id, stock_id=filed, group=guest_late)

        apps = self._migrate(self.before)
        self.assertEqual(apps.get_model("routines", "Stock").objects.get(pk=filed).group_id, owner_group)
        rows = apps.get_model("routines", "UserStockGroup").objects.values_list("user_id", "group_id")
        self.assertEqual(list(rows), [(self.guest.id, guest_group)])

    def test_backwards_fills_an_empty_owner_group(self):
        filed, _, owner_group, _ = self._old_fixture()
        apps = self._migrate(self.after)
        apps.get_model("routines", "Stock").objects.filter(pk=filed).update(group=None)
        apps = self._migrate(self.before)
        self.assertEqual(apps.get_model("routines", "Stock").objects.get(pk=filed).group_id, owner_group)


class RoutineEntryConsumptionMigrationTest(TransactionTestCase):
    """0021–0023: past routine uses become consumptions, forwards and backwards (T244)."""

    before = [("routines", "0020_container_stocks")]
    after = [("routines", "0023_remove_routineentry_consumed_lots")]
    SNAPSHOT = [
        {"lot_number": "A", "expiry_date": None, "serial_number": None, "quantity": 2},
        {"lot_number": "B", "expiry_date": None, "serial_number": None, "quantity": 1},
    ]

    def setUp(self):
        self.owner = User.objects.create_user(username="mig-owner", password="pw", email="mig-owner@example.com")

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.loader.build_graph()
        executor.migrate(executor.loader.graph.leaf_nodes())

    def _migrate(self, target):
        executor = MigrationExecutor(connection)
        executor.migrate(target)
        return MigrationExecutor(connection).loader.project_state(target).apps

    def _old_fixture(self):
        """Entries as 0020 stored them: the lots on the entry, no consumption."""
        apps = self._migrate(self.before)
        Stock, Routine, Entry, Consumption = (
            apps.get_model("routines", n) for n in ("Stock", "Routine", "RoutineEntry", "StockConsumption")
        )
        units = Stock.objects.create(user_id=self.owner.id, name="Filters", kind="units")
        bottle = Stock.objects.create(user_id=self.owner.id, name="Drops", kind="container")
        when = timezone.now() - timedelta(days=3)

        def entry(stock, lots):
            routine = Routine.objects.create(
                user_id=self.owner.id, name=f"R{Routine.objects.count()}", interval_hours=24, stock=stock
            )
            return Entry.objects.create(
                routine=routine,
                completed_by_id=self.owner.id,
                created_at=when,
                client_created_at=when,
                consumed_lots=lots,
            ).id

        ids = {
            "used": entry(units, self.SNAPSHOT),
            "dose": entry(bottle, []),
            "took_nothing": entry(units, []),
            "no_stock": entry(None, self.SNAPSHOT),
        }
        direct = Consumption.objects.create(stock=units, quantity=1, consumed_lots=[]).id
        return ids, direct, units.id, bottle.id, when

    def test_a_units_entry_that_took_lots_gets_its_consumption(self):
        ids, _, units, _, when = self._old_fixture()
        apps = self._migrate(self.after)
        consumption = apps.get_model("routines", "StockConsumption").objects.get(routine_entry_id=ids["used"])
        self.assertEqual(
            (consumption.stock_id, consumption.quantity, consumption.consumed_lots),
            (units, 3, self.SNAPSHOT),
        )
        self.assertEqual(
            (consumption.consumed_by_id, consumption.created_at, consumption.client_created_at),
            (self.owner.id, when, when),
        )

    def test_a_dose_from_a_bottle_is_a_consumption_of_zero_units(self):
        ids, _, _, bottle, _ = self._old_fixture()
        apps = self._migrate(self.after)
        consumption = apps.get_model("routines", "StockConsumption").objects.get(routine_entry_id=ids["dose"])
        self.assertEqual((consumption.stock_id, consumption.quantity, consumption.consumed_lots), (bottle, 0, []))

    def test_an_entry_that_took_nothing_or_has_no_stock_gets_none(self):
        ids, _, _, _, _ = self._old_fixture()
        apps = self._migrate(self.after)
        linked = apps.get_model("routines", "StockConsumption").objects.filter(
            routine_entry_id__in=[ids["took_nothing"], ids["no_stock"]]
        )
        self.assertFalse(linked.exists())

    def test_backwards_puts_the_lots_back_on_the_entry_and_keeps_direct_consumptions(self):
        ids, direct, _, _, _ = self._old_fixture()
        self._migrate(self.after)
        apps = self._migrate(self.before)
        self.assertEqual(
            apps.get_model("routines", "RoutineEntry").objects.get(pk=ids["used"]).consumed_lots, self.SNAPSHOT
        )
        self.assertEqual(
            list(apps.get_model("routines", "StockConsumption").objects.values_list("id", flat=True)), [direct]
        )


class StockConsumptionQuantityConstraintTest(TestCase):
    """0 units only for a consumption a routine entry made (a bottle dose) (T244)."""

    def setUp(self):
        self.user = make_user()
        self.stock = make_stock(self.user)

    def test_a_direct_consumption_of_zero_units_is_refused(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            StockConsumption.objects.create(stock=self.stock, quantity=0)

    def test_a_routine_consumption_of_zero_units_is_kept(self):
        entry = make_entry(make_routine(self.user, stock=self.stock))
        consumption = StockConsumption.objects.create(stock=self.stock, quantity=0, routine_entry=entry)
        self.assertEqual(entry.consumption, consumption)


class RoutineConsumptionAPITest(APITestCase):
    """Every use is a consumption: what a routine log writes, and what the API lets do with it (T248)."""

    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(user=self.user)
        self.stock = make_stock(self.user)
        self.lot = make_lot(self.stock, quantity=10, lot_number="L1")
        self.routine = make_routine(self.user, name="Change filter", stock=self.stock)

    def _log(self, routine=None, **payload):
        routine = routine or self.routine
        response = self.client.post(f"/api/routines/{routine.id}/log/", payload, format="json")
        self.assertEqual(response.status_code, 201)
        return RoutineEntry.objects.get(pk=response.json()["id"]), response.json()

    def test_a_log_on_a_bottle_product_is_a_consumption_of_zero_units(self):
        bottle = Stock.objects.create(user=self.user, name="Drops", kind=Stock.Kind.CONTAINER)
        entry, _ = self._log(make_routine(self.user, name="Drops", stock=bottle))
        self.assertEqual(
            (entry.consumption.stock_id, entry.consumption.quantity, entry.consumption.consumed_lots),
            (bottle.id, 0, []),
        )

    def test_a_log_on_a_units_product_records_who_when_and_how_many(self):
        self.routine.stock_usage = 2
        self.routine.save()
        when = timezone.now() - timedelta(hours=3)
        entry, body = self._log(client_created_at=when.isoformat())
        consumption = entry.consumption
        self.assertEqual(
            (consumption.consumed_by_id, consumption.client_created_at, consumption.quantity),
            (self.user.id, when, 2),
        )
        self.assertEqual(body["consumed_lots"], consumption.consumed_lots)

    def test_a_log_on_a_routine_without_product_makes_no_consumption(self):
        entry, _ = self._log(make_routine(self.user, name="Stretch"))
        self.assertFalse(StockConsumption.objects.filter(routine_entry=entry).exists())

    def test_undoing_a_routine_consumption_alone_is_refused(self):
        entry, _ = self._log()
        response = self.client.delete(f"/api/stock-consumptions/{entry.consumption.id}/")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["code"], "routine_consumption")
        self.lot.refresh_from_db()
        self.assertEqual(self.lot.quantity, 9)
        self.assertTrue(StockConsumption.objects.filter(routine_entry=entry).exists())

    def test_editing_a_routine_consumptions_notes_is_refused(self):
        entry, _ = self._log()
        response = self.client.patch(f"/api/stock-consumptions/{entry.consumption.id}/", {"notes": "x"}, format="json")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["code"], "routine_consumption")
        entry.consumption.refresh_from_db()
        self.assertEqual(entry.consumption.notes, "")

    def test_editing_a_direct_consumptions_notes_still_works(self):
        consumption = make_stock_consumption(self.stock)
        response = self.client.patch(f"/api/stock-consumptions/{consumption.id}/", {"notes": "x"}, format="json")
        self.assertEqual(response.status_code, 200)

    def test_undoing_the_entry_gives_the_lots_back_and_removes_its_consumption(self):
        entry, _ = self._log()
        response = self.client.delete(f"/api/entries/{entry.id}/")
        self.assertEqual(response.status_code, 204)
        self.lot.refresh_from_db()
        self.assertEqual(self.lot.quantity, 10)
        self.assertFalse(StockConsumption.objects.exists())

    def test_undoing_the_entry_gives_back_to_the_product_it_took_from(self):
        """The routine now names another product: the units still go where they came from."""
        entry, _ = self._log()
        self.routine.stock = make_stock(self.user, name="New filter")
        self.routine.save()
        response = self.client.delete(f"/api/entries/{entry.id}/")
        self.assertEqual(response.status_code, 204)
        self.lot.refresh_from_db()
        self.assertEqual(self.lot.quantity, 10)
        self.assertFalse(StockConsumption.objects.filter(stock=self.stock).exists())

    def test_the_list_says_which_routine_made_a_consumption(self):
        entry, _ = self._log()
        make_stock_consumption(self.stock)
        results = self.client.get(f"/api/stock-consumptions/?stock={self.stock.id}").json()["results"]
        origins = {(c["routine_entry"], c["routine_name"]) for c in results}
        self.assertEqual(origins, {(entry.id, "Change filter"), (None, None)})

    def test_direct_true_lists_only_the_consumptions_no_routine_made(self):
        self._log()
        direct = make_stock_consumption(self.stock)
        results = self.client.get("/api/stock-consumptions/?direct=true").json()["results"]
        self.assertEqual([c["id"] for c in results], [direct.id])

    def test_a_recipient_of_the_product_sees_the_owners_routine_consumption(self):
        entry, _ = self._log()
        recipient = make_user(username="recipient")
        self.stock.shared_with.add(recipient)
        self.client.force_authenticate(user=recipient)
        results = self.client.get("/api/stock-consumptions/").json()["results"]
        self.assertEqual([c["routine_entry"] for c in results], [entry.id])


class RoutineConsumptionEstimateTest(APITestCase):
    """A routine's consumptions are already in its rate: the direct branch must not count them (T248)."""

    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(user=self.user)
        self.stock = self._daily_product("Logged")
        routine = self.stock.routines.get()
        # 40 days of daily logs: enough in both halves of the window to trigger
        # the direct branch, were these consumptions counted as direct.
        for days_ago in range(40):
            entry = make_entry(routine, offset_hours=-24 * days_ago)
            StockConsumption.objects.create(
                stock=self.stock,
                routine_entry=entry,
                consumed_by=self.user,
                quantity=1,
                client_created_at=entry.client_created_at,
            )
        # The same product and routine with no consumption at all: what the
        # estimate must say when routine uses are not counted twice.
        self.baseline = self._daily_product("Never logged")

    def _daily_product(self, name):
        stock = make_stock(self.user, name=name)
        make_lot(stock, quantity=100)
        make_routine(self.user, name=name, interval_hours=24, stock=stock)
        return stock

    @staticmethod
    def _estimate(data):
        return data["daily_consumption_own"], data["depletion_is_estimated"], data["estimated_depletion_date"]

    def test_the_stock_api_counts_the_routine_once(self):
        logged, baseline = (self.client.get(f"/api/stock/{s.id}/").json() for s in (self.stock, self.baseline))
        self.assertEqual(self._estimate(logged), self._estimate(baseline))
        self.assertEqual(self._estimate(logged)[:2], (1.0, False))

    def test_the_serializer_without_prefetch_counts_the_routine_once(self):
        logged, baseline = (StockSerializer(s).data for s in (self.stock, self.baseline))
        self.assertEqual(self._estimate(logged), self._estimate(baseline))
        self.assertEqual(self._estimate(logged)[:2], (1.0, False))


# ── UserStockGroup serializer / my-group action ──────────────────────────────


class UserStockGroupSerializerTest(APITestCase):
    def setUp(self):
        self.owner = User.objects.create_user("owner2", password="pw", email="owner2@example.com")
        self.recipient = User.objects.create_user("recip2", password="pw", email="recip2@example.com")
        self.owner.contacts.add(self.recipient)
        self.owner_group = StockGroup.objects.create(user=self.owner, name="Owner Group")
        self.recip_group = StockGroup.objects.create(user=self.recipient, name="Recip Group")
        self.stock = Stock.objects.create(user=self.owner, name="Ibuprofen", group=self.owner_group)
        self.stock.shared_with.add(self.recipient)

    # ── GET: group/my_group separation (T176) ─────────────────────
    #
    # Post-T176 invariant: the ``group`` / ``group_name`` fields ALWAYS
    # reflect the owner's stock.group, regardless of who's reading. The
    # ``my_group`` / ``my_group_name`` fields carry the viewer's personal
    # override (or null when the viewer is the owner or has no override).
    # Frontends render ``stock.my_group ?? stock.group`` to keep the
    # legacy "override pisa al grupo del owner cuando existe" behaviour.

    def test_owner_sees_own_stock_group(self):
        self.client.force_authenticate(user=self.owner)
        res = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["group"], self.owner_group.id)
        self.assertEqual(res.data["group_name"], "Owner Group")
        # Owner has no override concept — both my_group fields are null.
        self.assertIsNone(res.data["my_group"])
        self.assertIsNone(res.data["my_group_name"])

    def test_recipient_sees_owner_group_and_null_my_group_before_override(self):
        self.client.force_authenticate(user=self.recipient)
        res = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertEqual(res.status_code, 200)
        # ``group`` reports the owner's group, NOT null (T176 change of shape).
        self.assertEqual(res.data["group"], self.owner_group.id)
        self.assertEqual(res.data["group_name"], "Owner Group")
        # No personal override yet → my_group fields are null.
        self.assertIsNone(res.data["my_group"])
        self.assertIsNone(res.data["my_group_name"])

    def test_recipient_sees_owner_group_and_own_my_group_after_override(self):
        UserStockGroup.objects.create(user=self.recipient, stock=self.stock, group=self.recip_group)
        self.client.force_authenticate(user=self.recipient)
        res = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertEqual(res.status_code, 200)
        # owner's group is unchanged by the recipient's override.
        self.assertEqual(res.data["group"], self.owner_group.id)
        self.assertEqual(res.data["group_name"], "Owner Group")
        # The personal override surfaces in my_group / my_group_name.
        self.assertEqual(res.data["my_group"], self.recip_group.id)
        self.assertEqual(res.data["my_group_name"], "Recip Group")

    def test_owner_group_unaffected_by_recipient_override(self):
        UserStockGroup.objects.create(user=self.recipient, stock=self.stock, group=self.recip_group)
        self.client.force_authenticate(user=self.owner)
        res = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["group"], self.owner_group.id)
        # Owner never sees a recipient's override.
        self.assertIsNone(res.data["my_group"])

    # ── PATCH my-group ─────────────────────────────────────────────

    def test_recipient_can_set_group(self):
        self.client.force_authenticate(user=self.recipient)
        res = self.client.patch(
            f"/api/stock/{self.stock.id}/my-group/",
            {"group": self.recip_group.id},
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        # ``group`` still reflects the owner's; ``my_group`` carries the new override.
        self.assertEqual(res.data["group"], self.owner_group.id)
        self.assertEqual(res.data["my_group"], self.recip_group.id)
        self.assertTrue(
            UserStockGroup.objects.filter(user=self.recipient, stock=self.stock, group=self.recip_group).exists()
        )

    def test_recipient_can_clear_group(self):
        UserStockGroup.objects.create(user=self.recipient, stock=self.stock, group=self.recip_group)
        self.client.force_authenticate(user=self.recipient)
        res = self.client.patch(f"/api/stock/{self.stock.id}/my-group/", {"group": None}, format="json")
        self.assertEqual(res.status_code, 200)
        # ``group`` (owner's) is unaffected; only ``my_group`` is cleared.
        self.assertEqual(res.data["group"], self.owner_group.id)
        self.assertIsNone(res.data["my_group"])

    def test_recipient_cannot_use_other_users_group(self):
        other_group = StockGroup.objects.create(user=self.owner, name="Owner Private")
        self.client.force_authenticate(user=self.recipient)
        res = self.client.patch(
            f"/api/stock/{self.stock.id}/my-group/",
            {"group": other_group.id},
            format="json",
        )
        self.assertEqual(res.status_code, 400)

    def test_owner_my_group_updates_stock_group(self):
        new_group = StockGroup.objects.create(user=self.owner, name="New Owner Group")
        self.client.force_authenticate(user=self.owner)
        res = self.client.patch(
            f"/api/stock/{self.stock.id}/my-group/",
            {"group": new_group.id},
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        self.stock.refresh_from_db()
        self.assertEqual(self.stock.group, new_group)

    def test_my_group_not_accessible_to_non_shared_user(self):
        stranger = User.objects.create_user("stranger2", password="pw", email="stranger2@example.com")
        self.client.force_authenticate(user=stranger)
        res = self.client.patch(f"/api/stock/{self.stock.id}/my-group/", {"group": None}, format="json")
        self.assertEqual(res.status_code, 404)


# ── Contact Removal Cascade ─────────────────────────────────────────────────


class ContactRemovalCascadeTest(APITestCase):
    def setUp(self):
        self.alice = User.objects.create_user(username="alice", password="pass", email="alice@example.com")
        self.bob = User.objects.create_user(username="bob", password="pass", email="bob@example.com")
        self.alice.contacts.add(self.bob)

        self.alice_routine = make_routine(self.alice, name="Alice routine")
        self.alice_routine.shared_with.add(self.bob)
        self.alice_stock = make_stock(self.alice, name="Alice stock")
        self.alice_stock.shared_with.add(self.bob)

        self.bob_routine = make_routine(self.bob, name="Bob routine")
        self.bob_routine.shared_with.add(self.alice)
        self.bob_stock = make_stock(self.bob, name="Bob stock")
        self.bob_stock.shared_with.add(self.alice)

    def test_remove_contact_cascades_shared_with(self):
        self.client.force_authenticate(user=self.alice)
        response = self.client.delete(f"/api/auth/contacts/{self.bob.pk}/")
        self.assertEqual(response.status_code, 204)

        # Bob removed from Alice's shared items
        self.assertFalse(self.alice_routine.shared_with.filter(pk=self.bob.pk).exists())
        self.assertFalse(self.alice_stock.shared_with.filter(pk=self.bob.pk).exists())

        # Alice removed from Bob's shared items
        self.assertFalse(self.bob_routine.shared_with.filter(pk=self.alice.pk).exists())
        self.assertFalse(self.bob_stock.shared_with.filter(pk=self.alice.pk).exists())


# ── validate_stock relaxation ──────────────────────────────────────────────


class ValidateStockSharedTest(APITestCase):
    def setUp(self):
        self.alice = User.objects.create_user(username="alice", password="pass", email="alice@example.com")
        self.bob = User.objects.create_user(username="bob", password="pass", email="bob@example.com")
        self.carol = User.objects.create_user(username="carol", password="pass", email="carol@example.com")
        self.alice.contacts.add(self.bob)
        self.stock = make_stock(self.alice, name="Shared stock")
        self.stock.shared_with.add(self.bob)

    def test_create_routine_with_own_stock(self):
        self.client.force_authenticate(user=self.alice)
        response = self.client.post(
            "/api/routines/",
            {"name": "My routine", "interval_hours": 24, "stock": self.stock.pk},
            format="json",
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["stock"], self.stock.pk)

    def test_create_routine_with_shared_stock(self):
        self.client.force_authenticate(user=self.bob)
        response = self.client.post(
            "/api/routines/",
            {"name": "Bob routine", "interval_hours": 24, "stock": self.stock.pk},
            format="json",
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["stock"], self.stock.pk)

    def test_create_routine_with_unshared_stock_rejected(self):
        self.client.force_authenticate(user=self.carol)
        response = self.client.post(
            "/api/routines/",
            {"name": "Carol routine", "interval_hours": 24, "stock": self.stock.pk},
            format="json",
        )
        self.assertEqual(response.status_code, 400)


# ── m2m_changed signal: unlink routines on unshare ─────────────────────────


class UnlinkRoutinesOnUnshareTest(TestCase):
    def setUp(self):
        self.alice = make_user("alice")
        self.bob = make_user("bob")
        self.carol = make_user("carol")
        self.stock = make_stock(self.alice, name="Shared stock")
        self.stock.shared_with.set([self.bob, self.carol])
        # Bob has a routine pointing to Alice's stock
        self.bob_routine = make_routine(self.bob, name="Bob routine", stock=self.stock)
        # Carol has a routine pointing to Alice's stock
        self.carol_routine = make_routine(self.carol, name="Carol routine", stock=self.stock)
        # Alice has her own routine on the same stock
        self.alice_routine = make_routine(self.alice, name="Alice routine", stock=self.stock)

    def test_remove_user_unlinks_their_routines(self):
        self.stock.shared_with.remove(self.bob)
        self.bob_routine.refresh_from_db()
        self.assertIsNone(self.bob_routine.stock)

    def test_remove_user_does_not_touch_owner_routines(self):
        self.stock.shared_with.remove(self.bob)
        self.alice_routine.refresh_from_db()
        self.assertEqual(self.alice_routine.stock, self.stock)

    def test_remove_user_does_not_touch_other_shared_users(self):
        self.stock.shared_with.remove(self.bob)
        self.carol_routine.refresh_from_db()
        self.assertEqual(self.carol_routine.stock, self.stock)

    def test_clear_shared_with_unlinks_all_non_owner_routines(self):
        self.stock.shared_with.clear()
        self.bob_routine.refresh_from_db()
        self.carol_routine.refresh_from_db()
        self.alice_routine.refresh_from_db()
        self.assertIsNone(self.bob_routine.stock)
        self.assertIsNone(self.carol_routine.stock)
        self.assertEqual(self.alice_routine.stock, self.stock)


# ── Stock depletion estimation ─────────────────────────────────────────────


class StockDepletionSerializerTest(TestCase):
    def setUp(self):
        self.alice = make_user("alice")
        self.bob = make_user("bob")

    def _get_stock_data(self, stock):
        """Serialize a stock through the API queryset to get prefetched data."""
        from datetime import timedelta as _td

        from django.db.models import Prefetch
        from django.utils import timezone as _tz

        consumptions_window_start = _tz.now() - _td(days=60)
        qs = (
            Stock.objects.filter(pk=stock.pk)
            .select_related("group", "user")
            .prefetch_related(
                "lots",
                "shared_with",
                Prefetch(
                    "routines",
                    queryset=Routine.objects.filter(is_active=True).select_related("user"),
                    to_attr="active_routines",
                ),
                Prefetch(
                    "consumptions",
                    queryset=StockConsumption.objects.filter(created_at__gte=consumptions_window_start),
                    to_attr="recent_consumptions",
                ),
            )
        )
        return StockSerializer(qs.first()).data

    def test_no_active_routines_returns_null(self):
        stock = make_stock(self.alice)
        make_lot(stock, quantity=20)
        data = self._get_stock_data(stock)
        self.assertIsNone(data["estimated_depletion_date"])
        self.assertIsNone(data["daily_consumption_own"])
        self.assertIsNone(data["daily_consumption_shared"])

    def test_single_own_routine_daily_consumption(self):
        stock = make_stock(self.alice)
        make_lot(stock, quantity=20)
        make_routine(self.alice, name="Daily", interval_hours=24, stock=stock)
        data = self._get_stock_data(stock)
        self.assertEqual(data["daily_consumption_own"], 1.0)
        self.assertIsNone(data["daily_consumption_shared"])

    def test_depletion_date_correct(self):
        stock = make_stock(self.alice)
        make_lot(stock, quantity=20)
        # 24h interval, stock_usage=1 → 1/day → 20 days
        make_routine(self.alice, name="Daily", interval_hours=24, stock=stock)
        data = self._get_stock_data(stock)
        expected = date.today() + timedelta(days=20)
        self.assertEqual(data["estimated_depletion_date"], expected)

    def test_depletion_date_with_stock_usage_gt_1(self):
        stock = make_stock(self.alice)
        make_lot(stock, quantity=20)
        r = make_routine(self.alice, name="Double", interval_hours=24, stock=stock)
        r.stock_usage = 2
        r.save()
        data = self._get_stock_data(stock)
        # 2/day → 20/2 = 10 days
        self.assertEqual(data["daily_consumption_own"], 2.0)
        expected = date.today() + timedelta(days=10)
        self.assertEqual(data["estimated_depletion_date"], expected)

    def test_own_and_shared_consumption(self):
        stock = make_stock(self.alice)
        make_lot(stock, quantity=80)
        stock.shared_with.add(self.bob)
        # Alice: 24h, usage=2 → 2/day own
        r1 = make_routine(self.alice, name="Alice daily", interval_hours=24, stock=stock)
        r1.stock_usage = 2
        r1.save()
        # Bob: 24h, usage=1 → 1/day shared
        make_routine(self.bob, name="Bob daily", interval_hours=24, stock=stock)
        data = self._get_stock_data(stock)
        self.assertEqual(data["daily_consumption_own"], 2.0)
        self.assertEqual(data["daily_consumption_shared"], 1.0)
        # Total 3/day → 80/3 = 26 days (floor)
        expected = date.today() + timedelta(days=26)
        self.assertEqual(data["estimated_depletion_date"], expected)

    def test_quantity_zero_with_consumption(self):
        stock = make_stock(self.alice)
        # No lots → quantity_available = 0
        make_routine(self.alice, name="Daily", interval_hours=24, stock=stock)
        data = self._get_stock_data(stock)
        self.assertEqual(data["estimated_depletion_date"], date.today())
        # qty_available == 0 → severity 'critical' regardless of consumption rate (T164).
        self.assertEqual(data["stock_severity"], "critical")

    def test_inactive_routine_not_counted(self):
        stock = make_stock(self.alice)
        make_lot(stock, quantity=20)
        make_routine(self.alice, name="Active", interval_hours=24, stock=stock)
        make_routine(self.alice, name="Inactive", interval_hours=24, stock=stock, is_active=False)
        data = self._get_stock_data(stock)
        # Only the active routine counts: 1/day
        self.assertEqual(data["daily_consumption_own"], 1.0)
        expected = date.today() + timedelta(days=20)
        self.assertEqual(data["estimated_depletion_date"], expected)

    def test_multiple_routines_accumulate(self):
        stock = make_stock(self.alice)
        make_lot(stock, quantity=48)
        # 12h interval → 2/day, 24h interval → 1/day = 3/day total
        make_routine(self.alice, name="Twice daily", interval_hours=12, stock=stock)
        make_routine(self.alice, name="Once daily", interval_hours=24, stock=stock)
        data = self._get_stock_data(stock)
        self.assertEqual(data["daily_consumption_own"], 3.0)
        expected = date.today() + timedelta(days=16)
        self.assertEqual(data["estimated_depletion_date"], expected)

    # ── Direct-consumption estimate (T141) ────────────────────────────────

    def _make_consumption(self, stock, days_ago, hours_ago=0, consumed_by=None, quantity=1):
        """Create a StockConsumption with an explicit timestamp offset.

        Both `created_at` and `client_created_at` are anchored to the same
        point — post-T152 the depletion window queries by `client_created_at`,
        so the functional time must reflect the test scenario.
        """
        timestamp = timezone.now() - timedelta(days=days_ago, hours=hours_ago)
        return StockConsumption.objects.create(
            stock=stock,
            consumed_by=consumed_by,
            quantity=quantity,
            created_at=timestamp,
            client_created_at=timestamp,
        )

    def test_no_routine_no_direct_consumption_returns_null(self):
        """Stock without routines and without direct consumptions: all None,
        is_estimated=False."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=20)
        data = self._get_stock_data(stock)
        self.assertIsNone(data["estimated_depletion_date"])
        self.assertIsNone(data["daily_consumption_own"])
        self.assertIsNone(data["daily_consumption_shared"])
        self.assertFalse(data["depletion_is_estimated"])

    def test_no_routine_only_recent_consumptions_no_trigger(self):
        """Stock without routines, ≥1u in last 30d but 0u in prev 30d:
        trigger fails → no estimate."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=20)
        # 2 consumptions in last 30 days only.
        self._make_consumption(stock, days_ago=5, consumed_by=self.alice)
        self._make_consumption(stock, days_ago=18, consumed_by=self.alice)
        data = self._get_stock_data(stock)
        self.assertIsNone(data["estimated_depletion_date"])
        self.assertIsNone(data["daily_consumption_own"])
        self.assertIsNone(data["daily_consumption_shared"])
        self.assertFalse(data["depletion_is_estimated"])

    def test_no_routine_with_trigger_estimates_depletion(self):
        """Stock without routines, trigger met (≥1 unit in each half):
        daily rate = total / 60, depletion calculated, is_estimated=True."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=60)
        # 2u in last 30d, 1u in prev 30d → 3u total over 60d → 0.05/day.
        self._make_consumption(stock, days_ago=5, consumed_by=self.alice)
        self._make_consumption(stock, days_ago=18, consumed_by=self.alice)
        self._make_consumption(stock, days_ago=40, consumed_by=self.alice)
        data = self._get_stock_data(stock)
        self.assertTrue(data["depletion_is_estimated"])
        self.assertEqual(data["daily_consumption_own"], 0.05)
        self.assertIsNone(data["daily_consumption_shared"])
        # 60 / 0.05 = 1200 days
        expected = date.today() + timedelta(days=1200)
        self.assertEqual(data["estimated_depletion_date"], expected)

    def test_routine_plus_direct_consumption_combines(self):
        """Stock with a daily routine AND trigger met for directs: rates sum,
        depletion uses combined total, is_estimated=True."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=63)
        # Routine: 1/day own.
        make_routine(self.alice, name="Daily", interval_hours=24, stock=stock)
        # Directs: 3u over 60d → 0.05/day own.
        self._make_consumption(stock, days_ago=5, consumed_by=self.alice)
        self._make_consumption(stock, days_ago=18, consumed_by=self.alice)
        self._make_consumption(stock, days_ago=40, consumed_by=self.alice)
        data = self._get_stock_data(stock)
        self.assertTrue(data["depletion_is_estimated"])
        self.assertEqual(data["daily_consumption_own"], 1.05)
        self.assertIsNone(data["daily_consumption_shared"])
        # 63 / 1.05 = 60 days exact
        expected = date.today() + timedelta(days=60)
        self.assertEqual(data["estimated_depletion_date"], expected)

    def test_direct_consumption_split_own_vs_shared(self):
        """Owner consumes some units, recipient consumes others: split lands
        on `_own` (owner's units) vs `_shared` (everyone else's)."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=120)
        stock.shared_with.add(self.bob)
        # Alice (owner): 2u last_month + 1u prev_month → 3u → 0.05/day own.
        self._make_consumption(stock, days_ago=5, consumed_by=self.alice)
        self._make_consumption(stock, days_ago=18, consumed_by=self.alice)
        self._make_consumption(stock, days_ago=40, consumed_by=self.alice)
        # Bob (recipient): 1u last_month + 1u prev_month → 2u → ~0.033/day shared.
        self._make_consumption(stock, days_ago=10, consumed_by=self.bob)
        self._make_consumption(stock, days_ago=45, consumed_by=self.bob)
        data = self._get_stock_data(stock)
        self.assertTrue(data["depletion_is_estimated"])
        self.assertEqual(data["daily_consumption_own"], 0.05)
        self.assertEqual(data["daily_consumption_shared"], 0.03)
        # Total ≈ 0.083/day; floor(120 / 0.083) = 1440 days
        expected = date.today() + timedelta(days=floor(120 / (0.05 + 2 / 60)))
        self.assertEqual(data["estimated_depletion_date"], expected)

    def test_api_returns_depletion_fields(self):
        """Verify the fields appear in a real API GET /stock/ response."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=30)
        make_routine(self.alice, name="Daily", interval_hours=24, stock=stock)
        client = self.client
        from rest_framework.test import APIClient

        client = APIClient()
        client.force_authenticate(user=self.alice)
        response = client.get("/api/stock/")
        self.assertEqual(response.status_code, 200)
        stock_data = response.json()["results"][0]
        self.assertIn("estimated_depletion_date", stock_data)
        self.assertIn("depletion_is_estimated", stock_data)
        self.assertIn("daily_consumption_own", stock_data)
        self.assertIn("daily_consumption_shared", stock_data)
        self.assertIn("stock_severity", stock_data)
        self.assertIn("expiry_severity", stock_data)
        self.assertEqual(stock_data["daily_consumption_own"], 1.0)
        # Routine-only path → not estimated.
        self.assertFalse(stock_data["depletion_is_estimated"])
        expected = date.today() + timedelta(days=30)
        self.assertEqual(stock_data["estimated_depletion_date"], expected.isoformat())

    # ── stock_severity (T104) ────────────────────────────────────────────────

    def test_stock_severity_critical_when_quantity_zero(self):
        """qty_available == 0 → 'critical' (T164: replaces the old 'out')."""
        stock = make_stock(self.alice)
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "critical")

    def test_stock_severity_low_when_quantity_one(self):
        """qty == 1 → 'low'."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=1)
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "low")

    def test_stock_severity_low_when_quantity_two(self):
        """qty == 2 → 'low' (boundary)."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=2)
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "low")

    def test_stock_severity_ok_when_quantity_three_no_consumption(self):
        """qty == 3 without active routines → 'ok' (neither qty nor consumption rule)."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=3)
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "ok")

    def test_stock_severity_ok_when_quantity_high_no_consumption(self):
        """qty == 50 without consumption → 'ok'."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=50)
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "ok")

    def test_stock_severity_low_when_qty_three_weekly_consumption(self):
        """qty == 3 with a weekly routine → depletion in 21 days < 30 → 'low' via consumption rule.

        This is the canonical case the consumption branch is meant to catch:
        a 3-unit weekly medication looks fine on quantity alone but the user
        is one week from running out.
        """
        stock = make_stock(self.alice)
        make_lot(stock, quantity=3)
        make_routine(self.alice, name="Weekly", interval_hours=168, stock=stock)
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "low")

    def test_stock_severity_low_when_qty_ten_daily_consumption(self):
        """qty == 10 with a daily routine → depletion in 10 days → 'low'."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=10)
        make_routine(self.alice, name="Daily", interval_hours=24, stock=stock)
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "low")

    def test_stock_severity_ok_when_qty_high_slow_consumption(self):
        """qty == 50 with one consumption every 240h (10 days)
        → depletion in 500 days → 'ok'."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=50)
        make_routine(self.alice, name="Slow", interval_hours=240, stock=stock)
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "ok")

    def test_stock_severity_ok_when_inactive_routine_consumes_stock(self):
        """An inactive routine does NOT count toward depletion → 'ok'
        even though it would consume rapidly if active."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=10)
        make_routine(self.alice, name="Disabled", interval_hours=24, stock=stock, is_active=False)
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "ok")

    # ── stock_severity rewrite (T164) ───────────────────────────────────────
    # New 3-tier model: 'ok' / 'low' / 'critical'. Tipo 1 = no consumption
    # estimate (depletion_date is None); Tipo 2 = with estimate.

    def _backdate_lot(self, lot, days_in_past):
        """Bypass `StockLotSerializer.validate_expiry_date` to set a past date."""
        StockLot.objects.filter(pk=lot.pk).update(expiry_date=date.today() - timedelta(days=days_in_past))

    # — Tipo 1: no consumption estimate —

    def test_severity_critical_when_only_lot_is_expired(self):
        """1 lot of 5 ud, all expired → quantity_available == 0 → critical."""
        stock = make_stock(self.alice)
        lot = make_lot(stock, quantity=5, expiry_date=date.today() + timedelta(days=10))
        self._backdate_lot(lot, days_in_past=1)
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "critical")

    def test_severity_low_tipo1_when_only_soon_lots_no_healthy(self):
        """5 ud all expiring in 10 days, no estimation → qty_healthy=0 < 3 → low."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=5, expiry_date=date.today() + timedelta(days=10))
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "low")

    def test_severity_ok_tipo1_when_three_healthy(self):
        """3 ud healthy, no estimation → qty_healthy=3 ≥ 3 → ok."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=3, expiry_date=date.today() + timedelta(days=200))
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "ok")

    def test_severity_low_tipo1_two_healthy_plus_five_soon(self):
        """qty_healthy=2 < 3 even though qty_available=7 → low."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=2, expiry_date=date.today() + timedelta(days=200))
        make_lot(stock, quantity=5, expiry_date=date.today() + timedelta(days=10))
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "low")

    def test_severity_ok_tipo1_three_healthy_plus_two_expired(self):
        """qty_healthy=3 (≥ 3) wins → ok despite expired sibling lot."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=3, expiry_date=date.today() + timedelta(days=200))
        expired = make_lot(stock, quantity=2, expiry_date=date.today() + timedelta(days=10))
        self._backdate_lot(expired, days_in_past=2)
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "ok")

    # — Tipo 2: depletion present —

    def test_severity_critical_tipo2_depletion_six_days(self):
        """qty=6 + 1/day → depletion_date in 6d → days_left < 7 → critical."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=6)
        make_routine(self.alice, name="Daily", interval_hours=24, stock=stock)
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "critical")

    def test_severity_low_tipo2_depletion_seven_days_boundary(self):
        """qty=7 + 1/day → days_left=7 → low (boundary `< 7` is strict)."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=7)
        make_routine(self.alice, name="Daily", interval_hours=24, stock=stock)
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "low")

    def test_severity_low_tipo2_depletion_twentynine_days_boundary(self):
        """qty=29 + 1/day → days_left=29 → low (boundary `< 30` is strict)."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=29)
        make_routine(self.alice, name="Daily", interval_hours=24, stock=stock)
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "low")

    def test_severity_ok_tipo2_depletion_thirty_days_boundary(self):
        """qty=30 + 1/day → days_left=30 → ok (`< 30` is strict; 30 falls into ok)."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=30)
        make_routine(self.alice, name="Daily", interval_hours=24, stock=stock)
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "ok")

    def test_severity_ok_tipo2_depletion_far_future(self):
        """qty=100 + 1/day → days_left=100 → ok."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=100)
        make_routine(self.alice, name="Daily", interval_hours=24, stock=stock)
        data = self._get_stock_data(stock)
        self.assertEqual(data["stock_severity"], "ok")

    def test_severity_tipo2_uses_quantity_available_not_total(self):
        """10 ud non-expired + 5 ud expired + 1/day → depletion=today+10d → low.

        This test is the regression that motivated T164: with the old
        contract, depletion would have been 15d → ok, masking the fact
        that 5 ud are physically there but unusable.
        """
        stock = make_stock(self.alice)
        make_lot(stock, quantity=10, expiry_date=date.today() + timedelta(days=200))
        expired = make_lot(stock, quantity=5, expiry_date=date.today() + timedelta(days=10))
        self._backdate_lot(expired, days_in_past=2)
        make_routine(self.alice, name="Daily", interval_hours=24, stock=stock)
        data = self._get_stock_data(stock)
        # quantity_total=15, quantity_available=10. Depletion is computed on 10 → 10 days.
        self.assertEqual(data["estimated_depletion_date"], date.today() + timedelta(days=10))
        self.assertEqual(data["stock_severity"], "low")

    def test_severity_tipo2_expiry_does_not_bubble_into_stock_severity(self):
        """30 ud all expiring in 5 days, 1/day → depletion=today+30d → ok.

        Documents the no-worst-of-two contract: stock-level severity is
        derived purely from quantity_available + depletion. The fact
        that lots will expire before they are consumed surfaces ONLY in
        the per-lot icon tint (frontend), never in `stock_severity`.
        """
        stock = make_stock(self.alice)
        make_lot(stock, quantity=30, expiry_date=date.today() + timedelta(days=5))
        make_routine(self.alice, name="Daily", interval_hours=24, stock=stock)
        data = self._get_stock_data(stock)
        # quantity_available=30 (the lot is soon, not expired) → 30 days → ok.
        self.assertEqual(data["stock_severity"], "ok")
        self.assertEqual(data["expiry_severity"], "soon")  # legacy field still flips

    def test_consumption_data_uses_quantity_available_for_depletion(self):
        """Regression: 15 total (10 healthy + 5 expired) + 1/day → depletion at +10d, NOT +15d."""
        stock = make_stock(self.alice)
        make_lot(stock, quantity=10, expiry_date=date.today() + timedelta(days=200))
        expired = make_lot(stock, quantity=5, expiry_date=date.today() + timedelta(days=10))
        self._backdate_lot(expired, days_in_past=2)
        make_routine(self.alice, name="Daily", interval_hours=24, stock=stock)
        data = self._get_stock_data(stock)
        self.assertEqual(data["estimated_depletion_date"], date.today() + timedelta(days=10))


# ── updated_at on mutable child models ─────────────────────────────────────


class UpdatedAtFieldsTest(APITestCase):
    """
    Tracks that `updated_at` is auto-bumped on save for the newly-annotated
    models and is exposed read-only in GET responses so clients can use it
    as an ETag for If-Unmodified-Since (see T020).
    """

    def setUp(self):
        self.user = make_user("alice")
        self.client.force_authenticate(user=self.user)

    # model-level auto_now
    def test_routine_entry_updated_at_bumps_on_save(self):
        routine = make_routine(self.user)
        entry = RoutineEntry.objects.create(routine=routine, notes="first")
        before = entry.updated_at
        entry.notes = "second"
        entry.save()
        entry.refresh_from_db()
        self.assertGreater(entry.updated_at, before)

    def test_stock_lot_updated_at_bumps_on_save(self):
        stock = make_stock(self.user)
        lot = make_lot(stock, quantity=5)
        before = lot.updated_at
        lot.quantity = 3
        lot.save()
        lot.refresh_from_db()
        self.assertGreater(lot.updated_at, before)

    def test_stock_consumption_updated_at_bumps_on_save(self):
        stock = make_stock(self.user)
        consumption = StockConsumption.objects.create(stock=stock, quantity=1, notes="n1")
        before = consumption.updated_at
        consumption.notes = "edited"
        consumption.save()
        consumption.refresh_from_db()
        self.assertGreater(consumption.updated_at, before)

    # API exposure
    def test_routine_entries_endpoint_returns_updated_at(self):
        routine = make_routine(self.user)
        RoutineEntry.objects.create(routine=routine, notes="hi")
        response = self.client.get(f"/api/routines/{routine.id}/entries/")
        self.assertEqual(response.status_code, 200)
        results = response.json()
        # The endpoint may return a list or paginated results; handle both.
        entries = results.get("results", results) if isinstance(results, dict) else results
        self.assertGreater(len(entries), 0)
        self.assertIn("updated_at", entries[0])
        self.assertIsNotNone(entries[0]["updated_at"])

    def test_stock_lot_post_response_includes_updated_at(self):
        stock = make_stock(self.user)
        response = self.client.post(f"/api/stock/{stock.id}/lots/", {"quantity": 8, "lot_number": "L-1"})
        self.assertEqual(response.status_code, 201)
        self.assertIsNotNone(response.json()["updated_at"])

    def test_a_lot_cannot_be_edited(self):
        # A lot is deleted, not edited: PATCH and PUT are not offered, and the lot stays as it was.
        stock = make_stock(self.user)
        lot = make_lot(stock, quantity=10, lot_number="L-1")
        for method in (self.client.patch, self.client.put):
            response = method(f"/api/stock/{stock.id}/lots/{lot.id}/", {"quantity": 8}, format="json")
            self.assertEqual(response.status_code, 405)
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 10)

    def test_stock_consumption_list_includes_updated_at(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=5)
        # Trigger consumption via API so the endpoint builds a real object
        response = self.client.post(
            f"/api/stock/{stock.id}/consume/",
            {"quantity": 2, "notes": "t"},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        consumption_list = self.client.get("/api/stock-consumptions/")
        self.assertEqual(consumption_list.status_code, 200)
        results = consumption_list.json()
        items = results.get("results", results) if isinstance(results, dict) else results
        self.assertGreater(len(items), 0)
        self.assertIn("updated_at", items[0])


# ── Optimistic locking — integration per viewset ───────────────────────────


class OptimisticLockingIntegrationTest(APITestCase):
    """
    Exercises each ModelViewSet with a stale If-Unmodified-Since header and
    asserts the mixin short-circuits the update to 412 without writing.
    """

    STALE_HEADER = "Wed, 01 Jan 2020 00:00:00 GMT"

    def setUp(self):
        self.user = make_user("alice")
        self.client.force_authenticate(user=self.user)

    def _current_header(self, instance):
        return instance.updated_at.strftime("%a, %d %b %Y %H:%M:%S GMT")

    # Routine
    def test_patch_routine_with_stale_header_returns_412(self):
        routine = make_routine(self.user)
        response = self.client.patch(
            f"/api/routines/{routine.id}/",
            {"name": "Changed"},
            HTTP_IF_UNMODIFIED_SINCE=self.STALE_HEADER,
        )
        self.assertEqual(response.status_code, 412)
        body = response.json()
        self.assertEqual(body["error"], "conflict")
        self.assertIn("current", body)
        self.assertEqual(body["current"]["id"], routine.id)
        routine.refresh_from_db()
        self.assertNotEqual(routine.name, "Changed")

    def test_patch_routine_with_current_header_succeeds(self):
        routine = make_routine(self.user)
        response = self.client.patch(
            f"/api/routines/{routine.id}/",
            {"name": "Changed"},
            HTTP_IF_UNMODIFIED_SINCE=self._current_header(routine),
        )
        self.assertEqual(response.status_code, 200)
        routine.refresh_from_db()
        self.assertEqual(routine.name, "Changed")

    # Stock
    def test_patch_stock_with_stale_header_returns_412(self):
        stock = make_stock(self.user)
        response = self.client.patch(
            f"/api/stock/{stock.id}/",
            {"name": "Changed"},
            HTTP_IF_UNMODIFIED_SINCE=self.STALE_HEADER,
        )
        self.assertEqual(response.status_code, 412)
        self.assertEqual(response.json()["error"], "conflict")
        stock.refresh_from_db()
        self.assertNotEqual(stock.name, "Changed")

    def test_delete_stock_with_stale_header_returns_412(self):
        stock = make_stock(self.user)
        response = self.client.delete(
            f"/api/stock/{stock.id}/",
            HTTP_IF_UNMODIFIED_SINCE=self.STALE_HEADER,
        )
        self.assertEqual(response.status_code, 412)
        self.assertTrue(Stock.objects.filter(pk=stock.pk).exists())

    # StockLot
    def test_delete_stock_lot_with_stale_header_returns_412(self):
        stock = make_stock(self.user)
        lot = make_lot(stock, quantity=10, lot_number="L-1")
        response = self.client.delete(
            f"/api/stock/{stock.id}/lots/{lot.id}/",
            HTTP_IF_UNMODIFIED_SINCE=self.STALE_HEADER,
        )
        self.assertEqual(response.status_code, 412)
        self.assertEqual(response.json()["error"], "conflict")
        self.assertTrue(StockLot.objects.filter(pk=lot.pk).exists())

    # RoutineEntry (notes PATCH)
    def test_patch_routine_entry_with_stale_header_returns_412(self):
        routine = make_routine(self.user)
        entry = RoutineEntry.objects.create(routine=routine, notes="original")
        response = self.client.patch(
            f"/api/entries/{entry.id}/",
            {"notes": "edited"},
            HTTP_IF_UNMODIFIED_SINCE=self.STALE_HEADER,
        )
        self.assertEqual(response.status_code, 412)
        entry.refresh_from_db()
        self.assertEqual(entry.notes, "original")

    # StockConsumption (notes PATCH)
    def test_patch_stock_consumption_with_stale_header_returns_412(self):
        stock = make_stock(self.user)
        consumption = StockConsumption.objects.create(stock=stock, quantity=1, notes="original")
        response = self.client.patch(
            f"/api/stock-consumptions/{consumption.id}/",
            {"notes": "edited"},
            HTTP_IF_UNMODIFIED_SINCE=self.STALE_HEADER,
        )
        self.assertEqual(response.status_code, 412)
        consumption.refresh_from_db()
        self.assertEqual(consumption.notes, "original")


# ── client_created_at on log + consume ──────────────────────────────────────


class ClientCreatedAtTest(APITestCase):
    """
    Both /api/routines/{id}/log/ and /api/stock/{id}/consume/ accept an
    optional `client_created_at` so entries synced after an offline stretch
    reflect the real action time. Skew validation is controlled by
    OFFLINE_MAX_CLIENT_TIMESTAMP_SKEW_SECONDS.
    """

    def setUp(self):
        self.user = make_user("alice")
        self.client.force_authenticate(user=self.user)

    # ── /log/ endpoint ──────────────────────────────────────────────────────
    def test_log_without_client_created_at_defaults_to_server_now(self):
        """When the client doesn't send `client_created_at` the server fills
        it with `now()` (admin / direct-API path). The field is never NULL —
        see docs/plans/client-time-as-source-of-truth.md."""
        routine = make_routine(self.user)
        response = self.client.post(f"/api/routines/{routine.id}/log/", {})
        self.assertEqual(response.status_code, 201)
        entry = routine.entries.get()
        self.assertIsNotNone(entry.client_created_at)
        self.assertAlmostEqual(entry.client_created_at.timestamp(), timezone.now().timestamp(), delta=5)
        self.assertAlmostEqual(entry.created_at.timestamp(), timezone.now().timestamp(), delta=5)

    def test_log_with_client_created_at_stores_it(self):
        routine = make_routine(self.user)
        action_time = timezone.now() - timedelta(hours=2)
        response = self.client.post(
            f"/api/routines/{routine.id}/log/",
            {"client_created_at": action_time.isoformat()},
            format="json",
        )
        self.assertEqual(response.status_code, 201)
        entry = routine.entries.get()
        self.assertIsNotNone(entry.client_created_at)
        self.assertAlmostEqual(entry.client_created_at.timestamp(), action_time.timestamp(), delta=2)
        # created_at remains server-side (sync time), independent of client_created_at
        self.assertGreater(entry.created_at, entry.client_created_at)

    def test_log_without_skew_setting_accepts_old_timestamp(self):
        routine = make_routine(self.user)
        one_year_ago = timezone.now() - timedelta(days=365)
        response = self.client.post(
            f"/api/routines/{routine.id}/log/",
            {"client_created_at": one_year_ago.isoformat()},
            format="json",
        )
        self.assertEqual(response.status_code, 201)

    @override_settings(OFFLINE_MAX_CLIENT_TIMESTAMP_SKEW_SECONDS=24 * 60 * 60)
    def test_log_with_skew_within_limit_accepts(self):
        routine = make_routine(self.user)
        ok = timezone.now() - timedelta(hours=23)
        response = self.client.post(
            f"/api/routines/{routine.id}/log/",
            {"client_created_at": ok.isoformat()},
            format="json",
        )
        self.assertEqual(response.status_code, 201)

    @override_settings(OFFLINE_MAX_CLIENT_TIMESTAMP_SKEW_SECONDS=24 * 60 * 60)
    def test_log_with_skew_over_limit_returns_400(self):
        routine = make_routine(self.user)
        too_old = timezone.now() - timedelta(hours=25)
        response = self.client.post(
            f"/api/routines/{routine.id}/log/",
            {"client_created_at": too_old.isoformat()},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("client_created_at", response.json())

    # ── a device clock running ahead ────────────────────────────────────────
    def test_log_from_a_clock_running_ahead_is_dated_now(self):
        routine = make_routine(self.user)
        before = timezone.now()
        response = self.client.post(
            f"/api/routines/{routine.id}/log/",
            {"client_created_at": (before + timedelta(days=1)).isoformat()},
            format="json",
        )
        self.assertEqual(response.status_code, 201)
        stored = routine.entries.get().client_created_at
        self.assertGreaterEqual(stored, before)
        self.assertLessEqual(stored, timezone.now())

    def test_consume_from_a_clock_running_ahead_is_dated_now(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=5)
        before = timezone.now()
        response = self.client.post(
            f"/api/stock/{stock.id}/consume/",
            {"quantity": 1, "client_created_at": (before + timedelta(hours=3)).isoformat()},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        stored = stock.consumptions.get().client_created_at
        self.assertGreaterEqual(stored, before)
        self.assertLessEqual(stored, timezone.now())

    def test_opening_a_bottle_from_a_clock_running_ahead_is_dated_now(self):
        stock = Stock.objects.create(user=self.user, name="Drops", kind=Stock.Kind.CONTAINER)
        make_lot(stock, quantity=1)
        before = timezone.now()
        response = self.client.post(
            f"/api/stock/{stock.id}/containers/",
            {"client_created_at": (before + timedelta(days=2)).isoformat()},
            format="json",
        )
        self.assertEqual(response.status_code, 201)
        bottle = OpenContainer.objects.get(pk=response.json()["container_id"])
        self.assertLessEqual(bottle.consumption.client_created_at, timezone.now())
        self.assertLessEqual(bottle.level_set_at, timezone.now())
        self.assertLessEqual(LevelReading.objects.get(stock=stock).recorded_at, timezone.now())
        self.assertLessEqual(bottle.opened_on, timezone.now().astimezone(ZoneInfo(self.user.timezone)).date())

    @override_settings(OFFLINE_MAX_CLIENT_TIMESTAMP_SKEW_SECONDS=60)
    def test_a_time_ahead_beyond_the_skew_is_still_refused(self):
        routine = make_routine(self.user)
        response = self.client.post(
            f"/api/routines/{routine.id}/log/",
            {"client_created_at": (timezone.now() + timedelta(hours=1)).isoformat()},
            format="json",
        )
        self.assertEqual(response.status_code, 400)

    # ── next_due_at uses effective time ─────────────────────────────────────
    def test_next_due_at_uses_client_created_at_when_present(self):
        routine = make_routine(self.user, interval_hours=8)
        past_action = timezone.now() - timedelta(hours=7)
        response = self.client.post(
            f"/api/routines/{routine.id}/log/",
            {"client_created_at": past_action.isoformat()},
            format="json",
        )
        self.assertEqual(response.status_code, 201)
        routine.refresh_from_db()
        expected_due = past_action + timedelta(hours=8)
        self.assertAlmostEqual(
            routine.next_due_at().timestamp(),
            expected_due.timestamp(),
            delta=5,
        )

    def test_next_due_at_uses_server_default_when_client_omits_timestamp(self):
        """When the client omits client_created_at the server fills both
        timestamps with `now()`, so `next_due_at` is `now + interval`."""
        routine = make_routine(self.user, interval_hours=8)
        response = self.client.post(f"/api/routines/{routine.id}/log/", {})
        self.assertEqual(response.status_code, 201)
        routine.refresh_from_db()
        entry = routine.entries.get()
        self.assertAlmostEqual(
            routine.next_due_at().timestamp(),
            (entry.client_created_at + timedelta(hours=8)).timestamp(),
            delta=1,
        )

    # ── /consume/ endpoint ──────────────────────────────────────────────────
    def test_consume_without_client_created_at_defaults_to_server_now(self):
        """When the client doesn't send `client_created_at` the server fills
        it with `now()` (admin / direct-API path). The field is never NULL."""
        stock = make_stock(self.user)
        make_lot(stock, quantity=5)
        response = self.client.post(f"/api/stock/{stock.id}/consume/", {"quantity": 1}, format="json")
        self.assertEqual(response.status_code, 200)
        consumption = stock.consumptions.get()
        self.assertIsNotNone(consumption.client_created_at)
        self.assertAlmostEqual(consumption.client_created_at.timestamp(), timezone.now().timestamp(), delta=5)

    def test_consume_with_client_created_at_stores_it(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=5)
        action_time = timezone.now() - timedelta(hours=3)
        response = self.client.post(
            f"/api/stock/{stock.id}/consume/",
            {"quantity": 1, "client_created_at": action_time.isoformat()},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        consumption = stock.consumptions.get()
        self.assertIsNotNone(consumption.client_created_at)
        self.assertAlmostEqual(consumption.client_created_at.timestamp(), action_time.timestamp(), delta=2)

    @override_settings(OFFLINE_MAX_CLIENT_TIMESTAMP_SKEW_SECONDS=60)
    def test_consume_with_skew_over_limit_returns_400(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=5)
        too_old = timezone.now() - timedelta(hours=2)
        response = self.client.post(
            f"/api/stock/{stock.id}/consume/",
            {"quantity": 1, "client_created_at": too_old.isoformat()},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("client_created_at", response.json())

    def test_last_entry_at_in_serializer_uses_effective_time(self):
        routine = make_routine(self.user, interval_hours=8)
        past_action = timezone.now() - timedelta(hours=3)
        self.client.post(
            f"/api/routines/{routine.id}/log/",
            {"client_created_at": past_action.isoformat()},
            format="json",
        )
        response = self.client.get(f"/api/routines/{routine.id}/")
        self.assertEqual(response.status_code, 200)
        last_entry_at = response.json()["last_entry_at"]
        # Should match client_created_at (past), not server created_at (now)
        self.assertAlmostEqual(
            timezone.datetime.fromisoformat(last_entry_at.replace("Z", "+00:00")).timestamp(),
            past_action.timestamp(),
            delta=2,
        )

    # ── API exposure ────────────────────────────────────────────────────────
    def test_entries_endpoint_exposes_client_created_at(self):
        routine = make_routine(self.user)
        action_time = timezone.now() - timedelta(hours=1)
        self.client.post(
            f"/api/routines/{routine.id}/log/",
            {"client_created_at": action_time.isoformat()},
            format="json",
        )
        response = self.client.get(f"/api/routines/{routine.id}/entries/")
        self.assertEqual(response.status_code, 200)
        results = response.json()
        entries = results.get("results", results) if isinstance(results, dict) else results
        self.assertEqual(len(entries), 1)
        self.assertIn("client_created_at", entries[0])
        self.assertIsNotNone(entries[0]["client_created_at"])


class StockConsumeLotsMethodTests(TestCase):
    """Unit tests for `Stock.consume_lots()` model method (T126)."""

    def setUp(self):
        self.user = make_user()
        self.stock = make_stock(self.user, name="Pills")
        # Relative to today: fixed dates expired with the calendar, and expired
        # lots are never consumed (T124).
        self.lot1 = make_lot(self.stock, quantity=3, expiry_date=date.today() + timedelta(days=30), lot_number="A")
        self.lot2 = make_lot(self.stock, quantity=2, expiry_date=date.today() + timedelta(days=60), lot_number="B")

    def test_consume_lots_with_valid_selections(self):
        """Explicit lot_selections decrement each lot and return one dict per consumed lot."""
        result = self.stock.consume_lots(
            quantity=5,
            lot_selections=[
                {"lot_id": self.lot1.id, "quantity": 3},
                {"lot_id": self.lot2.id, "quantity": 2},
            ],
        )
        self.assertEqual(len(result), 2)
        # Both lots are now depleted; the post_save signal deletes them.
        self.assertFalse(StockLot.objects.filter(pk=self.lot1.pk).exists())
        self.assertFalse(StockLot.objects.filter(pk=self.lot2.pk).exists())
        # Returned dicts carry the canonical shape.
        self.assertEqual(result[0]["lot_number"], "A")
        self.assertEqual(result[0]["expiry_date"], self.lot1.expiry_date.isoformat())
        self.assertEqual(result[0]["quantity"], 3)
        self.assertEqual(result[1]["lot_number"], "B")
        self.assertEqual(result[1]["quantity"], 2)

    def test_consume_lots_vanished_lot_raises_lot_unavailable(self):
        """A selected lot that no longer exists is unavailable, not invalid."""
        gone_id = self.lot2.id
        self.lot2.delete()
        with self.assertRaises(LotUnavailable) as ctx:
            self.stock.consume_lots(
                quantity=2,
                lot_selections=[
                    {"lot_id": self.lot1.id, "quantity": 1},
                    {"lot_id": gone_id, "quantity": 1},
                ],
            )
        self.assertEqual(ctx.exception.lot_ids, [gone_id])
        self.lot1.refresh_from_db()
        self.assertEqual(self.lot1.quantity, 3)

    def test_consume_lots_foreign_lot_wins_over_vanished_one(self):
        """With a lot of another stock in the selection the request is invalid, whatever else is gone."""
        foreign_lot = make_lot(make_stock(self.user, name="Other"), quantity=4)
        gone_id = self.lot2.id
        self.lot2.delete()
        with self.assertRaises(InvalidLotSelection) as ctx:
            self.stock.consume_lots(
                quantity=2,
                lot_selections=[
                    {"lot_id": foreign_lot.id, "quantity": 1},
                    {"lot_id": gone_id, "quantity": 1},
                ],
            )
        self.assertEqual(ctx.exception.reason, "One or more lot_ids are invalid.")

    def test_consume_lots_total_mismatch_raises(self):
        """Selections summing != quantity raise the domain error, not a DRF one."""
        with self.assertRaises(InvalidLotSelection) as ctx:
            self.stock.consume_lots(
                quantity=5,
                lot_selections=[{"lot_id": self.lot1.id, "quantity": 3}],
            )
        self.assertEqual(ctx.exception.reason, "Total quantity must equal quantity.")
        # No lot was decremented (atomic rollback).
        self.lot1.refresh_from_db()
        self.assertEqual(self.lot1.quantity, 3)

    def test_consume_lots_invalid_lot_id_raises(self):
        """A lot_id not belonging to this stock raises the domain error."""
        other_stock = make_stock(self.user, name="Other")
        foreign_lot = make_lot(other_stock, quantity=10)
        with self.assertRaises(InvalidLotSelection) as ctx:
            self.stock.consume_lots(
                quantity=1,
                lot_selections=[{"lot_id": foreign_lot.id, "quantity": 1}],
            )
        self.assertEqual(ctx.exception.reason, "One or more lot_ids are invalid.")
        # Original lots untouched.
        self.lot1.refresh_from_db()
        self.lot2.refresh_from_db()
        self.assertEqual(self.lot1.quantity, 3)
        self.assertEqual(self.lot2.quantity, 2)

    def test_consume_lots_fefo_fallback(self):
        """With lot_selections=None, FEFO consumes the earliest-expiry lot first."""
        # Add a third lot with no expiry — must be consumed last.
        no_expiry_lot = make_lot(self.stock, quantity=4, lot_number="C")
        result = self.stock.consume_lots(quantity=2)
        self.assertEqual(len(result), 1)
        # lot1 (today + 30) is the earliest expiry, so it is consumed first.
        self.lot1.refresh_from_db()
        self.assertEqual(self.lot1.quantity, 1)
        # lot2 and the no-expiry lot are untouched.
        self.lot2.refresh_from_db()
        no_expiry_lot.refresh_from_db()
        self.assertEqual(self.lot2.quantity, 2)
        self.assertEqual(no_expiry_lot.quantity, 4)
        self.assertEqual(result[0]["lot_number"], "A")
        self.assertEqual(result[0]["quantity"], 2)

    def test_consume_lots_fefo_insufficient_raises_and_rolls_back(self):
        """FEFO asking for more than the stock holds raises, and every lot keeps its quantity.

        Before T057 it drained the lots and returned the 5 units it found as if
        the 6 asked for had been consumed.
        """
        with self.assertRaises(InsufficientStock) as ctx:
            self.stock.consume_lots(quantity=6)
        self.assertEqual(ctx.exception.requested, 6)
        self.assertEqual(ctx.exception.available, 5)
        self.lot1.refresh_from_db()
        self.lot2.refresh_from_db()
        self.assertEqual(self.lot1.quantity, 3)
        self.assertEqual(self.lot2.quantity, 2)

    def test_consume_lots_explicit_insufficient_lot_raises_and_rolls_back(self):
        """A selection larger than its lot raises instead of being clipped to the lot."""
        with self.assertRaises(InsufficientStock) as ctx:
            self.stock.consume_lots(
                quantity=5,
                lot_selections=[
                    {"lot_id": self.lot1.id, "quantity": 2},
                    {"lot_id": self.lot2.id, "quantity": 3},
                ],
            )
        self.assertEqual(ctx.exception.requested, 3)
        self.assertEqual(ctx.exception.available, 2)
        # lot1 was decremented before lot2 failed; the atomic block undoes it.
        self.lot1.refresh_from_db()
        self.lot2.refresh_from_db()
        self.assertEqual(self.lot1.quantity, 3)
        self.assertEqual(self.lot2.quantity, 2)

    def test_consume_lots_duplicate_lot_id_raises(self):
        """The model rejects a repeated lot_id itself, for callers that skip the serializer."""
        with self.assertRaises(InvalidLotSelection) as ctx:
            self.stock.consume_lots(
                quantity=4,
                lot_selections=[
                    {"lot_id": self.lot1.id, "quantity": 2},
                    {"lot_id": self.lot1.id, "quantity": 2},
                ],
            )
        self.assertEqual(ctx.exception.reason, "Duplicate lot_id in selection.")
        self.lot1.refresh_from_db()
        self.assertEqual(self.lot1.quantity, 3)

    def test_consume_lots_negative_selection_raises(self):
        """A negative selection cannot offset a larger one to fake the total."""
        with self.assertRaises(InvalidLotSelection) as ctx:
            self.stock.consume_lots(
                quantity=2,
                lot_selections=[
                    {"lot_id": self.lot1.id, "quantity": 3},
                    {"lot_id": self.lot2.id, "quantity": -1},
                ],
            )
        self.assertEqual(ctx.exception.reason, "Selection quantities must not be negative.")
        self.lot1.refresh_from_db()
        self.lot2.refresh_from_db()
        self.assertEqual(self.lot1.quantity, 3)
        self.assertEqual(self.lot2.quantity, 2)

    def test_consume_lots_skips_zero_qty_in_selections(self):
        """A selection with quantity=0 is skipped (no decrement, no entry in result)."""
        result = self.stock.consume_lots(
            quantity=3,
            lot_selections=[
                {"lot_id": self.lot1.id, "quantity": 3},
                {"lot_id": self.lot2.id, "quantity": 0},
            ],
        )
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["lot_number"], "A")
        # lot2 untouched.
        self.lot2.refresh_from_db()
        self.assertEqual(self.lot2.quantity, 2)

    def test_consume_lots_fefo_zero_quantity_is_noop(self):
        """FEFO with quantity=0 returns an empty list and does not touch any lot."""
        result = self.stock.consume_lots(quantity=0)
        self.assertEqual(result, [])
        self.lot1.refresh_from_db()
        self.lot2.refresh_from_db()
        self.assertEqual(self.lot1.quantity, 3)
        self.assertEqual(self.lot2.quantity, 2)


class ClientCreatedAtQueryRefactorTest(APITestCase):
    """Regression coverage for T152.

    After the seed-time backfill in T151, business-logic queries read the
    user's functional time (`client_created_at`), not the server-arrival
    time (`created_at`). These tests exercise the divergent-timestamp
    case — i.e. a row that synced after the user really performed the
    action — to prove every refactored site picks the right answer.
    """

    def setUp(self):
        self.user = make_user("alice")
        self.client.force_authenticate(user=self.user)

    def test_last_entry_uses_client_created_at_not_server_arrival(self):
        """A late-night offline log synced after midnight UTC must still be
        reported as the most recent entry, even though its `created_at`
        is the smallest of the bunch."""
        routine = make_routine(self.user, interval_hours=8)
        now = timezone.now()

        # entry_old: action 5 minutes ago, server arrival 10 seconds ago.
        # entry_new: action 2 hours in the FUTURE (user logged it now and
        #            the user's wall clock is ahead of the server), server
        #            arrival 30 seconds ago — landed BEFORE entry_old in
        #            server time.
        old = RoutineEntry.objects.create(routine=routine, completed_by=self.user)
        new = RoutineEntry.objects.create(routine=routine, completed_by=self.user)
        RoutineEntry.objects.filter(pk=old.pk).update(
            created_at=now - timedelta(seconds=10),
            client_created_at=now - timedelta(minutes=5),
        )
        RoutineEntry.objects.filter(pk=new.pk).update(
            created_at=now - timedelta(seconds=30),
            client_created_at=now + timedelta(hours=2),
        )
        # Re-fetch so the cached _last_entry is invalidated.
        routine = Routine.objects.get(pk=routine.pk)

        last = routine.last_entry()
        self.assertEqual(last.pk, new.pk, msg="last_entry() must follow client_created_at, not created_at")

    def test_consumption_window_excludes_entries_whose_action_predates_window(self):
        """A consumption synced today but whose user-time is older than the
        depletion window must NOT count toward depletion math."""
        stock = make_stock(self.user)
        make_lot(stock, quantity=99)
        now = timezone.now()
        # Window is 60 days (DIRECT_CONSUMPTION_WINDOW_DAYS in serializers).
        cutoff = now - timedelta(days=60)

        # Recently-arrived row, but the user did it 70 days ago (offline-then-
        # eventually-synced). Should be filtered out.
        old_action = StockConsumption.objects.create(stock=stock, consumed_by=self.user, quantity=1)
        StockConsumption.objects.filter(pk=old_action.pk).update(
            created_at=now - timedelta(hours=1),
            client_created_at=cutoff - timedelta(days=10),
        )

        recent = list(stock.consumptions.filter(client_created_at__gte=cutoff))
        self.assertNotIn(old_action, recent, msg="consumption window must filter by client_created_at")

    def test_entry_date_range_filter_uses_client_created_at(self):
        """Filtering entries by `?date_from / ?date_to` must match the user's
        local action date, not the server-arrival date."""
        routine = make_routine(self.user)
        now = timezone.now()
        # The entry: arrived "today" on the server, but the user did it
        # "yesterday". A query that asks for "yesterday only" must include
        # this entry.
        entry = RoutineEntry.objects.create(routine=routine, completed_by=self.user)
        yesterday = (now - timedelta(days=1)).date()
        RoutineEntry.objects.filter(pk=entry.pk).update(
            created_at=now,
            client_created_at=now - timedelta(days=1),
        )

        response = self.client.get(
            "/api/entries/",
            {"date_from": yesterday.isoformat(), "date_to": yesterday.isoformat()},
        )
        self.assertEqual(response.status_code, 200)
        data = response.json()
        ids = [row["id"] for row in data.get("results", data)]
        self.assertIn(entry.id, ids, msg="date_from/date_to must filter by client_created_at")

    def test_consumption_date_range_filter_uses_client_created_at(self):
        """Same as the entries case for the stock-consumptions list endpoint:
        the `date_from / date_to` query params must filter by the user's
        action date (`client_created_at`), not the server-arrival date."""
        stock = make_stock(self.user)
        make_lot(stock, quantity=5)
        now = timezone.now()
        consumption = StockConsumption.objects.create(stock=stock, consumed_by=self.user, quantity=1)
        yesterday = (now - timedelta(days=1)).date()
        StockConsumption.objects.filter(pk=consumption.pk).update(
            created_at=now,
            client_created_at=now - timedelta(days=1),
        )

        response = self.client.get(
            "/api/stock-consumptions/",
            {"date_from": yesterday.isoformat(), "date_to": yesterday.isoformat()},
        )
        self.assertEqual(response.status_code, 200)
        data = response.json()
        ids = [row["id"] for row in data.get("results", data)]
        self.assertIn(consumption.id, ids, msg="date_from/date_to must filter by client_created_at")


class QueryBudgetTests(APITestCase):
    """Regression tests against N+1 in list endpoints.

    Each test asserts that the number of queries served by a list endpoint
    is bounded by a small constant — independent of the number of items.
    The budget reflects a single SELECT for the listing plus one query per
    declared `prefetch_related` / `select_related` join, plus the paginator
    count and any auth lookups DRF performs.

    `test_routines_list_budget_holds_when_dataset_doubles` is the constancy
    safety net: the same budget must apply with 5 routines and with 10
    routines. If the budget grows with N, an N+1 has slipped in.

    Numbers below were captured on Django 5 + DRF 3.15 against the dev
    PostgreSQL container after T173 introduced the `stock__lots` prefetch
    and made `Stock.quantity*` prefetch-aware. If a future Django/DRF
    upgrade shifts a constant overhead, the budgets can be retuned — but
    a delta proportional to the dataset size must be diagnosed, not papered
    over.
    """

    BUDGET_ROUTINES_LIST = 5
    # 7 → 8 in T094: the `pins` prefetch backing `is_pinned`. One query for the
    # whole page, not one per row — `UserStockPinTest` pins several stocks and
    # asserts the total is unchanged.
    # 8 → 10 in T236: the `open_containers` and `level_readings` prefetches of
    # container stocks. One query each for the whole page, whatever the kind.
    BUDGET_STOCK_LIST = 10
    BUDGET_DASHBOARD = 4
    BUDGET_ENTRIES_LIST = 2
    BUDGET_STOCK_CONSUMPTIONS_LIST = 2

    @classmethod
    def setUpTestData(cls):
        cls.user = make_user(username="qb")
        cls._seed_routines(cls.user, count=5, offset=0)

    @classmethod
    def _seed_routines(cls, user, count, offset):
        """Create `count` routines, each with a distinct stock (3 lots) and 5 entries.

        Also creates a StockConsumption per stock so the consumptions list
        endpoint has data. Used both in setUpTestData and in the constancy
        test (which doubles the dataset at runtime).
        """
        for i in range(count):
            idx = offset + i
            stock = Stock.objects.create(user=user, name=f"qb-stock-{idx}")
            # Mix of lots: with lot_number, with expiry, plain.
            StockLot.objects.create(stock=stock, quantity=10, lot_number=f"L{idx}A")
            StockLot.objects.create(
                stock=stock,
                quantity=5,
                lot_number=f"L{idx}B",
                expiry_date=date.today() + timedelta(days=90),
            )
            StockLot.objects.create(stock=stock, quantity=2)
            routine = Routine.objects.create(
                user=user,
                name=f"qb-r-{idx}",
                interval_hours=24,
                stock=stock,
            )
            for j in range(5):
                entry = RoutineEntry.objects.create(routine=routine)
                ts = timezone.now() - timedelta(hours=j + 1)
                RoutineEntry.objects.filter(pk=entry.pk).update(
                    created_at=ts,
                    client_created_at=ts,
                )
            StockConsumption.objects.create(stock=stock, consumed_by=user, quantity=1)

    def setUp(self):
        super().setUp()
        self.client.force_authenticate(self.user)

    def test_routines_list_query_count_is_constant(self):
        """GET /api/routines/ stays under BUDGET_ROUTINES_LIST.

        Budget breakdown (~5):
        - 1 SELECT count for the paginator
        - 1 SELECT routines (with select_related stock+user)
        - 1 prefetch entries (latest, _prefetched_entries)
        - 1 prefetch shared_with
        - 1 prefetch stock__lots
        """
        with self.assertNumQueries(self.BUDGET_ROUTINES_LIST):
            response = self.client.get("/api/routines/")
        self.assertEqual(response.status_code, 200)

    def test_stock_list_query_count_is_constant(self):
        """GET /api/stock/ stays under BUDGET_STOCK_LIST.

        StockViewSet.get_queryset prefetches lots, shared_with,
        active_routines, recent_consumptions, group_overrides and pins — the
        budget reflects that optimisation, one query per prefetch plus the
        listing and the paginator.
        """
        with self.assertNumQueries(self.BUDGET_STOCK_LIST):
            response = self.client.get("/api/stock/")
        self.assertEqual(response.status_code, 200)

    def test_dashboard_query_count_is_constant(self):
        """GET /api/dashboard/ stays under BUDGET_DASHBOARD.

        dashboard() is unpaginated, so no count query — fewer total than
        the routines list endpoint despite serializing the same shape.
        """
        with self.assertNumQueries(self.BUDGET_DASHBOARD):
            response = self.client.get("/api/dashboard/")
        self.assertEqual(response.status_code, 200)

    def test_entries_list_query_count_is_constant(self):
        """GET /api/entries/ stays under BUDGET_ENTRIES_LIST."""
        with self.assertNumQueries(self.BUDGET_ENTRIES_LIST):
            response = self.client.get("/api/entries/")
        self.assertEqual(response.status_code, 200)

    def test_stock_consumptions_list_query_count_is_constant(self):
        """GET /api/stock-consumptions/ stays under BUDGET_STOCK_CONSUMPTIONS_LIST."""
        with self.assertNumQueries(self.BUDGET_STOCK_CONSUMPTIONS_LIST):
            response = self.client.get("/api/stock-consumptions/")
        self.assertEqual(response.status_code, 200)

    def test_routines_list_budget_holds_when_dataset_doubles(self):
        """The N+1 canary: doubling the dataset must not change the budget.

        If this test ever fails with a higher number of queries, a new
        SerializerMethodField has been introduced that does not consume
        the existing prefetches. Trace the offender via
        `CaptureQueriesContext` and either add a prefetch or rewrite the
        method to consume an existing one.
        """
        self._seed_routines(self.user, count=5, offset=5)
        with self.assertNumQueries(self.BUDGET_ROUTINES_LIST):
            response = self.client.get("/api/routines/")
        self.assertEqual(response.status_code, 200)
        # Sanity: response must include the new routines, otherwise we'd be
        # measuring an empty page that trivially fits any budget.
        body = response.json()
        results = body.get("results", body)
        self.assertGreaterEqual(len(results), 10)


class SparseFieldsTests(APITestCase):
    """drf-flex-fields ``?fields=`` and ``?omit=`` behaviour (T175).

    Verifies that the migration to ``FlexFieldsModelSerializer`` does NOT
    change the default response shape, and that the new query-string
    parameters work as expected for both detail and list endpoints.
    Also pins the ``OptimisticLockingMixin`` 412 carve-out: a conflict
    payload must always carry the full resource even when the original
    request asked for sparse fields.
    """

    @classmethod
    def setUpTestData(cls):
        cls.user = make_user(username="sf")
        cls.stock = make_stock(cls.user, name="sf-stock")
        make_lot(cls.stock, quantity=5)
        cls.routine = make_routine(cls.user, name="sf-routine", stock=cls.stock)

    def setUp(self):
        super().setUp()
        self.client.force_authenticate(self.user)

    def test_default_routine_response_unchanged(self):
        """No `?fields` / `?omit` → shape identical to pre-T175 (sanity)."""
        response = self.client.get(f"/api/routines/{self.routine.pk}/")
        self.assertEqual(response.status_code, 200)
        keys = set(response.json().keys())
        self.assertIn("name", keys)
        self.assertIn("user_timezone", keys)
        self.assertIn("is_due", keys)
        self.assertIn("stock_quantity_available", keys)

    def test_fields_param_filters_response(self):
        response = self.client.get(f"/api/routines/{self.routine.pk}/?fields=id,name")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(set(response.json().keys()), {"id", "name"})

    def test_omit_param_excludes_fields(self):
        response = self.client.get(f"/api/routines/{self.routine.pk}/?omit=is_due,is_overdue")
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertNotIn("is_due", body)
        self.assertNotIn("is_overdue", body)
        self.assertIn("name", body)
        # Other "convenience" siblings still ride along — only the named
        # fields are dropped, not the entire convenience family.
        self.assertIn("hours_until_due", body)

    def test_fields_with_unknown_field_silently_ignored(self):
        """drf-flex-fields silently drops names that don't match a field."""
        response = self.client.get(f"/api/routines/{self.routine.pk}/?fields=id,name,does_not_exist")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(set(response.json().keys()), {"id", "name"})

    def test_stock_list_with_omit(self):
        response = self.client.get(
            "/api/stock/?omit=lots,quantity_soon,quantity_healthy,quantity_expired",
        )
        self.assertEqual(response.status_code, 200)
        body = response.json()
        results = body["results"] if "results" in body else body
        self.assertGreaterEqual(len(results), 1)
        sample = results[0]
        self.assertNotIn("lots", sample)
        self.assertNotIn("quantity_soon", sample)
        self.assertNotIn("quantity_healthy", sample)
        self.assertNotIn("quantity_expired", sample)
        # quantity_available is NOT in the omit list, so it stays.
        self.assertIn("quantity_available", sample)

    def test_412_conflict_payload_ignores_sparse_fields(self):
        """Optimistic-locking conflict must always return the full resource.

        The mixin neutralises any ``?fields=``/``?omit=`` from the URL when
        building the 412 payload, so ``current`` is never partial. Pinned
        here against regression in either ``OptimisticLockingMixin`` or
        drf-flex-fields.
        """
        # Build a stale If-Unmodified-Since header (1970) that always conflicts
        # against the freshly-saved stock's updated_at.
        response = self.client.patch(
            f"/api/stock/{self.stock.pk}/?fields=id,name",
            {"name": "renamed"},
            format="json",
            HTTP_IF_UNMODIFIED_SINCE="Thu, 01 Jan 1970 00:00:00 GMT",
        )
        self.assertEqual(response.status_code, 412)
        body = response.json()
        self.assertEqual(body["error"], "conflict")
        current = body["current"]
        # Even though the request URL asked for ?fields=id,name, the conflict
        # payload includes every field of the StockSerializer. Pick a few
        # fields that are unrelated to id/name and assert presence.
        self.assertIn("user_timezone", current)
        self.assertIn("quantity_available", current)
        self.assertIn("stock_severity", current)
        self.assertIn("shared_with", current)


class UserTimezoneFieldTest(APITestCase):
    """`user_timezone` exposes the owner's IANA timezone (T174).

    The field is the canonical "raw" datum a generic API consumer needs to
    interpret `next_due_at` and `last_entry_at` in local time. It must be
    present on both Routine and Stock detail responses and reflect the
    owner's current `User.timezone` value.
    """

    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(self.user)

    def test_routine_response_includes_user_timezone(self):
        self.user.timezone = "Europe/Madrid"
        self.user.save(update_fields=["timezone"])
        routine = make_routine(self.user, name="r")
        response = self.client.get(f"/api/routines/{routine.pk}/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["user_timezone"], "Europe/Madrid")

    def test_stock_response_includes_user_timezone(self):
        self.user.timezone = "Atlantic/Azores"
        self.user.save(update_fields=["timezone"])
        stock = make_stock(self.user, name="s")
        response = self.client.get(f"/api/stock/{stock.pk}/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["user_timezone"], "Atlantic/Azores")


class SharedStockLotManagementTest(APITestCase):
    """A shared stock's contents belong to whoever shares it.

    Sharing a consumable means a household shares the box: the recipient uses
    it up and restocks it. So every lot verb is open to them — create, edit,
    delete, consume — while the product's own fields stay with the owner
    (`SharedStockProductIdentityTest`).

    Creation used to be the exception, and only by accident: it resolved the
    stock with `user=request.user` while every other verb in the viewset used
    the owner-or-shared filter. The recipient could empty the box and delete
    the row, but not add the one they had just bought. No test defended it, and
    the frontend never believed it — `StockDetailPage` renders the add-lot form
    for guests with a branch of its own. All it produced was a 403 at the end
    of a form the app had invited the user to fill in.
    """

    def setUp(self):
        self.owner = make_user(username="owner")
        self.guest = make_user(username="guest")
        self.stranger = make_user(username="stranger")
        self.stock = make_stock(self.owner, name="Shared item")
        self.stock.shared_with.add(self.guest)
        self.client.force_authenticate(user=self.guest)

    def test_guest_can_add_a_lot(self):
        response = self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 4, "lot_number": "L-1"},
            format="json",
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(self.stock.lots.count(), 1)
        self.assertEqual(self.stock.lots.first().quantity, 4)

    def test_guest_can_add_a_serialised_pack(self):
        response = self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 1, "lot_number": "L-1", "serial_number": "SN-GUEST-1"},
            format="json",
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(self.stock.lots.get().serial_number, "SN-GUEST-1")

    def test_guest_can_delete_a_lot(self):
        lot = make_lot(self.stock, quantity=10)
        deleted = self.client.delete(f"/api/stock/{self.stock.id}/lots/{lot.id}/")
        self.assertEqual(deleted.status_code, 204)
        self.assertEqual(self.stock.lots.count(), 0)

    def test_guest_can_consume(self):
        make_lot(self.stock, quantity=5)
        response = self.client.post(
            f"/api/stock/{self.stock.id}/consume/",
            {"quantity": 2},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.stock.lots.get().quantity, 3)

    def test_stranger_gets_404_rather_than_403(self):
        """A stock you cannot see is indistinguishable from one that is not there.

        The old code answered 403 with the text "Stock item not found." — a
        status and a message contradicting each other, and a 403 confirms the
        row exists to someone who should not know that.
        """
        self.client.force_authenticate(user=self.stranger)
        response = self.client.post(
            f"/api/stock/{self.stock.id}/lots/",
            {"quantity": 1},
            format="json",
        )
        self.assertEqual(response.status_code, 404)
        self.assertEqual(self.stock.lots.count(), 0)

    def test_missing_stock_is_also_404(self):
        response = self.client.post("/api/stock/999999/lots/", {"quantity": 1}, format="json")
        self.assertEqual(response.status_code, 404)


# ── UserStockPin ─────────────────────────────────────────────────────────────


class UserStockPinTest(APITestCase):
    """The pin is per user, and it is a view on the stock, not a property of it."""

    def setUp(self):
        self.owner = make_user("pin_owner", email="pin_owner@example.com")
        self.recipient = make_user("pin_recipient", email="pin_recipient@example.com")
        self.stranger = make_user("pin_stranger", email="pin_stranger@example.com")
        self.owner.contacts.add(self.recipient)
        self.stock = make_stock(self.owner, name="Insulin")
        self.stock.shared_with.add(self.recipient)

    def test_owner_can_pin_and_unpin(self):
        self.client.force_authenticate(self.owner)
        res = self.client.post(f"/api/stock/{self.stock.id}/pin/")
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.data["is_pinned"])

        res = self.client.delete(f"/api/stock/{self.stock.id}/pin/")
        self.assertEqual(res.status_code, 204)
        self.assertFalse(UserStockPin.objects.filter(user=self.owner, stock=self.stock).exists())

    def test_recipient_of_a_shared_stock_can_pin_it(self):
        # The whole reason this is an action and not a field on Stock: stock
        # writes are gated on IsOwner, and a recipient must still be able to
        # pin what was shared with them.
        self.client.force_authenticate(self.recipient)
        res = self.client.post(f"/api/stock/{self.stock.id}/pin/")
        self.assertEqual(res.status_code, 200)
        self.assertTrue(UserStockPin.objects.filter(user=self.recipient, stock=self.stock).exists())

    def test_pin_is_per_user(self):
        UserStockPin.objects.create(user=self.owner, stock=self.stock)

        self.client.force_authenticate(self.recipient)
        res = self.client.get("/api/stock/")
        self.assertEqual(res.status_code, 200)
        self.assertFalse(res.data["results"][0]["is_pinned"])

        self.client.force_authenticate(self.owner)
        res = self.client.get("/api/stock/")
        self.assertTrue(res.data["results"][0]["is_pinned"])

    def test_stranger_gets_404(self):
        self.client.force_authenticate(self.stranger)
        res = self.client.post(f"/api/stock/{self.stock.id}/pin/")
        self.assertEqual(res.status_code, 404)
        self.assertFalse(UserStockPin.objects.filter(stock=self.stock).exists())

    def test_pinning_twice_is_idempotent(self):
        self.client.force_authenticate(self.owner)
        self.client.post(f"/api/stock/{self.stock.id}/pin/")
        res = self.client.post(f"/api/stock/{self.stock.id}/pin/")
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.data["is_pinned"])
        self.assertEqual(UserStockPin.objects.filter(user=self.owner).count(), 1)

    def test_unpinning_something_not_pinned_is_idempotent(self):
        self.client.force_authenticate(self.owner)
        res = self.client.delete(f"/api/stock/{self.stock.id}/pin/")
        self.assertEqual(res.status_code, 204)

    def test_there_is_no_limit_on_pins(self):
        self.client.force_authenticate(self.owner)
        for i in range(6):
            stock = make_stock(self.owner, name=f"Filler {i}")
            self.assertEqual(self.client.post(f"/api/stock/{stock.id}/pin/").status_code, 200)
        self.assertEqual(UserStockPin.objects.filter(user=self.owner).count(), 6)

    def test_pin_deleted_on_unshare(self):
        UserStockPin.objects.create(user=self.recipient, stock=self.stock)
        self.stock.shared_with.remove(self.recipient)
        self.assertFalse(UserStockPin.objects.filter(user=self.recipient, stock=self.stock).exists())

    def test_clearing_shared_with_keeps_the_owners_own_pin(self):
        # post_clear revokes everyone else's access, not the owner's — unlike
        # UserStockGroup, the owner can have a pin of their own to protect.
        UserStockPin.objects.create(user=self.owner, stock=self.stock)
        UserStockPin.objects.create(user=self.recipient, stock=self.stock)

        self.stock.shared_with.clear()
        self.assertTrue(UserStockPin.objects.filter(user=self.owner, stock=self.stock).exists())
        self.assertFalse(UserStockPin.objects.filter(user=self.recipient, stock=self.stock).exists())

    def test_unsharing_one_user_leaves_another_users_pin(self):
        other = make_user("pin_other", email="pin_other@example.com")
        self.owner.contacts.add(other)
        self.stock.shared_with.add(other)
        UserStockPin.objects.create(user=other, stock=self.stock)
        UserStockPin.objects.create(user=self.recipient, stock=self.stock)

        self.stock.shared_with.remove(self.recipient)
        self.assertTrue(UserStockPin.objects.filter(user=other, stock=self.stock).exists())
        self.assertFalse(UserStockPin.objects.filter(user=self.recipient, stock=self.stock).exists())

    def test_deleting_the_stock_removes_its_pins(self):
        UserStockPin.objects.create(user=self.owner, stock=self.stock)
        self.stock.delete()
        self.assertFalse(UserStockPin.objects.filter(user=self.owner).exists())

    def test_listing_stock_does_not_query_per_pin(self):
        """`is_pinned` rides the prefetch: pins must not add queries per row."""
        for i in range(5):
            make_stock(self.owner, name=f"Extra {i}")
        self.client.force_authenticate(self.owner)

        with CaptureQueriesContext(connection) as unpinned:
            res = self.client.get("/api/stock/")
            self.assertEqual(res.status_code, 200)
        baseline = len(unpinned.captured_queries)

        for stock in Stock.objects.filter(user=self.owner)[:4]:
            UserStockPin.objects.create(user=self.owner, stock=stock)

        with CaptureQueriesContext(connection) as pinned:
            res = self.client.get("/api/stock/")
            self.assertEqual(res.status_code, 200)
        self.assertEqual(len(pinned.captured_queries), baseline)
        self.assertEqual(sum(1 for row in res.data["results"] if row["is_pinned"]), 4)


# ── Regulatory data on the stock API (T111) ───────────────────────────────────


def _regulatory_fixture(name):
    import json
    from pathlib import Path

    path = Path(__file__).resolve().parents[1] / "regulatory" / "test_data" / "aemps" / name
    return json.loads(path.read_text(encoding="utf-8"))


def _apply_fiasp(presentation):
    """Store the recorded FIASP answer: active supply problem, no notices."""
    from apps.regulatory import services
    from apps.regulatory.clients import aemps

    data = aemps.parse_presentation(
        "728514",
        _regulatory_fixture("medicamento_728514.json"),
        psuministro=_regulatory_fixture("psuministro_728514.json"),
    )
    return services.apply_presentation(presentation.pk, data)


def _linked_stock(user, code="728514", fetched=True, name="Insulin"):
    """A stock linked to a presentation, as a save through the API leaves it."""
    from apps.regulatory.models import Presentation

    presentation, _ = Presentation.objects.get_or_create(source="aemps", code=code)
    if fetched and code == "728514":
        _apply_fiasp(presentation)
        presentation.refresh_from_db()  # the service wrote through its own locked copy
    stock = Stock.objects.create(
        user=user, name=name, national_code=code, national_code_source="aemps", presentation=presentation
    )
    return stock


class StockNationalCodeValidationTests(APITestCase):
    """`StockSerializer.validate` — one rule per test."""

    NTIN = "08470007285144"  # FIASP: CN 728514.4 inside

    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(self.user)
        self.stock = make_stock(self.user)
        self.url = f"/api/stock/{self.stock.pk}/"

    def patch(self, body):
        return self.client.patch(self.url, body, format="json")

    def test_an_ntin_derives_the_code(self):
        response = self.patch({"gtin": self.NTIN})
        self.assertEqual(response.status_code, 200)
        self.assertEqual((response.data["national_code"], response.data["national_code_source"]), ("728514", "aemps"))

    def test_a_code_contradicting_the_ntin_is_rejected(self):
        response = self.patch({"gtin": self.NTIN, "national_code": "661426"})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["national_code"][0].code, "national_code_mismatch")

    def test_the_same_code_as_the_ntin_is_accepted(self):
        response = self.patch({"gtin": self.NTIN, "national_code": "728514.4"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["national_code"], "728514")

    def test_a_typed_code_without_gtin_is_normalised(self):
        response = self.patch({"national_code": "728514.4"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual((response.data["national_code"], response.data["national_code_source"]), ("728514", "aemps"))

    def test_an_ai_712_value_is_accepted(self):
        # What the scan reconcile sends for a manufacturer-GTIN pack (T112).
        response = self.patch({"gtin": "05705244020856", "national_code": "6614266"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["national_code"], "661426")

    def test_an_invalid_code_is_rejected(self):
        response = self.patch({"national_code": "728514.5"})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["national_code"][0].code, "invalid_national_code")

    def test_clearing_the_gtin_keeps_the_code(self):
        self.patch({"gtin": self.NTIN})
        response = self.patch({"gtin": ""})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["national_code"], "728514")

    def test_an_empty_code_without_gtin_clears_it_and_its_source(self):
        self.patch({"national_code": "728514"})
        response = self.patch({"national_code": ""})
        self.assertEqual(response.status_code, 200)
        self.assertEqual((response.data["national_code"], response.data["national_code_source"]), ("", ""))

    def test_the_source_cannot_be_written(self):
        response = self.patch({"national_code_source": "other"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["national_code_source"], "")

    def test_a_guest_cannot_write_the_code(self):
        guest = make_user(username="guest")
        self.stock.shared_with.add(guest)
        self.client.force_authenticate(guest)
        self.assertEqual(self.patch({"national_code": "728514"}).status_code, 403)


class StockCategoryTests(APITestCase):
    """`Stock.category`: medical or other, and the national code only on medical.

    docs/plans/guided-stock-creation.md. A CN does not make a product a
    medicine (parapharmacy and biocides carry NTINs too), so an `other` stock
    never keeps one, not even one embedded in its GTIN.
    """

    RELEC_NTIN = "08470002121256"  # insect repellent: CN 212125, not in CIMA

    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(self.user)

    def create(self, body):
        return self.client.post("/api/stock/", body, format="json")

    def test_a_medical_stock_keeps_its_code_and_is_linked(self):
        response = self.create({"name": "Insulin", "category": "medical", "national_code": "728514"})
        self.assertEqual(response.status_code, 201)
        stock = Stock.objects.get(pk=response.data["id"])
        self.assertEqual((stock.category, stock.national_code), ("medical", "728514"))
        self.assertEqual(stock.presentation.code, "728514")

    def test_an_other_stock_does_not_derive_a_code_from_an_ntin(self):
        response = self.create({"name": "Relec", "category": "other", "gtin": self.RELEC_NTIN})
        self.assertEqual(response.status_code, 201)
        stock = Stock.objects.get(pk=response.data["id"])
        self.assertEqual((stock.gtin, stock.national_code, stock.national_code_source), (self.RELEC_NTIN, "", ""))
        self.assertIsNone(stock.presentation)

    def test_a_code_sent_with_other_is_dropped_not_refused(self):
        response = self.create({"name": "Filters", "category": "other", "national_code": "934554"})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(Stock.objects.get(pk=response.data["id"]).national_code, "")

    def test_without_a_category_or_a_code_the_stock_is_other(self):
        response = self.create({"name": "Batteries"})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["category"], "other")

    def test_without_a_category_a_code_means_medical(self):
        """An installed PWA that predates the category still sends codes."""
        for body in ({"national_code": "728514"}, {"gtin": self.RELEC_NTIN}):
            with self.subTest(body=body):
                response = self.create({"name": "Old client", **body})
                self.assertEqual(response.status_code, 201)
                self.assertEqual(response.data["category"], "medical")
                self.assertNotEqual(response.data["national_code"], "")

    def test_an_old_client_patching_an_ntin_turns_an_other_stock_medical(self):
        """The inference also holds on PATCH: no category sent, a code sent → medical."""
        stock = Stock.objects.create(user=self.user, name="Relec")
        response = self.client.patch(f"/api/stock/{stock.pk}/", {"gtin": self.RELEC_NTIN}, format="json")
        self.assertEqual(response.status_code, 200)
        stock.refresh_from_db()
        self.assertEqual((stock.category, stock.national_code), ("medical", "212125"))

    def test_switching_to_other_clears_the_code_and_unlinks(self):
        stock = _linked_stock(self.user)
        stock.category = Stock.Category.MEDICAL
        stock.save(update_fields=["category"])
        response = self.client.patch(f"/api/stock/{stock.pk}/", {"category": "other"}, format="json")
        self.assertEqual(response.status_code, 200)
        stock.refresh_from_db()
        self.assertEqual((stock.category, stock.national_code, stock.national_code_source), ("other", "", ""))
        self.assertIsNone(stock.presentation)

    def test_an_edit_that_does_not_touch_the_category_keeps_it(self):
        stock = _linked_stock(self.user)
        stock.category = Stock.Category.MEDICAL
        stock.save(update_fields=["category"])
        response = self.client.patch(f"/api/stock/{stock.pk}/", {"name": "Renamed"}, format="json")
        self.assertEqual(response.status_code, 200)
        stock.refresh_from_db()
        self.assertEqual((stock.category, stock.national_code), ("medical", "728514"))

    def test_an_unknown_category_is_rejected(self):
        response = self.create({"name": "X", "category": "food"})
        self.assertEqual(response.status_code, 400)
        self.assertIn("category", response.data)

    def test_a_container_always_defaults_to_one_per_lot(self):
        response = self.create({"name": "Drops", "kind": "container", "default_lot_quantity": 3})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["default_lot_quantity"], 1)
        response = self.create({"name": "Tablets", "kind": "units", "default_lot_quantity": 3})
        self.assertEqual(response.data["default_lot_quantity"], 3)

    def test_becoming_a_container_sets_one_per_lot(self):
        stock = make_stock(self.user, name="Spray")
        stock.default_lot_quantity = 4
        stock.save(update_fields=["default_lot_quantity"])
        response = self.client.patch(f"/api/stock/{stock.pk}/", {"kind": "container"}, format="json")
        self.assertEqual(response.status_code, 200)
        stock.refresh_from_db()
        self.assertEqual(stock.default_lot_quantity, 1)

    def test_a_shared_user_cannot_change_the_category(self):
        guest = make_user(username="guest")
        stock = make_stock(self.user, name="Shared")
        stock.shared_with.add(guest)
        self.client.force_authenticate(guest)
        response = self.client.patch(f"/api/stock/{stock.pk}/", {"category": "medical"}, format="json")
        self.assertEqual(response.status_code, 403)
        stock.refresh_from_db()
        self.assertEqual(stock.category, "other")
        self.assertEqual(self.client.get(f"/api/stock/{stock.pk}/").data["category"], "other")


class StockCategoryMigrationTest(TransactionTestCase):
    """0025 classifies existing stocks and gives bottles one per lot."""

    before = [("routines", "0024_stock_category")]
    after = [("routines", "0025_stock_category_backfill")]

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.loader.build_graph()
        executor.migrate(executor.loader.graph.leaf_nodes())

    def _migrate(self, target):
        executor = MigrationExecutor(connection)
        executor.migrate(target)
        return MigrationExecutor(connection).loader.project_state(target).apps

    def test_a_code_means_medical_and_bottles_get_one_per_lot(self):
        owner = User.objects.create_user(username="mig-cat", password="pw", email="mig-cat@example.com")
        apps = self._migrate(self.before)
        OldStock = apps.get_model("routines", "Stock")
        coded = OldStock.objects.create(user_id=owner.id, name="Coded", national_code="728514")
        plain = OldStock.objects.create(user_id=owner.id, name="Plain", default_lot_quantity=6)
        bottle = OldStock.objects.create(user_id=owner.id, name="Bottle", kind="container", default_lot_quantity=3)
        apps = self._migrate(self.after)
        rows = {
            row["name"]: (row["category"], row["default_lot_quantity"])
            for row in apps.get_model("routines", "Stock").objects.values("name", "category", "default_lot_quantity")
        }
        self.assertEqual(rows, {"Coded": ("medical", None), "Plain": ("other", 6), "Bottle": ("other", 1)})
        kept = set(apps.get_model("routines", "Stock").objects.values_list("pk", flat=True))
        self.assertEqual(kept, {coded.pk, plain.pk, bottle.pk})


class OpenContainerLevelSetAtMigrationTest(TransactionTestCase):
    """0026 gives the bottles that existed before their last change as the level's time."""

    before = [("routines", "0025_stock_category_backfill")]
    after = [("routines", "0026_opencontainer_level_set_at")]

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.loader.build_graph()
        executor.migrate(executor.loader.graph.leaf_nodes())

    def _migrate(self, target):
        executor = MigrationExecutor(connection)
        executor.migrate(target)
        return MigrationExecutor(connection).loader.project_state(target).apps

    def test_an_existing_bottle_takes_its_last_change(self):
        owner = User.objects.create_user(username="mig-lvl", password="pw", email="mig-lvl@example.com")
        apps = self._migrate(self.before)
        stock = apps.get_model("routines", "Stock").objects.create(user_id=owner.id, name="Drops", kind="container")
        OldContainer = apps.get_model("routines", "OpenContainer")
        bottle = OldContainer.objects.create(stock=stock, opened_on=date.today())
        changed = timezone.now() - timedelta(days=3)
        OldContainer.objects.filter(pk=bottle.pk).update(updated_at=changed)
        apps = self._migrate(self.after)
        self.assertEqual(apps.get_model("routines", "OpenContainer").objects.get(pk=bottle.pk).level_set_at, changed)


class StockRegulatoryLinkTests(APITestCase):
    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(self.user)

    def test_creating_with_an_ntin_links_raises_the_offer_and_enqueues_once(self):
        with (
            patch("apps.regulatory.tasks.fetch_presentation.delay") as delay,
            self.captureOnCommitCallbacks(execute=True),
        ):
            response = self.client.post("/api/stock/", {"name": "Insulin", "gtin": "08470007285144"}, format="json")
        self.assertEqual(response.status_code, 201)
        stock = Stock.objects.get(pk=response.data["id"])
        self.assertIsNotNone(stock.presentation)
        self.assertTrue(stock.name_offer_pending)
        delay.assert_called_once_with(stock.presentation_id)
        self.assertEqual(response.data["regulatory"]["fetch_status"], "pending")
        self.assertTrue(response.data["regulatory"]["name_offer_pending"])

    def test_patching_the_code_links_the_new_presentation(self):
        stock = make_stock(self.user)
        with patch("apps.regulatory.tasks.fetch_presentation.delay"), self.captureOnCommitCallbacks(execute=True):
            response = self.client.patch(f"/api/stock/{stock.pk}/", {"national_code": "661426"}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["regulatory"]["code"], "661426")
        self.assertEqual(response.data["regulatory"]["fetch_status"], "pending")
        stock.refresh_from_db()
        self.assertEqual(stock.presentation.code, "661426")

    def test_a_patch_without_a_code_change_enqueues_nothing(self):
        stock = make_stock(self.user)
        with (
            patch("apps.regulatory.tasks.fetch_presentation.delay") as delay,
            self.captureOnCommitCallbacks(execute=True),
        ):
            response = self.client.patch(f"/api/stock/{stock.pk}/", {"name": "Renamed"}, format="json")
        self.assertEqual(response.status_code, 200)
        delay.assert_not_called()
        self.assertIsNone(response.data["regulatory"])

    def test_the_patch_answer_carries_the_new_updated_at(self):
        stock = make_stock(self.user)
        with patch("apps.regulatory.tasks.fetch_presentation.delay"), self.captureOnCommitCallbacks(execute=True):
            response = self.client.patch(f"/api/stock/{stock.pk}/", {"national_code": "661426"}, format="json")
        stock.refresh_from_db()
        # The client uses it for the next If-Unmodified-Since: it must be the
        # value after the link was saved, not before.
        self.assertEqual(response.data["updated_at"], StockSerializer(stock).data["updated_at"])


class StockRegulatorySummaryTests(APITestCase):
    def setUp(self):
        self.owner = make_user()
        self.stock = _linked_stock(self.owner)
        Stock.objects.filter(pk=self.stock.pk).update(name_offer_pending=True)

    def summary(self, user):
        self.client.force_authenticate(user)
        return self.client.get(f"/api/stock/{self.stock.pk}/").data["regulatory"]

    def test_summary_of_a_fetched_presentation(self):
        summary = self.summary(self.owner)
        self.assertEqual(
            {key: summary[key] for key in ("source", "code", "fetch_status", "marketed", "status", "supply_severity")},
            {
                "source": "aemps",
                "code": "728514",
                "fetch_status": "ok",
                "marketed": True,
                "status": "authorised",
                "supply_severity": "danger",
            },
        )
        self.assertIs(summary["affects_driving"], True)
        self.assertEqual(summary["official_name"], "FIASP 100 UNIDADES/ML PUMPCART SOLUCION INYECTABLE EN CARTUCHO")
        self.assertEqual(summary["display_name"], "AEMPS (CIMA)")
        self.assertEqual(summary["language"], "es")
        self.assertIn("AEMPS", summary["attribution"])
        self.assertIsNotNone(summary["fetched_at"])

    def test_the_owner_sees_the_pending_offer(self):
        self.assertTrue(self.summary(self.owner)["name_offer_pending"])

    def test_a_guest_never_sees_it_pending(self):
        guest = make_user(username="guest")
        self.stock.shared_with.add(guest)
        self.assertFalse(self.summary(guest)["name_offer_pending"])

    def test_the_list_carries_all_the_product_page_shows(self):
        """Nothing of the CIMA card may arrive after the page draws (#237)."""
        self.client.force_authenticate(self.owner)
        [row] = self.client.get("/api/stock/").data["results"]
        detail = self.client.get(f"/api/stock/{self.stock.pk}/regulatory/").data
        for field in ("agency_url", "presentation_name", "supply_problems", "safety_notices"):
            self.assertEqual(row["regulatory"][field], detail[field])
        self.assertEqual([p["native_type"] for p in row["regulatory"]["supply_problems"]], ["1"])
        self.assertTrue(row["regulatory"]["presentation_name"].endswith("5 cartuchos de 1,6 ml"))

    def test_a_pending_presentation_has_no_official_data(self):
        stock = _linked_stock(self.owner, code="661426", name="Ibuprofen")
        self.client.force_authenticate(self.owner)
        summary = self.client.get(f"/api/stock/{stock.pk}/").data["regulatory"]
        self.assertEqual(summary["fetch_status"], "pending")
        self.assertIsNone(summary["official_name"])
        self.assertIsNone(summary["status"])
        self.assertIsNone(summary["affects_driving"])

    def test_an_unknown_source_has_no_client_constants(self):
        from apps.regulatory.models import Presentation

        Presentation.objects.filter(pk=self.stock.presentation_id).update(source="other")
        summary = self.summary(self.owner)
        self.assertIsNone(summary["display_name"])
        self.assertIsNone(summary["attribution"])

    def test_serialising_without_a_request_treats_the_reader_as_owner(self):
        stock = Stock.objects.select_related("presentation__medicine").get(pk=self.stock.pk)
        self.assertTrue(StockSerializer(stock).data["regulatory"]["name_offer_pending"])


class StockRegulatoryDetailTests(APITestCase):
    def setUp(self):
        self.owner = make_user()
        self.client.force_authenticate(self.owner)
        self.stock = _linked_stock(self.owner)
        self.url = f"/api/stock/{self.stock.pk}/regulatory/"

    def test_owner_gets_the_detail(self):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.data["agency_url"], "https://cima.aemps.es/cima/publico/detalle.html?nregistro=1161160012"
        )
        self.assertTrue(response.data["presentation_name"].endswith("5 cartuchos de 1,6 ml"))
        problem = response.data["supply_problems"][0]
        self.assertEqual((problem["native_type"], problem["severity"], problem["active"]), ("1", "danger", True))

    def test_events_come_newest_first_and_at_most_twenty(self):
        from apps.regulatory.models import RegulatoryEvent

        start = timezone.now() - timedelta(days=30)
        for day in range(25):
            RegulatoryEvent.objects.create(
                presentation=self.stock.presentation,
                kind="supply_changed",
                payload={"day": day},
                detected_at=start + timedelta(days=day),
            )
        events = self.client.get(self.url).data["events"]
        self.assertEqual(len(events), 20)
        self.assertEqual([event["payload"]["day"] for event in events], list(range(24, 4, -1)))
        self.assertEqual(set(events[0]), {"kind", "payload", "detected_at"})

    def test_no_events_is_an_empty_list(self):
        self.assertEqual(self.client.get(self.url).data["events"], [])

    def test_a_guest_gets_it_too(self):
        guest = make_user(username="guest")
        self.stock.shared_with.add(guest)
        self.client.force_authenticate(guest)
        self.assertEqual(self.client.get(self.url).status_code, 200)

    def test_a_stranger_gets_404(self):
        self.client.force_authenticate(make_user(username="stranger"))
        self.assertEqual(self.client.get(self.url).status_code, 404)

    def test_a_stock_without_code_answers_no_national_code(self):
        stock = make_stock(self.owner)
        response = self.client.get(f"/api/stock/{stock.pk}/regulatory/")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.data, {"code": "no_national_code"})

    def test_active_problem_first_then_past_ones_newest_first(self):
        from apps.regulatory.models import SupplyProblem

        presentation = self.stock.presentation
        now = timezone.now()
        SupplyProblem.objects.create(
            presentation=presentation, native_type="4", severity="danger", resolved_at=now - timedelta(days=30)
        )
        SupplyProblem.objects.create(
            presentation=presentation, native_type="5", severity="warning", resolved_at=now - timedelta(days=2)
        )
        types = [p["native_type"] for p in self.client.get(self.url).data["supply_problems"]]
        self.assertEqual(types, ["1", "5", "4"])

    def test_safety_notices_newest_first(self):
        from apps.regulatory.models import SafetyNotice

        medicine = self.stock.presentation.medicine
        old = SafetyNotice.objects.create(source="aemps", reference="A", published_on=date(2019, 3, 19))
        new = SafetyNotice.objects.create(source="aemps", reference="B", published_on=date(2026, 9, 16))
        undated = SafetyNotice.objects.create(source="aemps", reference="C")
        medicine.safety_notices.add(old, new, undated)
        references = [n["reference"] for n in self.client.get(self.url).data["safety_notices"]]
        self.assertEqual(references, ["B", "A", "C"])

    def test_a_pending_presentation_has_empty_lists(self):
        stock = _linked_stock(self.owner, code="661426", name="Ibuprofen")
        data = self.client.get(f"/api/stock/{stock.pk}/regulatory/").data
        self.assertEqual((data["agency_url"], data["supply_problems"], data["safety_notices"]), ("", [], []))


@override_settings(REGULATORY_FETCH_ENABLED=True)
class StockRegulatoryRefreshTests(APITestCase):
    def setUp(self):
        self.owner = make_user()
        self.client.force_authenticate(self.owner)
        self.stock = _linked_stock(self.owner)
        self.url = f"/api/stock/{self.stock.pk}/regulatory/refresh/"

    def refresh(self):
        with (
            patch("apps.regulatory.tasks.fetch_presentation.delay") as delay,
            patch("apps.regulatory.tasks.fetch_leaflet.delay") as leaflet_delay,
            self.captureOnCommitCallbacks(execute=True),
        ):
            response = self.client.post(self.url, format="json")
        self.leaflet_delay = leaflet_delay
        return response, delay

    def test_refresh_also_enqueues_a_stored_leaflet(self):
        from apps.regulatory import services

        services.apply_leaflet(self.stock.presentation.medicine_id, None)
        self.refresh()
        self.leaflet_delay.assert_called_once_with(self.stock.presentation.medicine_id)

    def test_a_missing_leaflet_is_left_to_the_presentation_fetch(self):
        self.refresh()
        self.leaflet_delay.assert_not_called()

    def test_a_missing_leaflet_is_fetched_once_per_refresh(self):
        # End to end through the eager presentation task: the refresh and the
        # applied answer must not both enqueue the same leaflet.
        from apps.regulatory.clients import aemps
        from apps.regulatory.models import Presentation

        Presentation.objects.filter(pk=self.stock.presentation_id).update(last_attempt_at=None)
        with (
            patch.object(
                aemps,
                "fetch",
                return_value=aemps.parse_presentation(
                    "728514",
                    _regulatory_fixture("medicamento_728514.json"),
                    psuministro=_regulatory_fixture("psuministro_728514.json"),
                ),
            ),
            patch("apps.regulatory.tasks.fetch_leaflet.delay") as leaflet_delay,
            self.captureOnCommitCallbacks(execute=True),
        ):
            self.assertEqual(self.client.post(self.url, format="json").status_code, 202)
        leaflet_delay.assert_called_once_with(self.stock.presentation.medicine_id)

    def test_a_presentation_without_medicine_enqueues_no_leaflet(self):
        stock = _linked_stock(self.owner, code="661426", fetched=False, name="Pending")
        self.url = f"/api/stock/{stock.pk}/regulatory/refresh/"
        _, delay = self.refresh()
        delay.assert_called_once_with(stock.presentation_id)
        self.leaflet_delay.assert_not_called()

    def test_owner_refresh_enqueues_and_raises_the_offer(self):
        response, delay = self.refresh()
        self.assertEqual(response.status_code, 202)
        delay.assert_called_once_with(self.stock.presentation_id)
        self.assertTrue(response.data["regulatory"]["name_offer_pending"])
        self.stock.refresh_from_db()
        self.assertTrue(self.stock.name_offer_pending)

    def test_an_enqueued_fetch_marks_the_presentation_pending(self):
        from apps.regulatory.models import Presentation

        response, _ = self.refresh()
        self.assertEqual(response.data["regulatory"]["fetch_status"], "pending")
        self.assertEqual(Presentation.objects.get(pk=self.stock.presentation_id).fetch_status, "pending")

    @override_settings(REGULATORY_FETCH_ENABLED=False)
    def test_with_fetching_disabled_nothing_is_marked_or_enqueued(self):
        # Nothing would ever clear a `pending` mark, so none is made.
        response, delay = self.refresh()
        self.assertEqual(response.status_code, 202)
        self.assertEqual(response.data["regulatory"]["fetch_status"], "ok")
        self.assertTrue(response.data["regulatory"]["name_offer_pending"])
        delay.assert_not_called()

    def test_refresh_does_not_touch_updated_at(self):
        before = Stock.objects.get(pk=self.stock.pk).updated_at
        self.refresh()
        self.assertEqual(Stock.objects.get(pk=self.stock.pk).updated_at, before)

    def test_a_second_refresh_within_a_minute_does_not_fetch_again(self):
        from apps.regulatory.models import Presentation

        Presentation.objects.filter(pk=self.stock.presentation_id).update(
            last_attempt_at=timezone.now() - timedelta(seconds=20)
        )
        response, delay = self.refresh()
        self.assertEqual(response.status_code, 202)
        delay.assert_not_called()
        self.assertEqual(response.data["regulatory"]["fetch_status"], "ok")
        self.leaflet_delay.assert_not_called()

    def test_an_older_attempt_fetches_again(self):
        from apps.regulatory.models import Presentation

        Presentation.objects.filter(pk=self.stock.presentation_id).update(
            last_attempt_at=timezone.now() - timedelta(minutes=5)
        )
        _, delay = self.refresh()
        delay.assert_called_once()

    def test_a_guest_cannot_refresh(self):
        guest = make_user(username="guest")
        self.stock.shared_with.add(guest)
        self.client.force_authenticate(guest)
        response, delay = self.refresh()
        self.assertEqual(response.status_code, 403)
        delay.assert_not_called()

    def test_a_stock_without_code_answers_400(self):
        stock = make_stock(self.owner)
        response = self.client.post(f"/api/stock/{stock.pk}/regulatory/refresh/", format="json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data, {"code": "no_national_code"})


class StockRegulatoryNameOfferTests(APITestCase):
    def setUp(self):
        self.owner = make_user()
        self.client.force_authenticate(self.owner)
        self.stock = _linked_stock(self.owner)
        Stock.objects.filter(pk=self.stock.pk).update(name_offer_pending=True)
        self.url = f"/api/stock/{self.stock.pk}/regulatory/name-offer/"

    def answer(self, body):
        return self.client.post(self.url, body, format="json")

    def test_accepting_renames_and_clears_the_offer(self):
        before = Stock.objects.get(pk=self.stock.pk).updated_at
        response = self.answer({"accept": True})
        self.assertEqual(response.status_code, 200)
        stock = Stock.objects.get(pk=self.stock.pk)
        self.assertEqual(stock.name, "FIASP 100 UNIDADES/ML PUMPCART SOLUCION INYECTABLE EN CARTUCHO")
        self.assertFalse(stock.name_offer_pending)
        self.assertGreater(stock.updated_at, before)  # a real edit
        self.assertEqual(response.data["name"], stock.name)

    def test_declining_clears_the_offer_without_editing(self):
        before = Stock.objects.get(pk=self.stock.pk).updated_at
        response = self.answer({"accept": False})
        self.assertEqual(response.status_code, 200)
        stock = Stock.objects.get(pk=self.stock.pk)
        self.assertEqual(stock.name, "Insulin")
        self.assertFalse(stock.name_offer_pending)
        self.assertEqual(stock.updated_at, before)
        self.assertFalse(response.data["regulatory"]["name_offer_pending"])

    def test_accepting_without_an_official_name_is_a_conflict(self):
        stock = _linked_stock(self.owner, code="661426", name="Ibuprofen")
        response = self.client.post(f"/api/stock/{stock.pk}/regulatory/name-offer/", {"accept": True}, format="json")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.data, {"code": "official_name_unavailable"})

    def test_accepting_without_any_code_is_a_conflict(self):
        stock = make_stock(self.owner)
        response = self.client.post(f"/api/stock/{stock.pk}/regulatory/name-offer/", {"accept": True}, format="json")
        self.assertEqual(response.status_code, 409)

    def test_an_invalid_body_is_rejected(self):
        for body in ({}, {"accept": "yes"}, {"accept": 1}):
            with self.subTest(body=body):
                response = self.answer(body)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.data, {"code": "invalid_body"})

    def test_a_guest_cannot_answer(self):
        guest = make_user(username="guest")
        self.stock.shared_with.add(guest)
        self.client.force_authenticate(guest)
        self.assertEqual(self.answer({"accept": True}).status_code, 403)


class StockListRegulatoryQueryBudgetTests(APITestCase):
    """The regulatory summary must not cost a query per stock (T111).

    `presentation__medicine` is a `select_related`. The supply problems and the
    safety notices are two prefetches for the whole page (#237), run only when
    some stock is linked to a medicine.
    """

    BUDGET_LINKED = QueryBudgetTests.BUDGET_STOCK_LIST + 2

    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(self.user)

    def _list_queries(self):
        with CaptureQueriesContext(connection) as ctx:
            response = self.client.get("/api/stock/")
        self.assertEqual(response.status_code, 200)
        return ctx

    def test_more_linked_stocks_add_no_queries(self):
        _linked_stock(self.user)
        one = len(self._list_queries())
        for code in ("661426", "934554", "656538"):
            _linked_stock(self.user, code=code, name=code)
        make_stock(self.user, name="Unlinked")
        self.assertEqual(len(self._list_queries()), one)
        self.assertEqual(one, self.BUDGET_LINKED)

    def test_the_list_never_reads_regulatory_events(self):
        from apps.regulatory.models import RegulatoryEvent

        stock = _linked_stock(self.user)
        RegulatoryEvent.objects.create(presentation=stock.presentation, kind="supply_started")
        queries = self._list_queries()
        self.assertEqual(len(queries), self.BUDGET_LINKED)
        self.assertFalse([q["sql"] for q in queries if "regulatory_regulatoryevent" in q["sql"]])

    def test_the_list_never_touches_the_leaflet_table(self):
        from apps.regulatory import services

        stock = _linked_stock(self.user)
        services.apply_leaflet(stock.presentation.medicine_id, [{"key": "0", "title": "t", "html": "<p>x</p>"}])
        queries = self._list_queries()
        self.assertEqual(len(queries), self.BUDGET_LINKED)
        self.assertFalse([q["sql"] for q in queries if "regulatory_medicineleaflet" in q["sql"]])

    def test_the_list_never_selects_agency_payloads(self):
        _linked_stock(self.user)
        # The listing query itself (not the paginator's COUNT): the one joining
        # the catalogue.
        joined = [q["sql"] for q in self._list_queries() if 'JOIN "regulatory_presentation"' in q["sql"]]
        self.assertEqual(len(joined), 1)
        stock_query = joined[0]
        self.assertNotIn('"regulatory_presentation"."raw"', stock_query)
        self.assertNotIn('"regulatory_medicine"."raw"', stock_query)


class StockLeafletTests(APITestCase):
    """`GET /api/stock/{id}/leaflet/` — the sanitised leaflet of the stock's medicine."""

    SECTIONS = [{"key": "0", "title": "Introducción", "html": '<p style="x">Lea todo el prospecto</p>'}]

    def setUp(self):
        self.owner = make_user()
        self.client.force_authenticate(self.owner)
        self.stock = _linked_stock(self.owner)
        self.url = f"/api/stock/{self.stock.pk}/leaflet/"

    def store_leaflet(self, sections=SECTIONS):
        from apps.regulatory import services

        return services.apply_leaflet(self.stock.presentation.medicine_id, sections)

    def test_returns_the_sanitised_sections_with_their_source(self):
        leaflet = self.store_leaflet()
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.data,
            {
                "sections": [{"key": "0", "title": "Introducción", "html": "<p>Lea todo el prospecto</p>"}],
                "source_url": "https://cima.aemps.es/cima/dochtml/p/1161160012/P_1161160012.html",
                "pdf_url": "https://cima.aemps.es/cima/pdfs/p/1161160012/P_1161160012.pdf",
                "fetched_at": leaflet.fetched_at.isoformat().replace("+00:00", "Z"),
                "language": "es",
            },
        )

    def test_no_sectioned_leaflet_returns_only_the_source_url(self):
        self.store_leaflet(None)
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["sections"], [])
        self.assertTrue(response.data["source_url"])

    def test_a_medicine_without_leaflet_yet_is_pending(self):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.data, {"code": "leaflet_pending"})

    def test_a_stock_without_code_answers_no_national_code(self):
        stock = make_stock(self.owner, name="Plain")
        response = self.client.get(f"/api/stock/{stock.pk}/leaflet/")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.data, {"code": "no_national_code"})

    def test_a_presentation_without_medicine_answers_no_national_code(self):
        stock = _linked_stock(self.owner, code="661426", fetched=False, name="Pending")
        response = self.client.get(f"/api/stock/{stock.pk}/leaflet/")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.data, {"code": "no_national_code"})

    def test_a_guest_gets_it_too(self):
        self.store_leaflet()
        guest = make_user(username="guest")
        self.stock.shared_with.add(guest)
        self.client.force_authenticate(guest)
        self.assertEqual(self.client.get(self.url).status_code, 200)

    def test_a_stranger_gets_404(self):
        self.store_leaflet()
        self.client.force_authenticate(make_user(username="stranger"))
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 404)
        self.assertNotIn("sections", response.data)


# ── T124: consumption order, expired lots, when to ask ──────────────────────


def _in(days):
    """A date `days` from today (negative = in the past)."""
    return date.today() + timedelta(days=days)


class ConsumptionOrderTests(TestCase):
    """`Stock.consumable_lots`: which lots a consumption draws from, and in what order."""

    def setUp(self):
        self.stock = make_stock(make_user())

    def order(self):
        return list(self.stock.consumable_lots())

    def test_expired_lot_is_excluded(self):
        make_lot(self.stock, quantity=5, expiry_date=_in(-1), lot_number="OLD")
        valid = make_lot(self.stock, quantity=5, expiry_date=_in(30), lot_number="NEW")
        self.assertEqual(self.order(), [valid])

    def test_lot_expiring_today_counts_as_expired(self):
        make_lot(self.stock, quantity=5, expiry_date=_in(0))
        self.assertEqual(self.order(), [])

    def test_earlier_expiry_first(self):
        later = make_lot(self.stock, quantity=5, expiry_date=_in(60))
        sooner = make_lot(self.stock, quantity=5, expiry_date=_in(30))
        self.assertEqual(self.order(), [sooner, later])

    def test_lots_without_expiry_come_last(self):
        no_expiry = make_lot(self.stock, quantity=5)
        dated = make_lot(self.stock, quantity=5, expiry_date=_in(365))
        self.assertEqual(self.order(), [dated, no_expiry])

    def test_same_expiry_ordered_by_lot_number(self):
        b = make_lot(self.stock, quantity=5, expiry_date=_in(30), lot_number="B")
        a = make_lot(self.stock, quantity=5, expiry_date=_in(30), lot_number="A")
        self.assertEqual(self.order(), [a, b])

    def test_opened_box_before_full_box_of_same_lot(self):
        full = make_lot(self.stock, quantity=10, expiry_date=_in(30), lot_number="L1", serial_number="S1")
        opened = make_lot(self.stock, quantity=3, expiry_date=_in(30), lot_number="L1", serial_number="S2")
        self.assertEqual(self.order(), [opened, full])

    def test_full_tie_falls_back_to_created_at(self):
        second = make_lot(self.stock, quantity=5, expiry_date=_in(30), lot_number="L1", serial_number="S1")
        first = make_lot(self.stock, quantity=5, expiry_date=_in(30), lot_number="L1", serial_number="S2")
        StockLot.objects.filter(pk=first.pk).update(created_at=timezone.now() - timedelta(days=2))
        StockLot.objects.filter(pk=second.pk).update(created_at=timezone.now() - timedelta(days=1))
        self.assertEqual(self.order(), [first, second])

    def test_automatic_consumption_follows_the_order(self):
        full = make_lot(self.stock, quantity=10, expiry_date=_in(30), lot_number="L1", serial_number="S1")
        opened = make_lot(self.stock, quantity=3, expiry_date=_in(30), lot_number="L1", serial_number="S2")
        self.stock.consume_lots(1)
        opened.refresh_from_db()
        full.refresh_from_db()
        self.assertEqual((opened.quantity, full.quantity), (2, 10))


class ExpiredLotConsumptionTests(TestCase):
    """An expired lot is never consumed, automatically or by explicit selection."""

    def setUp(self):
        self.stock = make_stock(make_user())
        self.expired = make_lot(self.stock, quantity=5, expiry_date=_in(-3), lot_number="OLD")

    def test_mixed_stock_consumes_the_valid_lot_and_leaves_the_expired_one(self):
        valid = make_lot(self.stock, quantity=5, expiry_date=_in(30), lot_number="NEW")
        result = self.stock.consume_lots(1)
        self.expired.refresh_from_db()
        valid.refresh_from_db()
        self.assertEqual((self.expired.quantity, valid.quantity), (5, 4))
        self.assertEqual(result[0]["lot_number"], "NEW")

    def test_only_expired_lots_is_insufficient_with_nothing_available(self):
        with self.assertRaises(InsufficientStock) as ctx:
            self.stock.consume_lots(1)
        self.assertEqual((ctx.exception.requested, ctx.exception.available), (1, 0))

    def test_selecting_an_expired_lot_raises_and_consumes_nothing(self):
        valid = make_lot(self.stock, quantity=5, expiry_date=_in(30), lot_number="NEW")
        with self.assertRaises(LotExpired) as ctx:
            self.stock.consume_lots(
                2,
                lot_selections=[{"lot_id": valid.id, "quantity": 1}, {"lot_id": self.expired.id, "quantity": 1}],
            )
        self.assertEqual(ctx.exception.lot_ids, [self.expired.id])
        self.expired.refresh_from_db()
        valid.refresh_from_db()
        self.assertEqual((self.expired.quantity, valid.quantity), (5, 5))

    def test_an_expired_lot_selected_with_zero_units_is_not_a_refusal(self):
        valid = make_lot(self.stock, quantity=5, expiry_date=_in(30), lot_number="NEW")
        self.stock.consume_lots(
            1, lot_selections=[{"lot_id": valid.id, "quantity": 1}, {"lot_id": self.expired.id, "quantity": 0}]
        )
        valid.refresh_from_db()
        self.assertEqual(valid.quantity, 4)


class ExpiredLotApiTests(APITestCase):
    """How the API reports a consumption that would need an expired lot."""

    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(user=self.user)
        self.stock = make_stock(self.user)
        self.expired = make_lot(self.stock, quantity=5, expiry_date=_in(-3), lot_number="OLD")

    def test_consume_with_only_expired_lots_is_422_with_nothing_available(self):
        response = self.client.post(f"/api/stock/{self.stock.id}/consume/", {"quantity": 1})
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["code"], "insufficient_stock")
        self.assertEqual(response.json()["available"], 0)

    def test_routine_with_only_expired_lots_is_refused_before_logging(self):
        routine = make_routine(self.user, stock=self.stock)
        response = self.client.post(f"/api/routines/{routine.id}/log/", {})
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["code"], "insufficient_stock")
        self.assertEqual(response.json()["available"], 0)
        self.assertFalse(RoutineEntry.objects.filter(routine=routine).exists())

    def test_selecting_an_expired_lot_is_422_lot_expired(self):
        make_lot(self.stock, quantity=5, expiry_date=_in(30), lot_number="NEW")
        response = self.client.post(
            f"/api/stock/{self.stock.id}/consume/",
            {"quantity": 1, "lot_selections": [{"lot_id": self.expired.id, "quantity": 1}]},
            format="json",
        )
        self.assertEqual(response.status_code, 422)
        self.assertEqual(
            response.json(), {"detail": "Lot expired.", "code": "lot_expired", "lot_ids": [self.expired.id]}
        )
        self.expired.refresh_from_db()
        self.assertEqual(self.expired.quantity, 5)


class RequiresLotSelectionTests(APITestCase):
    """`requires_lot_selection`: more than one consumable (lot_number, expiry_date) group.

    Each case checks the flag on the stock and on a routine linked to it: both
    serializers read `Stock.has_lot_choice`.
    """

    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(user=self.user)
        self.stock = make_stock(self.user)
        self.routine = make_routine(self.user, stock=self.stock)

    def flags(self):
        on_stock = self.client.get(f"/api/stock/{self.stock.id}/").json()["requires_lot_selection"]
        on_routine = self.client.get(f"/api/routines/{self.routine.id}/").json()["requires_lot_selection"]
        return on_stock, on_routine

    def test_one_lot_is_no_choice(self):
        make_lot(self.stock, quantity=5, expiry_date=_in(30), lot_number="L1")
        self.assertEqual(self.flags(), (False, False))

    def test_two_lots_are_a_choice(self):
        make_lot(self.stock, quantity=5, expiry_date=_in(30), lot_number="L1")
        make_lot(self.stock, quantity=5, expiry_date=_in(60), lot_number="L2")
        self.assertEqual(self.flags(), (True, True))

    def test_a_valid_lot_and_an_expired_one_is_no_choice(self):
        make_lot(self.stock, quantity=5, expiry_date=_in(30), lot_number="L1")
        make_lot(self.stock, quantity=5, expiry_date=_in(-1), lot_number="L0")
        self.assertEqual(self.flags(), (False, False))

    def test_two_boxes_of_the_same_lot_are_no_choice(self):
        make_lot(self.stock, quantity=5, expiry_date=_in(30), lot_number="L1", serial_number="S1")
        make_lot(self.stock, quantity=2, expiry_date=_in(30), lot_number="L1", serial_number="S2")
        self.assertEqual(self.flags(), (False, False))

    def test_two_expiries_without_lot_numbers_are_a_choice(self):
        make_lot(self.stock, quantity=5, expiry_date=_in(30))
        make_lot(self.stock, quantity=5, expiry_date=_in(60))
        self.assertEqual(self.flags(), (True, True))

    def test_empty_lots_do_not_count(self):
        make_lot(self.stock, quantity=5, expiry_date=_in(30), lot_number="L1")
        make_lot(self.stock, quantity=0, expiry_date=_in(60), lot_number="L2")
        self.assertEqual(self.flags(), (False, False))


class HasLotChoicePathsTests(TestCase):
    """`Stock.has_lot_choice` answers the same with and without the `lots` prefetch."""

    def test_query_and_prefetch_paths_agree(self):
        stock = make_stock(make_user())
        make_lot(stock, quantity=5, expiry_date=_in(30), lot_number="L1", serial_number="S1")
        make_lot(stock, quantity=5, expiry_date=_in(30), lot_number="L1", serial_number="S2")
        make_lot(stock, quantity=5, expiry_date=_in(-1), lot_number="L0")
        cases = {
            "query": Stock.objects.get(pk=stock.pk),
            "prefetch": Stock.objects.prefetch_related("lots").get(pk=stock.pk),
        }
        for path, loaded in cases.items():
            with self.subTest(path=path):
                self.assertFalse(loaded.has_lot_choice())
        make_lot(stock, quantity=5, expiry_date=_in(60), lot_number="L2")
        cases = {
            "query": Stock.objects.get(pk=stock.pk),
            "prefetch": Stock.objects.prefetch_related("lots").get(pk=stock.pk),
        }
        for path, loaded in cases.items():
            with self.subTest(path=path):
                self.assertTrue(loaded.has_lot_choice())


class HasLotChoiceSerialTests(APITestCase):
    """A product with one unit per pack counts each serial as a choice (T258).

    Every case asserts the query and the prefetch paths of `has_lot_choice`.
    """

    def setUp(self):
        self.user = make_user()
        self.stock = Stock.objects.create(user=self.user, name="Sensors", default_lot_quantity=1)

    def choice(self):
        """`has_lot_choice` on both paths; they must agree."""
        query = Stock.objects.get(pk=self.stock.pk).has_lot_choice()
        prefetch = Stock.objects.prefetch_related("lots").get(pk=self.stock.pk).has_lot_choice()
        self.assertEqual(query, prefetch)
        return query

    def two_serials_of_one_lot(self):
        make_lot(self.stock, quantity=1, expiry_date=_in(30), lot_number="L1", serial_number="S1")
        make_lot(self.stock, quantity=1, expiry_date=_in(30), lot_number="L1", serial_number="S2")

    def test_asks_for_serial(self):
        self.assertTrue(self.stock.asks_for_serial)
        for kind, quantity in ((Stock.Kind.UNITS, 30), (Stock.Kind.UNITS, None), (Stock.Kind.CONTAINER, 1)):
            with self.subTest(kind=kind, quantity=quantity):
                self.assertFalse(Stock(kind=kind, default_lot_quantity=quantity).asks_for_serial)

    def test_two_serials_of_one_lot_are_a_choice(self):
        self.two_serials_of_one_lot()
        self.assertTrue(self.choice())

    def test_one_serial_is_no_choice(self):
        make_lot(self.stock, quantity=1, expiry_date=_in(30), lot_number="L1", serial_number="S1")
        self.assertFalse(self.choice())

    def test_a_serial_and_an_unserialized_row_of_one_lot_are_a_choice(self):
        make_lot(self.stock, quantity=1, expiry_date=_in(30), lot_number="L1", serial_number="S1")
        make_lot(self.stock, quantity=1, expiry_date=_in(30), lot_number="L1")
        self.assertTrue(self.choice())

    def test_unserialized_rows_of_one_lot_are_no_choice(self):
        make_lot(self.stock, quantity=1, expiry_date=_in(30), lot_number="L1")
        make_lot(self.stock, quantity=2, expiry_date=_in(30), lot_number="L1")
        self.assertFalse(self.choice())

    def test_a_multi_unit_product_ignores_serials(self):
        self.stock.default_lot_quantity = 30
        self.stock.save()
        self.two_serials_of_one_lot()
        self.assertFalse(self.choice())

    def test_an_unknown_units_per_pack_ignores_serials(self):
        self.stock.default_lot_quantity = None
        self.stock.save()
        self.two_serials_of_one_lot()
        self.assertFalse(self.choice())

    def test_a_bottle_ignores_serials(self):
        self.stock.kind = Stock.Kind.CONTAINER
        self.stock.save()
        self.two_serials_of_one_lot()
        self.assertFalse(self.choice())

    def test_an_expired_serial_is_no_choice(self):
        make_lot(self.stock, quantity=1, expiry_date=_in(30), lot_number="L1", serial_number="S1")
        make_lot(self.stock, quantity=1, expiry_date=_in(-1), lot_number="L1", serial_number="S2")
        self.assertFalse(self.choice())

    def test_requires_lot_selection_on_stock_and_routine(self):
        self.two_serials_of_one_lot()
        routine = make_routine(self.user, stock=self.stock)
        self.client.force_authenticate(user=self.user)
        self.assertTrue(self.client.get(f"/api/stock/{self.stock.id}/").json()["requires_lot_selection"])
        self.assertTrue(self.client.get(f"/api/routines/{routine.id}/").json()["requires_lot_selection"])


# ── Container stocks (T234) ─────────────────────────────────────────────────


class ContainerStockModelTest(TestCase):
    def setUp(self):
        self.user = make_user()
        self.stock = make_stock(self.user, name="Eye drops")

    def _bottle(self, **kwargs):
        return OpenContainer.objects.create(stock=self.stock, opened_on=date(2026, 12, 1), **kwargs)

    def test_a_new_stock_is_counted_in_units_with_nothing_confirmed(self):
        self.assertEqual(self.stock.kind, Stock.Kind.UNITS)
        self.assertIsNone(self.stock.use_within_days)
        self.assertFalse(self.stock.use_within_set)
        self.assertFalse(self.stock.container_offer_pending)

    def test_a_new_bottle_is_full_and_open(self):
        bottle = self._bottle()
        self.assertEqual(bottle.level, OpenContainer.Level.FULL)
        self.assertIsNone(bottle.finished_at)

    def test_discard_by_is_opening_plus_use_within(self):
        self.stock.use_within_days = 28
        self.stock.save()
        self.assertEqual(self._bottle().discard_by, date(2026, 12, 29))

    def test_discard_by_is_the_printed_expiry_without_use_within(self):
        self.assertEqual(self._bottle(expiry_date=date(2027, 3, 1)).discard_by, date(2027, 3, 1))

    def test_discard_by_is_the_earlier_of_both(self):
        self.stock.use_within_days = 60
        self.stock.save()
        self.assertEqual(self._bottle(expiry_date=date(2026, 12, 15)).discard_by, date(2026, 12, 15))
        self.assertEqual(self._bottle(expiry_date=date(2027, 6, 1)).discard_by, date(2027, 1, 30))

    def test_discard_by_is_none_with_neither(self):
        self.assertIsNone(self._bottle().discard_by)

    def test_undoing_the_opening_consumption_removes_the_bottle(self):
        consumption = StockConsumption.objects.create(stock=self.stock, consumed_by=self.user, quantity=1)
        self._bottle(consumption=consumption)
        consumption.delete()
        self.assertFalse(OpenContainer.objects.exists())

    def test_a_reading_keeps_half_quarters(self):
        reading = LevelReading.objects.create(stock=self.stock, remaining_quarters="6.5", recorded_by=self.user)
        reading.refresh_from_db()
        self.assertEqual(str(reading.remaining_quarters), "6.5")

    def test_has_history(self):
        self.assertFalse(self.stock.has_history())
        make_lot(self.stock, quantity=1)
        self.assertTrue(self.stock.has_history())

    def test_a_routine_entry_is_history(self):
        routine = Routine.objects.create(user=self.user, name="Drops", interval_hours=8, stock=self.stock)
        RoutineEntry.objects.create(routine=routine, completed_by=self.user)
        self.assertTrue(self.stock.has_history())

    def test_str(self):
        self.assertIn("Eye drops", str(self._bottle(label="Home")))
        self.assertIn("Home", str(self._bottle(label="Home")))
        reading = LevelReading.objects.create(stock=self.stock, remaining_quarters=4)
        self.assertIn("Eye drops", str(reading))


class ContainerStockApiTest(APITestCase):
    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(user=self.user)

    def _create(self, **body):
        return self.client.post("/api/stock/", {"name": "Syrup", **body}, format="json")

    def test_create_a_container_stock(self):
        response = self._create(kind="container", use_within_days=28)
        self.assertEqual(response.status_code, 201)
        data = response.json()
        self.assertEqual(data["kind"], "container")
        self.assertEqual(data["use_within_days"], 28)
        self.assertTrue(data["use_within_set"], "sending a period confirms it")
        self.assertFalse(data["container_offer_pending"])

    def test_no_limit_after_opening(self):
        response = self._create(kind="container", use_within_set=True)
        self.assertEqual(response.status_code, 201)
        self.assertIsNone(response.json()["use_within_days"])
        self.assertTrue(response.json()["use_within_set"])

    def test_an_unknown_kind_is_refused(self):
        self.assertEqual(self._create(kind="litres").status_code, 400)

    def test_a_period_of_zero_days_is_refused(self):
        self.assertEqual(self._create(kind="container", use_within_days=0).status_code, 400)

    def test_the_offer_flag_is_read_only(self):
        response = self._create(container_offer_pending=True)
        self.assertFalse(response.json()["container_offer_pending"])

    def test_the_kind_changes_on_a_stock_without_history(self):
        stock = make_stock(self.user)
        response = self.client.patch(f"/api/stock/{stock.id}/", {"kind": "container"}, format="json")
        self.assertEqual(response.status_code, 200)
        stock.refresh_from_db()
        self.assertEqual(stock.kind, Stock.Kind.CONTAINER)

    def _assert_locked(self, stock, kind="container"):
        response = self.client.patch(f"/api/stock/{stock.id}/", {"kind": kind}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["kind"][0].code, "kind_locked")
        stock.refresh_from_db()
        self.assertNotEqual(stock.kind, kind)
        return response

    def test_the_kind_is_locked_with_a_lot(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=1)
        self._assert_locked(stock)

    def test_the_kind_is_locked_with_an_open_bottle(self):
        stock = Stock.objects.create(user=self.user, name="Drops", kind=Stock.Kind.CONTAINER)
        OpenContainer.objects.create(stock=stock, opened_on=date.today())
        self._assert_locked(stock, kind="units")

    def test_the_kind_is_locked_with_a_consumption(self):
        stock = make_stock(self.user)
        StockConsumption.objects.create(stock=stock, consumed_by=self.user, quantity=1)
        self._assert_locked(stock)

    def test_the_same_kind_on_a_stock_with_history_is_accepted(self):
        stock = make_stock(self.user)
        make_lot(stock, quantity=1)
        response = self.client.patch(f"/api/stock/{stock.id}/", {"kind": "units", "name": "Renamed"}, format="json")
        self.assertEqual(response.status_code, 200)

    def test_a_guest_cannot_change_the_kind(self):
        guest = make_user(username="guest")
        self.user.contacts.add(guest)
        stock = make_stock(self.user)
        stock.shared_with.add(guest)
        self.client.force_authenticate(user=guest)
        response = self.client.patch(f"/api/stock/{stock.id}/", {"kind": "container"}, format="json")
        self.assertEqual(response.status_code, 403)
        stock.refresh_from_db()
        self.assertEqual(stock.kind, Stock.Kind.UNITS)

    def test_unsetting_the_period_clears_its_days(self):
        stock = Stock.objects.create(user=self.user, name="Drops", use_within_days=28, use_within_set=True)
        response = self.client.patch(
            f"/api/stock/{stock.id}/", {"use_within_days": 14, "use_within_set": False}, format="json"
        )
        self.assertEqual(response.status_code, 200)
        stock.refresh_from_db()
        self.assertIsNone(stock.use_within_days)
        self.assertFalse(stock.use_within_set)


# ── Container stocks: open, level, empty (T235) ────────────────────────────


class ContainerActionsTest(APITestCase):
    STALE_HEADER = "Wed, 01 Jan 2020 00:00:00 GMT"

    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(user=self.user)
        self.stock = Stock.objects.create(user=self.user, name="Eye drops", kind=Stock.Kind.CONTAINER)

    def _open(self, **body):
        return self.client.post(f"/api/stock/{self.stock.id}/containers/", body, format="json")

    def _url(self, container_id, suffix=""):
        return f"/api/stock/{self.stock.id}/containers/{container_id}/{suffix}"

    def _readings(self):
        return [
            str(r) for r in LevelReading.objects.filter(stock=self.stock).values_list("remaining_quarters", flat=True)
        ]

    def test_opening_takes_a_sealed_unit_and_creates_a_full_bottle(self):
        make_lot(self.stock, quantity=2, lot_number="A1", expiry_date=date.today() + timedelta(days=90))
        response = self._open(label="Home")
        self.assertEqual(response.status_code, 201)
        data = response.json()
        container = OpenContainer.objects.get(pk=data["container_id"])
        self.assertEqual(container.level, OpenContainer.Level.FULL)
        self.assertEqual(container.label, "Home")
        self.assertEqual(container.lot_number, "A1")
        self.assertEqual(container.expiry_date, date.today() + timedelta(days=90))
        self.assertEqual(container.opened_by, self.user)
        self.assertEqual(container.consumption_id, data["consumption_id"])
        self.assertEqual(data["quantity_available"], 1)
        self.assertEqual(self._readings(), ["8.0"])

    def test_opening_follows_the_consumption_order(self):
        make_lot(self.stock, quantity=1, lot_number="LATE", expiry_date=date.today() + timedelta(days=200))
        make_lot(self.stock, quantity=1, lot_number="SOON", expiry_date=date.today() + timedelta(days=20))
        response = self._open()
        self.assertEqual(OpenContainer.objects.get(pk=response.json()["container_id"]).lot_number, "SOON")

    def test_opening_never_takes_an_expired_lot(self):
        lot = make_lot(self.stock, quantity=1, expiry_date=date.today())
        response = self._open(lot_selections=[{"lot_id": lot.id, "quantity": 1}])
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["code"], "lot_expired")
        self.assertFalse(OpenContainer.objects.exists())

    def test_opening_with_no_sealed_bottle_is_refused(self):
        response = self._open()
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["code"], "insufficient_stock")
        self.assertFalse(OpenContainer.objects.exists())
        self.assertFalse(LevelReading.objects.exists())

    def test_a_units_stock_cannot_open_a_bottle(self):
        units = make_stock(self.user)
        make_lot(units, quantity=3)
        response = self.client.post(f"/api/stock/{units.id}/containers/", {}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["code"], "not_a_container")

    def test_the_opening_date_is_the_users_local_day(self):
        self.user.timezone = "Europe/Madrid"
        self.user.save()
        make_lot(self.stock, quantity=1)
        at = (timezone.now() - timedelta(days=1)).replace(hour=23, minute=30, second=0, microsecond=0)
        response = self._open(client_created_at=at.isoformat())
        container = OpenContainer.objects.get(pk=response.json()["container_id"])
        self.assertEqual(container.opened_on, at.date() + timedelta(days=1))

    def test_a_label_longer_than_40_characters_is_refused(self):
        make_lot(self.stock, quantity=1)
        self.assertEqual(self._open(label="x" * 41).status_code, 400)

    def _open_one(self, sealed=1):
        make_lot(self.stock, quantity=sealed + 1)
        return OpenContainer.objects.get(pk=self._open().json()["container_id"])

    def test_setting_a_level_writes_a_reading(self):
        container = self._open_one(sealed=1)
        response = self.client.patch(self._url(container.id), {"level": 3}, format="json")
        self.assertEqual(response.status_code, 200)
        container.refresh_from_db()
        self.assertEqual(container.level, 3)
        self.assertEqual(self._readings(), ["8.0", "7.0"])

    def test_reserve_counts_as_half_a_quarter(self):
        container = self._open_one(sealed=0)
        self.client.patch(self._url(container.id), {"level": 0}, format="json")
        self.assertEqual(self._readings(), ["4.0", "0.5"])

    def test_a_label_change_alone_writes_no_reading(self):
        container = self._open_one()
        self.client.patch(self._url(container.id), {"label": "Bag", "level": 4}, format="json")
        container.refresh_from_db()
        self.assertEqual(container.label, "Bag")
        self.assertEqual(len(self._readings()), 1)

    def test_an_unknown_level_is_refused(self):
        container = self._open_one()
        self.assertEqual(self.client.patch(self._url(container.id), {"level": 5}, format="json").status_code, 400)

    def _set_level(self, container, level, at=None, **extra):
        body = {"level": level}
        if at is not None:
            body["client_created_at"] = at.isoformat()
        return self.client.patch(self._url(container.id), body, format="json", **extra)

    def test_opening_sets_when_the_level_was_taken(self):
        make_lot(self.stock, quantity=1)
        at = timezone.now() - timedelta(hours=2)
        response = self._open(client_created_at=at.isoformat())
        self.assertEqual(OpenContainer.objects.get(pk=response.json()["container_id"]).level_set_at, at)

    def test_a_reading_taken_before_the_current_one_is_refused(self):
        # Taken offline at 10:00, synced after someone set the bottle at 10:05.
        container = self._open_one()
        now = timezone.now()
        self.assertEqual(self._set_level(container, 2, now).status_code, 200)
        response = self._set_level(container, 3, now - timedelta(minutes=5))
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json(), {"code": "level_outdated"})
        container.refresh_from_db()
        self.assertEqual((container.level, container.level_set_at), (2, now))
        self.assertEqual(self._readings(), ["8.0", "6.0"])

    def test_a_reading_taken_later_wins_whatever_order_it_arrives_in(self):
        container = self._open_one()
        now = timezone.now()
        self._set_level(container, 3, now - timedelta(minutes=5))
        self.assertEqual(self._set_level(container, 1, now).status_code, 200)
        container.refresh_from_db()
        self.assertEqual((container.level, container.level_set_at), (1, now))

    def test_a_reading_taken_at_the_same_time_is_accepted(self):
        container = self._open_one()
        at = container.level_set_at
        self.assertEqual(self._set_level(container, 2, at).status_code, 200)

    def test_a_reading_without_its_time_is_taken_now(self):
        container = self._open_one()
        before = timezone.now()
        self.assertEqual(self._set_level(container, 2).status_code, 200)
        container.refresh_from_db()
        self.assertGreaterEqual(container.level_set_at, before)

    def test_a_reading_from_a_clock_running_ahead_counts_as_now(self):
        container = self._open_one()
        before = timezone.now()
        self.assertEqual(self._set_level(container, 2, before + timedelta(days=1)).status_code, 200)
        container.refresh_from_db()
        self.assertLessEqual(container.level_set_at, timezone.now())
        self.assertGreaterEqual(container.level_set_at, before)
        # Someone else's reading a moment later is not blocked by the future time.
        self.assertEqual(self._set_level(container, 1, timezone.now()).status_code, 200)

    def test_opening_with_a_clock_running_ahead_does_not_block_the_next_reading(self):
        make_lot(self.stock, quantity=2)
        ahead = timezone.now() + timedelta(days=1)
        container_id = self._open(client_created_at=ahead.isoformat()).json()["container_id"]
        container = OpenContainer.objects.get(pk=container_id)
        self.assertLessEqual(container.level_set_at, timezone.now())
        self.assertEqual(self._set_level(container, 2).status_code, 200)

    def test_the_precondition_header_is_not_read(self):
        container = self._open_one()
        response = self._set_level(container, 2, HTTP_IF_UNMODIFIED_SINCE=self.STALE_HEADER)
        self.assertEqual(response.status_code, 200)

    def test_a_label_change_alone_keeps_when_the_level_was_taken(self):
        container = self._open_one()
        at = container.level_set_at
        self.client.patch(self._url(container.id), {"label": "Bag"}, format="json")
        container.refresh_from_db()
        self.assertEqual((container.label, container.level_set_at), ("Bag", at))

    def test_a_reading_by_whoever_shares_the_bottle_follows_the_same_rule(self):
        container = self._open_one()
        other = make_user(username="other")
        self.stock.shared_with.add(other)
        now = timezone.now()
        self.client.force_authenticate(user=other)
        self.assertEqual(self._set_level(container, 1, now).status_code, 200)
        self.client.force_authenticate(user=self.user)
        response = self._set_level(container, 3, now - timedelta(minutes=1))
        self.assertEqual(response.json(), {"code": "level_outdated"})

    def test_a_reading_on_a_finished_bottle_is_still_container_finished(self):
        container = self._open_one()
        self.client.post(self._url(container.id, "empty/"), {}, format="json")
        response = self._set_level(container, 2, timezone.now() - timedelta(days=1))
        self.assertEqual(response.json(), {"code": "container_finished"})

    def test_an_unknown_bottle_is_a_404(self):
        self.assertEqual(self.client.patch(self._url(9999), {"level": 2}, format="json").status_code, 404)
        self.assertEqual(self.client.post(self._url(9999, "empty/"), {}, format="json").status_code, 404)

    def test_emptying_finishes_the_bottle_once(self):
        container = self._open_one(sealed=1)
        first = self.client.post(self._url(container.id, "empty/"), {}, format="json")
        second = self.client.post(self._url(container.id, "empty/"), {}, format="json")
        self.assertEqual((first.status_code, second.status_code), (200, 200))
        container.refresh_from_db()
        self.assertIsNotNone(container.finished_at)
        self.assertEqual(self._readings(), ["8.0", "4.0"])

    def test_reopening_undoes_the_finish_and_its_reading(self):
        container = self._open_one(sealed=1)
        before = self._readings()
        self.client.post(self._url(container.id, "empty/"), {}, format="json")
        response = self.client.post(self._url(container.id, "reopen/"), {}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertEqual([c["id"] for c in response.json()["open_containers"]], [container.id])
        container.refresh_from_db()
        self.assertIsNone(container.finished_at)
        self.assertEqual(self._readings(), before)

    def test_reopening_keeps_the_readings_of_other_moments(self):
        container = self._open_one(sealed=1)
        self.client.patch(self._url(container.id), {"level": 2}, format="json")
        before = self._readings()
        self.client.post(self._url(container.id, "empty/"), {}, format="json")
        self.client.post(self._url(container.id, "reopen/"), {}, format="json")
        self.assertEqual(self._readings(), before)
        container.refresh_from_db()
        self.assertEqual(container.level, 2)

    def test_reopening_an_open_bottle_changes_nothing(self):
        container = self._open_one(sealed=1)
        before = self._readings()
        response = self.client.post(self._url(container.id, "reopen/"), {}, format="json")
        self.assertEqual(response.status_code, 200)
        container.refresh_from_db()
        self.assertIsNone(container.finished_at)
        self.assertEqual(self._readings(), before)

    def test_reopening_a_bottle_of_another_stock_is_a_404(self):
        other = Stock.objects.create(user=self.user, name="Cream", kind=Stock.Kind.CONTAINER)
        bottle = OpenContainer.objects.create(stock=other, opened_on=date.today(), finished_at=timezone.now())
        response = self.client.post(self._url(bottle.id, "reopen/"), {}, format="json")
        self.assertEqual(response.status_code, 404)
        bottle.refresh_from_db()
        self.assertIsNotNone(bottle.finished_at)

    def test_a_guest_can_reopen_and_a_stranger_cannot(self):
        container = self._open_one(sealed=1)
        self.client.post(self._url(container.id, "empty/"), {}, format="json")
        self.client.force_authenticate(user=make_user(username="stranger"))
        self.assertEqual(self.client.post(self._url(container.id, "reopen/"), {}, format="json").status_code, 404)
        guest = make_user(username="guest")
        self.user.contacts.add(guest)
        self.stock.shared_with.add(guest)
        self.client.force_authenticate(user=guest)
        self.assertEqual(self.client.post(self._url(container.id, "reopen/"), {}, format="json").status_code, 200)
        container.refresh_from_db()
        self.assertIsNone(container.finished_at)

    def test_reopening_gives_back_the_run_out_estimate(self):
        make_lot(self.stock, quantity=2)
        container = OpenContainer.objects.create(stock=self.stock, opened_on=date.today(), level=2)
        for days_ago, quarters in ((6, 12), (3, 11)):
            LevelReading.objects.create(
                stock=self.stock,
                remaining_quarters=quarters,
                recorded_by=self.user,
                recorded_at=timezone.now() - timedelta(days=days_ago),
            )
        fields = ("estimated_depletion_date", "daily_consumption_own", "remaining_quarters")

        def estimate(data):
            return {f: data[f] for f in fields}

        before = estimate(self.client.get(f"/api/stock/{self.stock.id}/").json())
        emptied = estimate(self.client.post(self._url(container.id, "empty/"), {}, format="json").json())
        self.assertNotEqual(emptied, before)
        after = estimate(self.client.post(self._url(container.id, "reopen/"), {}, format="json").json())
        self.assertEqual(after, before)

    def test_a_finished_bottle_cannot_be_edited(self):
        container = self._open_one()
        self.client.post(self._url(container.id, "empty/"), {}, format="json")
        response = self.client.patch(self._url(container.id), {"level": 2}, format="json")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["code"], "container_finished")

    def test_undoing_the_opening_gives_the_unit_back(self):
        make_lot(self.stock, quantity=1)
        data = self._open().json()
        self.client.patch(self._url(data["container_id"]), {"level": 2}, format="json")
        response = self.client.delete(f"/api/stock-consumptions/{data['consumption_id']}/")
        self.assertEqual(response.status_code, 204)
        self.assertFalse(OpenContainer.objects.exists())
        self.assertEqual(self.stock.quantity_available, 1)
        self.assertEqual(self._readings(), ["4.0", "2.0", "4.0"])

    def test_a_guest_can_open_set_and_empty(self):
        guest = make_user(username="guest")
        self.user.contacts.add(guest)
        self.stock.shared_with.add(guest)
        make_lot(self.stock, quantity=1)
        self.client.force_authenticate(user=guest)
        container_id = self._open().json()["container_id"]
        self.assertEqual(self.client.patch(self._url(container_id), {"level": 1}, format="json").status_code, 200)
        self.assertEqual(self.client.post(self._url(container_id, "empty/"), {}, format="json").status_code, 200)
        self.assertEqual(LevelReading.objects.filter(recorded_by=guest).count(), 3)

    def test_a_stranger_gets_a_404(self):
        make_lot(self.stock, quantity=1)
        self.client.force_authenticate(user=make_user(username="stranger"))
        self.assertEqual(self._open().status_code, 404)

    def test_a_container_routine_is_logged_without_consuming(self):
        routine = Routine.objects.create(
            user=self.user, name="Drops", interval_hours=8, stock=self.stock, stock_usage=1
        )
        response = self.client.post(f"/api/routines/{routine.id}/log/", {}, format="json")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["consumed_lots"], [])
        self.assertEqual(RoutineEntry.objects.filter(routine=routine).count(), 1)

    def test_a_container_routine_leaves_the_lots_alone(self):
        lot = make_lot(self.stock, quantity=2)
        routine = Routine.objects.create(
            user=self.user, name="Drops", interval_hours=8, stock=self.stock, stock_usage=1
        )
        self.client.post(f"/api/routines/{routine.id}/log/", {}, format="json")
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 2)

    def test_a_level_and_an_empty_carry_the_clients_time(self):
        container = self._open_one(sealed=0)
        level_at = timezone.now() - timedelta(hours=3)
        empty_at = timezone.now() - timedelta(hours=1)
        # Opened before both: a reading taken before the bottle was opened would be refused.
        OpenContainer.objects.filter(pk=container.pk).update(level_set_at=level_at - timedelta(hours=1))
        self.client.patch(
            self._url(container.id), {"level": 1, "client_created_at": level_at.isoformat()}, format="json"
        )
        self.client.post(self._url(container.id, "empty/"), {"client_created_at": empty_at.isoformat()}, format="json")
        readings = list(LevelReading.objects.filter(stock=self.stock).order_by("id"))
        self.assertEqual(readings[1].recorded_at, level_at)
        self.assertEqual(readings[2].recorded_at, empty_at)
        container.refresh_from_db()
        self.assertEqual(container.finished_at, empty_at)

    def test_remaining_quarters_reads_prefetched_bottles_without_a_query(self):
        make_lot(self.stock, quantity=1)
        OpenContainer.objects.create(stock=self.stock, opened_on=date.today(), level=3)
        OpenContainer.objects.create(stock=self.stock, opened_on=date.today(), level=0)
        OpenContainer.objects.create(stock=self.stock, opened_on=date.today(), level=4, finished_at=timezone.now())
        unfinished = Prefetch(
            "open_containers",
            queryset=OpenContainer.objects.filter(finished_at__isnull=True),
            to_attr="_unfinished_containers",
        )
        stock = Stock.objects.prefetch_related("lots", unfinished).get(pk=self.stock.pk)
        with self.assertNumQueries(0):
            self.assertEqual(stock.remaining_quarters(), Decimal("7.5"))
        self.assertEqual(Stock.objects.get(pk=self.stock.pk).remaining_quarters(), Decimal("7.5"))


# ── Container stocks: what is left, estimate, severities (T236) ─────────────


class ContainerEstimateAndSeverityTest(APITestCase):
    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(user=self.user)
        self.stock = Stock.objects.create(user=self.user, name="Syrup", kind=Stock.Kind.CONTAINER)

    def _bottle(self, level=4, **kwargs):
        return OpenContainer.objects.create(stock=self.stock, opened_on=date.today(), level=level, **kwargs)

    def _reading(self, days_ago, quarters, by=None):
        return LevelReading.objects.create(
            stock=self.stock,
            remaining_quarters=quarters,
            recorded_by=by or self.user,
            recorded_at=timezone.now() - timedelta(days=days_ago),
        )

    def _get(self):
        response = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertEqual(response.status_code, 200)
        return response.json()

    def test_the_stock_lists_its_open_bottles_with_discard_by(self):
        self.stock.use_within_days = 28
        self.stock.save()
        self._bottle(level=3, label="Home")
        self._bottle(level=1, finished_at=timezone.now())
        data = self._get()
        self.assertEqual(len(data["open_containers"]), 1)
        bottle = data["open_containers"][0]
        self.assertEqual((bottle["label"], bottle["level"]), ("Home", 3))
        self.assertEqual(bottle["discard_by"], (date.today() + timedelta(days=28)).isoformat())
        self.assertEqual(data["remaining_quarters"], 3.0)

    def test_a_units_stock_has_no_remaining_quarters(self):
        units = make_stock(self.user)
        data = self.client.get(f"/api/stock/{units.id}/").json()
        self.assertIsNone(data["remaining_quarters"])
        self.assertEqual(data["open_containers"], [])

    def test_one_reading_gives_no_estimate(self):
        self._bottle()
        self._reading(5, 4)
        data = self._get()
        self.assertIsNone(data["estimated_depletion_date"])
        self.assertFalse(data["depletion_is_estimated"])

    def test_readings_one_day_apart_give_no_estimate(self):
        self._bottle(level=3)
        self._reading(1, 4)
        self._reading(0, 3)
        self.assertIsNone(self._get()["estimated_depletion_date"])

    def test_the_estimate_follows_the_drop(self):
        make_lot(self.stock, quantity=1)
        self._bottle(level=2)
        # 4 quarters dropped over 8 days → half a quarter a day; 6 left → 12 days.
        self._reading(8, 10)
        self._reading(4, 8)
        self._reading(0, 6)
        data = self._get()
        self.assertEqual(data["estimated_depletion_date"], (date.today() + timedelta(days=12)).isoformat())
        self.assertTrue(data["depletion_is_estimated"])
        self.assertEqual(data["daily_consumption_own"], 0.12)
        self.assertIsNone(data["daily_consumption_shared"])

    def test_an_opening_is_not_a_drop(self):
        self._bottle(level=2)
        # 4 → 2 is a drop of 2; 2 → 6 is an increase (an opening's undo, a bottle
        # back among the sealed ones) and is ignored; 6 → 2 is a drop of 4.
        self._reading(10, 4)
        self._reading(6, 2)
        self._reading(3, 6)
        self._reading(0, 2)
        # Drops: 2 + 4 = 6 over 10 days → 0.6 a day; 2 left → 3 days.
        self.assertEqual(self._get()["estimated_depletion_date"], (date.today() + timedelta(days=3)).isoformat())

    def test_readings_without_a_drop_give_no_estimate(self):
        self._bottle()
        self._reading(6, 4)
        self._reading(0, 4)
        self.assertIsNone(self._get()["estimated_depletion_date"])

    def test_a_guests_drops_count_as_shared(self):
        guest = make_user(username="guest")
        self._bottle(level=2)
        self._reading(4, 4)
        self._reading(2, 3)
        self._reading(0, 2, by=guest)
        data = self._get()
        self.assertEqual(data["daily_consumption_own"], 0.06)
        self.assertEqual(data["daily_consumption_shared"], 0.06)

    def test_readings_outside_the_window_are_ignored(self):
        self._bottle(level=2)
        self._reading(200, 8)
        self._reading(1, 2)
        self.assertIsNone(self._get()["estimated_depletion_date"])

    def test_nothing_left_is_critical(self):
        self.assertEqual(self._get()["stock_severity"], "critical")

    def test_a_finished_bottle_does_not_count(self):
        self._bottle(level=4, finished_at=timezone.now())
        self.assertEqual(self._get()["stock_severity"], "critical")

    def test_reserve_with_no_sealed_bottle_is_low(self):
        self._bottle(level=0)
        self._bottle(level=0)
        self.assertEqual(self._get()["stock_severity"], "low")

    def test_reserve_with_a_sealed_bottle_is_ok(self):
        make_lot(self.stock, quantity=1)
        self._bottle(level=0)
        self.assertEqual(self._get()["stock_severity"], "ok")

    def test_one_bottle_not_on_reserve_is_ok(self):
        self._bottle(level=0)
        self._bottle(level=2)
        self.assertEqual(self._get()["stock_severity"], "ok")

    def test_sealed_bottles_without_an_estimate_are_ok(self):
        make_lot(self.stock, quantity=1)
        self.assertEqual(self._get()["stock_severity"], "ok")

    @override_settings(STOCK_SEVERITY_CRITICAL_DAYS=3, STOCK_SEVERITY_WARNING_DAYS=10)
    def test_the_estimate_drives_the_severity(self):
        self._bottle(level=2)
        self._reading(10, 12)
        self._reading(0, 2)
        # 10 quarters in 10 days → 1 a day; 2 left → 2 days: critical.
        self.assertEqual(self._get()["stock_severity"], "critical")

    @override_settings(STOCK_SEVERITY_CRITICAL_DAYS=3, STOCK_SEVERITY_WARNING_DAYS=10)
    def test_an_estimate_inside_the_warning_days_is_low(self):
        self._bottle(level=4)
        self._reading(8, 12)
        self._reading(0, 4)
        # 8 quarters in 8 days → 1 a day; 4 left → 4 days: low.
        self.assertEqual(self._get()["stock_severity"], "low")

    def test_the_kind_stays_locked_with_only_a_finished_bottle(self):
        stock = Stock.objects.create(user=self.user, name="Old drops", kind=Stock.Kind.CONTAINER)
        OpenContainer.objects.create(stock=stock, opened_on=date.today(), finished_at=timezone.now())
        response = self.client.patch(f"/api/stock/{stock.id}/", {"kind": "units"}, format="json")
        self.assertEqual(response.status_code, 400)

    def test_discard_by_past_is_reached(self):
        self.stock.use_within_days = 28
        self.stock.save()
        OpenContainer.objects.create(stock=self.stock, opened_on=date.today() - timedelta(days=30))
        self.assertEqual(self._get()["expiry_severity"], "reached")

    def test_discard_by_soon_is_soon(self):
        self.stock.use_within_days = 28
        self.stock.save()
        OpenContainer.objects.create(stock=self.stock, opened_on=date.today() - timedelta(days=20))
        self.assertEqual(self._get()["expiry_severity"], "soon")

    def test_discard_by_far_is_ok(self):
        self.stock.use_within_days = 180
        self.stock.save()
        self._bottle()
        self.assertEqual(self._get()["expiry_severity"], "ok")

    def test_the_printed_expiry_wins_when_earlier(self):
        self.stock.use_within_days = 180
        self.stock.save()
        self._bottle(expiry_date=date.today())
        self.assertEqual(self._get()["expiry_severity"], "reached")

    def test_a_finished_bottle_past_discard_by_is_ignored(self):
        self.stock.use_within_days = 28
        self.stock.save()
        OpenContainer.objects.create(
            stock=self.stock, opened_on=date.today() - timedelta(days=60), finished_at=timezone.now()
        )
        self.assertEqual(self._get()["expiry_severity"], "ok")

    def test_the_list_adds_no_query_per_container_stock(self):
        def list_queries():
            with CaptureQueriesContext(connection) as ctx:
                self.assertEqual(self.client.get("/api/stock/").status_code, 200)
            return len(ctx.captured_queries)

        self._bottle(level=3)
        self._reading(4, 6)
        self._reading(0, 3)
        one = list_queries()
        for n in range(3):
            stock = Stock.objects.create(
                user=self.user, name=f"Drops {n}", kind=Stock.Kind.CONTAINER, use_within_days=30
            )
            make_lot(stock, quantity=1)
            OpenContainer.objects.create(stock=stock, opened_on=date.today(), level=2)
            OpenContainer.objects.create(stock=stock, opened_on=date.today(), level=1)
            LevelReading.objects.create(
                stock=stock, remaining_quarters=8, recorded_at=timezone.now() - timedelta(days=5)
            )
            LevelReading.objects.create(stock=stock, remaining_quarters=7, recorded_at=timezone.now())
        self.assertEqual(list_queries(), one)

    def test_a_container_routine_needs_no_lot_choice(self):
        make_lot(self.stock, quantity=1, lot_number="A", expiry_date=date.today() + timedelta(days=30))
        make_lot(self.stock, quantity=1, lot_number="B", expiry_date=date.today() + timedelta(days=60))
        routine = Routine.objects.create(user=self.user, name="Syrup", interval_hours=24, stock=self.stock)
        data = self.client.get(f"/api/routines/{routine.id}/").json()
        self.assertEqual(data["stock_kind"], "container")
        self.assertFalse(data["requires_lot_selection"])

    def test_a_units_routine_still_asks_for_its_lot(self):
        units = make_stock(self.user)
        make_lot(units, quantity=1, lot_number="A", expiry_date=date.today() + timedelta(days=30))
        make_lot(units, quantity=1, lot_number="B", expiry_date=date.today() + timedelta(days=60))
        routine = Routine.objects.create(user=self.user, name="Pills", interval_hours=24, stock=units)
        data = self.client.get(f"/api/routines/{routine.id}/").json()
        self.assertEqual(data["stock_kind"], "units")
        self.assertTrue(data["requires_lot_selection"])

    def test_a_routine_without_stock_has_no_kind(self):
        routine = Routine.objects.create(user=self.user, name="Walk", interval_hours=24)
        self.assertIsNone(self.client.get(f"/api/routines/{routine.id}/").json()["stock_kind"])


# ── The CIMA container offer (T237) ─────────────────────────────────────────


class ContainerOfferApiTest(APITestCase):
    def setUp(self):
        from apps.regulatory.models import Medicine, Presentation

        self.user = make_user()
        self.client.force_authenticate(user=self.user)
        medicine = Medicine.objects.create(
            source="aemps",
            code="98095001",
            name="EMADINE 0,5 MG/ML COLIRIO EN SOLUCION",
            form="COLIRIO EN SOLUCIÓN",
            form_simplified="COLIRIO",
            shelf_life_text="No utilizar EMADINE durante más de 4 semanas después de la primera apertura del envase.",
            use_within_days_suggested=28,
            fetched_at=timezone.now(),
        )
        presentation = Presentation.objects.create(source="aemps", code="753608", medicine=medicine)
        self.stock = Stock.objects.create(
            user=self.user,
            name="Emadine",
            national_code="753608",
            national_code_source="aemps",
            presentation=presentation,
            container_offer_pending=True,
        )

    def _answer(self, **body):
        return self.client.post(f"/api/stock/{self.stock.id}/container-offer/", body, format="json")

    def test_the_owner_sees_the_suggestion_with_the_agencys_sentence(self):
        offer = self.client.get(f"/api/stock/{self.stock.id}/").json()["regulatory"]["container_offer"]
        self.assertEqual(
            offer,
            {
                "suggested_kind": "container",
                "form": "COLIRIO EN SOLUCIÓN",
                "use_within_days": 28,
                "no_limit": False,
                "text": "No utilizar EMADINE durante más de 4 semanas después de la primera apertura del envase.",
            },
        )

    def test_a_guest_does_not_see_it(self):
        guest = make_user(username="guest")
        self.user.contacts.add(guest)
        self.stock.shared_with.add(guest)
        self.client.force_authenticate(user=guest)
        self.assertIsNone(self.client.get(f"/api/stock/{self.stock.id}/").json()["regulatory"]["container_offer"])

    def test_nothing_pending_shows_nothing(self):
        Stock.objects.filter(pk=self.stock.pk).update(container_offer_pending=False)
        self.assertIsNone(self.client.get(f"/api/stock/{self.stock.id}/").json()["regulatory"]["container_offer"])

    def test_accepting_with_an_edited_period(self):
        response = self._answer(accept=True, kind="container", use_within_days=21)
        self.assertEqual(response.status_code, 200)
        self.stock.refresh_from_db()
        self.assertEqual(
            (
                self.stock.kind,
                self.stock.use_within_days,
                self.stock.use_within_set,
                self.stock.container_offer_pending,
            ),
            ("container", 21, True, False),
        )

    def test_accepting_no_limit(self):
        self._answer(accept=True, kind="container", no_limit=True)
        self.stock.refresh_from_db()
        self.assertEqual((self.stock.use_within_days, self.stock.use_within_set), (None, True))

    def test_accepting_without_a_period_leaves_it_unconfirmed(self):
        self._answer(accept=True, kind="container")
        self.stock.refresh_from_db()
        self.assertEqual((self.stock.kind, self.stock.use_within_set), ("container", False))

    def test_a_locked_kind_is_kept_and_the_period_still_applies(self):
        make_lot(self.stock, quantity=1)
        self._answer(accept=True, kind="container", use_within_days=28)
        self.stock.refresh_from_db()
        self.assertEqual((self.stock.kind, self.stock.use_within_days), ("units", 28))

    def test_declining_clears_it_without_touching_updated_at(self):
        before = Stock.objects.get(pk=self.stock.pk).updated_at
        response = self._answer(accept=False)
        self.assertEqual(response.status_code, 200)
        self.stock.refresh_from_db()
        self.assertFalse(self.stock.container_offer_pending)
        self.assertEqual(self.stock.updated_at, before)
        self.assertEqual(self.stock.kind, "units")

    def test_a_guest_cannot_answer(self):
        guest = make_user(username="guest")
        self.user.contacts.add(guest)
        self.stock.shared_with.add(guest)
        self.client.force_authenticate(user=guest)
        self.assertEqual(self._answer(accept=True).status_code, 403)

    def test_an_answer_without_accept_is_refused(self):
        self.assertEqual(self._answer(kind="container").status_code, 400)
        self.assertEqual(self._answer(accept=True, use_within_days=0).status_code, 400)

    def test_accepting_is_an_edit_of_the_stock(self):
        before = Stock.objects.get(pk=self.stock.pk).updated_at
        self._answer(accept=True, kind="container", use_within_days=28)
        self.assertGreater(Stock.objects.get(pk=self.stock.pk).updated_at, before)


class MedicineFormMigrationTest(TransactionTestCase):
    """regulatory 0007 fills the form from the stored raw answer."""

    before = [("regulatory", "0006_medicine_form_and_shelf_life")]
    after = [("regulatory", "0007_medicine_form_from_raw")]

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.loader.build_graph()
        executor.migrate(executor.loader.graph.leaf_nodes())

    def test_forms_are_read_from_raw(self):
        executor = MigrationExecutor(connection)
        executor.migrate(self.before)
        apps = MigrationExecutor(connection).loader.project_state(self.before).apps
        OldMedicine = apps.get_model("regulatory", "Medicine")
        raw = {
            "formaFarmaceutica": {"nombre": " COLIRIO EN SOLUCIÓN "},
            "formaFarmaceuticaSimplificada": {"nombre": "COLIRIO"},
        }
        drops = OldMedicine.objects.create(source="aemps", code="1", name="Drops", raw=raw, fetched_at=timezone.now())
        bare = OldMedicine.objects.create(source="aemps", code="2", name="Bare", raw={}, fetched_at=timezone.now())
        MigrationExecutor(connection).migrate(self.after)
        apps = MigrationExecutor(connection).loader.project_state(self.after).apps
        Medicine = apps.get_model("regulatory", "Medicine")
        self.assertEqual(
            (Medicine.objects.get(pk=drops.pk).form, Medicine.objects.get(pk=drops.pk).form_simplified),
            ("COLIRIO EN SOLUCIÓN", "COLIRIO"),
        )
        self.assertEqual(Medicine.objects.get(pk=bare.pk).form, "")
        self.assertIsNone(Medicine.objects.get(pk=drops.pk).shelf_life_fetched_at)


# ── Product lookup for the creation flow (T251) ─────────────────────────────

OFF_DATA = Path(__file__).parent / "test_data" / "openfoodfacts"


class _Recorded:
    """A `requests` response served from a recorded Open Food Facts answer."""

    def __init__(self, status_code, payload=None, invalid=False):
        self.status_code = status_code
        self._payload = payload
        self._invalid = invalid

    def json(self):
        if self._invalid:
            raise ValueError("not JSON")
        return self._payload


def _recorded_off(url, params=None, timeout=None):
    host = url.split("/")[2]
    code = url.rsplit("/", 1)[1].removesuffix(".json")
    database = host.split(".")[1]
    payload = json.loads((OFF_DATA / f"{code}_{database}.json").read_text())
    return _Recorded(200 if payload["status"] == 1 else 404, payload)


@override_settings(PRODUCT_LOOKUP_ENABLED=True)
class OpenFoodFactsClientTests(TestCase):
    def lookup(self, gtin, side_effect=_recorded_off):
        with patch.object(openfoodfacts._session, "get", side_effect=side_effect) as get:
            return openfoodfacts.lookup(gtin), get

    def test_the_databases_are_asked_in_turn_until_one_names_the_product(self):
        product, get = self.lookup("08410262902004")
        self.assertEqual(product, openfoodfacts.ProductData(name="Dicora Shower Gel Milk & Melon"))
        hosts = [call.args[0].split("/")[2] for call in get.call_args_list]
        self.assertEqual(hosts, ["world.openfoodfacts.org", "world.openbeautyfacts.org"])

    def test_the_first_database_with_a_name_wins(self):
        product, get = self.lookup("05000394176140")
        self.assertEqual(product.name, "Duracell Plus Power Boost AA 8 Stuks")
        self.assertEqual(get.call_count, 1)

    def test_a_gtin14_is_asked_as_the_printed_ean13(self):
        _, get = self.lookup("05000394176140")
        self.assertEqual(get.call_args.args[0], "https://world.openfoodfacts.org/api/v2/product/5000394176140.json")
        self.assertEqual(get.call_args.kwargs["timeout"], openfoodfacts.TIMEOUT)

    def test_the_spanish_name_is_preferred(self):
        payload = {"status": 1, "product": {"product_name": "Pile alcaline", "product_name_es": "Pila alcalina"}}
        product, _ = self.lookup("05000394176140", side_effect=lambda *a, **k: _Recorded(200, payload))
        self.assertEqual(product.name, "Pila alcalina")

    def test_a_blank_spanish_name_falls_back_to_the_generic_one(self):
        payload = {"status": 1, "product": {"product_name": "Pile alcaline", "product_name_es": "  "}}
        product, _ = self.lookup("05000394176140", side_effect=lambda *a, **k: _Recorded(200, payload))
        self.assertEqual(product.name, "Pile alcaline")

    def test_a_parapharmacy_product_can_live_in_the_food_database(self):
        """Apaisyl (a French pharmacy code): found in Open Food Facts, not Beauty."""
        product, get = self.lookup("03401521212748")
        self.assertEqual((product.name, get.call_count), ("apaisyl", 1))

    def test_a_product_with_no_name_anywhere_is_none(self):
        product, get = self.lookup("08700216675246")
        self.assertIsNone(product)
        self.assertEqual(get.call_count, 3)

    def test_a_product_no_database_has_is_none(self):
        product, get = self.lookup("04003087444855")
        self.assertIsNone(product)
        self.assertEqual(get.call_count, 3)

    def test_an_upstream_failure_is_unavailable(self):
        failures = {
            "timeout": requests.Timeout("slow"),
            "connection": requests.ConnectionError("down"),
            "5xx": _Recorded(503),
            "429": _Recorded(429),
            "invalid JSON": _Recorded(200, invalid=True),
        }
        for label, failure in failures.items():
            with self.subTest(label), self.assertRaises(openfoodfacts.LookupUnavailable):
                self.lookup("05000394176140", side_effect=[failure])

    @override_settings(PRODUCT_LOOKUP_ENABLED=False)
    def test_disabled_makes_no_call(self):
        with patch.object(openfoodfacts._session, "get") as get, self.assertRaises(openfoodfacts.LookupDisabled):
            openfoodfacts.lookup("05000394176140")
        get.assert_not_called()


class ProductLookupApiTests(APITestCase):
    """`GET /api/stock/lookup/`: what the creation flow proposes from a scan or a typed code."""

    RELEC_NTIN = "08470002121256"  # CN 212125: parapharmacy, unknown to CIMA
    EMADINE_NTIN = "08470007536086"  # CN 753608

    def setUp(self):
        self.user = make_user()
        self.client.force_authenticate(self.user)

    def get(self, **params):
        return self.client.get("/api/stock/lookup/", params)

    def emadine(self, **presentation):
        medicine = Medicine.objects.create(
            source="aemps",
            code="98095001",
            name="EMADINE 0,5 MG/ML COLIRIO EN SOLUCION",
            form="COLIRIO EN SOLUCIÓN",
            form_simplified="COLIRIO",
            use_within_days_suggested=28,
            fetched_at=timezone.now(),
        )
        defaults = {
            "medicine": medicine,
            "name": "EMADINE 0,5 MG/ML COLIRIO EN SOLUCION, 1 frasco de 5 ml",
            "fetch_status": Presentation.FetchStatus.OK,
            "fetched_at": timezone.now(),
        }
        return Presentation.objects.create(source="aemps", code="753608", **{**defaults, **presentation})

    def test_medical_found_in_cima_answers_from_the_stored_presentation(self):
        """The name proposed is the medicine's, the one the official-name offer uses: a stock
        created from a scan is not asked again, and a re-scan proposes no other name."""
        self.emadine()
        with patch("apps.regulatory.clients.aemps.fetch") as fetch, patch.object(openfoodfacts, "lookup") as off:
            response = self.get(category="medical", gtin=self.EMADINE_NTIN)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {
                "source": "cima",
                "found": True,
                "unavailable": False,
                "national_code": "753608",
                "name": "EMADINE 0,5 MG/ML COLIRIO EN SOLUCION",
                "kind": "container",
                "use_within_days": 28,
                "use_within_no_limit": False,
            },
        )
        fetch.assert_not_called()
        off.assert_not_called()

    def test_medical_tablets_are_units(self):
        presentation = self.emadine()
        Medicine.objects.filter(pk=presentation.medicine_id).update(
            form="COMPRIMIDO RECUBIERTO CON PELÍCULA", form_simplified="COMPRIMIDO", use_within_days_suggested=None
        )
        response = self.get(category="medical", cn="753608")
        self.assertEqual((response.data["kind"], response.data["use_within_days"]), ("units", None))

    def test_medical_with_no_baseline_is_fetched_now(self):
        """A code never seen before: CIMA is asked inside the request, and its answer stored."""
        from apps.regulatory.clients import aemps

        recorded = aemps.parse_recorded("934554", Path(aemps.__file__).parents[1] / "test_data" / "aemps")
        with patch("apps.regulatory.clients.aemps.fetch", return_value=recorded) as fetch:
            response = self.get(category="medical", gtin="08470009345549")
        fetch.assert_called_once_with("934554")
        self.assertEqual(
            {key: response.data[key] for key in ("source", "found", "national_code", "name", "kind")},
            {
                "source": "cima",
                "found": True,
                "national_code": "934554",
                "name": recorded.medicine.name,
                "kind": "container",
            },
        )
        self.assertIsNotNone(Presentation.objects.get(code="934554").fetched_at)

    def test_medical_not_in_cima_falls_back_to_open_food_facts_keeping_the_code(self):
        Presentation.objects.create(
            source="aemps", code="212125", fetch_status=Presentation.FetchStatus.NOT_FOUND, fetched_at=timezone.now()
        )
        product = openfoodfacts.ProductData(name="Relec Extra Fuerte roll-on")
        with patch.object(openfoodfacts, "lookup", return_value=product) as off:
            response = self.get(category="medical", gtin=self.RELEC_NTIN)
        off.assert_called_once_with(self.RELEC_NTIN)
        self.assertEqual(
            {key: response.data[key] for key in ("source", "found", "national_code", "name", "kind")},
            {"source": "off", "found": True, "national_code": "212125", "name": product.name, "kind": None},
        )

    def test_medical_not_found_anywhere_keeps_the_code(self):
        Presentation.objects.create(
            source="aemps", code="212125", fetch_status=Presentation.FetchStatus.NOT_FOUND, fetched_at=timezone.now()
        )
        with patch.object(openfoodfacts, "lookup", return_value=None):
            response = self.get(category="medical", gtin=self.RELEC_NTIN)
        self.assertEqual(
            (response.data["found"], response.data["unavailable"], response.data["national_code"]),
            (False, False, "212125"),
        )

    def test_medical_with_a_typed_code_and_no_barcode_does_not_ask_open_food_facts(self):
        Presentation.objects.create(
            source="aemps", code="212125", fetch_status=Presentation.FetchStatus.NOT_FOUND, fetched_at=timezone.now()
        )
        with patch.object(openfoodfacts, "lookup") as off:
            response = self.get(category="medical", cn="212125")
        off.assert_not_called()
        self.assertEqual((response.data["found"], response.data["national_code"]), (False, "212125"))

    def test_medical_with_cima_switched_off_is_unavailable_not_an_error(self):
        """No baseline and `REGULATORY_FETCH_ENABLED` off (as in tests): `FetchDisabled`."""
        response = self.get(category="medical", cn="753608")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            (response.data["found"], response.data["unavailable"], response.data["national_code"]),
            (False, True, "753608"),
        )

    def test_medical_with_cima_down_still_asks_open_food_facts(self):
        from apps.regulatory.clients.types import UpstreamUnavailable

        product = openfoodfacts.ProductData(name="Relec")
        with (
            patch("apps.regulatory.clients.aemps.fetch", side_effect=UpstreamUnavailable("down")),
            patch.object(openfoodfacts, "lookup", return_value=product),
        ):
            response = self.get(category="medical", gtin=self.RELEC_NTIN)
        self.assertEqual((response.data["source"], response.data["unavailable"]), ("off", False))

    def test_other_found(self):
        product = openfoodfacts.ProductData(name="Duracell Plus Power Boost AA 8 Stuks")
        with patch.object(openfoodfacts, "lookup", return_value=product) as off:
            response = self.get(category="other", gtin="05000394176140")
        off.assert_called_once_with("05000394176140")
        self.assertEqual(
            response.json(),
            {
                "source": "off",
                "found": True,
                "unavailable": False,
                "national_code": "",
                "name": product.name,
                "kind": None,
                "use_within_days": None,
                "use_within_no_limit": False,
            },
        )

    def test_other_never_asks_cima_even_for_an_ntin(self):
        with (
            patch("apps.regulatory.services.lookup_presentation") as cima,
            patch.object(openfoodfacts, "lookup", return_value=None),
        ):
            response = self.get(category="other", gtin=self.RELEC_NTIN)
        cima.assert_not_called()
        self.assertEqual(response.data["national_code"], "")

    def test_other_not_found(self):
        with patch.object(openfoodfacts, "lookup", return_value=None):
            response = self.get(category="other", gtin="04003087444855")
        self.assertEqual((response.data["found"], response.data["unavailable"]), (False, False))

    def test_other_unavailable(self):
        for error in (openfoodfacts.LookupUnavailable("down"), openfoodfacts.LookupDisabled("off")):
            with self.subTest(error=type(error).__name__), patch.object(openfoodfacts, "lookup", side_effect=error):
                response = self.get(category="other", gtin="05000394176140")
            self.assertEqual(response.status_code, 200)
            self.assertEqual((response.data["found"], response.data["unavailable"]), (False, True))

    def test_other_with_no_barcode_asks_nobody(self):
        with patch.object(openfoodfacts, "lookup") as off:
            response = self.get(category="other")
        off.assert_not_called()
        self.assertEqual((response.status_code, response.data["found"]), (200, False))

    def test_invalid_input_is_400_and_calls_nobody(self):
        category_error = ["Must be one of: medical, other."]
        cases = {
            "category": ({"category": "food", "gtin": "05000394176140"}, {"category": category_error}),
            "missing category": ({"gtin": "05000394176140"}, {"category": category_error}),
            "gtin": ({"category": "other", "gtin": "05000394176141"}, {"gtin": ["Not a valid GTIN-14."]}),
            "gtin length": ({"category": "other", "gtin": "5000394176140"}, {"gtin": ["Not a valid GTIN-14."]}),
            "cn": ({"category": "medical", "cn": "12ab"}, {"cn": ["Not a valid national code."]}),
            "every field": (
                {"category": "food", "gtin": "1", "cn": "x"},
                {"category": category_error, "gtin": ["Not a valid GTIN-14."], "cn": ["Not a valid national code."]},
            ),
        }
        for label, (params, errors) in cases.items():
            with (
                self.subTest(label),
                patch("apps.regulatory.services.lookup_presentation") as cima,
                patch.object(openfoodfacts, "lookup") as off,
            ):
                response = self.get(**params)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json(), errors)
                cima.assert_not_called()
                off.assert_not_called()

    def test_codes_are_trimmed_before_the_lookup(self):
        with patch("apps.routines.views.lookup_product", return_value={}) as answer:
            self.assertEqual(self.get(category="other", gtin=" 05000394176140 ", cn=" ").status_code, 200)
        answer.assert_called_once_with(category="other", gtin="05000394176140", cn="")

    def test_unauthenticated_is_401(self):
        self.client.force_authenticate(None)
        self.assertEqual(self.get(category="other").status_code, 401)

    def test_the_action_is_throttled_per_user(self):
        from .throttles import ProductLookupThrottle

        self.assertEqual(StockViewSet.lookup.kwargs["throttle_classes"], [ProductLookupThrottle])
        self.assertEqual(ProductLookupThrottle.scope, "product_lookup")
        self.assertIn("product_lookup", settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"])
