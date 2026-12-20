from datetime import date, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models, transaction
from django.db.models import F, Q, Sum
from django.db.models.signals import m2m_changed, post_save
from django.dispatch import receiver
from django.utils import timezone

from .exceptions import InsufficientStock, InvalidLotSelection, LotExpired, LotUnavailable


class StockGroup(models.Model):
    """User-defined grouping for stock items (e.g. 'Diabetes', 'Household')."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="stock_groups",
    )
    name = models.CharField(max_length=100)
    display_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["display_order", "name"]
        constraints = [
            models.UniqueConstraint(
                fields=["user", "name"],
                name="unique_stock_group_per_user",
            ),
        ]

    def __str__(self):
        return self.name


class Stock(models.Model):
    """
    A consumable item with a tracked quantity managed via StockLot entries.
    Independent of any specific routine — multiple routines can reference
    the same stock item (e.g. two machines sharing the same filter type).
    """

    class Kind(models.TextChoices):
        UNITS = "units", "Units"
        CONTAINER = "container", "Container"

    class Category(models.TextChoices):
        MEDICAL = "medical", "Medical"
        OTHER = "other", "Other"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="stocks",
    )
    name = models.CharField(max_length=200)
    shared_with = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        blank=True,
        related_name="shared_stocks",
    )
    group = models.ForeignKey(
        StockGroup,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="stocks",
    )
    # Deliberately a string: leading zeros are significant in a GTIN
    # (`05705244020856`), so any numeric coercion corrupts it. No uniqueness
    # and no index — two stocks may legitimately carry the same code, and this
    # is user data rather than a product catalogue.
    gtin = models.CharField(
        max_length=14,
        blank=True,
        help_text="GS1 AI 01 — product code read from the pack. Empty when unknown.",
    )
    # `null` means "never set", which is what allows a first lot to fill it in
    # silently. It is distinct from a stored value that happens to be low.
    default_lot_quantity = models.PositiveIntegerField(
        null=True,
        blank=True,
        validators=[MinValueValidator(1)],
        help_text="Quantity to prefill when adding a lot. Null when not yet known.",
    )
    # The regulatory identity of the product. `national_code` is user data and
    # the source of truth: derived from an NTIN, read from a scan's AI 712, or
    # typed by the owner. `presentation` is only a link derived from it, so a
    # pruned catalogue row is rebuilt from the code at the next sync.
    national_code = models.CharField(
        max_length=20,
        blank=True,
        help_text="National code of the pack (Spain: the 6-digit CN). Empty when unknown.",
    )
    national_code_source = models.CharField(
        max_length=16,
        blank=True,
        help_text="Agency the national code belongs to (e.g. 'aemps'). Empty with no code.",
    )
    presentation = models.ForeignKey(
        "regulatory.Presentation",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="stocks",
    )
    # Server-side so the offer survives devices and outlives the asynchronous
    # fetch it waits for. Set on a first link and by "Refresh info".
    name_offer_pending = models.BooleanField(default=False)
    # How the stock is counted: whole units, or bottles/tubes whose open ones
    # carry a level (docs/plans/container-stocks.md). Locked once there is history.
    kind = models.CharField(max_length=16, choices=Kind.choices, default=Kind.UNITS)
    # Medical or another product, asked when the stock is created
    # (docs/plans/guided-stock-creation.md). Decides which fields the forms show;
    # an `other` stock never holds a national code.
    category = models.CharField(max_length=16, choices=Category.choices, default=Category.OTHER)
    # Use within N days after opening, confirmed by the owner. `use_within_set`
    # with no days means "no limit after opening"; unset means "not known yet".
    use_within_days = models.PositiveIntegerField(null=True, blank=True, validators=[MinValueValidator(1)])
    use_within_set = models.BooleanField(default=False)
    # The CIMA suggestion (kind, use within) waiting for the owner, like
    # `name_offer_pending`.
    container_offer_pending = models.BooleanField(default=False)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return f"{self.name} ({self.quantity})"

    def has_history(self):
        """Whether anything was ever recorded against this stock.

        Its `kind` is locked from then on: units and bottles cannot be
        converted into each other.
        """
        return (
            self.lots.exists()
            or self.open_containers.exists()
            or self.consumptions.exists()
            or RoutineEntry.objects.filter(routine__stock=self).exists()
        )

    def remaining_quarters(self):
        """What is left, in quarters of a bottle: sealed × 4 plus the open bottles' levels.

        Reserve counts as half a quarter: there is something left, less than a
        quarter. Only meaningful for a container stock.

        Prefetch-aware like `quantity_available`: with `lots` prefetched and the
        unfinished bottles prefetched into `_unfinished_containers` (the stock
        viewset does both) it costs no query.
        """
        if hasattr(self, "_unfinished_containers"):
            levels = [c.level for c in self._unfinished_containers]
        else:
            levels = self.open_containers.filter(finished_at__isnull=True).values_list("level", flat=True)
        open_quarters = sum((Decimal(level) if level else Decimal("0.5")) for level in levels)
        return Decimal(self.quantity_available * 4) + open_quarters

    def record_level(self, user, at=None):
        """Write a `LevelReading` of what is left now, for the run-out estimate.

        Read from a fresh row: the instance may carry lots prefetched before the
        change being recorded.
        """
        return LevelReading.objects.create(
            stock=self,
            remaining_quarters=Stock.objects.get(pk=self.pk).remaining_quarters(),
            recorded_by=user,
            recorded_at=at or timezone.now(),
        )

    @property
    def quantity(self):
        if "lots" in self.__dict__.get("_prefetched_objects_cache", {}):
            return sum(lot.quantity for lot in self.lots.all())
        return self.lots.aggregate(total=Sum("quantity"))["total"] or 0

    @property
    def quantity_available(self):
        """Sum of qty across lots that are NOT expired today.

        A lot counts as consumable when it has no expiry_date or its
        expiry_date is strictly after today. Used by `StockSerializer` and
        `RoutineSerializer` as the basis for severity calculation, depletion
        estimation, and the user-facing "X ud." figure.

        Prefetch-aware: when the caller has prefetched `lots`, the partition
        is computed in Python from the cached list. Otherwise it falls back
        to a single aggregate query. This keeps `RoutineSerializer.stock_quantity_available`
        (which reaches through `source="stock.quantity_available"`) free of
        per-routine queries when the viewset prefetches `stock__lots`.
        """
        today = date.today()
        if "lots" in self.__dict__.get("_prefetched_objects_cache", {}):
            return sum(lot.quantity for lot in self.lots.all() if lot.expiry_date is None or lot.expiry_date > today)
        agg = self.lots.filter(Q(expiry_date__isnull=True) | Q(expiry_date__gt=today)).aggregate(total=Sum("quantity"))
        return agg["total"] or 0

    def _consumable_lots_unordered(self):
        """Lots with units left that have not expired (same rule as `quantity_available`)."""
        return self.lots.filter(Q(expiry_date__isnull=True) | Q(expiry_date__gt=date.today()), quantity__gt=0)

    def consumable_lots(self):
        """The lots a consumption may draw from, in the order it draws them.

        This is THE consumption order (docs/plans/consume-stock-rules-and-swipe.md);
        the frontend replicates it to preselect the lot it proposes (T125):

        1. Out: lots with no units left, and expired lots — a lot whose
           `expiry_date` is today or earlier is never consumed.
        2. `expiry_date` ascending, lots without an expiry last.
        3. `lot_number` ascending.
        4. `quantity` ascending: inside a lot, the opened box before a full one.
        5. `created_at` ascending.
        """
        return self._consumable_lots_unordered().order_by(
            F("expiry_date").asc(nulls_last=True), "lot_number", "quantity", "created_at"
        )

    @property
    def asks_for_serial(self):
        """Whether consuming asks which pack, by serial: one unit per pack.

        A sensor is its own box, so the serial printed on it identifies the unit
        used, and the history must record that one. A multi-unit box's serial is
        not on the unit (a loose cartridge shows its lot, never its box's serial),
        so it is never asked. A bottle stores `default_lot_quantity = 1` too and
        is excluded by its kind; an unknown (`None`) quantity does not qualify.
        The frontend mirror is `asksForSerial` in `utils/lotsForSelection.js`.
        """
        return self.kind == self.Kind.UNITS and self.default_lot_quantity == 1

    def has_lot_choice(self):
        """True when the user has a lot to choose: more than one consumable group.

        A group is a `(lot_number, expiry_date)` pair — what is printed on the
        unit — so two boxes of the same lot are no choice, and two expiries
        without lot numbers are one. When the stock `asks_for_serial`, the
        serial joins the key: two sensors of one lot are a choice, and the
        unserialized rows of a lot count as one more. Expired and empty lots do
        not count. Drives `requires_lot_selection` on stocks and routines.

        Prefetch-aware like `quantity_available`: with `lots` prefetched it
        costs no query.
        """
        with_serial = self.asks_for_serial
        if "lots" in self.__dict__.get("_prefetched_objects_cache", {}):
            today = date.today()
            groups = {
                (lot.lot_number, lot.expiry_date, lot.serial_number if with_serial else "")
                for lot in self.lots.all()
                if lot.quantity > 0 and (lot.expiry_date is None or lot.expiry_date > today)
            }
            return len(groups) > 1
        fields = ("lot_number", "expiry_date", "serial_number") if with_serial else ("lot_number", "expiry_date")
        # Unordered: an ORDER BY would add its columns to the DISTINCT.
        return self._consumable_lots_unordered().values(*fields).distinct().count() > 1

    @transaction.atomic
    def consume_lots(self, quantity, lot_selections=None):
        """
        Decrement units from this stock, either via explicit lot
        selections (each {lot_id, quantity}) or FEFO fallback.

        Args:
            quantity: total units to consume.
            lot_selections: optional list of dicts
                [{"lot_id": int, "quantity": int}, ...]. When None, the lots
                are drawn in the consumption order of `consumable_lots`
                (expired lots never) until `quantity` is reached.

        Returns: list of consumed_lot dicts
            [{"lot_number", "expiry_date", "serial_number", "quantity"}, ...]
            `serial_number` is None for lots that carry no serial. Snapshots
            written before T023 have no such key at all — readers must treat a
            missing key as "no serial".

        Raises:
            InvalidLotSelection when the selections do not sum to `quantity`,
            repeat a lot_id, carry a negative quantity or name a lot of
            another stock. `apps.core.exception_handler` turns it into a 400.
            LotUnavailable when a selected lot no longer exists (emptied and
            deleted since it was picked); the handler turns it into a 422.
            LotExpired when a selection takes units from a lot whose expiry
            date is today or earlier; the handler turns it into a 422.
            InsufficientStock when the consumable lots cannot cover `quantity`
            (its `available` counts consumable units only, never expired ones)
            or a selection asks a lot for more than it holds. The handler
            turns it into a 422; the method is atomic, so no lot keeps a
            partial decrement.

        Invariant: on return, the quantities in the returned dicts add up to
        exactly `quantity`, so the audit rows built from them (RoutineEntry,
        StockConsumption) never record more than was taken off the lots.
        """
        consumed_lots = []

        if lot_selections is not None:
            total = sum(sel.get("quantity", 0) for sel in lot_selections)
            if total != quantity:
                raise InvalidLotSelection("Total quantity must equal quantity.")
            lot_ids = [sel["lot_id"] for sel in lot_selections]
            if len(set(lot_ids)) != len(lot_ids):
                raise InvalidLotSelection("Duplicate lot_id in selection.")
            if any(sel["quantity"] < 0 for sel in lot_selections):
                raise InvalidLotSelection("Selection quantities must not be negative.")
            valid_ids = set(self.lots.filter(id__in=lot_ids).values_list("id", flat=True))
            invalid = set(lot_ids) - valid_ids
            if invalid:
                # A lot of another stock is a bad request; one that no longer
                # exists was emptied (and deleted) after the user picked it.
                if StockLot.objects.filter(id__in=invalid).exists():
                    raise InvalidLotSelection("One or more lot_ids are invalid.")
                raise LotUnavailable(invalid)
            # An expired lot is never consumed, not even when picked by hand.
            picked = [sel["lot_id"] for sel in lot_selections if sel["quantity"] > 0]
            expired = list(self.lots.filter(id__in=picked, expiry_date__lte=date.today()).values_list("id", flat=True))
            if expired:
                raise LotExpired(expired)
            for sel in lot_selections:
                qty = sel["quantity"]
                if qty == 0:
                    continue
                lot = StockLot.objects.select_for_update().get(id=sel["lot_id"], stock=self)
                if qty > lot.quantity:
                    raise InsufficientStock(requested=qty, available=lot.quantity)
                lot.quantity -= qty
                lot.save(update_fields=["quantity"])
                consumed_lots.append(_lot_consumed_dict(lot, qty))
        else:
            remaining = quantity
            for lot in self.consumable_lots().select_for_update():
                if remaining <= 0:
                    break
                consume = min(lot.quantity, remaining)
                lot.quantity -= consume
                lot.save(update_fields=["quantity"])
                remaining -= consume
                consumed_lots.append(_lot_consumed_dict(lot, consume))

        # Only the unselected branch can fall short here: it walked every
        # consumable lot, so what it took is all the stock could give.
        consumed_total = sum(c["quantity"] for c in consumed_lots)
        if consumed_total != quantity:
            raise InsufficientStock(requested=quantity, available=consumed_total)
        return consumed_lots


def _lot_consumed_dict(lot, qty):
    """Build the dict shape used by `Stock.consume_lots` for each consumed lot.

    Centralised so the format stays in sync between the explicit-selection
    and FEFO branches.
    """
    return {
        "lot_number": lot.lot_number or None,
        "expiry_date": lot.expiry_date.isoformat() if lot.expiry_date else None,
        "serial_number": lot.serial_number or None,
        "quantity": qty,
    }


class UserStockGroup(models.Model):
    """One person's category for a stock: the source of truth (T200).

    One row per `(user, stock, group)`, for owners and recipients alike, so a
    product can be in several personal categories and none means uncategorised.
    `Stock.group` only mirrors the owner's first category, for clients that
    still read the single-category API. Write through `set_user_stock_groups`.
    """

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="stock_group_overrides",
    )
    stock = models.ForeignKey(
        "Stock",
        on_delete=models.CASCADE,
        related_name="group_overrides",
    )
    group = models.ForeignKey(
        "StockGroup",
        on_delete=models.CASCADE,
        related_name="stock_overrides",
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "stock", "group"], name="unique_stock_group_assignment"),
        ]


def set_user_stock_groups(user, stock, group_ids):
    """Leave exactly `group_ids` as `user`'s categories for `stock`.

    For the owner it also keeps `Stock.group` on their first category by list
    order (or empty), the value the single-category API still reports.
    """
    wanted = set(group_ids)
    with transaction.atomic():
        assignments = UserStockGroup.objects.filter(user=user, stock=stock)
        assignments.exclude(group_id__in=wanted).delete()
        present = set(assignments.values_list("group_id", flat=True))
        UserStockGroup.objects.bulk_create(
            [UserStockGroup(user=user, stock=stock, group_id=group_id) for group_id in wanted - present],
            ignore_conflicts=True,
        )
        if user.pk == stock.user_id:
            first = StockGroup.objects.filter(id__in=wanted).order_by("display_order", "name").first()
            if stock.group_id != (first.pk if first else None):
                stock.group = first
                stock.save(update_fields=["group"])


class UserStockPin(models.Model):
    """Per-user pin: the stocks this user wants at the top of the inventory.

    Per-user rather than a flag on Stock, for the same reason
    ``UserStockGroup`` exists: on a shared stock each person keeps their own
    view. It also sidesteps ``IsOwner`` on stock writes — a recipient must be
    able to pin something they do not own.
    """

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="stock_pins",
    )
    stock = models.ForeignKey(
        "Stock",
        on_delete=models.CASCADE,
        related_name="pins",
    )
    # Unused while the UI orders pinned items alphabetically; present from the
    # start so reordering later needs no migration.
    display_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["display_order", "id"]
        constraints = [
            models.UniqueConstraint(fields=["user", "stock"], name="unique_stock_pin_per_user"),
        ]

    def __str__(self):
        return f"{self.user} → {self.stock}"


class StockLot(models.Model):
    """
    A single batch/lot of a Stock item with its own quantity and optional expiry.
    The default ordering lists lots by expiry (none last); the order in which
    they are *consumed* is `Stock.consumable_lots`, which also skips expired
    lots and opens a started box first.

    A lot carrying a `serial_number` identifies **one physical pack** (read from
    the GS1 DataMatrix printed on the box). Such a lot is never merged,
    compacted or incremented: it is matched by its exact serial, or a new row is
    created. Its quantity may still decrease through consumption — that is the
    pack being used up, not two packs being conflated.
    """

    stock = models.ForeignKey(
        Stock,
        on_delete=models.CASCADE,
        related_name="lots",
    )
    quantity = models.IntegerField(default=0, validators=[MinValueValidator(0)])
    expiry_date = models.DateField(null=True, blank=True)
    lot_number = models.CharField(max_length=100, blank=True)
    serial_number = models.CharField(
        max_length=20,
        blank=True,
        help_text="GS1 AI 21 — serial of the physical pack. Empty for hand-entered lots.",
    )
    raw_scan = models.TextField(
        blank=True,
        help_text=("Raw decoded barcode payload. Kept for traceability and as the source of product identity (GTIN)."),
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = [F("expiry_date").asc(nulls_last=True), "created_at"]
        constraints = [
            models.CheckConstraint(condition=models.Q(quantity__gte=0), name="stocklot_qty_gte_0"),
            # Partial: only non-empty serials are unique, so the constraint is
            # inert for every hand-entered lot (no data migration needed).
            models.UniqueConstraint(
                fields=["stock", "serial_number"],
                condition=~models.Q(serial_number=""),
                name="unique_serial_per_stock",
            ),
        ]

    def __str__(self):
        label = self.lot_number or f"#{self.pk}"
        return f"{self.stock.name} — {label} ({self.quantity})"


@receiver(post_save, sender=StockLot)
def delete_empty_lot(sender, instance, **kwargs):
    if instance.quantity == 0:
        instance.delete()


@receiver(m2m_changed, sender=Stock.shared_with.through)
def unlink_routines_on_unshare(sender, instance, action, pk_set, **kwargs):
    """When users are removed from a stock's shared_with, drop what they kept of it.

    Their routines lose the link, and their per-user view of the stock — the
    categories and the pin — goes with it. The owner's own survive
    ``post_clear``: clearing ``shared_with`` revokes everyone else's access,
    not the owner's.
    """
    if action == "post_remove" and pk_set:
        Routine.objects.filter(stock=instance, user_id__in=pk_set).update(stock=None)
        UserStockGroup.objects.filter(user_id__in=pk_set, stock=instance).delete()
        UserStockPin.objects.filter(user_id__in=pk_set, stock=instance).delete()
    elif action == "post_clear":
        Routine.objects.filter(stock=instance).exclude(user=instance.user).update(stock=None)
        UserStockGroup.objects.filter(stock=instance).exclude(user=instance.user).delete()
        UserStockPin.objects.filter(stock=instance).exclude(user=instance.user).delete()


def restore_consumed_lots(stock, consumed_lots):
    """Give back the units of a `consumed_lots` snapshot to `stock`.

    Shared by every undo (a routine entry, a stock consumption). Call it inside
    a transaction. Each snapshot row goes back to the row it came from, or is
    re-created if the `delete_empty_lot` signal removed it at zero.

    Matching honours the no-merge invariant (T023). A snapshot that carries a
    `serial_number` identifies one physical pack, so it matches **only** that
    exact serial and is recreated with it. A snapshot without one matches only
    unserialized rows of that lot and expiry, so it can never land on someone
    else's box. Snapshots written before T023 have no such key; `.get()`
    returning None is treated as "no serial".
    """
    for lot_data in consumed_lots:
        qty = int(lot_data.get("quantity", 0) or 0)
        if qty <= 0:
            continue
        lot_number = lot_data.get("lot_number") or ""
        expiry_date = lot_data.get("expiry_date")
        serial_number = lot_data.get("serial_number") or ""
        if serial_number:
            lookup = {"serial_number": serial_number}
        else:
            lookup = {"lot_number": lot_number, "expiry_date": expiry_date, "serial_number": ""}
        lot = StockLot.objects.select_for_update().filter(stock=stock, **lookup).first()
        if lot is not None:
            lot.quantity += qty
            lot.save(update_fields=["quantity"])
        else:
            StockLot.objects.create(
                stock=stock,
                lot_number=lot_number,
                expiry_date=expiry_date,
                serial_number=serial_number,
                quantity=qty,
            )


class StockConsumption(models.Model):
    """Audit record of a use of a stock: a direct consumption, or the one a routine entry made.

    Every use of a product is one of these, whatever started it, so a product's
    history is its consumptions. `routine_entry` links the ones a routine log
    made; deleting the entry (its Undo) takes its consumption with it. A dose
    from a bottle product's routine takes nothing off the lots: 0 units, allowed
    only with a routine entry.
    """

    stock = models.ForeignKey(
        Stock,
        on_delete=models.CASCADE,
        related_name="consumptions",
    )
    consumed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="stock_consumptions",
    )
    quantity = models.PositiveIntegerField(
        validators=[MinValueValidator(0)],
    )
    consumed_lots = models.JSONField(
        default=list,
        blank=True,
        help_text="Lots consumed: [{lot_number, expiry_date, quantity}]",
    )
    routine_entry = models.OneToOneField(
        "RoutineEntry",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="consumption",
        help_text="The routine entry that made this consumption; empty for a direct one.",
    )
    notes = models.CharField(max_length=1000, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)
    # Functional time: the moment the user actually performed the consumption,
    # captured by the client (works offline). Defaults to `now()` server-side
    # for admin / direct-API writes that don't send the field. `created_at`
    # remains audit-only — see docs/plans/client-time-as-source-of-truth.md.
    client_created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.CheckConstraint(
                condition=Q(quantity__gte=1) | Q(routine_entry__isnull=False),
                name="consumption_quantity_positive_unless_routine",
            ),
        ]

    def __str__(self):
        return f"{self.stock.name} — consumed {self.quantity} — {self.created_at:%Y-%m-%d %H:%M}"

    @property
    def effective_created_at(self):
        return self.client_created_at or self.created_at


class OpenContainer(models.Model):
    """One open bottle or tube of a container stock, with how full it is.

    Opening takes one sealed unit off the lots through a `StockConsumption`
    (`consumption`), so the consumption order, the history and Undo apply as
    they are; undoing that consumption removes the bottle with it. A finished
    bottle keeps its row (`finished_at`) for the record.
    """

    class Level(models.IntegerChoices):
        RESERVE = 0, "Reserve"
        QUARTER = 1, "1/4"
        HALF = 2, "1/2"
        THREE_QUARTERS = 3, "3/4"
        FULL = 4, "Full"

    stock = models.ForeignKey(Stock, on_delete=models.CASCADE, related_name="open_containers")
    label = models.CharField(max_length=40, blank=True)
    opened_on = models.DateField()
    level = models.PositiveSmallIntegerField(choices=Level.choices, default=Level.FULL)
    # When the level shown was taken, by the clock of the device that took it: a reading taken
    # earlier than this one is refused, whatever order the readings reach the server in.
    level_set_at = models.DateTimeField(default=timezone.now)
    # Snapshot of the lot the bottle came from: the lot row may be emptied and
    # deleted, the bottle still has the expiry printed on it.
    lot_number = models.CharField(max_length=100, blank=True)
    expiry_date = models.DateField(null=True, blank=True)
    consumption = models.OneToOneField(
        StockConsumption,
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="opened_container",
    )
    opened_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="opened_containers",
    )
    finished_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["opened_on", "created_at"]

    def __str__(self):
        return f"{self.stock.name} — {self.label or self.opened_on} — {self.get_level_display()}"

    @property
    def discard_by(self):
        """The earlier of "opened + use within" and the printed expiry; None when neither applies."""
        dates = []
        if self.stock.use_within_days:
            dates.append(self.opened_on + timedelta(days=self.stock.use_within_days))
        if self.expiry_date:
            dates.append(self.expiry_date)
        return min(dates) if dates else None


class LevelReading(models.Model):
    """What was left of a container stock at a moment, for the run-out estimate.

    `remaining_quarters` is sealed bottles × 4 plus the open bottles' levels,
    Reserve counting as half a quarter.
    """

    stock = models.ForeignKey(Stock, on_delete=models.CASCADE, related_name="level_readings")
    recorded_at = models.DateTimeField(default=timezone.now)
    remaining_quarters = models.DecimalField(max_digits=6, decimal_places=1)
    recorded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="level_readings",
    )

    class Meta:
        ordering = ["recorded_at"]
        indexes = [models.Index(fields=["stock", "recorded_at"])]

    def __str__(self):
        return f"{self.stock.name} — {self.remaining_quarters} quarters — {self.recorded_at:%Y-%m-%d %H:%M}"


class Routine(models.Model):
    """
    A recurring task that must be performed at regular intervals.
    Optionally linked to a Stock item that gets decremented on each entry.
    """

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="routines",
    )
    shared_with = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        blank=True,
        related_name="shared_routines",
    )
    name = models.CharField(max_length=200)
    description = models.CharField(max_length=1000, blank=True)
    interval_hours = models.PositiveIntegerField(
        validators=[MinValueValidator(1)],
        help_text="Number of hours between entries (minimum 1)",
    )
    interval_phases = models.JSONField(
        null=True,
        blank=True,
        default=None,
        help_text=(
            "Optional ordered list of interval phases. "
            "Each phase (except the last) must have 'count' (int >= 1) and 'interval_hours' (int >= 1). "
            "The last phase has only 'interval_hours' and repeats indefinitely. "
            "When null, interval_hours is used (fixed schedule)."
        ),
    )
    REMINDER_MODE_CHOICES = [
        ("intensive", "Intensive"),
        ("daily", "Daily"),
    ]
    REMINDER_INTERVAL_CHOICES = [
        (60, "1 hour"),
        (120, "2 hours"),
        (240, "4 hours"),
        (480, "8 hours"),
    ]
    # 'intensive' fires recurring reminders every `reminder_interval_minutes`
    # while the routine remains overdue (gated by `respect_quiet_hours` per
    # recipient). 'daily' skips the reminder loop entirely — the user's
    # daily heads-up covers it.
    reminder_mode = models.CharField(
        max_length=16,
        choices=REMINDER_MODE_CHOICES,
        default="intensive",
        help_text="'intensive' = repeating reminders; 'daily' = covered by heads-up only",
    )
    reminder_interval_minutes = models.PositiveIntegerField(
        choices=REMINDER_INTERVAL_CHOICES,
        default=120,
        help_text="Minutes between reminders when mode is 'intensive'",
    )
    # When True (default), reminders pause during the recipient's quiet hours.
    # Set to False for urgent routines (e.g. nightly medication) that must
    # fire regardless of time.
    respect_quiet_hours = models.BooleanField(default=True)
    stock = models.ForeignKey(
        Stock,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="routines",
        help_text="Optional stock item consumed on each entry",
    )
    stock_usage = models.PositiveIntegerField(
        default=1,
        validators=[MinValueValidator(1)],
        help_text="Units deducted from stock per entry",
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name

    def last_entry(self):
        if not hasattr(self, "_last_entry_cache"):
            if hasattr(self, "_prefetched_entries"):
                self._last_entry_cache = self._prefetched_entries[0] if self._prefetched_entries else None
            else:
                self._last_entry_cache = self.entries.order_by("-client_created_at").first()
        return self._last_entry_cache

    def entry_count(self):
        if not hasattr(self, "_entry_count_cache"):
            if hasattr(self, "_prefetched_entries"):
                self._entry_count_cache = len(self._prefetched_entries)
            else:
                self._entry_count_cache = self.entries.count()
        return self._entry_count_cache

    def next_due_at(self):
        last = self.last_entry()
        if last is None:
            return None

        if not self.interval_phases:
            return last.effective_created_at + timedelta(hours=self.interval_hours)

        # Phase-based scheduling: walk phases subtracting counts until we find
        # which phase the next entry falls in. The last phase repeats forever.
        remaining = self.entry_count()
        phase = self.interval_phases[-1]
        for p in self.interval_phases[:-1]:
            if remaining < p["count"]:
                phase = p
                break
            remaining -= p["count"]

        return last.effective_created_at + timedelta(hours=phase["interval_hours"])

    def is_overdue(self):
        """True when the exact due time has passed (or routine was never logged)."""
        due = self.next_due_at()
        if due is None:
            return True
        return timezone.now() >= due

    def is_due(self):
        """True when the routine is due today or already overdue (user's local date)."""
        due = self.next_due_at()
        if due is None:
            return True
        user_tz = ZoneInfo(self.user.timezone)
        due_date = due.astimezone(user_tz).date()
        today = timezone.now().astimezone(user_tz).date()
        return today >= due_date


class RoutineEntry(models.Model):
    """
    Audit record of a single routine execution.
    The most recent entry determines when the next due date is.
    """

    routine = models.ForeignKey(
        Routine,
        on_delete=models.CASCADE,
        related_name="entries",
    )
    completed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="completed_entries",
    )
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)
    # Functional time: the moment the user actually marked the routine done,
    # captured by the client (works offline). Defaults to `now()` server-side
    # for admin / direct-API writes that don't send the field. `created_at`
    # remains audit-only — see docs/plans/client-time-as-source-of-truth.md.
    client_created_at = models.DateTimeField(default=timezone.now)
    notes = models.CharField(max_length=1000, blank=True)
    # What the entry took from its product lives on its consumption
    # (`self.consumption`, a `StockConsumption`), like every other use.

    class Meta:
        ordering = ["-created_at"]
        verbose_name_plural = "routine entries"

    def __str__(self):
        return f"{self.routine.name} — {self.created_at:%Y-%m-%d %H:%M}"

    @property
    def effective_created_at(self):
        return self.client_created_at or self.created_at
