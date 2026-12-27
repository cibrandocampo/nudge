# Nudge

<p align="center">
  <a href="https://hub.docker.com/r/cibrandocampo/nudge-frontend"><img src="https://img.shields.io/docker/pulls/cibrandocampo/nudge-frontend?logo=docker&label=Frontend&color=blue" alt="Docker Hub frontend pulls"/></a>
  <a href="https://hub.docker.com/r/cibrandocampo/nudge-backend"><img src="https://img.shields.io/docker/pulls/cibrandocampo/nudge-backend?logo=docker&label=Backend&color=blue" alt="Docker Hub backend pulls"/></a>
  <a href="https://github.com/cibrandocampo/nudge"><img src="https://img.shields.io/badge/Source-GitHub-181717?logo=github&logoColor=white" alt="Source on GitHub"/></a>
  <a href="https://github.com/cibrandocampo/nudge/releases"><img src="https://img.shields.io/github/v/release/cibrandocampo/nudge?label=Last%20release" alt="Last release"/></a>
  <a href="https://codecov.io/gh/cibrandocampo/nudge"><img src="https://codecov.io/gh/cibrandocampo/nudge/graph/badge.svg" alt="codecov"/></a>
  <a href="https://github.com/cibrandocampo/nudge/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License MIT"/></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Python-3.14-3776AB?logo=python&logoColor=white" alt="Python 3.14"/>
  <img src="https://img.shields.io/badge/Django-5.2-092E20?logo=django&logoColor=white" alt="Django 5.2"/>
  <img src="https://img.shields.io/badge/React-19.3-61DAFB?logo=react&logoColor=white" alt="React 19.3"/>
  <img src="https://img.shields.io/badge/Vite-8.4-646CFF?logo=vite&logoColor=white" alt="Vite 8.4"/>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/cibrandocampo/nudge/main/frontend/public/icons/pwa-512x512.png" width="96" alt="Nudge app icon"/>
  <br/><br/>
  <i>A gentle reminder for recurring things.</i>
  <br/>
  Set the interval once. Get nudged at the right moment. Your server, your rules.
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/cibrandocampo/nudge/main/docs/screenshots/dashboard.png" width="240" alt="Nudge dashboard with due and upcoming routines, sharing indicators, and inline stock status"/>
  &nbsp;&nbsp;
  <img src="https://raw.githubusercontent.com/cibrandocampo/nudge/main/docs/screenshots/scan-lot.png" width="240" alt="Nudge scanner open on a medicine box, the DataMatrix framed inside the viewfinder"/>
</p>

<p align="center">
  <a href="https://nudge.cibran.es/"><strong>See the project site →</strong></a>
  <br/>
  <sub>Product tour, screenshots and FAQ. This README is the technical side.</sub>
</p>

---

## What it is

A self-hosted tracker for the things that come round again: medication, filters,
fertiliser, descaling the coffee machine. You set the interval once, Nudge tells
you when it is due, and it keeps the history.

What makes it more than a checklist:

- **Stock that decrements itself.** Attach a consumable to a routine and every
  completion draws it down, lot by lot, First Expired First Out — never an
  expired lot, the opened box before a new one — with expiry warnings before
  anything goes off. For packs of one, like glucose sensors, it asks which
  serial you used, so a faulty one can be traced to its lot and serial.
- **Bottles, not just pills.** A syrup, eye drops, a nasal spray or a cream is
  tracked by bottle: drag the needle of a fuel gauge to say how much is left —
  Reserve, ¼, ½, ¾, Full — on each open bottle, as many as you keep open (one at
  home, one in the bag); past Reserve, the needle finishes the bottle, with a
  moment to change your mind and an Undo. Nothing is counted for you, because
  priming sprays and spills make any count wrong. Nudge estimates when it runs
  out from those readings, lights the reserve, and warns when an open bottle
  must be thrown away: the period after opening is read from the medicine's
  official documents and shown for you to confirm.
- **Findable at twenty items.** The inventory is one compact row per product —
  what is left, how fast it goes, when it runs out — with a search that matches
  names, categories and batch numbers, filters per category, and up to four
  products pinned to the top. What needs attention is one summary line, not a
  wall of alerts.
- **Any product, filled in from the pack.** Stock is for whatever a routine uses
  up — medicines, but also filters, batteries or toiletries. A new product
  starts with what it is (a medicine or something else); scan its pack and the
  form fills itself in: from CIMA for a medicine (official name, counted by
  units or by bottle, how long it lasts once opened), and a name to check from
  Open Food Facts for the rest when it knows the product (mostly food; for
  anything else you type the name once, and the code is kept). On an existing
  product, the scan button beside the barcode shows what the scan would change
  and lets you pick.
- **Scan the box.** Point the camera at the DataMatrix on the packaging and the
  batch, its expiry and the product code fill themselves in — or type them, for
  the boxes where the print is scratched or there is no camera to hand. A pack
  carrying a serial stays one physical box, never merged with another, so "which
  box did I open?" has an answer.
- **Knows the medicine.** For Spanish medicines, the national code on the box
  links the stock to its official record in CIMA, the AEMPS database: the
  official name, supply problems with what the agency advises, safety notices,
  whether it is still marketed, whether it can affect driving, and the patient
  leaflet to read in the app or download as a PDF —
  refreshed every day. Any change comes in one push at your daily time, and an
  active problem stays in the inventory's alerts.
- **Offline-first, honestly.** Marking a routine done and logging what you use
  queue in IndexedDB and sync when the network returns; a bottle keeps the
  reading taken last, whichever arrives first. Creating and editing need the
  server and say so. Reads come from the service-worker cache.
- **Made for the phone.** Swipe a routine to mark it done, or a product row to
  take one unit: a short tap confirms it, and a different buzz says there is not
  enough stock. Android's back gesture closes a dialog or a menu before it leaves
  the page, and every screen fits 320 px with the largest text.
- **Shared with the household.** Share a routine or a stock item with a contact;
  either of you can complete it and both see the same history.
- **Push that respects the night.** A daily heads-up, an alert when something
  falls due, follow-up reminders — with quiet hours per user.
- **Easy to read.** Light or dark theme (or follow the phone), three text sizes,
  and English, Spanish or Galician — chosen once in Settings, applied on every
  device you sign in to, with an automated accessibility check (axe, WCAG 2.2
  AA rules) on every change.
- **Your household's accounts.** Each person signs in with a code by email, a password, or
  the account they already have on your Synology NAS. Create their accounts, or let them
  register and approve them, from the phone.
- **Yours.** No SaaS, no telemetry, and registration closed unless you open it.
  Backend and database never leave the Docker network, and the session lives in a
  cookie the page's scripts cannot read.

## Up and running in 5 minutes

Two files, a few secrets, `docker compose up`:

```bash
curl -O https://raw.githubusercontent.com/cibrandocampo/nudge/main/docker-compose.yml
curl -O https://raw.githubusercontent.com/cibrandocampo/nudge/main/.env.example
cp .env.example .env
```

Fill in `.env` — at minimum `DJANGO_SECRET_KEY`, the database and Redis
passwords, `ADMIN_PASSWORD`, your domain in `DJANGO_ALLOWED_HOSTS` /
`CORS_ALLOWED_ORIGINS` / `CSRF_TRUSTED_ORIGINS`, and the VAPID key pair if you want
push notifications. Then:

```bash
mkdir -p data
docker compose up -d
```

Go to `/login` with `ADMIN_EMAIL` and `ADMIN_PASSWORD`: that password works once, to choose
your own. Only the frontend
container publishes a port; put a reverse proxy in front of it for TLS.

**→ [Full installation guide](docs/install.md)** — secrets, domain, reverse
proxy, image tags, installing it on a phone.

## Documentation

| | |
|---|---|
| [Installation](docs/install.md) | The complete walkthrough, from download to phone |
| [Configuration](docs/configuration.md) | Every environment variable |
| [Sign in with a NAS](docs/nas-login.md) | Synology SSO Server, step by step |
| [Upgrading](docs/upgrade.md) | Version-to-version notes, including the v1.x → v2.0.0 Postgres migration |
| [Backup & restore](docs/backup.md) | Dumping and restoring the database |
| [Troubleshooting](docs/troubleshooting.md) | Logs, restarts, common failures |
| [Architecture](docs/ARCHITECTURE.md) | Data model, auth flow, offline design, decisions |
| [Development](docs/development.md) | Dev environment, quality gates, and the Claude Code workflow this project is built with |

## Development

This project is developed hand in hand with [Claude](https://claude.com/claude-code) (Anthropic's AI,
through Claude Code). Claude writes most of the code, tests and documentation; the maintainer sets the
direction, takes the decisions, reviews and merges every pull request, and is the only one who acts on
production instances. Commits do not carry per-commit co-author lines: this section is the attribution
for the whole repository.

Every feature goes through the same process (the workflow is in [CLAUDE.md](CLAUDE.md), the details in
[docs/development.md](docs/development.md)):

1. **Brainstorming**: the idea is discussed with the maintainer; open questions are asked, not
   assumed.
2. **Planning**: a plan in `docs/plans/` (design, decisions, scope), split into self-contained tasks
   (local working files, not versioned).
3. **Refuting**: the plan and each task are challenged before any code: assumptions checked against
   the code, alternatives weighed, risks named.
4. **Build**: one task at a time, one commit per task, on one branch per feature (or per phase).
5. **QA**: an independent QA agent re-runs every check from scratch and returns the task until it
   passes; evidence is kept per task.
6. **CI and release**: the pull request goes green in CI (`ci.yml`: backend, frontend, and end-to-end
   with an accessibility gate; a dependency audit reports without blocking), the maintainer merges
   (`site-deploy.yml` then publishes the landing), and releases are tagged with their upgrade notes in
   [docs/upgrade.md](docs/upgrade.md).

Bugs and improvements found along the way are tracked as
[GitHub issues](https://github.com/cibrandocampo/nudge/issues).

## License

[MIT](LICENSE) © 2026 Cibrán Docampo Piñeiro. Use it, change it, distribute it,
self-host it — personally or commercially — as long as the copyright notice
survives. No warranty.
