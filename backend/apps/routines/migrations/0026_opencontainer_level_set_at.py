# docs/plans/offline-without-conflicts.md
#
# When a bottle's level was taken: a reading taken earlier is refused. A bottle
# that existed before gets its last change as that time.

import django.utils.timezone
from django.db import migrations, models
from django.db.models import F


def backfill(apps, schema_editor):
    OpenContainer = apps.get_model("routines", "OpenContainer")
    OpenContainer.objects.update(level_set_at=F("updated_at"))


class Migration(migrations.Migration):
    dependencies = [
        ("routines", "0025_stock_category_backfill"),
    ]

    operations = [
        migrations.AddField(
            model_name="opencontainer",
            name="level_set_at",
            field=models.DateTimeField(default=django.utils.timezone.now),
        ),
        migrations.RunPython(backfill, migrations.RunPython.noop),
    ]
