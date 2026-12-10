from rest_framework.throttling import UserRateThrottle


class ProductLookupThrottle(UserRateThrottle):
    """Per-user rate on /api/stock/lookup/: every hit may call CIMA and Open Food Facts."""

    scope = "product_lookup"
