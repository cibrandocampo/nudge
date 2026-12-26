# Sign in with the NAS (OIDC)

**Status**: superseded before its release by [sign-in-and-accounts.md](sign-in-and-accounts.md). Kept for
what it found out about Synology and for the parts still in use (`oidc_core`, the trip and its cookie).

## Context

Nudge signs people in with a code sent by email or with a password. Many installations run on a
Synology NAS whose users already have an account there. This plan adds a third way in: the NAS
account, through OpenID Connect (OIDC) and Synology's **SSO Server** package. Email and password stay.

It also adds an approval step for new accounts, and builds the OIDC part so that other projects
(Django and FastAPI) can reuse it.

What other projects report of Synology SSO Server on DSM 7.4.1
([mail-archiver #598](https://github.com/s1t5/mail-archiver/issues/598),
[OpenTodo #1486](https://github.com/OpenTodoApp/OpenTodo/issues/1486),
[drydock #1971](https://github.com/CodesWhat/drydock/issues/1971)), to be confirmed in step 0:

- Discovery at `https://<sso host>/webman/sso/.well-known/openid-configuration`; PKCE `S256`.
- Claims `sub`, `email`, `username`, `groups`; scopes `openid`, `email`, `groups`. There is no
  `email_verified` and no `preferred_username`.
- `response_mode=form_post` fails: the answer must come in the query string.
- No end-session endpoint.

Checked on the user's own NAS (discovery document and keys): the same claims, scopes and PKCE methods;
`id_token` signed with RS256 and one published RSA key with `kid`; the token endpoint takes
`client_secret_basic` and `client_secret_post`; the development backend container reaches it. A real
sign-in worked end to end (PKCE, nonce, `client_secret_basic`, verified `id_token`, valid for 180 s):
**`sub` is the username**. The token endpoint accepted the same code twice, so Nudge does not rely on
the provider to stop a replay: the callback needs the cookie of that sign-in, which is spent on return.

## Decisions confirmed with the user

| Topic | Decision | Why |
|-------|----------|-----|
| Protocol | OIDC against SSO Server, not LDAP | The NAS password never reaches Nudge; works with other providers |
| Login screen | Two ways in: local (email) or NAS | |
| Local sign-in | Code or password: the administrator sets it per account, as today (`auth_method`); the person does not choose | |
| NAS down | The person types their email and gets a code. An account the administrator set to password is asked for its password | Nobody is locked out when the NAS is down |
| First sign-in from the NAS | Match by email, then a one-time code sent to that email; from then on, by `sub` while the NAS account keeps that email | The provider does not vouch for the email |
| New accounts from the NAS | The same one-time code | One flow; contacts are found by email, so it must be the person's own |
| Sign-up policy | `closed`, `approval` or `open`, one for email and one for the NAS; the NAS one defaults to the email one | Allows "any NAS user, no strangers by email" |
| Where to approve | One screen in Nudge for both, for administrators | Handy from the phone |
| Notice | Push to administrators and a pending count in the app | |
| Rejection | The request is deleted; the person may ask again | |
| Reuse | A framework-free OIDC core inside this repository first, its own package later | The other projects are Django and FastAPI |

Defaults chosen here, open to change on approval of the plan:

- An approved person gets an email: they have no session, so push cannot reach them.
- Linking an existing, active account never needs approval.
- "Administrator" means an active user with `is_staff`.

## Design

### Flow

```
Login screen ──GET /api/auth/oidc/start/──► 302 to DSM (state, nonce, PKCE in a signed cookie)
                                              │ the person signs in on DSM
      ◄──GET /api/auth/oidc/callback/?code&state
      code exchanged server to server, id_token verified
        │
        ├─ identity known ── active ──────► session cookie, /login?sso=done ──► app
        │                 └─ otherwise ───► /login?sso=pending | denied
        └─ identity new ── code by email ─► /login?sso=code
                                              │ POST /api/auth/oidc/link/ {code}
                                              ├─ account exists ► link ► session
                                              └─ new account ► NAS policy: open ► session
                                                                      closed ► denied, no code sent
                                                                      approval ► "waiting" screen
```

```
Login screen
 ├─ local: email ──► POST /api/auth/login/start/ ──► code or password, as set on the account
 └─ NAS ──► start: does the provider answer?
             ├─ yes ► the flow above
             └─ no ─► /login?sso=unavailable: "not available, we will email you a code"
                       └─ email ──► the local path (new emails follow the email sign-up policy)
```

Nudge asks for the email when the NAS is down because it cannot know who is signing in. "Down" is
what the backend sees: no answer from the discovery document within a short timeout, or an error in
the code exchange. If only the browser cannot reach DSM, the person goes back and uses the email form.

### OIDC core (`backend/oidc_core/`)

Plain Python, no Django import (a test enforces it), built on `PyJWT` and `requests`, both already
installed. It covers: reading and validating the discovery document, building the authorization URL
(state, nonce, PKCE), exchanging the code, verifying the `id_token` (signature against the
provider's keys, asymmetric algorithms only, `iss`, `aud`, `exp`, `nonce`) and returning a small
identity object (`issuer`, `subject`, `email`, `username`). It stores nothing and knows nothing about
accounts. Every network call has a short timeout.

A FastAPI project can call it from a thread. Turning it into a package is a later step, with
`fastapi-react-template` as its second user.

### Accounts (`backend/apps/users/`)

- `ExternalIdentity`: user, issuer, subject, email, username, dates; unique on (issuer, subject). `email`
  is the one the code was sent to: the same `sub` with another email is a new identity.
- `User.approval_requested_at` (nullable): set when a new account has proved its email and waits for
  an administrator. It complements `signup_pending` (first code not entered yet). Such an account is
  inactive: it does not appear in contacts and gets no code.
- `LoginCode.purpose` (`login` or `link`): a code asked for one use is not accepted for the other.
  The linking email says that a NAS account is about to be linked, and to ignore it if unexpected.
- `auth_method` does not change: it is still how the account signs in without the NAS. Accounts
  created from the NAS get `otp`, which makes the email code their fallback.

### Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | `/api/auth/oidc/start/` | Redirects to the provider, or to `/login?sso=unavailable` if it does not answer |
| GET | `/api/auth/oidc/callback/` | Always ends in a redirect to `/login?sso=<result>`; no email or token in the URL |
| POST | `/api/auth/oidc/link/` | `{code}`; the identity comes from the signed cookie, never from the body |
| GET | `/api/auth/signup-requests/` | `is_staff` only; the list and its count |
| POST | `/api/auth/signup-requests/<id>/approve/` and `/reject/` | `is_staff` only; act only on an account still waiting |

`/api/auth/config/` also returns the provider's display name, or null when OIDC is not configured.
`login/start/` and `login/verify/` follow the email policy and answer `approval_pending` for an
account that waits. The policy applied is that of the way in used: someone waiting after an email
sign-up who then comes from the NAS, with the NAS policy `open`, gets in once the code is entered.

### Cookies

The trip to DSM and the pending link use one signed, httpOnly cookie, `SameSite=Lax`, path
`/api/auth/oidc/`, 10 minutes. The refresh cookie stays `SameSite=Strict`: the callback sets it and
the login screen then asks for the access token with a same-origin request.

### Frontend

- Login: a "Sign in with <name>" button next to the email form. On return, the screen reads
  `sso=<result>`: finish the session, ask for the code, show "waiting for approval", or explain the
  failure and offer the email form (`unavailable` opens it directly). Finishing does what
  `loginVerify` does today: clear the signed-out mark and the previous user's data.
- Settings, administrators only: a sign-up requests screen (email, NAS username, date; approve or
  reject with confirmation) and the pending count on the Settings item of the navigation.
- Approving and rejecting need the server: they are not queued offline.
- Service worker: navigations to `/api/` must skip the runtime cache route.

### Configuration

| Variable | Meaning |
|---|---|
| `OIDC_DISCOVERY_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | All three set → the button appears |
| `OIDC_PROVIDER_NAME` | Button label, default `Synology` |
| `SIGNUP_POLICY` | Email sign-ups: `closed`, `approval` or `open`. Unset: `open` if `ALLOW_SELF_SIGNUP=True`, else `closed` |
| `OIDC_SIGNUP_POLICY` | NAS sign-ups, same values. Unset: the value of `SIGNUP_POLICY` |
| `NUDGE_SITE_URL` | Already exists; required for OIDC, it builds the redirect URI |

## Scope

### Included

Everything above, with documentation for registering Nudge in SSO Server, in three languages where
the interface is concerned.

### Not included

- LDAP; mapping NAS groups to roles; signing out of DSM.
- Ending Nudge sessions when the NAS account is disabled: an administrator deactivates the account in
  Nudge. This is documented.
- Linking or unlinking from Settings. An administrator can delete a link in Django Admin.
- Publishing the package and the FastAPI adapter: a later plan, in their own repository.

## Affected areas

| Area | Impact |
|------|--------|
| backend/ (Django/DRF) | `oidc_core`, identities, policy, endpoints, throttles, Django Admin |
| Celery / Redis | Emails (link code, approved), push to administrators |
| frontend/ (React, offline queue, Service Worker) | Login, requests screen, count, service worker route |
| database (migrations) | One new table, two new fields; no change to existing rows |
| e2e/ (specs, a11y scenes, screenshots) | Fake provider, sign-in and approval specs, new scenes, login screenshot |
| site/ | Mention the feature |
| Docker / CI | Environment variables; the fake provider in the dev and CI stacks |

## Implementation order

0. **Check against the real NAS**: discovery, `id_token` algorithm, format and stability of `sub`,
   token endpoint authentication, and that the backend container reaches the NAS domain. Needs the
   user to register an application in SSO Server. The result may adjust the core.
1. `oidc_core` and the fake provider, which copies Synology's behaviour (refuses `form_post`, sends no
   `email_verified`).
2. Models, sign-up policy and approval endpoints, applied to email sign-ups.
3. OIDC endpoints, link code and cookies.
4. Frontend: login and service worker.
5. Frontend: requests screen and count.
6. E2E, accessibility scenes and screenshots.
7. Documentation.

The branch starts from `main`, which already has `signup_pending` (PR #284).

## Testing strategy

- **Backend**: each check of the `id_token` with its failing case; state, nonce and expired or altered
  cookie; the policy as a table (existing, new, waiting and deactivated accounts × each policy × each
  way in); a code of one purpose refused for the other; approval by a non-administrator refused.
- **Frontend**: every `sso` result, requests screen, count.
- **End to end**: first sign-in with link, second sign-in without code, request and approval, provider
  down.
- **Real phone**: installed PWA on Android and iOS, going to DSM and coming back.
- **User**: a real sign-in against the NAS.

## Refuting

What the check against the code changed:

- **Service worker**: the navigation fallback skips `/api/` (`frontend/src/sw.js:34`), but the runtime
  route takes every GET under `/api/`, navigations included (`sw.js:69`). It must exclude them.
- **State storage**: there is no `CACHES` setting and gunicorn runs two workers
  (`docker-compose.yml:60`), so the default in-memory cache is not shared. State goes in a signed
  cookie.
- **Redirect URI**: the frontend nginx sends `X-Forwarded-Proto $scheme`, which is `http` behind the
  outer proxy (`frontend/nginx.conf:33`). The URI is built from `NUDGE_SITE_URL`, never from the
  request.
- **Refresh cookie**: `SameSite=Strict` (`backend/apps/users/auth_cookies.py:46`) does not travel on
  the way back from DSM, hence the separate `Lax` cookie.
- **Login codes** had no purpose (`LoginCode` in `backend/apps/users/models.py`): one is added.

Alternatives rejected:

- **LDAP**: the NAS password would go through Nudge, and LDAP Server keeps its own users.
- **`mozilla-django-oidc`, `django-allauth`**: Django only, and they bring their own session and
  account models. **Authlib**: valid for both frameworks, but adds a dependency for a small part of
  what it does. Reconsider it if step 0 finds the provider needs more than the plan expects.
- **A project template instead of a package**: every copy would need each security fix by hand.
- **`auth_method="oidc"`**: it would replace the account's fallback.

## Risks

- **Requests from strangers**: with `SIGNUP_POLICY=approval` on a public installation, anyone can ask
  for an account once their email is proven. `closed` with `OIDC_SIGNUP_POLICY=open` avoids it.
- **Different emails** in Nudge and the NAS create a second account or request instead of linking.
  Documented: match them before enabling OIDC.
- **Reused NAS usernames**: `sub` is the username, so a new person given an old username would get the
  old account. A NAS account that comes with another email is treated as new: it needs a code again.
- **Installed PWA**, iOS above all: the trip to DSM may open outside the app. Email sign-in remains.
- **Backend to NAS**: the container must resolve and reach the public domain from inside the network.
- **Mail server on the same NAS**: if the NAS is down, codes do not arrive either. Keep one
  administrator with a password.
