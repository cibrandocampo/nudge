from datetime import date, timedelta
from math import floor

from django.conf import settings
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_flex_fields import FlexFieldsModelSerializer
from rest_framework import serializers

from apps.core.mixins import SharedWithMixin
from apps.regulatory.clients import aemps
from apps.regulatory.serializers import RegulatorySummarySerializer

from .models import OpenContainer, Routine, RoutineEntry, Stock, StockConsumption, StockGroup, StockLot

User = get_user_model()

# A container stock's estimate needs readings at least this many days apart: a
# single day says more about one dose than about the pace.
CONTAINER_MIN_SPAN_DAYS = 2


def is_valid_gtin(value):
    """
    Validate a GTIN-14 and its mod-10 check digit.

    From the right of the first 13 digits, multiply alternately by 3 and 1
    starting with 3; the check digit completes the sum to the next multiple of
    ten. Mirrors `isValidGtin` in `frontend/src/utils/gs1.js` — the two must
    agree, or a code the scanner accepts would be refused on save.
    """
    if len(value) != 14 or not value.isdigit():
        return False
    total = sum(int(value[12 - i]) * (3 if i % 2 == 0 else 1) for i in range(13))
    return (10 - total % 10) % 10 == int(value[13])


def validate_client_created_at(value):
    """
    Validator for client-provided action timestamps.

    A time later than the server's now is taken as now: a device clock running
    ahead must not date a record in the future (nor, for a bottle's level, block
    every later reading until that time comes). Past times are kept, so an
    action queued offline keeps when it happened. When
    `OFFLINE_MAX_CLIENT_TIMESTAMP_SKEW_SECONDS` is set, a time further from now
    than that is refused first. Shared by every input that takes a
    `client_created_at`, so the rule is the same everywhere.
    """
    if value is None:
        return None
    now = timezone.now()
    skew = getattr(settings, "OFFLINE_MAX_CLIENT_TIMESTAMP_SKEW_SECONDS", None)
    if skew is not None and abs((now - value).total_seconds()) > skew:
        raise serializers.ValidationError(f"Client timestamp exceeds allowed skew ({skew}s).")
    return min(value, now)


class LotSelectionSerializer(serializers.Serializer):
    lot_id = serializers.IntegerField(min_value=1)
    quantity = serializers.IntegerField(min_value=1)


class LogInputSerializer(serializers.Serializer):
    """
    Input of `RoutineViewSet.log`: optional explicit lot selections (None or
    [] means FEFO) and an optional `client_created_at`. The quantity is not
    part of it, it comes from `routine.stock_usage`.
    """

    lot_selections = LotSelectionSerializer(many=True, required=False, allow_null=True)
    client_created_at = serializers.DateTimeField(required=False, allow_null=True)

    def validate_client_created_at(self, value):
        return validate_client_created_at(value)

    def validate_lot_selections(self, value):
        # `Stock.consume_lots` treats None as FEFO; an empty list means the same.
        if not value:
            return None
        lot_ids = [sel["lot_id"] for sel in value]
        if len(set(lot_ids)) != len(lot_ids):
            raise serializers.ValidationError("Duplicate lot_id in selection.")
        return value


class ConsumeInputSerializer(LogInputSerializer):
    """Input of `StockViewSet.consume`: the log input plus the quantity to take."""

    quantity = serializers.IntegerField(min_value=1, default=1)


class OpenContainerInputSerializer(LogInputSerializer):
    """Input of opening a bottle: the log input plus an optional label."""

    label = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")


class ProductLookupInputSerializer(serializers.Serializer):
    """Query of `StockViewSet.lookup`: the category, and optionally a GTIN-14 and a national code."""

    _category_error = "Must be one of: " + ", ".join(Stock.Category.values) + "."

    category = serializers.ChoiceField(
        choices=Stock.Category.choices,
        error_messages={"required": _category_error, "invalid_choice": _category_error},
    )
    gtin = serializers.CharField(required=False, allow_blank=True, default="")
    cn = serializers.CharField(required=False, allow_blank=True, default="")

    def validate_gtin(self, value):
        if value and not is_valid_gtin(value):
            raise serializers.ValidationError("Not a valid GTIN-14.")
        return value

    def validate_cn(self, value):
        if value and aemps.normalize_code(value) is None:
            raise serializers.ValidationError("Not a valid national code.")
        return value


class ContainerUpdateSerializer(serializers.Serializer):
    """Input of a bottle edit: its level and/or its label."""

    level = serializers.ChoiceField(choices=OpenContainer.Level.choices, required=False)
    label = serializers.CharField(max_length=40, required=False, allow_blank=True)
    client_created_at = serializers.DateTimeField(required=False, allow_null=True)

    def validate_client_created_at(self, value):
        return validate_client_created_at(value)


class ContainerOfferAnswerSerializer(serializers.Serializer):
    """The owner's answer to the CIMA container offer: the values they confirm."""

    accept = serializers.BooleanField()
    kind = serializers.ChoiceField(choices=Stock.Kind.choices, required=False)
    use_within_days = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    no_limit = serializers.BooleanField(required=False, default=False)


class ContainerEmptySerializer(serializers.Serializer):
    """Input of finishing a bottle: only when it happened."""

    client_created_at = serializers.DateTimeField(required=False, allow_null=True)

    def validate_client_created_at(self, value):
        return validate_client_created_at(value)


class StockLotSerializer(FlexFieldsModelSerializer):
    class Meta:
        model = StockLot
        fields = [
            "id",
            "quantity",
            "expiry_date",
            "lot_number",
            "serial_number",
            "raw_scan",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "created_at", "updated_at"]

    def validate_serial_number(self, value):
        """Turn a duplicate serial into a 400 instead of an IntegrityError 500.

        The DB constraint (`unique_serial_per_stock`) remains the real
        guarantee; this only makes the failure legible to the client. The stock
        is not on the serializer at validation time — the viewset injects it on
        `save()` — so it is read from the nested-route kwargs.
        """
        if not value:
            return value
        view = self.context.get("view")
        stock_pk = view.kwargs.get("stock_pk") if view else None
        if stock_pk is None:
            return value
        qs = StockLot.objects.filter(stock_id=stock_pk, serial_number=value)
        if self.instance is not None:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("This pack is already registered in this stock.")
        return value

    def validate_expiry_date(self, value):
        if value and value < date.today():
            raise serializers.ValidationError("Expiry date cannot be in the past.")
        return value


class StockGroupSerializer(FlexFieldsModelSerializer):
    class Meta:
        model = StockGroup
        fields = ["id", "name", "display_order", "created_at"]
        read_only_fields = ["id", "created_at"]


class OpenContainerSerializer(serializers.ModelSerializer):
    """An open bottle as the stock lists it, with its discard-by date."""

    discard_by = serializers.DateField(read_only=True)

    class Meta:
        model = OpenContainer
        fields = ["id", "label", "opened_on", "level", "lot_number", "expiry_date", "discard_by", "updated_at"]
        read_only_fields = fields


def unfinished_containers(stock):
    """The stock's open bottles that are not finished, from the prefetch when there is one."""
    if hasattr(stock, "_unfinished_containers"):
        return stock._unfinished_containers
    return list(stock.open_containers.filter(finished_at__isnull=True))


class StockSerializer(SharedWithMixin, FlexFieldsModelSerializer):
    """Serializer for Stock items.

    Raw fields a generic API consumer should rely on:

    - ``id``, ``name``, ``group`` / ``group_name``, ``lots``, ``updated_at``.
    - ``quantity``, ``quantity_available``, ``quantity_soon``,
      ``quantity_healthy``, ``quantity_expired`` — partitioned counts derived
      directly from ``lots``.
    - ``owner_id``, ``owner_display_name`` and ``user_timezone`` — identify
      the owner whose timezone anchors any time-based interpretation a
      client wishes to make.
    - ``shared_with`` / ``shared_with_details``, ``is_owner``.

    Convenience fields, **Nudge-specific** and computed from the raw fields
    above using Nudge's policy. A generic consumer is free to ignore them
    and apply its own classification:

    - ``stock_severity``, ``expiry_severity`` — Nudge's 3-tier severity strings.
      Thresholds configurable via ``STOCK_SEVERITY_*`` settings (see
      ``docs/configuration.md``).
    - ``estimated_depletion_date``, ``depletion_is_estimated``,
      ``daily_consumption_own``, ``daily_consumption_shared`` — depletion
      estimate using Nudge's heuristic.
    - ``requires_lot_selection`` — UI hint: there is a lot to choose (more than
      one consumable lot number / expiry, `Stock.has_lot_choice`), so the client
      asks which one before consuming.
    - ``is_pinned`` — whether the requesting user has pinned this stock to the
      top of their inventory. Per-viewer, like ``my_group``: on a shared stock
      the owner's pin says nothing about the recipient's.

    Regulatory identity (agency-neutral; today the only agency is AEMPS):

    - ``national_code`` — the pack's national code (Spain: the 6-digit CN).
      Writable by the owner, typed or sent from a scanned AI 712; derived from
      the GTIN, and read-only in effect, when the GTIN is an NTIN.
    - ``national_code_source`` — the agency the code belongs to.
    - ``regulatory`` — read-only summary of the official data (``null`` with
      no national code). ``name_offer_pending`` inside it is the owner's
      pending "use the official name?" question.
    """

    # `raw_scan` is forensic data: useful on the lot endpoint, dead weight on
    # every inventory fetch (this list prefetches all lots of all stocks).
    lots = StockLotSerializer(many=True, read_only=True, omit=["raw_scan"])
    quantity = serializers.SerializerMethodField()
    quantity_available = serializers.SerializerMethodField()
    quantity_soon = serializers.SerializerMethodField()
    quantity_healthy = serializers.SerializerMethodField()
    quantity_expired = serializers.SerializerMethodField()
    group_name = serializers.CharField(source="group.name", read_only=True, default=None)
    requires_lot_selection = serializers.SerializerMethodField()
    is_pinned = serializers.SerializerMethodField()
    estimated_depletion_date = serializers.SerializerMethodField()
    depletion_is_estimated = serializers.SerializerMethodField()
    daily_consumption_own = serializers.SerializerMethodField()
    daily_consumption_shared = serializers.SerializerMethodField()
    stock_severity = serializers.SerializerMethodField()
    expiry_severity = serializers.SerializerMethodField()
    shared_with = serializers.PrimaryKeyRelatedField(
        many=True,
        queryset=User.objects.all(),
        required=False,
    )
    shared_with_details = serializers.SerializerMethodField()
    is_owner = serializers.SerializerMethodField()
    owner_id = serializers.IntegerField(source="user.id", read_only=True)
    owner_display_name = serializers.CharField(source="user.display_name", read_only=True)
    user_timezone = serializers.CharField(source="user.timezone", read_only=True)
    my_group = serializers.SerializerMethodField()
    my_group_name = serializers.SerializerMethodField()
    my_groups = serializers.SerializerMethodField()
    regulatory = serializers.SerializerMethodField()
    open_containers = serializers.SerializerMethodField()
    remaining_quarters = serializers.SerializerMethodField()

    class Meta:
        model = Stock
        fields = [
            "id",
            "name",
            "group",
            "group_name",
            "my_group",
            "my_group_name",
            "my_groups",
            "quantity",
            "quantity_available",
            "quantity_soon",
            "quantity_healthy",
            "quantity_expired",
            "lots",
            "requires_lot_selection",
            "is_pinned",
            "estimated_depletion_date",
            "depletion_is_estimated",
            "daily_consumption_own",
            "daily_consumption_shared",
            "stock_severity",
            "expiry_severity",
            "shared_with",
            "shared_with_details",
            "is_owner",
            "owner_id",
            "owner_display_name",
            "user_timezone",
            "gtin",
            "default_lot_quantity",
            "national_code",
            "national_code_source",
            "regulatory",
            "kind",
            "category",
            "use_within_days",
            "use_within_set",
            "container_offer_pending",
            "open_containers",
            "remaining_quarters",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "quantity",
            "quantity_available",
            "quantity_soon",
            "quantity_healthy",
            "quantity_expired",
            "group_name",
            "my_group",
            "my_group_name",
            "my_groups",
            "lots",
            "requires_lot_selection",
            "is_pinned",
            "estimated_depletion_date",
            "depletion_is_estimated",
            "daily_consumption_own",
            "daily_consumption_shared",
            "stock_severity",
            "expiry_severity",
            "shared_with_details",
            "is_owner",
            "owner_id",
            "owner_display_name",
            "user_timezone",
            "national_code_source",
            "regulatory",
            "container_offer_pending",
            "open_containers",
            "remaining_quarters",
            "updated_at",
        ]

    def validate_gtin(self, value):
        """Reject a corrupt product code before it can be stored.

        Empty is the normal state — the field is optional and only ever filled
        from a scan or by hand — so only a non-empty value is checked.
        """
        if not value:
            return value
        if not is_valid_gtin(value):
            raise serializers.ValidationError("Invalid GTIN: it must be 14 digits with a valid check digit.")
        return value

    # `default_lot_quantity` needs no `validate_` hook: the model's
    # `MinValueValidator(1)` becomes `min_value=1` on the generated field, so
    # DRF rejects 0 before any hook would run. `None` still clears the value
    # back to "not known yet", which is the only other state worth expressing.

    def validate_group(self, value):
        request = self.context.get("request")
        if value and request and value.user != request.user:
            raise serializers.ValidationError("Invalid stock group.")
        return value

    def _validate_kind(self, attrs):
        """Lock the kind once the stock has history; sending a period confirms it.

        Units and bottles cannot be converted into each other, so a stock with
        lots, open bottles, consumptions or routine entries keeps its kind (400
        `kind_locked`). A `use_within_days` sent without `use_within_set` is a
        confirmed period; `use_within_set: false` clears the period.
        """
        if self.instance is not None and "kind" in attrs and attrs["kind"] != self.instance.kind:
            if self.instance.has_history():
                raise serializers.ValidationError(
                    {
                        "kind": serializers.ErrorDetail(
                            "The kind cannot change once the stock has history.", code="kind_locked"
                        )
                    }
                )
        if attrs.get("use_within_set") is False:
            attrs["use_within_days"] = None
        elif attrs.get("use_within_days") is not None and "use_within_set" not in attrs:
            attrs["use_within_set"] = True
        # One bottle per lot row by default: a container stock has no other
        # default lot quantity to learn (docs/plans/guided-stock-creation.md).
        if attrs.get("kind", self.instance.kind if self.instance else Stock.Kind.UNITS) == Stock.Kind.CONTAINER:
            attrs["default_lot_quantity"] = 1

    def validate(self, attrs):
        """Settle the national code from the GTIN and what the client sent.

        1. An NTIN (a Spanish GTIN that embeds the CN) wins; a different code
           sent alongside it is a contradiction, not a choice.
        2. Otherwise a code that was sent — typed by the owner or taken from a
           scanned AI 712, the backend cannot tell and does not need to — is
           normalised and validated, its check digit included; empty clears it.
        3. Otherwise the stored code stays: clearing a Spanish GTIN does not
           change which medicine the box is.

        None of this applies to an `other` stock: it holds no national code,
        not even one embedded in its GTIN (parapharmacy and biocides carry
        NTINs too), and a code sent with it is dropped rather than refused.
        A request that does not say the category but sends a code is medical.
        """
        attrs = super().validate(attrs)
        self._validate_kind(attrs)
        if "category" not in attrs and (attrs.get("national_code") or aemps.code_from_gtin(attrs.get("gtin") or "")):
            # A client that predates the category (an installed PWA not yet
            # updated) still sends codes: a code means it is treated as medical.
            attrs["category"] = Stock.Category.MEDICAL
        category = attrs.get("category", self.instance.category if self.instance else Stock.Category.OTHER)
        if category == Stock.Category.OTHER:
            attrs["national_code"], attrs["national_code_source"] = "", ""
            return attrs
        gtin = attrs.get("gtin", self.instance.gtin if self.instance else "")
        derived = aemps.code_from_gtin(gtin or "")
        sent = attrs.get("national_code")

        if derived is not None:
            if sent and aemps.normalize_code(sent) != derived:
                raise serializers.ValidationError(
                    {
                        "national_code": serializers.ErrorDetail(
                            "The national code does not match the one in the GTIN.",
                            code="national_code_mismatch",
                        )
                    }
                )
            attrs["national_code"], attrs["national_code_source"] = derived, aemps.SOURCE
        elif "national_code" in attrs:
            if not sent:
                attrs["national_code"], attrs["national_code_source"] = "", ""
            else:
                normalised = aemps.normalize_code(sent)
                if normalised is None:
                    raise serializers.ValidationError(
                        {
                            "national_code": serializers.ErrorDetail(
                                "Invalid national code: 6 digits, or 7 with a valid check digit.",
                                code="invalid_national_code",
                            )
                        }
                    )
                attrs["national_code"], attrs["national_code_source"] = normalised, aemps.SOURCE
        return attrs

    def get_regulatory(self, obj):
        if obj.presentation_id is None:
            return None
        return RegulatorySummarySerializer(obj, context=self.context).data

    def get_is_owner(self, obj):
        request = self.context.get("request")
        if not request:
            return True
        return obj.user == request.user

    def get_open_containers(self, obj):
        return OpenContainerSerializer(unfinished_containers(obj), many=True).data

    def get_remaining_quarters(self, obj):
        """Sealed x 4 plus the open levels; null for a stock counted in units."""
        if obj.kind != Stock.Kind.CONTAINER:
            return None
        return float(obj.remaining_quarters())

    def get_quantity(self, obj):
        # Use prefetched lots if available to avoid an extra aggregate query
        if "lots" in obj.__dict__.get("_prefetched_objects_cache", {}):
            return sum(lot.quantity for lot in obj.lots.all())
        return obj.quantity

    def _quantity_partition(self, obj):
        """Partition lot quantities into soon / healthy / expired buckets.

        Returns a cached dict so the four `get_quantity_*` getters share
        a single iteration over the lots list. Lots with `quantity <= 0`
        are skipped defensively (the post_save signal deletes them but
        bulk paths can leave stragglers — see MEMORY.md).

        Buckets follow the plan (`docs/plans/stock-severity-revised.md`):
            expired:  expiry_date <= today
            soon:     today < expiry_date < today + STOCK_SEVERITY_WARNING_DAYS
            healthy:  expiry_date IS NULL or expiry_date >= today + STOCK_SEVERITY_WARNING_DAYS
        """
        cache_attr = "_quantity_partition_cache"
        if hasattr(obj, cache_attr):
            return getattr(obj, cache_attr)

        today = date.today()
        cutoff = today + timedelta(days=settings.STOCK_SEVERITY_WARNING_DAYS)
        soon = healthy = expired = 0
        for lot in obj.lots.all():
            if lot.quantity <= 0:
                continue
            if lot.expiry_date is None:
                healthy += lot.quantity
            elif lot.expiry_date <= today:
                expired += lot.quantity
            elif lot.expiry_date < cutoff:
                soon += lot.quantity
            else:
                healthy += lot.quantity

        result = {
            "available": soon + healthy,
            "soon": soon,
            "healthy": healthy,
            "expired": expired,
        }
        setattr(obj, cache_attr, result)
        return result

    def get_quantity_available(self, obj):
        return self._quantity_partition(obj)["available"]

    def get_quantity_soon(self, obj):
        return self._quantity_partition(obj)["soon"]

    def get_quantity_healthy(self, obj):
        return self._quantity_partition(obj)["healthy"]

    def get_quantity_expired(self, obj):
        return self._quantity_partition(obj)["expired"]

    def get_requires_lot_selection(self, obj):
        return obj.has_lot_choice()

    def _consumption_data(self, obj):
        """Compute and cache consumption data for the stock.

        Combines two sources:
          1. Active routines linked to the stock (24/interval × usage).
          2. Direct `StockConsumption` rows (no routine entry: the routines
             already count by their rate) in the last 60 days, when
             trigger B is met (≥1 unit in last 30d AND ≥1 in prev 30d).

        The direct branch contribution is split between `_own` and
        `_shared` based on `consumed_by_id == obj.user_id`. A null
        `consumed_by` (FK SET_NULL after a user delete) counts as
        `_own` to keep the orphan datum useful without inflating the
        shared rate.

        `is_estimated` is True iff the direct branch contributed any
        non-zero units to the rate. The frontend uses this flag to
        prepend a subtle `≈` icon to the rendered "Until …" line.
        """
        cache_attr = "_consumption_data_cache"
        if hasattr(obj, cache_attr):
            return getattr(obj, cache_attr)
        if obj.kind == Stock.Kind.CONTAINER:
            result = self._container_consumption_data(obj)
            setattr(obj, cache_attr, result)
            return result

        active_routines = getattr(obj, "active_routines", None)
        if active_routines is None:
            active_routines = list(obj.routines.filter(is_active=True).select_related("user"))

        own = 0.0
        shared = 0.0
        for routine in active_routines:
            daily_rate = (24.0 / routine.interval_hours) * routine.stock_usage
            if routine.user_id == obj.user_id:
                own += daily_rate
            else:
                shared += daily_rate

        # Direct-consumption augmentation. Always evaluated — the trigger
        # decides whether it contributes anything.
        recent = getattr(obj, "recent_consumptions", None)
        if recent is None:
            window_start = timezone.now() - timedelta(days=settings.STOCK_DIRECT_CONSUMPTION_WINDOW_DAYS)
            recent = list(obj.consumptions.filter(client_created_at__gte=window_start, routine_entry__isnull=True))

        half_ago = timezone.now() - timedelta(days=settings.STOCK_DIRECT_CONSUMPTION_HALF_DAYS)
        last_month_units = sum(c.quantity for c in recent if c.client_created_at >= half_ago)
        prev_month_units = sum(c.quantity for c in recent if c.client_created_at < half_ago)

        is_estimated = False
        if last_month_units >= 1 and prev_month_units >= 1:
            own_direct_units = 0
            shared_direct_units = 0
            for c in recent:
                if c.consumed_by_id is None or c.consumed_by_id == obj.user_id:
                    own_direct_units += c.quantity
                else:
                    shared_direct_units += c.quantity

            window = float(settings.STOCK_DIRECT_CONSUMPTION_WINDOW_DAYS)
            own += own_direct_units / window
            shared += shared_direct_units / window
            is_estimated = (own_direct_units + shared_direct_units) > 0

        total = own + shared
        # Depletion is computed from the consumable quantity — expired lots
        # are NOT subtracted from the user's burn rate, so including them in
        # the numerator would overestimate days remaining (T164).
        qty_available = self.get_quantity_available(obj)

        if total > 0 and qty_available > 0:
            days = floor(qty_available / total)
            depletion_date = date.today() + timedelta(days=days)
        elif total > 0 and qty_available == 0:
            depletion_date = date.today()
        else:
            depletion_date = None

        result = {
            "own": round(own, 2) if own > 0 else None,
            "shared": round(shared, 2) if shared > 0 else None,
            "depletion_date": depletion_date,
            "is_estimated": is_estimated,
        }
        setattr(obj, cache_attr, result)
        return result

    def _container_consumption_data(self, obj):
        """The run-out estimate of a container stock, from its level readings.

        Routines say nothing here (a dose from a bottle has no size), so the
        rate is what the readings dropped over the window: the sum of the
        decreases between consecutive readings. An increase is an opening or an
        Undo moving a sealed bottle into an open one, not consumption. It needs
        two readings at least `CONTAINER_MIN_SPAN_DAYS` apart; with fewer there is no
        date, as for a units stock with no routine. Rates are in bottles a day.
        """
        readings = getattr(obj, "recent_readings", None)
        if readings is None:
            window_start = timezone.now() - timedelta(days=settings.STOCK_DIRECT_CONSUMPTION_WINDOW_DAYS)
            readings = list(obj.level_readings.filter(recorded_at__gte=window_start).order_by("recorded_at"))
        else:
            readings = sorted(readings, key=lambda r: r.recorded_at)

        result = {"own": None, "shared": None, "depletion_date": None, "is_estimated": False}
        if len(readings) < 2:
            return result
        span_days = (readings[-1].recorded_at - readings[0].recorded_at).total_seconds() / 86400
        if span_days < CONTAINER_MIN_SPAN_DAYS:
            return result

        own = shared = 0.0
        for previous, current in zip(readings, readings[1:]):
            drop = float(previous.remaining_quarters - current.remaining_quarters)
            if drop <= 0:
                continue
            if current.recorded_by_id is None or current.recorded_by_id == obj.user_id:
                own += drop
            else:
                shared += drop
        rate = (own + shared) / span_days
        if rate <= 0:
            return result

        remaining = float(obj.remaining_quarters())
        result.update(
            own=round(own / span_days / 4, 2) if own > 0 else None,
            shared=round(shared / span_days / 4, 2) if shared > 0 else None,
            depletion_date=date.today() + timedelta(days=floor(remaining / rate)),
            is_estimated=True,
        )
        return result

    def get_estimated_depletion_date(self, obj):
        return self._consumption_data(obj)["depletion_date"]

    def get_depletion_is_estimated(self, obj):
        return self._consumption_data(obj)["is_estimated"]

    def get_daily_consumption_own(self, obj):
        return self._consumption_data(obj)["own"]

    def get_daily_consumption_shared(self, obj):
        return self._consumption_data(obj)["shared"]

    def get_stock_severity(self, obj):
        """3-tier severity (T164). Replaces the previous `'out'`/`'low'`/`'ok'`
        model. The expiry signal lives on per-lot indicators only —
        `expiry_severity='soon'` no longer pushes the stock-level border.

        Returns:
            'critical' — red. Triggers:
                         - quantity_available == 0 (no lots, or all expired)
                         - depletion_date < today + STOCK_SEVERITY_CRITICAL_DAYS
            'low'      — orange. Triggers:
                         Tipo 2 (depletion present): days_left < STOCK_SEVERITY_WARNING_DAYS
                         Tipo 1 (no depletion):      quantity_healthy < STOCK_LOW_THRESHOLD_UNITS
            'ok'       — green. Otherwise.

        See `docs/plans/stock-severity-revised.md`.
        """
        qty_available = self.get_quantity_available(obj)
        if obj.kind == Stock.Kind.CONTAINER:
            bottles = unfinished_containers(obj)
            if qty_available == 0 and not bottles:
                return "critical"
            if qty_available == 0 and all(c.level == OpenContainer.Level.RESERVE for c in bottles):
                return "low"
        elif qty_available == 0:
            return "critical"

        depletion = self._consumption_data(obj)["depletion_date"]
        if depletion is not None:
            days_left = (depletion - date.today()).days
            if days_left < settings.STOCK_SEVERITY_CRITICAL_DAYS:
                return "critical"
            if days_left < settings.STOCK_SEVERITY_WARNING_DAYS:
                return "low"
            return "ok"

        # A bottle has no units to count: without an estimate it is fine.
        if obj.kind == Stock.Kind.CONTAINER:
            return "ok"
        # Tipo 1 — no consumption estimate; fall back to healthy-units count.
        if self.get_quantity_healthy(obj) >= settings.STOCK_LOW_THRESHOLD_UNITS:
            return "ok"
        return "low"

    def get_expiry_severity(self, obj):
        """Severity tier for stock lots' expiry dates.

        - any lot with qty > 0 and expiry_date <= today              → 'reached'
        - any lot with qty > 0 and today < expiry_date < today + 30d → 'soon'
        - otherwise                                                  → 'ok'

        'reached' takes precedence: a stock with one expired lot AND one
        soon-to-expire lot returns 'reached'.
        """
        today = date.today()
        cutoff = today + timedelta(days=settings.STOCK_SEVERITY_WARNING_DAYS)
        has_reached = False
        has_soon = False
        dates = [lot.expiry_date for lot in obj.lots.all() if lot.expiry_date is not None and lot.quantity > 0]
        # An open bottle expires on its discard-by date (opened + use within,
        # or the printed expiry if earlier), exactly like a lot.
        dates += [c.discard_by for c in unfinished_containers(obj) if c.discard_by is not None]
        for expiry in dates:
            if expiry <= today:
                has_reached = True
            elif expiry < cutoff:
                has_soon = True
        if has_reached:
            return "reached"
        if has_soon:
            return "soon"
        return "ok"

    def _get_override(self, obj):
        """Return the viewer's UserStockGroup row for `obj` (or None).

        ``None`` when there is no request, when the viewer is the stock's
        owner (the owner's group lives on ``Stock.group`` directly, no
        override concept applies), or when no override row exists. Reads
        from the prefetched ``_my_group_override`` attribute populated by
        ``StockViewSet.get_queryset`` to stay query-free in list endpoints.
        """
        request = self.context.get("request")
        if not request or obj.user_id == request.user.id:
            return None
        overrides = getattr(obj, "_my_group_override", None) or []
        return overrides[0] if overrides else None

    def get_my_group(self, obj):
        override = self._get_override(obj)
        return override.group_id if override else None

    def get_my_group_name(self, obj):
        override = self._get_override(obj)
        if not override or not override.group:
            return None
        return override.group.name

    def get_my_groups(self, obj):
        """The viewer's categories for this stock, in their list order.

        Reads the `_my_group_override` prefetch so list endpoints stay
        query-free; a stock that did not come through it (just created) is
        looked up.
        """
        request = self.context.get("request")
        if not request:
            return []
        rows = getattr(obj, "_my_group_override", None)
        if rows is None:
            rows = obj.group_overrides.filter(user=request.user).order_by("group__display_order", "group__name")
        return [row.group_id for row in rows]

    def get_is_pinned(self, obj):
        """Whether the viewer has pinned this stock.

        Reads the prefetched ``_my_pin`` attribute populated by
        ``StockViewSet.get_queryset`` so list endpoints stay query-free, and
        falls back to a direct query when the serializer is used outside that
        viewset — the same shape as the consumption fields above.

        No request (schema generation, shell) means no viewer, so nothing is
        pinned.
        """
        request = self.context.get("request")
        if not request:
            return False
        pins = getattr(obj, "_my_pin", None)
        if pins is None:
            return obj.pins.filter(user=request.user).exists()
        return bool(pins)


class StockConsumptionSerializer(FlexFieldsModelSerializer):
    stock_name = serializers.CharField(source="stock.name", read_only=True)
    consumed_by_id = serializers.IntegerField(source="consumed_by.id", read_only=True, default=None)
    consumed_by_display_name = serializers.CharField(source="consumed_by.display_name", read_only=True, default=None)
    # Where it comes from: the routine entry that made it, or null for a direct one.
    routine_name = serializers.CharField(source="routine_entry.routine.name", read_only=True, default=None)

    class Meta:
        model = StockConsumption
        fields = [
            "id",
            "stock",
            "stock_name",
            "quantity",
            "consumed_lots",
            "notes",
            "consumed_by_id",
            "consumed_by_display_name",
            "routine_entry",
            "routine_name",
            "created_at",
            "updated_at",
            "client_created_at",
        ]
        read_only_fields = [
            "id",
            "stock",
            "routine_entry",
            "routine_name",
            "stock_name",
            "quantity",
            "consumed_lots",
            "consumed_by_id",
            "consumed_by_display_name",
            "created_at",
            "updated_at",
            "client_created_at",
        ]


class RoutineSerializer(SharedWithMixin, FlexFieldsModelSerializer):
    """Serializer for Routine items.

    Raw fields a generic API consumer should rely on to compute its own
    interpretation of "due":

    - ``interval_hours`` — recurrence period (fixed schedule, used when interval_phases is null).
    - ``interval_phases`` — optional list of phases for dynamic scheduling. When set,
      overrides ``interval_hours`` for next-due-date calculation.
    - ``last_entry_at`` — ISO timestamp of the most recent completion (UTC).
    - ``entry_count`` — how many completions the routine has; with ``interval_phases`` it
      says which phase the next interval comes from.
    - ``next_due_at`` — ISO timestamp of the next due moment (UTC), derived
      from ``last_entry_at`` + the current phase's ``interval_hours``.
    - ``user_timezone`` — IANA string of the routine owner. Use it to render
      ``next_due_at`` / ``last_entry_at`` in local time and to apply any
      day-bucket logic the client needs.
    - ``stock`` (FK), ``stock_name``, ``stock_quantity``,
      ``stock_quantity_available`` — current state of the linked stock, if any.

    Convenience fields, **Nudge-specific**: ``is_due``, ``is_overdue``,
    ``hours_until_due``. They encode Nudge's policy ("due today in the
    owner's timezone" / "the exact due moment has passed"). A consumer
    that wants different semantics (e.g. "due this week", "due in less
    than 6 hours UTC") should ignore these and recompute from the raw
    fields above. They may be omitted in future versions.
    """

    # Read-only convenience field so the frontend doesn't need an extra request
    stock_name = serializers.CharField(source="stock.name", read_only=True)
    stock_quantity = serializers.IntegerField(source="stock.quantity", read_only=True)
    stock_quantity_available = serializers.IntegerField(
        source="stock.quantity_available", read_only=True, allow_null=True
    )
    # A container stock is never refused for lack of stock and needs no lot
    # choice: completing the routine takes nothing off the lots.
    stock_kind = serializers.CharField(source="stock.kind", read_only=True, default=None)

    # Computed fields
    last_entry_at = serializers.SerializerMethodField()
    entry_count = serializers.IntegerField(read_only=True)
    next_due_at = serializers.SerializerMethodField()
    is_due = serializers.SerializerMethodField()
    is_overdue = serializers.SerializerMethodField()
    hours_until_due = serializers.SerializerMethodField()
    requires_lot_selection = serializers.SerializerMethodField()

    # Sharing fields
    shared_with = serializers.PrimaryKeyRelatedField(
        many=True,
        queryset=User.objects.all(),
        required=False,
    )
    shared_with_details = serializers.SerializerMethodField()
    is_owner = serializers.SerializerMethodField()
    owner_id = serializers.IntegerField(source="user.id", read_only=True)
    owner_display_name = serializers.CharField(source="user.display_name", read_only=True)
    user_timezone = serializers.CharField(source="user.timezone", read_only=True)

    backdated_first_entry_at = serializers.DateTimeField(
        write_only=True,
        required=False,
        allow_null=True,
        help_text=(
            "Optional. When creating a routine, pre-dates the first "
            "RoutineEntry to this timestamp so the routine doesn't become "
            "immediately overdue. Useful when adding a routine that the "
            "user has already been doing prior to setup. Must not be in "
            "the future."
        ),
    )

    class Meta:
        model = Routine
        fields = [
            "id",
            "name",
            "description",
            "interval_hours",
            "interval_phases",
            "reminder_mode",
            "reminder_interval_minutes",
            "respect_quiet_hours",
            "stock",
            "stock_name",
            "stock_quantity",
            "stock_quantity_available",
            "stock_kind",
            "stock_usage",
            "is_active",
            "created_at",
            "updated_at",
            "last_entry_at",
            "entry_count",
            "next_due_at",
            "user_timezone",
            "is_due",
            "is_overdue",
            "hours_until_due",
            "requires_lot_selection",
            "shared_with",
            "shared_with_details",
            "is_owner",
            "owner_id",
            "owner_display_name",
            "backdated_first_entry_at",
        ]
        read_only_fields = [
            "id",
            "created_at",
            "updated_at",
            "stock_name",
            "stock_quantity",
            "stock_quantity_available",
            "stock_kind",
            "requires_lot_selection",
            "shared_with_details",
            "is_owner",
            "owner_id",
            "owner_display_name",
            "user_timezone",
        ]

    def validate_stock(self, value):
        request = self.context.get("request")
        if value and request:
            is_owner = value.user == request.user
            is_shared = value.shared_with.filter(pk=request.user.pk).exists()
            if not is_owner and not is_shared:
                raise serializers.ValidationError("Invalid stock item.")
        return value

    def validate_interval_phases(self, value):
        if value is None:
            return value

        if not isinstance(value, list) or len(value) < 2:
            raise serializers.ValidationError("interval_phases must be a list with at least 2 phases.")

        for i, phase in enumerate(value):
            is_last = i == len(value) - 1

            if "interval_hours" not in phase:
                raise serializers.ValidationError(f"Phase {i + 1} is missing 'interval_hours'.")
            if not isinstance(phase["interval_hours"], int) or phase["interval_hours"] < 1:
                raise serializers.ValidationError(f"Phase {i + 1}: 'interval_hours' must be an integer >= 1.")

            if is_last:
                if "count" in phase:
                    raise serializers.ValidationError(
                        "The last phase must not have a 'count' (it repeats indefinitely)."
                    )
            else:
                if "count" not in phase:
                    raise serializers.ValidationError(f"Phase {i + 1} must have a 'count'.")
                if not isinstance(phase["count"], int) or phase["count"] < 1:
                    raise serializers.ValidationError(f"Phase {i + 1}: 'count' must be an integer >= 1.")

        return value

    def get_is_owner(self, obj):
        request = self.context.get("request")
        if not request:
            return True
        return obj.user == request.user

    def validate_backdated_first_entry_at(self, value):
        if value and value > timezone.now():
            raise serializers.ValidationError("Cannot be in the future.")
        return value

    def create(self, validated_data):
        backdated_at = validated_data.pop("backdated_first_entry_at", None)
        routine = super().create(validated_data)
        if backdated_at:
            RoutineEntry.objects.create(routine=routine, created_at=backdated_at)
        return routine

    def get_last_entry_at(self, obj):
        last = obj.last_entry()
        # Use the effective action time so UI "last done" reflects when the
        # user actually performed the routine, not when the offline queue
        # synced it (same principle as next_due_at).
        return last.effective_created_at if last else None

    def get_next_due_at(self, obj):
        return obj.next_due_at()

    def get_is_due(self, obj):
        return obj.is_due()

    def get_is_overdue(self, obj):
        return obj.is_overdue()

    def get_hours_until_due(self, obj):
        due = obj.next_due_at()
        if due is None:
            return None
        delta = (due - timezone.now()).total_seconds() / 3600
        return round(delta, 1)

    def get_requires_lot_selection(self, obj):
        if not obj.stock_id or obj.stock.kind == Stock.Kind.CONTAINER:
            return False
        return obj.stock.has_lot_choice()


class RoutineEntrySerializer(FlexFieldsModelSerializer):
    routine_name = serializers.CharField(source="routine.name", read_only=True)
    stock_name = serializers.CharField(source="routine.stock.name", read_only=True, default=None)
    completed_by_id = serializers.IntegerField(source="completed_by.id", read_only=True, default=None)
    completed_by_display_name = serializers.CharField(source="completed_by.display_name", read_only=True, default=None)
    # What the entry took lives on its consumption; the field keeps its shape so
    # clients and their offline caches read it as before.
    consumed_lots = serializers.SerializerMethodField()

    class Meta:
        model = RoutineEntry
        fields = [
            "id",
            "routine",
            "routine_name",
            "stock_name",
            "completed_by_id",
            "completed_by_display_name",
            "created_at",
            "updated_at",
            "client_created_at",
            "notes",
            "consumed_lots",
        ]
        read_only_fields = [
            "id",
            "routine",
            "created_at",
            "updated_at",
            "client_created_at",
            "consumed_lots",
            "stock_name",
            "completed_by_id",
            "completed_by_display_name",
        ]

    def get_consumed_lots(self, entry):
        consumption = getattr(entry, "consumption", None)
        return consumption.consumed_lots if consumption is not None else []
