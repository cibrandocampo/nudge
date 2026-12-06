"""Fill the pharmaceutical form of the medicines already stored, from their raw answer.

The answer CIMA gave is kept in `Medicine.raw`, so no request is needed. The
shelf-life section is not in it: `shelf_life_fetched_at` stays null and the
daily sync fetches it, which is also when existing stocks get the offer.
"""

from django.db import migrations


def _name(raw, key):
    form = raw.get(key) if isinstance(raw, dict) else None
    return str(form.get("nombre") or "").strip()[:200] if isinstance(form, dict) else ""


def fill_forms(apps, schema_editor):
    Medicine = apps.get_model("regulatory", "Medicine")
    for medicine in Medicine.objects.only("pk", "raw").iterator():
        Medicine.objects.filter(pk=medicine.pk).update(
            form=_name(medicine.raw, "formaFarmaceutica"),
            form_simplified=_name(medicine.raw, "formaFarmaceuticaSimplificada"),
        )


class Migration(migrations.Migration):
    dependencies = [
        ("regulatory", "0006_medicine_form_and_shelf_life"),
    ]

    operations = [
        migrations.RunPython(fill_forms, migrations.RunPython.noop),
    ]
