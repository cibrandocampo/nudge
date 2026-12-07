"""Every past routine use becomes a consumption linked to its entry.

A routine log used to keep the lots it took on the entry (`consumed_lots`),
never as a `StockConsumption`, so a product's history missed them. Forward:
each entry of a routine with a stock gets its consumption — the snapshot and
its total on a units product, 0 units on a bottle product (a dose takes nothing
off the lots). An entry that took nothing from a units product, or whose
routine has no stock any more, gets none. Backward: the snapshot goes back on
the entry and the routine consumptions are deleted.
"""

from django.db import migrations

UNITS = "units"
CONTAINER = "container"


def forwards(apps, schema_editor):
    RoutineEntry = apps.get_model("routines", "RoutineEntry")
    StockConsumption = apps.get_model("routines", "StockConsumption")

    consumptions = []
    without_stock = 0
    for entry in RoutineEntry.objects.select_related("routine__stock").iterator():
        stock = entry.routine.stock
        snapshot = entry.consumed_lots or []
        if stock is None:
            without_stock += bool(snapshot)
            continue
        if stock.kind == CONTAINER:
            quantity, snapshot = 0, []
        elif snapshot:
            quantity = sum(lot["quantity"] for lot in snapshot)
        else:
            continue
        consumptions.append(
            StockConsumption(
                stock=stock,
                routine_entry=entry,
                consumed_by_id=entry.completed_by_id,
                quantity=quantity,
                consumed_lots=snapshot,
                created_at=entry.created_at,
                client_created_at=entry.client_created_at,
            )
        )
    StockConsumption.objects.bulk_create(consumptions, batch_size=500)
    if without_stock:
        # Their units came from a product the routine no longer names: there is
        # no stock to attribute them to. Shown in the deploy log.
        print(f"\n  {without_stock} routine entries took lots but their routine has no stock: no consumption.")


def backwards(apps, schema_editor):
    RoutineEntry = apps.get_model("routines", "RoutineEntry")
    StockConsumption = apps.get_model("routines", "StockConsumption")

    linked = StockConsumption.objects.filter(routine_entry__isnull=False)
    entries = []
    for consumption in linked.select_related("routine_entry").iterator():
        entry = consumption.routine_entry
        entry.consumed_lots = consumption.consumed_lots
        entries.append(entry)
    RoutineEntry.objects.bulk_update(entries, ["consumed_lots"], batch_size=500)
    linked.delete()


class Migration(migrations.Migration):
    dependencies = [
        ("routines", "0021_stock_consumption_routine_entry"),
    ]

    operations = [
        migrations.RunPython(forwards, backwards),
    ]
