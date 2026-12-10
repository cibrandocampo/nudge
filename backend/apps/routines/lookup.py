"""What the stock creation flow knows about a scanned or typed product.

Answers before the stock exists: the medical path asks CIMA for the national
code and falls back to Open Food Facts with the barcode when CIMA does not know
it (parapharmacy carries national codes too); the other path asks Open Food
Facts only. An upstream that is off or down is not an error: the owner types
the name by hand (docs/plans/guided-stock-creation.md).
"""

from apps.regulatory import services as regulatory_services
from apps.regulatory.clients import aemps
from apps.regulatory.clients.types import FetchDisabled, UpstreamUnavailable
from apps.regulatory.models import Presentation

from .clients import openfoodfacts
from .models import Stock


def _answer(**fields):
    return {
        "source": None,
        "found": False,
        "unavailable": False,
        "national_code": "",
        "name": "",
        "kind": None,
        "use_within_days": None,
        "use_within_no_limit": False,
        **fields,
    }


def lookup_product(category, gtin, cn):
    """The answer for already validated input: ``gtin`` is a GTIN-14 or empty."""
    national_code = ""
    unavailable = False

    if category == Stock.Category.MEDICAL:
        derived = regulatory_services.derive_national_code(gtin, cn)
        if derived is not None:
            national_code = derived[0]
            try:
                presentation = regulatory_services.lookup_presentation(national_code)
            except (FetchDisabled, UpstreamUnavailable):
                unavailable = True
            else:
                if presentation.fetch_status == Presentation.FetchStatus.OK and presentation.medicine_id:
                    medicine = presentation.medicine
                    container = aemps.is_container_form(medicine.form_simplified, medicine.form)
                    return _answer(
                        source="cima",
                        found=True,
                        national_code=national_code,
                        name=presentation.name,
                        kind=Stock.Kind.CONTAINER if container else Stock.Kind.UNITS,
                        use_within_days=medicine.use_within_days_suggested,
                        use_within_no_limit=medicine.use_within_no_limit,
                    )

    if gtin:
        try:
            product = openfoodfacts.lookup(gtin)
        except (openfoodfacts.LookupDisabled, openfoodfacts.LookupUnavailable):
            unavailable = True
        else:
            if product is not None:
                return _answer(source="off", found=True, national_code=national_code, name=product.name)

    return _answer(national_code=national_code, unavailable=unavailable)
