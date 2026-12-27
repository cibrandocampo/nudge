# Sign-in methods and accounts

Replaces [nas-login-oidc.md](nas-login-oidc.md), whose code is on the same branch (PR #287, not
merged). That design let an account come in several ways, with the email as a fallback for the NAS.
The user found it too complicated. The rule is now:

> **Each account has one sign-in method and uses only that one.** If the provider is down, Nudge
> says so, and that is all.

Designed as if every account were created from scratch. **Moving existing installations is a later
conversation**, and nothing is released before it.

## Decisions confirmed with the user

| Topic | Decision |
|-------|----------|
| Methods | SSO, PIN (a code by email) or password. One per account, no fallback |
| Provider down | A message. No other way in is offered |
| Access table | In Settings, for administrators: per method, *login*, *self-registration* or *self-registration and access* |
| Self-registration | The account waits until an administrator confirms it |
| Self-registration and access | The account works at once |
| Password accounts | No self-registration: an administrator creates them, the person gets an activation email and sets the password |
| Sign-in screen | Only SSO on: only its button. SSO and another: the button, and the email form under it. After the email, Nudge knows whether to ask for the PIN or the password |
| Email form title | "Sign in or register" when PIN self-registration is on, "Sign in" otherwise |
| Button text | "Sign in with <name>", with the name configurable, so it reads well in the three languages |
| New SSO person | Presses the button, signs in there and sees "waiting for an administrator" (or enters, with *and access*). No code by email |
| Users panel | In Settings, for administrators |
| First administrator | Created from `.env`. That password works once: the first sign-in asks for the person's details and a new password, a normal administrator account remains, and the one in `.env` stops working |

Defaults proposed here, open to change when approving:

1. **An activation link lasts 3 days and works once.** The same email serves for a forgotten password,
   sent by an administrator. There is no "I forgot my password" on the sign-in screen.
2. **An email belongs to one account.** Coming by SSO with the email of an active PIN or password
   account asks for its password or a PIN, and links it: from then on it is an SSO account
   (decided on 2026-12-27; it is also how existing installations move to SSO).
3. **Someone with an SSO account who types their email** is told to use the button; no PIN is sent.
4. **An SSO account whose email changes at the provider** cannot enter until an administrator
   changes it in the users panel too. Synology identifies people by username, which can be given to
   somebody else later; the email tells them apart.
5. **There is one kind of administrator**: they manage users and also enter Django Admin.
6. **Turning a method off stops new sign-ins**; sessions already open go on until they are closed.
   Deactivating an account does end its sessions.
7. **Nudge refuses a change that leaves no administrator able to sign in.** With only SSO on, a NAS
   that is down still locks everybody out: a command on the server lets an administrator back in.
8. **New installation**: PIN and password on *login*. SSO starts on *self-registration* once its
   connection data is in `.env`.

## Design

### Access table

One row per method, in the database, so a change applies at once.

| Method | Off | Login | Self-registration | Self-registration and access |
|---|:-:|:-:|:-:|:-:|
| SSO | ✓ | ✓ | ✓ | ✓ |
| PIN | ✓ | ✓ | ✓ | ✓ |
| Password | ✓ | ✓ | — | — |

The four are steps of one scale, so each row holds one value. The screen shows them as the user
described: a *login* checkbox and the two kinds of registration, which exclude each other and need
*login*. SSO without connection data shows as not available, with a pointer to the guide.

The connection data stays in `.env` (`OIDC_DISCOVERY_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`,
`OIDC_PROVIDER_NAME`), because it holds a secret. `SIGNUP_POLICY` and `OIDC_SIGNUP_POLICY`, never
released, go away; `ALLOW_SELF_SIGNUP` stops being read.

### Accounts

| State | Meaning | Leaves it by |
|---|---|---|
| Active | Can sign in with its method | |
| Unfinished | PIN registration without its first code, or password account without its password | Entering the code; opening the link |
| Waiting | Registered, needs an administrator | Approve, or reject (deletes it) |
| Deactivated | Closed by an administrator | Activating it |

`is_active`, `signup_pending` and `approval_requested_at` already express the four.

```
 SSO       button ─► provider ─► known? ─ yes ─► active ► in · waiting ► "waiting" · deactivated ► refused
                                   └ no ─► email of a PIN or password account ► prove it ► linked, in
                                           login only ► "no account"
                                           self-registration ► waiting + push to administrators
                                           … and access ► in
 PIN       email ─► account? ─ yes ─► code ─► in
                       └ no ─► login only ► "no account"
                               otherwise ► code (proves the email) ─► waiting, or in
 Password  administrator creates it ─► email with link ─► sets the password ─► in
                                       afterwards: email ─► password ─► in
```

- An unfinished PIN registration has proved nothing, so it does not hold the email: an administrator
  creating that account, or the person coming by SSO, replaces it.
- PIN accounts created by an administrator are active at once: the code already proves the email.
- **SSO**: the identity is (issuer, subject), one per account, and its email must be the account's. A
  person who enters for the first time gives their name in the step that exists today.
- **Changing method** (PIN ↔ password): to password sends the activation link, and to PIN erases the
  password. To SSO, only the person can, by linking; from SSO, only `restore_access`.
- **Activation link**: Django's own signed token, valid for 3 days, void once the password changes; no
  table. It travels after `#` in the address, so it reaches no server log. It needs `NUDGE_SITE_URL`.

### First administrator

`ensure_admin` still creates the account from `ADMIN_EMAIL` and `ADMIN_PASSWORD` when there is none,
now marked *setup pending*. Signing in with that password opens no session: it leads to a form with
name, email and a new password, different from that one. Saving turns that same account into a normal
administrator and signs in. Until then, that password is good for nothing else.

The email is not checked with a code: at that point the mail server may not be set up.

### Way back in

`manage.py restore_access <email>`, on the server: turns password sign-in on, makes that administrator
a password account and prints an activation link.

### Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | `/api/auth/config/` | Public: whether there is an email form, whether it registers, and the SSO name or null |
| POST | `/api/auth/login/start/` | Answers `otp`, `password` or `sso`; or that the method is off, the account waits or does not exist |
| POST | `/api/auth/login/verify/` | As today; `setup_required` for the first administrator |
| POST | `/api/auth/setup/` | First administrator: the `.env` password with the new details |
| POST | `/api/auth/password-link/` | Token and new password; signs in |
| GET | `/api/auth/oidc/start/`, `/callback/` | `link/start/` and `link/` (POST) move an account to SSO |
| GET / PATCH | `/api/auth/access/` | Administrators: the access table |
| GET / POST | `/api/auth/users/` | Administrators: list, create |
| PATCH / DELETE | `/api/auth/users/<id>/` | Administrators: name, email, method, role, active |
| POST | `/api/auth/users/<id>/approve/`, `/send-link/` | Administrators. Rejecting is deleting |

`/api/auth/token/` (username and password) is removed: the app does not use it. Django Admin's own
sign-in page leads to Nudge's, which already opens it for administrators.

### Screens

```
 Sign-in (SSO + PIN)            Settings (administrators)       Users
┌────────────────────────┐    ┌─────────────────────────┐    ┌──────────────────────────┐
│ [ Sign in with Synology]│    │ Users          2 waiting │    │ Waiting (2)              │
│ ────────── or ──────────│    │ Access                   │    │  nerea@…  SSO  ✓  ✕      │
│  Sign in or register    │    └─────────────────────────┘    │ Accounts      [ + New ]  │
│  Email [______________] │                                   │  María   PIN   active  › │
│  [      Continue      ] │                                   │  Laura   Pass  no pass › │
└────────────────────────┘                                    └──────────────────────────┘
```

- **Users**: the requests on top, then the accounts with name, email, method and state. Each opens its
  page: edit, send link, change method, administrator, deactivate, delete.
- **Delete** warns that it also deletes the person's routines and products, those shared with others
  included. Deactivating is offered first.
- **Change password** in Settings shows only for password accounts.
- These screens need the server: nothing is queued or kept on the device, as with the requests today.
- The access table has to fit 320 px with Extra large text: one block per method there.

Django Admin keeps its users list, with the method, the state and the password read-only: they are
changed in one place, where the rules are applied.

## What is kept from PR #287

| Kept | Changed | Removed |
|---|---|---|
| `oidc_core`, the fake NAS, the trip and its cookie, the service worker rules | `oidc.py`, sign-in screen, approval (moves to the users panel), push, guide, specs | Link codes, their email and endpoint, the email fallback, policies in `.env` |

Migrations 0010 and 0011 were never released: they are rewritten as one.

## Scope

### Included

Everything above, in three languages, with its tests, accessibility scenes, screenshots and
documentation.

### Not included

- Moving existing installations, and changing accounts to or from SSO: next conversation.
- "I forgot my password" on the sign-in screen; closing other sessions when a password changes.
- Roles beyond administrator; NAS groups; signing out of the NAS.
- `oidc_core` as a package: its own plan.

## Affected areas

| Area | Impact |
|------|--------|
| backend/ | Access table, users API, setup, activation link, simpler `oidc.py`, Django Admin, commands |
| Celery / Redis | Activation email; link email removed |
| frontend/ | Sign-in screen, setup and activation screens, users and access in Settings |
| database | One table, one identity per account, one field |
| e2e/ | Sign-in, activation, users and access specs; scenes; seed |
| site/, docs/ | Guide, configuration, architecture, landing card |

## Implementation order

1. Models, access table and the rule of one method, applied to PIN and password.
2. SSO on the new rules.
3. Users API, activation link, protections, `restore_access`.
4. First administrator.
5. Frontend: sign-in, activation and setup screens.
6. Frontend: users and access.
7. E2E, scenes, screenshots.
8. Documentation.

Same branch and PR, one commit per task.

**Refactoring is part of the work** (asked by the user): when a task finds that restructuring the code it
touches would make it simpler, cleaner or more efficient, it does so in that task, keeping behaviour
covered by tests, and says what changed and why. Unrelated code still goes to a GitHub issue.

## Testing strategy

- **Backend**: a table of method × value × account state for each way in; a method never opens
  another's account; link used twice, expired or altered; the last administrator protected in every
  operation (deactivate, delete, role, method, access table), two at once included; the `.env`
  password after setup and after a restart.
- **Frontend**: the sign-in screen for each combination; users and access; non-administrators kept out.
- **End to end**: SSO request, approval and entry; PIN registration; account created and activated from
  the email; provider down; a change in the access table seen on the sign-in screen.
- **Real phone**: installed app to the NAS and back; the activation link opened from the mail app.
- **User**: a real sign-in with the NAS.

## Refuting

What checking against the code changed:

- **A second door**: `auth/token/` accepts a username and password whatever the method of the account
  (`backend/apps/users/views.py`, `LockedTokenObtainPairView`), and only tests use it
  (`e2e/tests/auth-cookie.spec.js`, `regulatory.spec.js`). It is removed and those two change.
- **The password in `.env` comes back** only if no superuser exists (`ensure_admin.py`). Protecting the
  last administrator is what keeps it dead, so administrators stay superusers.
- **3 days** is already Django's default for such links, and its token covers password and email:
  changing either voids it.
- **Deleting a person** cascades to routines and products (`backend/apps/routines/models.py`), shared
  ones included: hence the warning.
- **The seed** refuses databases with several PIN accounts and creates password ones
  (`seed.py`, `_assert_not_real_database`): it still works, but has to complete the first administrator
  so that E2E can sign in.
- **A squatted email**: anybody can start a PIN registration with somebody else's email. Without the
  "unfinished does not hold the email" rule, that would block the real person's SSO account.

Alternatives rejected:

- **Two booleans per method** instead of one scale: they allow combinations that mean nothing.
- **A separate invitations table**: the signed token needs none.
- **Forcing one administrator with a password at all times**: it would contradict "only SSO". The
  server command covers the emergency.

## Risks

- **"Self-registration and access" for SSO trusts the provider's emails.** Somebody who can edit their
  own email there could register with another person's, and receive what is shared with that address.
  It never opens an existing account. The screen explains it; with approval, an administrator sees
  the email and the NAS username.
- **Email becomes necessary** to create password accounts. Without a mail server, the panel says why it
  cannot.
- **Installed app**, iOS above all: the trip to the NAS and the activation link may open in the browser.
- **Existing installations**: their environment policy stops being read. Settled in the migration
  conversation, before any release.
