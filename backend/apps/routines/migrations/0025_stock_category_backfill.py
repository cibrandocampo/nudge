# docs/plans/guided-stock-creation.md
#
# Classifies the stocks that existed before the category: one with a national
# code was created as a medicine, the rest as other products. A medicine typed
# by hand without a code lands in `other`; that only changes which fields its
# edit form shows, and the owner can switch it.
#
# Also gives every container stock a default lot quantity of 1: one bottle per
# lot row by default, which the serializer enforces from now on.

from django.db import migrations


def backfill(apps, schema_editor):
    Stock = apps.get_model("routines", "Stock")
    Stock.objects.exclude(national_code="").update(category="medical")
    Stock.objects.filter(kind="container").update(default_lot_quantity=1)


class Migration(migrations.Migration):
    dependencies = [
        ("routines", "0024_stock_category"),
    ]

    operations = [
        migrations.RunPython(backfill, migrations.RunPython.noop),
    ]
