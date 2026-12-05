from django.conf import settings
from django.db import models


class IdempotencyRecord(models.Model):
    """
    Stores the response of a mutation keyed by (user, Idempotency-Key header)
    so repeated requests with the same key return the cached response instead
    of re-executing the view.

    The row is written before the view runs, as an `in_progress` reservation:
    the unique (user, key) decides which of two concurrent requests runs the
    view. The winner turns it into `completed` with the response, or deletes it
    when the view fails (errors are not cached).
    """

    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    STATUS_CHOICES = [(IN_PROGRESS, "In progress"), (COMPLETED, "Completed")]

    key = models.CharField(max_length=64)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="idempotency_records",
    )
    endpoint = models.CharField(max_length=255)
    method = models.CharField(max_length=10)
    body_hash = models.CharField(max_length=64)
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default=COMPLETED)
    response_status = models.PositiveSmallIntegerField(null=True, blank=True)
    response_body = models.JSONField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = [("user", "key")]
        indexes = [models.Index(fields=["created_at"])]

    def __str__(self):
        return f"{self.user.username} {self.method} {self.endpoint} [{self.key[:8]}…]"
