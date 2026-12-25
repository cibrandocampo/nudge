from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("users", "0010_signup_approval_external_identity"),
    ]

    operations = [
        # An identity from before has no email, so it asks for a code again.
        migrations.AddField(
            model_name="externalidentity",
            name="email",
            field=models.EmailField(default="", max_length=254),
            preserve_default=False,
        ),
    ]
