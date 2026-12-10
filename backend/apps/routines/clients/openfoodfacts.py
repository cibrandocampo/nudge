"""Client for Open Food Facts and its sister databases (Beauty, Products).

The only module that knows Open Food Facts: its hosts, its fields and its
answers. It finds the name of a product from the barcode on its pack, to
propose it when a stock is created (docs/plans/guided-stock-creation.md).

Behaviour this module relies on (checked live on 2026-12-09):

* ``GET https://<host>/api/v2/product/<code>.json`` answers 200 and ``status: 1`` with
  the product, or 404 and ``status: 0`` when that database does not have it, including
  "product found with a different product type" when a sister database does.
  A product lives in one of the three, so they are asked in turn.
* Codes are indexed as printed: an EAN-13 has 13 digits, so the GTIN-14 Nudge
  stores loses its leading zero.
* A product may exist with no name at all (only a photo or a brand): that is
  not a usable answer.
* The API's terms ask for a User-Agent that identifies the application.

No key, no cache: a household looks up a few packs a month.
"""

from dataclasses import dataclass

import requests
from django.conf import settings

HOSTS = ("world.openfoodfacts.org", "world.openbeautyfacts.org", "world.openproductsfacts.org")
FIELDS = "product_name_es,product_name"
# (connect, read) seconds, as for CIMA: the lookup runs inside a request.
TIMEOUT = (5, 15)
USER_AGENT = "Nudge (+https://github.com/cibrandocampo/nudge)"

_session = requests.Session()
_session.headers.update({"User-Agent": USER_AGENT, "Accept": "application/json"})


class LookupDisabled(Exception):
    """``PRODUCT_LOOKUP_ENABLED`` is off: no call is made."""


class LookupUnavailable(Exception):
    """A database could not be asked or did not answer usefully."""


@dataclass(frozen=True)
class ProductData:
    name: str


def _code(gtin: str) -> str:
    """The code as Open Food Facts indexes it: a GTIN-14 without its padding."""
    return gtin[1:] if len(gtin) == 14 and gtin.startswith("0") else gtin


def _name(product: dict) -> str:
    for key in ("product_name_es", "product_name"):
        value = product.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return ""


def lookup(gtin: str) -> ProductData | None:
    """The product with this GTIN-14, or ``None`` when no database names it."""
    if not settings.PRODUCT_LOOKUP_ENABLED:
        raise LookupDisabled("Product lookups are disabled (PRODUCT_LOOKUP_ENABLED)")
    code = _code(gtin)
    for host in HOSTS:
        url = f"https://{host}/api/v2/product/{code}.json"
        try:
            response = _session.get(url, params={"fields": FIELDS}, timeout=TIMEOUT)
        except requests.RequestException as exc:
            raise LookupUnavailable(f"{host} unreachable: {exc}") from exc
        if response.status_code == 404:
            continue
        if response.status_code != 200:
            raise LookupUnavailable(f"{host} answered {response.status_code}")
        try:
            payload = response.json()
        except ValueError as exc:
            raise LookupUnavailable(f"{host} answered invalid JSON") from exc
        product = payload.get("product") if isinstance(payload, dict) and payload.get("status") == 1 else None
        if isinstance(product, dict) and (name := _name(product)):
            return ProductData(name=name)
    return None
