# Container stocks: bottles with a level

## Context

Nudge counts stock in whole units: a stock's lots hold an integer `quantity` and every dose takes
units off them (`Stock.consume_lots`). That is exact for tablets, sachets or filters, and wrong for
anything sold in a bottle or a tube: a syrup (Primperan 1 mg/ml oral solution, 200 ml), eye drops
(Emadine), a nasal spray (Avancort, 120 sprays). One bottle lasts many doses, and how many is not
predictable: a spray needs two or three primings and sometimes a second press; a syrup spills and the
spoon is never exact. Counting doses would produce a confident number that is wrong.

The owner asked for a fuel gauge instead: the user says how full the open bottle is, in quarters, and
Nudge works from that. With it come two things the unit model cannot express: a bottle is opened on a
date, and many medicines must be thrown away a fixed time after opening ("do not use for more than
4 weeks after first opening"), whatever the printed expiry says.

## Decisions confirmed with the user

| Topic | Decision | Why |
|-------|----------|-----|
| Model | A stock has a **kind**: `units` (today's behaviour, the default) or `container`. | Keeps every existing stock unchanged. |
| Level | **Full, ¾, ½, ¼, Reserve**, plus the action **Empty**. | What an eye can judge on an opaque bottle; finer would be false precision. |
| Dose counting | **Never automatic**, not even when CIMA gives the number of sprays. The user tells the level. | Priming, repeated presses and spills make any count wrong. |
| After completing a routine | The usual "done" toast gets a second button, **"How much is left?"**, next to Undo. One tap opens the gauge; ignoring it changes nothing. | Eye drops are used 2–4 times a day: a question every time would be friction. |
| Inventory swipe | On a container stock, the swipe opens the gauge instead of taking one unit. | Same gesture, the meaning that fits the product. |
| Empty | Marking a bottle Empty **asks** "Open another?" when a sealed one is left (Yes, today / Not yet). | A finished bottle is not always replaced the same day. |
| Open bottles | **Several** open bottles per stock, each with its own level and opening date. | One at home, one in the bag. |
| Telling them apart | An **optional label** per open bottle ("Home", "Bag"); without one, its opening date. | Two bottles opened the same day would otherwise look alike. |
| Low stock | Reserve on the open bottles with **no sealed bottle left** raises the low-stock alert. | Like a car's reserve light. |
| Run-out estimate | From the level readings over time, shown as approximate (the existing `≈` mark). | The only consumption signal a container stock has. |
| Kind from CIMA | With a national code, the kind is **suggested from CIMA's pharmaceutical form**; without one, the user chooses. The user can always change it. | CIMA has the form as structured data. |
| Which forms suggest `container` | **Any liquid or semi-solid**: eye, ear and nose drops, syrups and oral solutions or suspensions, sprays, creams, ointments, gels, lotions, shampoos, inhalers. Tablets, capsules, sachets, suppositories, injections and single-dose units stay `units`. | Everything measured by eye rather than counted. |
| Use within after opening | Read from CIMA's summary of product characteristics (section 6.3, free text), **shown with the original sentence** for the user to confirm or change; **asked** when CIMA has nothing or the sentence is not understood. Never applied silently. | The text is free-form and worded differently for each medicine. |
| Discard by | An open bottle's discard-by date is its opening date + the use-within period (or the lot's expiry, if earlier). Warned **in the app, like a lot's expiry**: amber a few days before, red on the day, listed in the inventory alerts. No push. | Lot expiry has no push either; one alert model. |

Defaults decided while planning (no product doubt behind them; listed so they can be challenged):

- **A container routine is never refused for lack of stock.** Completing it records the dose and
  takes nothing off the lots; with no open bottle, the toast's button offers to open one.
- **The kind can be changed only while the stock has no lots, no open bottles and no history.**
  Converting units into bottles has no meaning.
- **Opening a bottle is a consumption of one unit** (a `StockConsumption` row), so it follows the
  existing consumption order (never an expired lot, earliest expiry first), appears in the history and
  is undone through the existing Undo.

## Design

### Data

```
Stock ──kind: units | container
  │    use_within_days (null)        ┐ confirmed by the user;
  │    use_within_set (bool)         ┘ set + null days = "no limit after opening"
  │    container_offer_pending (bool)  the CIMA suggestion waiting for an answer
  │
  ├── StockLot (unchanged)            container stock: quantity = sealed bottles
  ├── OpenContainer                   one row per open bottle
  │     label, opened_on, level (4 Full … 1 ¼, 0 Reserve),
  │     lot_number / expiry_date (snapshot of the lot it came from),
  │     consumption → StockConsumption (the opening), finished_at (null while open),
  │     updated_at (precondition for offline edits)
  └── LevelReading                    one row per change, for the estimate
        recorded_at, remaining_quarters (sealed × 4 + sum of open levels), recorded_by

Medicine (regulatory)
        form, form_simplified        from the stored CIMA answer (raw)
        shelf_life_text              section 6.3 of the summary of product characteristics
        use_within_days_suggested    parsed from it; null = not understood
        use_within_no_limit          the text says "until the expiry date on the pack"
```

### Behaviour

- **Open a bottle** (product page, the gauge sheet, or after Empty): consumes one unit from the lots
  in the usual order (or the lot the user picks, through the existing lot picker), creates an
  `OpenContainer` at Full, dated today, with an optional label. Undo restores the unit and removes the
  bottle.
- **Set a level**: one tap on the gauge of an open bottle. It writes the level and a `LevelReading`.
- **Empty**: marks the bottle finished and writes a reading. When sealed bottles remain, the client
  asks "Open another?".
- **Quantity for a container stock**: `quantity_available` stays the number of sealed, unexpired
  bottles. A new field, `remaining_quarters`, gives sealed × 4 + the open levels (Reserve counts as
  half a quarter in the estimate, zero in the display). The inventory row shows the open bottles'
  gauges and "+ N sealed".
- **Severity** (`get_stock_severity`, serializers.py):
  - `critical`: nothing left, i.e. no open bottle with a level and no sealed bottle.
  - `low`: every open bottle on Reserve and no sealed bottle, or the estimate inside the warning days.
  - Otherwise the existing estimate thresholds.
- **Estimate**: the rate is the drop in `remaining_quarters` over the last 60 days of readings.
  - Openings do not count as a drop: they move a unit from sealed to open.
  - It needs at least two readings at least two days apart; with fewer there is no date, as today.
  - The result feeds `estimated_depletion_date` with `depletion_is_estimated = true`.
- **Expiry severity** (`get_expiry_severity`): an open bottle whose discard-by date is today or past
  is `reached`, and one within the warning days is `soon`, exactly like a lot.
- **CIMA**:
  - After a successful fetch, the medicine stores its form and its section 6.3 text, plus the parsed
    period.
  - A stock linked to a medicine whose form suggests a different kind, or whose use-within is not yet
    confirmed, gets `container_offer_pending`.
  - The product page asks once, with the same prompt as the "use the official name?" offer (`StockValuesConfirmModal`, `StockDetailPage.jsx:254`): "CIMA says
    this is an eye drop. Track it by bottles? After opening: *"…the sentence…"* → 4 weeks. [Confirm]
    [Change]".
  - Existing linked stocks get the offer once, at the next sync.
- **Parsing 6.3**: patterns for a number and a unit (days, weeks, months) near "apertura", "abierto"
  or "primer uso", and a separate pattern for "hasta la fecha de caducidad". Anything else is not
  understood, and the user is asked. Unit-tested against the recorded texts below.

| Medicine (CIMA) | Section 6.3 says | Parsed |
|---|---|---|
| Avancort 27,5 µg nasal spray | "Tras la apertura: 2 meses." | 2 months |
| Avancort Duo nasal spray | "Validez en uso (después del primer uso): 6 meses." | 6 months |
| Emadine 0,5 mg/ml eye drops | "No utilizar EMADINE durante más de 4 semanas después de la primera apertura del envase." | 4 weeks |
| Primperan 1 mg/ml oral solution | "…se podrá utilizar el producto hasta la fecha de caducidad indicada en el envase." | no limit |

### API (under `/api/stock/{id}/`)

| Endpoint | Does |
|---|---|
| `POST containers/` | Open a bottle (`label`, optional `lot_selections`, `client_created_at`). Answers the stock and the `consumption_id` for Undo. |
| `PATCH containers/{cid}/` | Level and/or label. Precondition on the bottle's `updated_at`, like other offline edits. |
| `POST containers/{cid}/empty/` | Finish the bottle. |
| `POST container-offer/` | The owner's answer to the CIMA suggestion (kind, use-within or "no limit", or decline). |
| `POST /api/stock/` and `PATCH /api/stock/{id}/` | Take `kind` and the use-within fields. |

All writes carry an idempotency key and go through the offline queue with an optimistic update and a
registered rollback, like a consumption. Guests of a shared stock can open bottles and set levels (they
can consume today), and only the owner answers the offer or changes the kind.

### Frontend

- **`FuelGauge`**: a radio group of five segments (Reserve, ¼, ½, ¾, Full) drawn as a fuel gauge.
  Every segment is a 44 px target with an accessible name, it uses the theme tokens (light and dark),
  and the current level is selected.
- **`ContainerSheet`** (on `ModalFrame`): the stock's open bottles, each with its label or opening date,
  its discard-by date and its gauge; Empty per bottle; "Open another bottle". Opened from the toast
  button, the inventory swipe and the product page.
- **Toast**: today it takes one `action` (Toast.jsx). It will take up to two, so Undo and "How much is
  left?" fit side by side, wrapping under the message at 320 px.
- **Product page**: a section "Open bottles" above the lots, and the CIMA offer prompt.
- **Stock form**: the kind ("Counted in units" / "A bottle or a tube: syrup, drops, spray, cream…"),
  and for a container "Use within … after opening" (days, weeks or months, or "No limit").
- **Routine form**: the quantity per dose is hidden for a container stock.
- **Inventory row**: the open bottles' mini gauges and "+ N sealed" instead of "N ud.". The swipe opens
  the sheet. The alerts list includes discard-by.

## Scope

### Included

- The `container` kind, open bottles with a level and an optional label, readings, Empty with the
  "Open another?" question.
- The estimate and severities for container stocks; discard-by in the expiry severity and the alerts.
- CIMA: the form and section 6.3 stored per medicine, the parser, the offer prompt, the offer for
  existing linked stocks.
- The gauge, the sheet, the two-button toast, the form, product page and inventory changes, en/es/gl.
- Seed: a container stock with two open bottles (one labelled) and readings, and a CIMA-linked one.
  The screenshots are regenerated, with one scene showing the gauge.
- Docs: README and site feature bullet, `docs/upgrade.md` (migrations only, nothing to do),
  `MEMORY.md`.

### Not included

- Dose counting of any kind, including from CIMA's "120 sprays".
- A push notification for discard-by.
- Converting an existing stock with history from units to bottles.
- Volumes (ml) or partial levels finer than a quarter.

## Affected areas

| Area | Impact |
|------|--------|
| backend/ (Django/DRF) | `Stock` fields, `OpenContainer`, `LevelReading`; container endpoints; the offer endpoint; serializer fields, estimate and severities; the routine log skips consumption for a container stock. |
| regulatory | `Medicine` gets the form and section 6.3; the fetch requests section 6.3 (one more throttled call per medicine); the parser; setting the offer. |
| Celery / Redis | No new task: the existing fetch and sync carry the new data. |
| database (migrations) | Schema migrations; a data migration that copies the form from `Medicine.raw` for existing medicines. Existing stocks become `units`: no behaviour change. |
| frontend/ (React, offline queue, Service Worker) | `FuelGauge`, `ContainerSheet`, the two-button toast, the form, product page, inventory row and alerts, routine form; offline mutations with rollbacks; i18n en/es/gl. |
| e2e/ | Specs for opening, setting a level, Empty → Open another, the toast button, offline level change and sync; a11y scenes for the sheet and the product page. |
| site/ | A feature bullet and the screenshot. |
| Docker / CI | None. |

## Implementation order

1. Backend model and migrations: kind, use-within fields, `OpenContainer`, `LevelReading`.
2. Backend behaviour: open, level, empty, Undo of an opening, the routine log for a container stock,
   `remaining_quarters`, estimate, stock and expiry severity.
3. Regulatory: form and section 6.3 stored, parser with the recorded texts, the offer and its endpoint.
4. Frontend foundations: `FuelGauge`, two-button toast, offline mutations.
5. Frontend screens: stock form, product page (open bottles, offer prompt), `ContainerSheet`, inventory
   row and swipe, routine toast, alerts.
6. Seed, E2E specs, a11y scenes, screenshots, docs.

## Testing strategy

- **Backend unit tests**:
  - Opening follows the consumption order and refuses an expired lot.
  - Undo of an opening restores the unit.
  - Level and Empty write readings.
  - The estimate needs two readings two days apart, and openings are not drops.
  - The severities in every case of the table above.
  - The routine log takes nothing from a container stock and is never refused.
  - Kind changes are refused once the stock has history.
  - Guests can set levels, but cannot answer the offer.
- **Parser**: the four sentences above plus negatives (a shelf life with no opening clause, storage
  temperatures, other numbers).
- **Frontend unit tests**:
  - The gauge's keyboard and selection behaviour.
  - The sheet, the toast with two actions.
  - The form fields per kind.
  - The optimistic updates and rollbacks of each mutation.
- **E2E**:
  - Open → set ¾ → Empty → "Open another?" → Yes.
  - The toast button after a routine.
  - The inventory swipe.
  - A level set offline and synced.
  - The CIMA offer, with recorded data.
  - a11y scenes on phone, desktop and dark mode.
- **Real phone** (`PHONE_QA_PENDING.md`):
  - The gauge at 320 px with Extra large text.
  - The two-button toast.
  - The swipe on a container row.
  - Dark mode.

## Refuting

Claims checked against the code (2026-12-06):

- Lots hold an integer `quantity` and consumption draws them in a fixed order that never takes an
  expired lot: `StockLot.quantity` (`backend/apps/routines/models.py:394`), `Stock.consumable_lots`
  and `Stock.consume_lots` (`models.py:145–272`). Opening a bottle can reuse it unchanged.
- The routine log refuses when `quantity_available < stock_usage` and consumes in the same
  transaction (`backend/apps/routines/views.py:485–520`). This is the branch a container stock must
  skip.
- The estimate combines routines (24/interval × usage) and direct consumptions over 60 days, and
  feeds the severity (`backend/apps/routines/serializers.py:417–545`). Container stocks need their own
  rate. Routines give none, because the usage per dose is meaningless here.
- `get_expiry_severity` walks the lots only (`serializers.py:547`). The open bottles have to be added.
- CIMA data arrives asynchronously after the stock is saved, and the "use the official name?" offer
  lives on the stock as `name_offer_pending` (`models.py:105`, `views.py:322`). That is why the kind
  and use-within come as an offer on the product page, not in the form.
- `Medicine.raw` holds the full `medicamento` answer (`regulatory/models.py:55`,
  `clients/aemps.py:296`), and the recorded fixtures include `formaFarmaceutica` and
  `formaFarmaceuticaSimplificada` (`regulatory/test_data/aemps/medicamento_*.json`). The form needs no
  new request.
- Section 6.3 is not fetched today: the client reads only the leaflet, document type 2
  (`clients/aemps.py:466`). It is checked live:
  - `docSegmentado/contenido/1?nregistro=<n>&seccion=6.3` answers the four sentences in the table.
  - The pack name carries "120 pulverizaciones" (CN 765607), which is not used, by decision.
- The toast takes a single `action` (`frontend/src/components/Toast.jsx:50`, `showToast`). A second
  button is a real change to a shared component.
- Lot expiry has no push: the notification task handles routines and the regulatory digest only
  (`backend/apps/notifications/tasks.py`). That is why discard-by is in-app only.

Alternatives rejected:

- **Decimal quantities on lots** (a bottle = 1.0, take 0.25). It breaks the integer invariants of
  `consume_lots`, the audit rows and every client that counts units, and still pretends to measure a
  dose.
- **The level on `StockLot`.** A lot holds several bottles, and only one of them is open.
- **Millilitres or sprays from CIMA's pack name.** Rejected by the user (see Dose counting).
- **Choosing the kind only in the form.** CIMA answers after saving, so the suggestion has to be an
  offer afterwards. The form still lets the user choose.

What the refuting changed:

- The kind and use-within moved from the form to an offer prompt on the product page.
- Opening became a consumption, so Undo and the history come for free.
- The routine log's refusal is skipped for container stocks.

## Risks

- **Section 6.3 parsing misses.** Mitigated: never applied silently. The sentence is shown, and the
  user confirms or types the period.
- **Too few readings for an estimate.** Without two readings there is no run-out date, only the
  reserve and empty alerts. Acceptable, and the same as a units stock with no routine.
- **Shared stock, two people setting the same bottle.** The precondition on the bottle's `updated_at`
  turns a stale offline edit into the existing conflict flow. It is not a silent overwrite.
- **320 px with Extra large text.** Five segments plus a label are tight. The gauge drops its text
  labels for icons and accessible names below a container width, and this is checked on the phone.
- **Migration.** Additive only. Every existing stock becomes `units`, and the data migration only
  reads `Medicine.raw`. Rolling back drops the new tables and fields with no effect on lots.
- **The extra CIMA request** per medicine goes through the existing throttle and the fetch's retry
  policy, and is skipped with `REGULATORY_FETCH_ENABLED=False`.

## Implemented

**2026-12-07**, `feat/container-stocks`, T234–T242. Deviations from the design above and decisions taken
while building:

- **The gauge is a dial you drag** (T242, the owner's request after seeing five buttons): a half-circle
  fuel gauge, R on the left, F on the right, a needle that snaps to the five levels with a 40 ms tick per
  level crossed (the same felt tick as a swipe), saved on release; a `role="slider"` for keyboard and
  screen readers. Its labels scale with the dial, not with «Text size» (a recorded exception in
  `frontend-patterns`).
- **The CIMA offer is a prompt of its own** (`ContainerOfferModal`), asked once after the name offer:
  the kind (only while it can change) and the period, quoting the agency's sentence. An offer with
  nothing left to ask (a units stock that already has lots) is cleared without being shown.
- **Existing linked stocks get the offer at the first daily sync**, when the shelf-life section is
  read for the first time (`_refresh_shelf_lives`), not in the data migration, which only fills the
  form from `Medicine.raw`. With `REGULATORY_FETCH_ENABLED=False` nothing is suggested.
- **«Consume 1» is hidden on a bottle product's page**, and its inventory swipe opens the bottles
  sheet; the consume endpoint still accepts a bottle (throwing a sealed one away).
- **The inventory row shows one dial** (the emptiest bottle) and «+N»: two dials pushed the name out at
  320 px with Extra large text. The sealed count is on the second line.
- **The estimate** sums the drops between consecutive readings over 60 days (an increase is an opening
  or an undo, never consumption) and needs two readings at least two days apart.
- Phone checks: `docs/tasks/PHONE_QA_PENDING.md`, sections T239, T240 and T242.
