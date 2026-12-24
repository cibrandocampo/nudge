import logging
from datetime import date, timedelta
from zoneinfo import ZoneInfo

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import F, Prefetch, Q
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action, api_view
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.core.mixins import OptimisticLockingMixin
from apps.core.permissions import IsOwner
from apps.notifications.models import NotificationState
from apps.notifications.push import notify_routine_shared, notify_stock_shared
from apps.regulatory import services as regulatory_services
from apps.regulatory.models import MedicineLeaflet, Presentation
from apps.regulatory.serializers import MedicineLeafletSerializer, RegulatoryDetailSerializer

from .lookup import lookup_product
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
    restore_consumed_lots,
    set_user_stock_groups,
)
from .serializers import (
    ConsumeInputSerializer,
    ContainerEmptySerializer,
    ContainerOfferAnswerSerializer,
    ContainerUpdateSerializer,
    LogInputSerializer,
    OpenContainerInputSerializer,
    ProductLookupInputSerializer,
    RoutineEntrySerializer,
    RoutineSerializer,
    StockConsumptionSerializer,
    StockGroupSerializer,
    StockLotSerializer,
    StockSerializer,
)
from .throttles import ProductLookupThrottle

logger = logging.getLogger(__name__)

# "Refresh info" pressed again within this window reuses the fetch in flight.
REFRESH_MIN_INTERVAL = timedelta(seconds=60)


def id_query_param(request, name):
    """The query parameter `name` as an id, None when absent, or a 400 under `name`.

    ASCII digits only: `int()` also takes Unicode digits («²») and the database then
    refuses them, which ended in a 500 (#217).
    """
    raw = request.query_params.get(name)
    if not raw:
        return None
    if not (raw.isascii() and raw.isdigit()):
        raise ValidationError({name: ["A valid id is required."]})
    return int(raw)


class StockGroupViewSet(viewsets.ModelViewSet):
    serializer_class = StockGroupSerializer

    def get_queryset(self):
        return StockGroup.objects.filter(user=self.request.user)

    def perform_create(self, serializer):
        serializer.save(user=self.request.user)


class StockViewSet(OptimisticLockingMixin, viewsets.ModelViewSet):
    serializer_class = StockSerializer

    def get_queryset(self):
        active_routines = Prefetch(
            "routines",
            queryset=Routine.objects.filter(is_active=True).select_related("user"),
            to_attr="active_routines",
        )
        consumptions_window_start = timezone.now() - timedelta(
            days=settings.STOCK_DIRECT_CONSUMPTION_WINDOW_DAYS,
        )
        recent_consumptions = Prefetch(
            "consumptions",
            # Direct ones only: a routine's consumptions are already in its rate.
            queryset=StockConsumption.objects.filter(
                client_created_at__gte=consumptions_window_start, routine_entry__isnull=True
            ),
            to_attr="recent_consumptions",
        )
        # Container stocks: the open bottles (finished ones are history) and the
        # level readings of the estimate window.
        # `to_attr`, not the relation's own cache: `stock.open_containers` must keep
        # meaning every bottle (finished ones too) wherever the stock is used.
        open_containers = Prefetch(
            "open_containers",
            queryset=OpenContainer.objects.filter(finished_at__isnull=True),
            to_attr="_unfinished_containers",
        )
        recent_readings = Prefetch(
            "level_readings",
            queryset=LevelReading.objects.filter(recorded_at__gte=consumptions_window_start).order_by("recorded_at"),
            to_attr="recent_readings",
        )
        return (
            Stock.objects.filter(Q(user=self.request.user) | Q(shared_with=self.request.user))
            .distinct()
            # The regulatory summary comes from these joins and the two prefetches below
            # (query budget); the agency payloads are never needed, so they are deferred.
            .select_related("group", "user", "presentation__medicine")
            .defer("presentation__raw", "presentation__medicine__raw")
            .prefetch_related(
                "lots",
                "shared_with",
                active_routines,
                recent_consumptions,
                open_containers,
                recent_readings,
                "presentation__supply_problems",
                "presentation__medicine__safety_notices",
                Prefetch(
                    "group_overrides",
                    queryset=UserStockGroup.objects.select_related("group")
                    .filter(user=self.request.user)
                    .order_by("group__display_order", "group__name"),
                    to_attr="_my_group_override",
                ),
                Prefetch(
                    "pins",
                    queryset=UserStockPin.objects.filter(user=self.request.user),
                    to_attr="_my_pin",
                ),
            )
            .order_by("name")
        )

    def get_permissions(self):
        if self.action in (
            "update",
            "partial_update",
            "destroy",
            "regulatory_refresh",
            "regulatory_name_offer",
            "regulatory_container_offer",
        ):
            return [IsAuthenticated(), IsOwner()]
        return super().get_permissions()

    @staticmethod
    def _parse_group_ids(user, raw, field):
        """The set of `user`'s own group ids in `raw`, or a 400 under `field`."""
        if not isinstance(raw, list) or any(not isinstance(value, int) or isinstance(value, bool) for value in raw):
            raise ValidationError({field: ["A list of group ids is required."]})
        ids = set(raw)
        if StockGroup.objects.filter(user=user, id__in=ids).count() != len(ids):
            raise ValidationError({field: ["Invalid group."]})
        return ids

    @staticmethod
    def _load_my_groups(stock, user):
        """Refresh the prefetch the serializer reads after a category write."""
        stock._my_group_override = list(
            UserStockGroup.objects.select_related("group")
            .filter(user=user, stock=stock)
            .order_by("group__display_order", "group__name")
        )

    @staticmethod
    def _sync_owner_group(serializer, stock):
        """The single-category `group` field writes through to the owner's categories."""
        if "group" in serializer.validated_data:
            group = serializer.validated_data["group"]
            set_user_stock_groups(stock.user, stock, [group.pk] if group else [])

    def perform_create(self, serializer):
        my_groups = None
        if "my_groups" in self.request.data:
            my_groups = self._parse_group_ids(self.request.user, self.request.data["my_groups"], "my_groups")
        stock = serializer.save(user=self.request.user)
        self._sync_owner_group(serializer, stock)
        if my_groups is not None:
            set_user_stock_groups(stock.user, stock, my_groups)
        if stock.national_code:
            regulatory_services.link_stock(stock, offer_name=True, touch_updated_at=True)
        logger.info("Stock %r created (user %s).", stock.name, self.request.user.username)

    def perform_update(self, serializer):
        # Linked here, before `update()` serialises the response: the PATCH
        # answer must already carry the new (pending) regulatory summary.
        previous_code = serializer.instance.national_code
        stock = serializer.save()
        self._sync_owner_group(serializer, stock)
        if stock.national_code != previous_code:
            regulatory_services.link_stock(stock, offer_name=True, touch_updated_at=True)

    def update(self, request, *args, **kwargs):
        instance = self.get_object()
        previous_shared = set(instance.shared_with.values_list("pk", flat=True))
        response = super().update(request, *args, **kwargs)
        instance.refresh_from_db()
        new_shared = set(instance.shared_with.values_list("pk", flat=True))
        for user_pk in new_shared - previous_shared:
            new_user = get_user_model().objects.filter(pk=user_pk).first()
            if new_user:
                notify_stock_shared(instance, new_user)
        return response

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        logger.info("Stock %r deleted (user %s).", instance.name, request.user.username)
        return super().destroy(request, *args, **kwargs)

    @action(detail=False, methods=["get"], url_path="lookup", throttle_classes=[ProductLookupThrottle])
    def lookup(self, request):
        """What is known about a product before its stock exists (the creation flow).

        ``category`` is required; ``gtin`` (GTIN-14) and ``cn`` (national code)
        are optional. Invalid input is a 400 and calls nobody; past validation
        the answer is always 200, ``unavailable`` when an upstream is off or down.
        """
        params = ProductLookupInputSerializer(data=request.query_params)
        params.is_valid(raise_exception=True)
        return Response(lookup_product(**params.validated_data))

    @action(detail=True, methods=["patch"], url_path="my-group")
    def my_group(self, request, pk=None):
        """Set the requesting user's personal group for this stock."""
        stock = self.get_object()
        group_id = request.data.get("group")

        if group_id is not None:
            try:
                group = StockGroup.objects.get(id=group_id, user=request.user)
            except StockGroup.DoesNotExist:
                return Response(
                    {"group": ["Invalid group."]},
                    status=status.HTTP_400_BAD_REQUEST,
                )
        else:
            group = None

        set_user_stock_groups(request.user, stock, [group.pk] if group else [])
        self._load_my_groups(stock, request.user)

        serializer = self.get_serializer(stock)
        return Response(serializer.data)

    @action(detail=True, methods=["put"], url_path="my-groups")
    def my_groups(self, request, pk=None):
        """Replace the requesting user's categories for this stock.

        Anyone with access may call it: categories are personal, so a
        recipient files a shared stock without being able to edit it.
        """
        stock = self.get_object()
        group_ids = self._parse_group_ids(request.user, request.data.get("groups"), "groups")
        set_user_stock_groups(request.user, stock, group_ids)
        self._load_my_groups(stock, request.user)
        return Response(self.get_serializer(stock).data)

    @action(detail=True, methods=["post", "delete"], url_path="pin")
    def pin(self, request, pk=None):
        """Pin or unpin this stock for the requesting user.

        A dedicated action rather than a field on the stock, because stock
        writes are gated on ``IsOwner`` and a recipient of a shared stock must
        be able to pin it. Access is whatever ``get_queryset`` already
        grants — owner or shared-with — so a stranger gets 404, not 403.

        Both verbs are idempotent: pinning something already pinned succeeds,
        unpinning something not pinned succeeds.
        """
        stock = self.get_object()

        if request.method == "DELETE":
            UserStockPin.objects.filter(user=request.user, stock=stock).delete()
            return Response(status=status.HTTP_204_NO_CONTENT)

        pin, _ = UserStockPin.objects.get_or_create(
            user=request.user,
            stock=stock,
            defaults={"display_order": UserStockPin.objects.filter(user=request.user).count()},
        )
        stock._my_pin = [pin]
        return Response(self.get_serializer(stock).data)

    @action(detail=True, methods=["post"], url_path="consume")
    def consume(self, request, pk=None):
        """
        Consume units from a stock item directly (without a routine).
        Accepts optional lot_selections; otherwise uses FEFO.
        """
        stock = self.get_object()
        input_serializer = ConsumeInputSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        quantity = input_serializer.validated_data["quantity"]
        lot_selections = input_serializer.validated_data.get("lot_selections")
        client_created_at = input_serializer.validated_data.get("client_created_at")

        with transaction.atomic():
            consumed_lots = stock.consume_lots(quantity, lot_selections)
            consumption_kwargs = {
                "stock": stock,
                "consumed_by": request.user,
                "quantity": quantity,
                "consumed_lots": consumed_lots,
            }
            if client_created_at is not None:
                consumption_kwargs["client_created_at"] = client_created_at
            consumption = StockConsumption.objects.create(**consumption_kwargs)
            stock.save(update_fields=["updated_at"])

        logger.info("Stock %r consumed %d unit(s) (user %s).", stock.name, quantity, request.user.username)
        # Through the viewer's queryset and context: this response replaces the
        # cached row, so its per-viewer fields (pin, categories) must be real.
        stock = self.get_queryset().get(pk=stock.pk)
        # Additive: clients keep reading the stock; the id is what Undo needs.
        return Response({**self.get_serializer(stock).data, "consumption_id": consumption.id})

    # ── Container stocks: open bottles and their level ──────────────────────
    # Owner and guests alike, like `consume`: whoever shares the bottle can say
    # how full it is. Every change writes a `LevelReading` for the estimate.

    def _stock_response(self, stock, status_code=status.HTTP_200_OK, **extra):
        # Through the viewer's queryset, like `consume`: per-viewer fields stay real.
        stock = self.get_queryset().get(pk=stock.pk)
        return Response({**self.get_serializer(stock).data, **extra}, status=status_code)

    def _open_container(self, stock, cid):
        # Locked: two "empty" or level requests racing (a double tap, a replayed
        # queue entry) must not both act on the same state. Callers are atomic.
        container = stock.open_containers.select_for_update().filter(pk=cid).first()
        if container is None:
            raise NotFound
        return container

    @action(detail=True, methods=["post"], url_path="containers")
    def open_container(self, request, pk=None):
        """Open a bottle: one sealed unit leaves the lots and becomes an open bottle at Full.

        The unit is taken through `consume_lots` and recorded as a
        `StockConsumption`, so the consumption order applies (never an expired
        lot) and the existing Undo of that consumption closes the bottle again.
        """
        stock = self.get_object()
        if stock.kind != Stock.Kind.CONTAINER:
            return Response({"code": "not_a_container"}, status=status.HTTP_400_BAD_REQUEST)
        input_serializer = OpenContainerInputSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        data = input_serializer.validated_data
        at = data.get("client_created_at") or timezone.now()

        with transaction.atomic():
            consumed_lots = stock.consume_lots(1, data.get("lot_selections"))
            consumption = StockConsumption.objects.create(
                stock=stock,
                consumed_by=request.user,
                quantity=1,
                consumed_lots=consumed_lots,
                client_created_at=at,
            )
            lot = consumed_lots[0]
            container = OpenContainer.objects.create(
                stock=stock,
                label=data["label"],
                opened_on=at.astimezone(ZoneInfo(request.user.timezone)).date(),
                lot_number=lot["lot_number"] or "",
                expiry_date=date.fromisoformat(lot["expiry_date"]) if lot["expiry_date"] else None,
                consumption=consumption,
                opened_by=request.user,
                level_set_at=at,
            )
            stock.record_level(request.user, at)
            stock.save(update_fields=["updated_at"])

        logger.info("Stock %r: bottle opened (user %s).", stock.name, request.user.username)
        return self._stock_response(
            stock, status.HTTP_201_CREATED, consumption_id=consumption.id, container_id=container.id
        )

    @action(detail=True, methods=["patch"], url_path=r"containers/(?P<cid>[0-9]+)")
    def update_container(self, request, pk=None, cid=None):
        """Set a bottle's level and/or label.

        The reading taken latest wins, by the time the device took it
        (`client_created_at`, or now), not by the order the readings arrive in:
        one taken before the bottle's current level (`level_set_at`) — a reading
        queued offline while someone else set the bottle — is refused with
        409 `level_outdated` and changes nothing.
        """
        stock = self.get_object()
        input_serializer = ContainerUpdateSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        data = input_serializer.validated_data

        with transaction.atomic():
            container = self._open_container(stock, cid)
            if container.finished_at is not None:
                return Response({"code": "container_finished"}, status=status.HTTP_409_CONFLICT)
            level_changed = False
            if "level" in data:
                at = data.get("client_created_at") or timezone.now()
                if at < container.level_set_at:
                    return Response({"code": "level_outdated"}, status=status.HTTP_409_CONFLICT)
                level_changed = data["level"] != container.level
                container.level = data["level"]
                container.level_set_at = at
            if "label" in data:
                container.label = data["label"]
            container.save()
            if level_changed:
                stock.record_level(request.user, at)
            stock.save(update_fields=["updated_at"])

        return self._stock_response(stock, container_id=container.id)

    @action(detail=True, methods=["post"], url_path=r"containers/(?P<cid>[0-9]+)/empty")
    def empty_container(self, request, pk=None, cid=None):
        """Finish a bottle. Idempotent: a bottle already finished answers the stock as it is."""
        stock = self.get_object()
        input_serializer = ContainerEmptySerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        at = input_serializer.validated_data.get("client_created_at") or timezone.now()

        with transaction.atomic():
            container = self._open_container(stock, cid)
            if container.finished_at is None:
                container.finished_at = at
                container.save(update_fields=["finished_at", "updated_at"])
                stock.record_level(request.user, at)
                stock.save(update_fields=["updated_at"])
                logger.info("Stock %r: bottle finished (user %s).", stock.name, request.user.username)
        return self._stock_response(stock, container_id=container.id)

    @action(detail=True, methods=["post"], url_path=r"containers/(?P<cid>[0-9]+)/reopen")
    def reopen_container(self, request, pk=None, cid=None):
        """Undo a finish. Idempotent: a bottle still open answers the stock as it is.

        The reading the finish wrote (recorded at its `finished_at`) goes too: the
        run-out estimate adds up every drop between readings, and that drop never
        happened. No new reading: the bottle is back on the level it had.
        """
        stock = self.get_object()
        with transaction.atomic():
            container = self._open_container(stock, cid)
            if container.finished_at is not None:
                stock.level_readings.filter(recorded_at=container.finished_at).delete()
                container.finished_at = None
                container.save(update_fields=["finished_at", "updated_at"])
                stock.save(update_fields=["updated_at"])
                logger.info("Stock %r: bottle reopened (user %s).", stock.name, request.user.username)
        return self._stock_response(stock, container_id=container.id)

    @action(detail=True, methods=["get"], url_path="regulatory")
    def regulatory(self, request, pk=None):
        """Everything known about the stock's medicine. Owner and guests alike."""
        stock = self.get_object()
        if stock.presentation_id is None:
            return Response({"code": "no_national_code"}, status=status.HTTP_404_NOT_FOUND)
        return Response(RegulatoryDetailSerializer(stock, context=self.get_serializer_context()).data)

    @action(detail=True, methods=["post"], url_path="regulatory/refresh")
    def regulatory_refresh(self, request, pk=None):
        """Handle "Refresh info": fetch again and ask about the official name again.

        The flag is written with ``QuerySet.update()``: it is not the owner
        editing the stock, and bumping ``updated_at`` would make queued offline
        edits fail with 412. A fetch already attempted in the last minute is
        not repeated — the answer would be the same.

        An enqueued fetch marks the presentation ``pending``: that is how the
        client learns a fetch is in flight (it polls while pending) and when it
        is over (the task writes ``ok`` / ``not_found`` / ``error``). With
        fetching disabled nothing would ever clear it, so nothing is marked.
        """
        stock = self.get_object()
        if stock.presentation_id is None:
            return Response({"code": "no_national_code"}, status=status.HTTP_400_BAD_REQUEST)

        Stock.objects.filter(pk=stock.pk).update(name_offer_pending=True)
        presentation = stock.presentation
        recent = presentation.last_attempt_at and timezone.now() - presentation.last_attempt_at < REFRESH_MIN_INTERVAL
        if settings.REGULATORY_FETCH_ENABLED and not recent:
            Presentation.objects.filter(pk=presentation.pk).update(fetch_status=Presentation.FetchStatus.PENDING)
            regulatory_services.enqueue_refresh(presentation)

        stock = self.get_queryset().get(pk=stock.pk)
        return Response(self.get_serializer(stock).data, status=status.HTTP_202_ACCEPTED)

    @action(detail=True, methods=["get"], url_path="leaflet")
    def leaflet(self, request, pk=None):
        """The sanitised patient leaflet of the stock's medicine. Owner and guests alike.

        Loaded here and only here: the list never joins the leaflet table.
        """
        stock = self.get_object()
        medicine = stock.presentation.medicine if stock.presentation_id else None
        if medicine is None:
            return Response({"code": "no_national_code"}, status=status.HTTP_404_NOT_FOUND)
        leaflet = MedicineLeaflet.objects.filter(medicine=medicine).select_related("medicine").first()
        if leaflet is None:
            return Response({"code": "leaflet_pending"}, status=status.HTTP_404_NOT_FOUND)
        return Response(MedicineLeafletSerializer(leaflet).data)

    @action(detail=True, methods=["post"], url_path="container-offer")
    def regulatory_container_offer(self, request, pk=None):
        """The owner's answer to "track it by bottles? use within …?".

        Accepting applies the values the owner sends, which may differ from the
        suggestion (they can edit the period); a kind the stock can no longer
        change (it has history) is kept and only the period applies. Declining
        clears the question without bumping ``updated_at``.
        """
        stock = self.get_object()
        input_serializer = ContainerOfferAnswerSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        data = input_serializer.validated_data
        if not data["accept"]:
            Stock.objects.filter(pk=stock.pk).update(container_offer_pending=False)
            return self._stock_response(stock)

        fields = ["container_offer_pending", "updated_at"]
        if "kind" in data and data["kind"] != stock.kind and not stock.has_history():
            stock.kind = data["kind"]
            fields.append("kind")
        if data.get("no_limit"):
            stock.use_within_days, stock.use_within_set = None, True
            fields += ["use_within_days", "use_within_set"]
        elif data.get("use_within_days") is not None:
            stock.use_within_days, stock.use_within_set = data["use_within_days"], True
            fields += ["use_within_days", "use_within_set"]
        stock.container_offer_pending = False
        stock.save(update_fields=fields)
        return self._stock_response(stock)

    @action(detail=True, methods=["post"], url_path="regulatory/name-offer")
    def regulatory_name_offer(self, request, pk=None):
        """The owner's answer to "use the official name?".

        Accepting is a real edit of the stock (its name changes), so it bumps
        ``updated_at``; declining only clears the question and does not.
        """
        stock = self.get_object()
        accept = request.data.get("accept")
        if not isinstance(accept, bool):
            return Response({"code": "invalid_body"}, status=status.HTTP_400_BAD_REQUEST)

        if accept:
            medicine = stock.presentation.medicine if stock.presentation_id else None
            if medicine is None:
                return Response({"code": "official_name_unavailable"}, status=status.HTTP_409_CONFLICT)
            stock.name = medicine.name
            stock.name_offer_pending = False
            stock.save(update_fields=["name", "name_offer_pending", "updated_at"])
        else:
            Stock.objects.filter(pk=stock.pk).update(name_offer_pending=False)

        stock = self.get_queryset().get(pk=stock.pk)
        return Response(self.get_serializer(stock).data)


class StockLotViewSet(OptimisticLockingMixin, viewsets.ModelViewSet):
    serializer_class = StockLotSerializer
    # A lot is added or deleted, never edited: a wrong one is deleted and added again.
    http_method_names = ["post", "delete", "head", "options"]

    def get_queryset(self):
        stock_pk = self.kwargs.get("stock_pk")
        return StockLot.objects.filter(
            Q(stock__user=self.request.user) | Q(stock__shared_with=self.request.user),
            stock_id=stock_pk,
        ).distinct()

    def _get_stock_for_create(self):
        """The stock a new lot is being added to, or 404.

        Visibility is the rule, not ownership — the same filter `get_queryset`
        applies to every other verb here. This used to demand `user=request.user`,
        which left the recipient of a shared stock able to consume from it, edit
        its lots and delete them, but not add the box they had just bought. The
        frontend never agreed with that: `StockDetailPage` renders the add-lot
        form for guests too, with a branch of its own for them, so the only thing
        the restriction produced was a 403 at the end of a form the app had
        invited the user to fill in.

        404 rather than 403: a stock the caller cannot see should be
        indistinguishable from one that does not exist. The old code raised
        `PermissionDenied` carrying the text "Stock item not found." — a 403 that
        described a 404, so neither the status nor the message was true.
        """
        stock_pk = self.kwargs.get("stock_pk")
        stock = (
            Stock.objects.filter(
                Q(user=self.request.user) | Q(shared_with=self.request.user),
                pk=stock_pk,
            )
            .distinct()
            .first()
        )
        if stock is None:
            raise NotFound("Stock item not found.")
        return stock

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        stock = self._get_stock_for_create()
        data = serializer.validated_data
        # No-merge invariant: a lot carrying a serial identifies one physical
        # pack. An incoming serial never merges, and a serialized row is never a
        # merge target — otherwise the second box of a lot would be absorbed by
        # the first and its serial silently dropped.
        existing = None
        if not data.get("serial_number", ""):
            existing = StockLot.objects.filter(
                stock=stock,
                lot_number=data.get("lot_number", ""),
                expiry_date=data.get("expiry_date"),
                serial_number="",
            ).first()
        if existing:
            existing.quantity = F("quantity") + data["quantity"]
            existing.save(update_fields=["quantity"])
            existing.refresh_from_db()
            return Response(
                StockLotSerializer(existing).data,
                status=status.HTTP_201_CREATED,
            )
        serializer.save(stock=stock)
        return Response(serializer.data, status=status.HTTP_201_CREATED)


class RoutineViewSet(OptimisticLockingMixin, viewsets.ModelViewSet):
    serializer_class = RoutineSerializer

    def get_queryset(self):
        """Routine list/detail queryset.

        Prefetch budget for the serializer fields:
        - ``entries`` (latest, exposed as ``_prefetched_entries``) — used by
          ``Routine.last_entry`` (and therefore ``next_due_at``, ``is_due``,
          ``is_overdue``, ``hours_until_due``).
        - ``shared_with`` — used by ``SharedWithMixin``.
        - ``stock__lots`` — used by ``stock_quantity``,
          ``stock_quantity_available`` and ``get_requires_lot_selection``.
          Without it each routine triggers three extra queries.
        """
        latest_entry = Prefetch(
            "entries",
            queryset=RoutineEntry.objects.order_by("-client_created_at"),
            to_attr="_prefetched_entries",
        )
        return (
            Routine.objects.filter(Q(user=self.request.user) | Q(shared_with=self.request.user))
            .distinct()
            .select_related("stock", "user")
            .prefetch_related(latest_entry, "shared_with", "stock__lots")
        )

    def get_permissions(self):
        if self.action in ("update", "partial_update", "destroy"):
            return [IsAuthenticated(), IsOwner()]
        return super().get_permissions()

    def perform_create(self, serializer):
        routine = serializer.save(user=self.request.user)
        logger.info("Routine %r created (user %s).", routine.name, self.request.user.username)

    def update(self, request, *args, **kwargs):
        instance = self.get_object()
        previous_shared = set(instance.shared_with.values_list("pk", flat=True))
        response = super().update(request, *args, **kwargs)
        instance.refresh_from_db()
        new_shared = set(instance.shared_with.values_list("pk", flat=True))
        for user_pk in new_shared - previous_shared:
            new_user = get_user_model().objects.filter(pk=user_pk).first()
            if new_user:
                notify_routine_shared(instance, new_user)
        return response

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        logger.info("Routine %r deleted (user %s).", instance.name, request.user.username)
        return super().destroy(request, *args, **kwargs)

    @action(detail=True, methods=["post"], url_path="log")
    def log(self, request, pk=None):
        """
        Log a routine execution (create a RoutineEntry).
        Decrements stock quantity in FEFO order if a stock item is linked.
        Accepts optional lot_selections to specify which lots to consume.
        Resets notification state for this cycle.
        """
        routine = self.get_object()
        input_serializer = LogInputSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        lot_selections = input_serializer.validated_data.get("lot_selections")
        client_created_at = input_serializer.validated_data.get("client_created_at")

        # Refuse to log when the routine has a linked stock whose consumable
        # quantity is below `stock_usage`. Otherwise the entry would be
        # recorded as "consumed" while no stock actually existed — an
        # audit hole that also let `pain_relief` (seeded with 0-qty
        # Ibuprofen) be marked done without blocking in the UI. Expired
        # units do not count: they are never consumed (T124). A container stock
        # is never refused: a dose from a bottle takes nothing off the lots, the
        # user says how full the bottle is instead (docs/plans/container-stocks.md).
        consumes = routine.stock is not None and routine.stock.kind != Stock.Kind.CONTAINER
        if consumes:
            available = routine.stock.quantity_available
            if available < routine.stock_usage:
                return Response(
                    {
                        "detail": "Insufficient stock to log this routine.",
                        "code": "insufficient_stock",
                        "required": routine.stock_usage,
                        "available": available,
                    },
                    status=status.HTTP_422_UNPROCESSABLE_ENTITY,
                )

        with transaction.atomic():
            entry_kwargs = {
                "routine": routine,
                "completed_by": request.user,
                "notes": request.data.get("notes", ""),
            }
            if client_created_at is not None:
                entry_kwargs["client_created_at"] = client_created_at
            entry = RoutineEntry.objects.create(**entry_kwargs)
            # Invalidate cached last_entry so subsequent calls see the new entry
            routine._last_entry_cache = entry

            if routine.stock is not None:
                # Every use of a product is a consumption: this one is the entry's.
                # A dose from a bottle takes nothing off the lots: 0 units.
                consumed_lots = routine.stock.consume_lots(routine.stock_usage, lot_selections) if consumes else []
                StockConsumption.objects.create(
                    stock=routine.stock,
                    routine_entry=entry,
                    consumed_by=request.user,
                    quantity=sum(lot["quantity"] for lot in consumed_lots),
                    consumed_lots=consumed_lots,
                    client_created_at=entry.client_created_at,
                )
                if consumes:
                    routine.stock.save(update_fields=["updated_at"])

            # Reset notification state so the worker doesn't send stale reminders
            state, _ = NotificationState.objects.get_or_create(routine=routine)
            state.last_due_notification = None
            state.last_reminder = None
            state.save(update_fields=["last_due_notification", "last_reminder"])

        logger.info("Routine %r logged (user %s).", routine.name, request.user.username)
        return Response(RoutineEntrySerializer(entry).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["get"], url_path="entries")
    def entries(self, request, pk=None):
        """Return the full entry history for a single routine."""
        routine = self.get_object()
        qs = routine.entries.select_related("consumption")
        # Pagination is global (`DEFAULT_PAGINATION_CLASS`), so a page always exists.
        page = self.paginate_queryset(qs)
        return self.get_paginated_response(RoutineEntrySerializer(page, many=True).data)


class StockConsumptionViewSet(
    OptimisticLockingMixin,
    mixins.ListModelMixin,
    mixins.UpdateModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    """List stock consumptions, edit notes and undo your own."""

    serializer_class = StockConsumptionSerializer

    def get_queryset(self):
        qs = (
            StockConsumption.objects.filter(
                Q(stock__user=self.request.user) | Q(stock__shared_with=self.request.user),
            )
            .distinct()
            .select_related("stock", "consumed_by", "routine_entry__routine")
        )
        stock_id = id_query_param(self.request, "stock")
        if stock_id is not None:
            qs = qs.filter(stock_id=stock_id)
        # `direct=true`: only the consumptions no routine entry made, for a list
        # that already shows the entries themselves (History «All»).
        if self.request.query_params.get("direct") == "true":
            qs = qs.filter(routine_entry__isnull=True)
        date_from = self.request.query_params.get("date_from")
        date_to = self.request.query_params.get("date_to")
        if date_from:
            qs = qs.filter(client_created_at__date__gte=date_from)
        if date_to:
            qs = qs.filter(client_created_at__date__lte=date_to)
        return qs

    @staticmethod
    def _routine_consumption_refusal(instance):
        """A routine entry's consumption is undone or annotated through its entry.

        Undoing it alone would leave the entry saying the routine was done with
        nothing taken. 409 without `Retry-After`: the offline queue reads it as a
        definitive refusal and does not retry.
        """
        if instance.routine_entry_id is None:
            return None
        return Response(
            {
                "detail": "This consumption was made by a routine: undo or edit the routine's entry instead.",
                "code": "routine_consumption",
            },
            status=status.HTTP_409_CONFLICT,
        )

    def update(self, request, *args, **kwargs):
        refusal = self._routine_consumption_refusal(self.get_object())
        if refusal is not None:
            return refusal
        return super().update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        refusal = self._routine_consumption_refusal(self.get_object())
        if refusal is not None:
            return refusal
        return super().destroy(request, *args, **kwargs)

    def perform_destroy(self, instance):
        """Undo a consumption: only its author, and only once.

        The row is locked and read again inside the transaction, so two Undo
        requests racing (a double tap, a replayed queue entry) cannot give the
        units back twice: the second finds nothing and answers 404.

        `OptimisticLockingMixin` still applies, against the consumption's own
        `updated_at`. Consuming bumps the stock's, not this row's, so an Undo
        right after the consumption never fails its precondition.
        """
        if instance.consumed_by_id != self.request.user.id:
            raise PermissionDenied("Only whoever made this consumption can undo it.")

        with transaction.atomic():
            consumption = StockConsumption.objects.select_for_update().filter(pk=instance.pk).first()
            if consumption is None:
                raise NotFound
            restore_consumed_lots(instance.stock, consumption.consumed_lots)
            consumption.delete()
            if instance.stock.kind == Stock.Kind.CONTAINER:
                # The opened bottle went with the consumption (CASCADE).
                instance.stock.record_level(self.request.user)
            instance.stock.save(update_fields=["updated_at"])

        logger.info(
            "Stock %r consumption of %d undone (user %s).",
            instance.stock.name,
            instance.quantity,
            self.request.user.username,
        )


class RoutineEntryViewSet(
    OptimisticLockingMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.UpdateModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    """Global entry history for the authenticated user."""

    serializer_class = RoutineEntrySerializer

    def get_queryset(self):
        qs = (
            RoutineEntry.objects.filter(
                Q(routine__user=self.request.user) | Q(routine__shared_with=self.request.user),
            )
            .distinct()
            .select_related("routine", "routine__stock", "completed_by", "consumption")
        )
        routine_id = id_query_param(self.request, "routine")
        if routine_id is not None:
            qs = qs.filter(routine_id=routine_id)
        date_from = self.request.query_params.get("date_from")
        date_to = self.request.query_params.get("date_to")
        if date_from:
            qs = qs.filter(client_created_at__date__gte=date_from)
        if date_to:
            qs = qs.filter(client_created_at__date__lte=date_to)
        return qs

    def destroy(self, request, *args, **kwargs):
        """
        Delete a routine entry and restore the consumed stock.

        Used by the Undo flow after "Mark done" (T036): clicking the
        toast's Undo button within its lifetime must fully reverse the
        action: the units go back through `restore_consumed_lots`.
        """
        entry = self.get_object()
        # The owner, or whoever completed it: a recipient can log a shared
        # routine, so they can undo their own log, but not someone else's.
        if request.user.id not in (entry.routine.user_id, entry.completed_by_id):
            return Response(
                {"detail": "Only the owner or who completed it can delete this entry."},
                status=status.HTTP_403_FORBIDDEN,
            )

        with transaction.atomic():
            # What the entry took is on its consumption, locked and read again so
            # two Undo requests racing cannot give the units back twice; the
            # consumption goes with the entry (CASCADE).
            consumption = StockConsumption.objects.select_for_update().filter(routine_entry=entry).first()
            if consumption is not None and consumption.consumed_lots:
                restore_consumed_lots(consumption.stock, consumption.consumed_lots)
            entry.delete()

        return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(["GET"])
def dashboard(request):
    """
    Returns routines split into two groups:
    - due: already overdue or never logged
    - upcoming: not yet due, ordered by next due date
    """
    latest_entry = Prefetch(
        "entries",
        queryset=RoutineEntry.objects.order_by("-client_created_at"),
        to_attr="_prefetched_entries",
    )
    # Mirrors RoutineViewSet.get_queryset's prefetch budget: stock__lots is
    # required to keep the serializer's stock_quantity / stock_quantity_available /
    # requires_lot_selection fields query-free.
    routines = (
        Routine.objects.filter(
            Q(user=request.user) | Q(shared_with=request.user),
            is_active=True,
        )
        .distinct()
        .select_related("stock", "user")
        .prefetch_related(latest_entry, "shared_with", "stock__lots")
    )

    due = []
    upcoming = []

    for routine in routines:
        is_due = routine.is_due()
        serialized = RoutineSerializer(routine, context={"request": request}).data

        if is_due:
            due.append(serialized)
        else:
            upcoming.append(serialized)

    # Sort upcoming by next_due_at ascending
    upcoming.sort(key=lambda r: r["next_due_at"] or "")

    return Response({"due": due, "upcoming": upcoming})
