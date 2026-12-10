# Guided stock creation: medical or other, scan, look up

## Context

Nudge's stock started with medicines in mind: the creation form shows a GTIN and a Spanish national
code (CN) to everyone, the scanner reads only the DataMatrix ("Bidi") of pharmacy packs, and it is
only reachable when adding a lot. Yet the stock is already used for anything a routine consumes: Brita
filters, the batteries of an insulin pump, toothbrushes. For those the CN field is noise, and there
is no way to identify a product from the barcode on its pack.

The feature changes **how a product is added**, not what a product is: the user says first whether
it is a medicine or another product, scans the pack if they have it, and the app looks the code up
(CIMA for medicines, Open Food Facts for the rest) to prefill the form. The fields shown follow the
answer. Spain only, as the rest of the regulatory data.

Evidence gathered while designing (9 real products from the user's home, December 2026):

| Product | Code | Result |
|---|---|---|
| Pharmacy lozenges, CN 219241 | 4003087444855 | Not in CIMA (204), not in Open Food Facts |
| Relec roll-on (insect repellent), CN 212125 | 8470002121256 | NTIN prefix `847000`, yet not in CIMA (204), not in Open Food Facts |
| Apaisyl (French pharmacy code) | 3401521212748 | Open Food Facts: "apaisyl" |
| Duracell AA batteries | 5000394176140 | Open Food Facts: "Duracell Plus Power Boost AA 8 Stuks" (Dutch) |
| Dicora shower gel | 8410262902004 | Open Beauty Facts: "Dicora Shower Gel Milk & Melon", 750 g |
| illy coffee | 8003753900551 | Open Food Facts: name in Czech |
| Eroski chocolate | 8480010202885 | Open Food Facts: Spanish name |
| Oral-B toothpaste | 8700216675246 | Open Beauty Facts: entry with a photo, no name |
| Lidl supplement | 4335619263307 | Open Food Facts: brand only, no name |

Two lessons shaped the design: Open Food Facts gives a usable name for about half the products, so a
proposed name is a convenience and never a requirement; and **a CN (even an NTIN `847000…`) does not
make a product a medicine**: parapharmacy and biocides carry one and CIMA does not know them.

## Decisions confirmed with the user

| Topic | Decision | Why |
|-------|----------|-----|
| First question | Always ask first: medical (cross icon) or other (shopping-cart icon). | The answer decides the scanner, the lookup and the fields. |
| Then | "Do you have the pack at hand?" → scan, or fill in by hand. | Scanning is optional; nothing blocks the manual path. |
| Medical scan | DataMatrix preferred, plain barcode (EAN-13) otherwise. | The Bidi carries the CN (AI 712 or an NTIN) plus lot and expiry. |
| Other scan | Plain barcode only (EAN-13, EAN-8, UPC-A). | The Bidi is a pharmacy concern. |
| Medical lookup | CIMA. | Already integrated, official. |
| Other lookup | Open Food Facts family (Food, Beauty, Products): free, no key. | Paid services (Barcode Lookup: from $99/month) do not fit a self-hosted household app; UPCitemdb's free tier could not be evaluated. |
| Parapharmacy | Medical code not in CIMA → keep the CN and try Open Food Facts with the pack's GTIN before asking for the name. | Covers products like Apaisyl; one extra call only then. |
| Proposed name | Prefilled, always editable. Spanish name first, then the default one. | Names come in other languages or slightly off. |
| Type stored | The answer is stored on the stock (`category`: `medical` / `other`). Existing stocks: with a CN → medical, without → other. | Editing then shows the same fields as creation. |
| First lot from the Bidi | A medical DataMatrix scan prefills the form's first lot row (lot, expiry, serial). | The data is already in the symbol; the user can edit or remove the row. |
| Bottles | A container stock's default lot quantity is always 1, and the field is hidden. | One lot row is one bottle by default; the row's own quantity stays editable (three bottles of the same lot). |
| Region | Spain only. | CN and CIMA are AEMPS's. |
| Scan in the form | A camera button next to the barcode field, in create and edit, scans the pack and runs the same lookup. On create it fills the form as the guided flow does; on edit a dialog lists the proposed changes (name, kind, use-within, code) and the user picks which to apply. | Added after planning: the barcode can be filled without typing, and an existing stock never loses data without the user seeing it. |

Decided during planning (no need to ask, stated here):

- **No cache for Open Food Facts.** A household looks up a few packs a month. CIMA answers are
  cached for free by the existing `Presentation` table.
- **A switch, `PRODUCT_LOOKUP_ENABLED`** (default `True`), turns the Open Food Facts calls off, like
  `REGULATORY_FETCH_ENABLED` does for CIMA (off in CI and E2E).
- **Changing a stock from medical to other** in the edit form is allowed; it clears the CN on save
  (and with it the CIMA link), and the form says so before saving.
- **The official-name offer stays as it is**: when the user keeps the name the lookup proposed, the
  offer clears itself (names match); if they changed it, they are asked once, as today.

## Design

### Flow (new stock only; editing keeps the form)

```
/inventory/new
  ① What are you adding?   [✚ Medicine]  [🛒 Other product]
  ② Do you have the pack at hand?   [Scan]  [Fill in by hand]
        │ scan                                  │
        ▼                                       │
  ③ Scanner (medical: DataMatrix + EAN; other: EAN/UPC)
        │ decoded code                          │
        ▼                                       │
  ④ GET /api/stock/lookup/ (spinner, ≤ ~15 s, never blocks)
        │                                       │
        ▼                                       ▼
  ⑤ Form, prefilled with what was found, fields for the chosen category
```

Steps ① and ② are part of `StockFormPage` in create mode (state, not new routes), so the back button
and `Cancel` behave as today. Step ② appears only where the scanner can run (`useScannerAvailable`,
as in add-lot); otherwise step ① leads straight to the form. A "Change" link on the form goes back to ①.

### What the lookup answers, and what the form does with it

| Category · scan | Lookup | Form |
|---|---|---|
| Medical · CN found in CIMA | `Presentation` fetched now if it has no baseline | Name = the medicine's official name; kind and use-within from the medicine's form (`is_container_form`, suggested period); CN locked; GTIN kept |
| Medical · CN not in CIMA (parapharmacy) | then Open Food Facts with the GTIN, if there is one | CN kept; name proposed if Open Food Facts has one, otherwise empty with a short note; kind asked |
| Medical · code with no CN (no NTIN, no AI 712) | Open Food Facts with the GTIN | Same as the row above, without a CN |
| Other · found | Open Food Facts | Name proposed; GTIN kept; kind asked |
| Other · not found / lookup off / upstream down | — | Empty name with a short note; GTIN kept |

A DataMatrix scan in medical also prefills the first lot row (lot number, expiry, serial; quantity =
the default lot quantity, or 1 for a container).

### Backend

- **`Stock.category`** (`medical` / `other`, default `other`), with a data migration: stocks with a
  `national_code` → `medical`. Exposed read/write in the stock serializer (owner-only writes, like the
  other identity fields). On `other`, the serializer clears `national_code` / `national_code_source`
  and skips deriving a CN from an NTIN GTIN (today it re-derives one on every save); the existing
  link logic then unlinks the presentation (`perform_update` relinks whenever the code changes).
- **Container default lot quantity**: the serializer forces `default_lot_quantity = 1` when
  `kind = container`; a data migration sets it on existing container stocks.
- **`GET /api/stock/lookup/?category=medical|other&gtin=…&cn=…`**: read-only, authenticated, a
  per-user throttle (`product_lookup`, e.g. 30/minute; the calls are outbound and slow). Input is
  validated before any call (`is_valid_gtin`, `normalize_code`), so only digits ever reach an
  upstream URL.
  - medical: CN = `derive_national_code(gtin, cn)`; `Presentation.get_or_create`; if it has no
    baseline (`fetched_at` empty), `refresh_presentation` synchronously (without enqueueing the
    leaflet twice: the creation link enqueues what is missing). `FetchDisabled` /
    `UpstreamUnavailable` → answer "unavailable", not an error. Not found → Open Food Facts with the
    GTIN.
  - other: Open Food Facts.
  - Answer: `{source: "cima" | "off" | null, found, unavailable, national_code, name, kind,
    use_within_days, use_within_no_limit}`; only what the form needs.
- **Open Food Facts client**: a small framework-free module next to the stock code
  (`apps/routines/clients/openfoodfacts.py`), shaped like `apps/regulatory/clients/aemps.py`: one
  `requests.Session` with Nudge's User-Agent (the API's terms require an identifying one), a
  timeout, the three databases tried in order (food → beauty → products) until one has a name,
  `product_name_es` before `product_name`. Gated by `PRODUCT_LOOKUP_ENABLED`.

### Frontend

- **`BarcodeScannerModal`** gains a `formats` choice: today's `DataMatrix` behaviour, plus linear
  barcodes (EAN-13, EAN-8, UPC-A). Linear codes need a wide decode region (a horizontal band) instead
  of today's square crop, and a matching viewfinder. The add-lot scanner keeps its current behaviour.
- **Scan parsing**: a plain EAN-13 / UPC-A becomes a GTIN-14 (left-padded with zeros, as the backend
  stores it); a DataMatrix goes through `parseGs1` as today (GTIN, AI 712, lot, expiry, serial).
- **`StockFormPage`** (create): steps ① and ②, the lookup call (`useStockLookup`, online only:
  creating a stock already requires a connection), prefill, a note for "not found" / "unavailable".
  Fields by category: medical shows GTIN and CN; other shows the barcode (GTIN) and no CN. Kind and
  use-within for both. Default lot quantity hidden for containers.
- **`StockFormPage`** (edit): a category control at the top (the same two choices), fields by category,
  the warning when switching a stock with a CN to other.
- **Scan button by the barcode field** (create and edit, owner only, when the scanner is available):
  the scanner in the category.s mode, then the lookup. Create: prefill as step ②. Edit: a dialog with
  one checkbox per field the answer would change (current → proposed), all checked by default; "Apply" writes the checked ones into the form (saved with Save, as
  any edit). The code fields (GTIN, CN) are always updated from the scan.
- i18n in `es`, `gl`, `en`.

## Scope

### Included

- The guided creation flow (category → pack at hand → scan → lookup → prefilled form).
- `Stock.category`, its migration and its use in the edit form.
- A scan button next to the barcode field in the stock form (create and edit), with a review dialog on edit.
- Linear barcodes in the scanner (for the new flow).
- The lookup endpoint, CIMA synchronous lookup, Open Food Facts client, `PRODUCT_LOOKUP_ENABLED`.
- First lot prefilled from a medical DataMatrix.
- Container stocks: default lot quantity fixed at 1 and hidden.
- Docs: `docs/configuration.md` (the new variable), README features, `docs/ARCHITECTURE.md`, the `architecture` / `api-design` skills (new client and endpoint), `MEMORY.md`.

### Not included

- Any country other than Spain; any agency other than AEMPS.
- Paid barcode services or API keys.
- Product images from Open Food Facts (would need a CSP change for a cosmetic gain).
- Using the category anywhere else (inventory icons, filters, history).
- Reading linear barcodes when adding a lot (the add-lot scanner keeps reading the DataMatrix).
- Contributing missing products back to Open Food Facts.

## Affected areas

| Area | Impact |
|------|--------|
| backend/ (Django/DRF) | `Stock.category`; serializer rules (category, container default 1); `GET /api/stock/lookup/`; Open Food Facts client; throttle scope; setting |
| Celery / Redis | None new. The lookup calls CIMA in the request; the leaflet is still fetched by the existing task after creation |
| frontend/ (React, offline queue, Service Worker) | `StockFormPage` steps and fields; `BarcodeScannerModal` formats and crop; `useStockLookup`; GTIN from EAN; i18n. No offline queue changes (creation already needs a connection) |
| database (migrations) | `Stock.category` + backfill from `national_code`; container stocks' `default_lot_quantity` = 1 |
| e2e/ (specs, a11y scenes, screenshots) | New spec for the flow (medical with a seeded CN, other with lookup off); fake camera with an EAN-13; a11y scenes for steps ① and ② (no screenshot in `docs/screenshots/` shows the creation form, so none to refresh) |
| site/ | Only if its copy describes stock as medicine-only (checked during the tasks) |
| Docker / CI | `PRODUCT_LOOKUP_ENABLED=false` next to `REGULATORY_FETCH_ENABLED=false` in the E2E job; `.env.example` |

## Implementation order

1. Backend model: `Stock.category`, migrations (category backfill, container default 1), serializer
   rules, tests.
2. Backend lookup: Open Food Facts client (recorded payloads in tests), the lookup service and endpoint,
   throttle, setting, tests; `api-design` / `architecture` skills updated.
3. Scanner: linear formats, wide crop and viewfinder, EAN → GTIN-14; unit tests.
4. Creation flow in `StockFormPage`: steps ① ②, lookup, prefill (name, kind, use-within, CN, first
   lot), notes; unit tests.
5. Edit form: category control, fields by category, the "clears the CN" warning; container default
   lot quantity hidden.
6. E2E spec, fake-camera EAN, a11y scenes, screenshots, docs, `MEMORY.md`.

## Testing strategy

- **Backend unit**: category migration (both directions of the backfill), serializer (category writes,
  clearing the CN on `other`, container default 1), lookup endpoint for every row of the table above
  with CIMA and Open Food Facts mocked from recorded payloads (the real answers for the products in
  Context), invalid input → 400 without any outbound call, throttle, both switches off. No test
  touches the network (`REGULATORY_FETCH_ENABLED` and `PRODUCT_LOOKUP_ENABLED` off in test settings).
- **Frontend unit**: EAN-13 / UPC-A → GTIN-14; scanner chooses formats and crop by mode; form steps,
  fields by category, prefill per lookup answer, first lot from a DataMatrix, the edit warning.
- **E2E**: medical path with the seeded CN (`934554`, no network) through the fake camera; other path
  with the lookup off → manual name; manual paths for both categories; a11y scenes for the new steps
  in light and dark, 320 px with Extra large text.
- **Real phone** (`docs/tasks/PHONE_QA_PENDING.md`): scanning real EAN-13s and Bidis on iOS and
  Android (the wide crop and focus on linear barcodes cannot be proved headless), with the products
  from Context.
- **Manual check by the user**: names proposed for their own products; the flow end to end on the
  installed PWA.

## Refuting

Checked against the code (December 2026, `main` at `5896a9d`):

- **Creation already needs a connection** (`disabledCreate = !isEditing && !reachable`,
  `frontend/src/pages/StockFormPage.jsx`). A synchronous lookup adds no offline case.
- **GTINs are stored as 14 digits** (`is_valid_gtin` accepts only length 14,
  `backend/apps/routines/serializers.py:23`), and the NTIN prefix is `0847000`
  (`code_from_gtin`, `backend/apps/regulatory/clients/aemps.py:144`). An EAN-13 must be padded
  before validation or the CN will not be derived. Added to the scan-parsing step.
- **CIMA "not found" is already modelled** (`Presentation.FetchStatus.NOT_FOUND`,
  `apply_presentation`, `backend/apps/regulatory/services.py:370`), and it clears a pending name offer.
  The lookup reuses it instead of a new "unknown CN" path.
- **The name offer clears itself when names match** (`sameOfficialName`,
  `frontend/src/pages/StockDetailPage.jsx:258`). So prefilling the official name creates no duplicate
  prompt; the plan keeps the offer unchanged instead of adding a flag to the create payload.
- **The container offer** is raised only when the medicine suggests another kind or an unconfirmed
  period (`update_container_offer`, `services.py:118`). Prefilling kind and use-within from the same
  data means it is not raised for a stock created through the lookup.
- **The scanner's square crop** (`CROP_RATIO = 0.7` of the shorter side,
  `frontend/src/components/BarcodeScannerModal.jsx:13`) and its formats (`['DataMatrix', 'QRCode']`)
  are tuned for a DataMatrix. Kept for add-lot; linear codes get their own region.
- **E2E can scan** through a fake camera rendered with `bwip-js` (`e2e/fakeCamera.js`), which also
  renders EAN-13. **E2E must not reach the network**: CI sets `REGULATORY_FETCH_ENABLED=false`
  (`.github/workflows/ci.yml:183`); the new switch goes next to it.
- **Clearing the CN unlinks the presentation**: `perform_update` calls `link_stock` whenever
  `national_code` changes (`backend/apps/routines/views.py:183`), and an empty code links nothing.
  But the serializer **re-derives the CN from an NTIN GTIN** on every save
  (`backend/apps/routines/serializers.py:403`): an `other` stock with a pharmacy barcode (the Relec)
  would get its CN back. The plan now skips the derivation for `other`.
- **Seed CNs** exist for the medical E2E path (`934554`, `728514` in
  `backend/apps/core/management/commands/seed.py`).

What the refuting changed: no CN derivation for `other` stocks; Open Food Facts cache removed (cost without benefit at household volume);
EAN padding made explicit; no new name-offer flag; the lookup answers "unavailable" rather than an
error when CIMA or Open Food Facts are down or switched off.

Alternatives rejected:

- **Create first and let CIMA fill in later** (today's background pattern): the name is required to
  save, so a scan would prefill nothing useful.
- **The browser calls Open Food Facts directly**: opens the CSP to a third-party host and sends each
  user's IP and scans to it; the backend call also shares the code path and the switch.
- **Deriving the category from the CN**: parapharmacy has a CN and is not a medicine, and the user
  wants the answer stored.
- **A paid barcode service**: priced for retailers, not for a self-hosted household app.

## Risks

- **Open Food Facts coverage and language**: about half the names are usable; some come in other
  languages. Mitigation: the name is always editable and never required from the lookup.
- **Slow upstreams**: CIMA (5 s connect, 15 s read) and Open Food Facts in the request. The UI shows
  progress, can be cancelled to the manual form, and a timeout reads as "unavailable".
- **Backfill misclassifies**: a medicine created by hand without a CN becomes `other`. It only changes
  which fields the edit form shows; the user can switch it.
- **Switching to other clears a CN**: destructive for the CIMA link; the form warns before saving and
  switching back plus re-typing the CN restores it.
- **Linear barcode scanning on phones**: focus, glare on cylinders (as in the user's photos) and the
  wide crop are not provable headless. Phone QA covers it.
- **Privacy**: each Open Food Facts lookup tells a third party which product code a server looked up
  (not who). Documented, and `PRODUCT_LOOKUP_ENABLED=False` turns it off.
- **Shared stock**: category, like the name, is written only by the owner; guests see the fields of
  the stored category read-only.

## Implemented

**2026-12-10**, `feat/guided-stock-creation`, T250–T257. Deviations from the design above and decisions
taken while building:

- **Scan button beside the barcode field** (T257, the owner's request after planning): create and
  edit. Creating, it fills the form like step ②. Editing, a dialog lists each value the scan would
  change, current → proposed, each with a checkbox ("ask every time"). The dialog is
  `StockValuesConfirmModal` in a new selectable mode, not a new primitive. A stock becoming a bottle
  gets the proposed period in the kind's row, taken or left together, so a units stock is never left
  with a period. The kind is only proposed while it can change.
- **The type on edit** is a radio group with the icons of step ① (`OptionCards` gained an optional
  icon). Turning a medicine with a CN into another product warns that saving drops the code and the
  CIMA information. A stock cached by an older release falls back to the migration's rule.
- **The lookup proposes the medicine's official name** (changed after the v2.13.0 real-phone pass):
  it first proposed the presentation's name, pack included, which the product page then offered to
  replace with the official one, and a re-scan proposed back: the name flipped. The owner edits it
  like any typed name.
- **E2E: three spec files**, one fake camera each, because Playwright cannot change launch options
  inside a `describe`. The dev stack has both lookups on and CI has them off, so a code no source
  knows is asserted only through what both share (a note, an empty name).
- Phone checks: `docs/tasks/PHONE_QA_PENDING.md`, sections T252/T254 and T257.
