# Sign in with a Synology NAS

Nudge can let people in with the account they already have on a Synology NAS, through
OpenID Connect (OIDC) and Synology's **SSO Server** package. Their NAS password never
reaches Nudge.

Each Nudge account signs in **one way only**: with the NAS, with a PIN by email, or with a
password. An account of the NAS has no other way in, so while the NAS is down that person
waits.

Checked with DSM 7. Another OIDC provider should work too: see
[Other providers](#other-providers).

- [Before you start](#before-you-start)
- [1. Set up SSO Server](#1-set-up-sso-server)
- [2. Configure Nudge](#2-configure-nudge)
- [3. Try it](#3-try-it)
- [Who can open an account](#who-can-open-an-account)
- [People who already have a Nudge account](#people-who-already-have-a-nudge-account)
- [Day to day](#day-to-day)
- [If something fails](#if-something-fails)

## Before you start

- **Nudge and the NAS both need a domain with valid HTTPS.** The Nudge backend must also
  reach the NAS at its public address from inside the container.
- **Each person needs an email on the NAS** (DSM: Control Panel → User & Group). Somebody
  who already uses Nudge needs the same one there, to
  [link their account](#people-who-already-have-a-nudge-account).
- **Keep one administrator that signs in with a password**, so a NAS that is down does not
  keep everybody out.

## 1. Set up SSO Server

In DSM, install **SSO Server** from Package Center and open it:

1. **General Settings**: set the **Server URL** to the public address of the NAS, for
   example `https://nas.example.com`. Use the same address in `OIDC_DISCOVERY_URL` below.
2. **Service → OIDC**: tick **Enable OIDC server**.
3. **Application**: add an OIDC application called `Nudge`, with this redirect URI (your
   Nudge address, with the final slash):

   ```
   https://nudge.example.com/api/auth/oidc/callback/
   ```

4. Copy its **Application ID** and **Application Secret**. To see them again, select the
   application and choose **Edit**.

## 2. Configure Nudge

In `.env`:

```env
NUDGE_SITE_URL=https://nudge.example.com
OIDC_DISCOVERY_URL=https://nas.example.com/webman/sso/.well-known/openid-configuration
OIDC_CLIENT_ID=<Application ID>
OIDC_CLIENT_SECRET=<Application Secret>
```

Then apply it with `docker compose up -d`. The variables are described in
[configuration.md](configuration.md#sign-in-with-an-identity-provider-oidc).

## 3. Try it

1. Open `/login` signed out: there is a **Sign in with Synology** button.
2. Sign in on the NAS with an account whose email is not in Nudge yet. Nudge says that an
   administrator has to approve it.
3. As the administrator, open **Settings → Manage users** and approve it.
4. Press the button again: that person is in.

## Who can open an account

An administrator decides it in **Settings → Ways to sign in**, on the **SSO** row:

| Ticked | A person of the NAS without a Nudge account |
|---|---|
| Nothing | Nobody signs in with the NAS |
| *Sign in* | Is refused |
| *Self-registration* (as it comes) | Registers and waits for an administrator |
| *Self-registration and access* | Comes in at once |

When somebody waits, the administrators get a push notification and see how many there are in
**Settings**. Approving sends the person an email; rejecting deletes the request, and they may
ask again. An account that signs in with the NAS begins when the person presses the button: an
administrator cannot create it beforehand.

The block on disposable email addresses applies only to registering by email.

## People who already have a Nudge account

**Before turning it on, check that everyone has the same email in Nudge and on the NAS.** Correct
it in **Settings → Manage users** or in DSM.

The first time they press the button, Nudge finds the account with that email and asks for its
password, or for a PIN sent there. That links the two: the account keeps everything it had and,
from then on, signs in only with the NAS. There is no approval to give, and it works even with the
PIN and the password turned off.

If the emails differ, Nudge takes the person for somebody new. Should that happen, delete the new
account in **Manage users**, make the emails match and have them press the button again.

## Day to day

- **When the NAS is down**, the button says so. People with a PIN or a password sign in as
  always.
- **Taking access away**: disabling the NAS account does not end a session that is already open
  in Nudge. Deactivate the account in **Manage users**: that closes its sessions.
- **If somebody's email changes on the NAS**, they cannot come in until an administrator writes
  the new one in **Manage users**. Synology identifies people by their username, which can be
  given to somebody else later; the email tells them apart.
- **Before you give a NAS username to somebody else**, deactivate or delete the Nudge account of
  the person who had it.
- **Signing out of Nudge does not sign out of the NAS.** On a shared device, sign out of DSM
  too.

## If something fails

| What you see | What to check |
|---|---|
| No button | `OIDC_DISCOVERY_URL`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` must all be set, the containers recreated, and *Sign in* ticked for SSO in **Ways to sign in** |
| The backend does not start | Its log names the variable: `NUDGE_SITE_URL` is missing, or the discovery URL is not `https` |
| "Not available right now" | `docker compose logs backend` has the reason. "… belongs to another issuer": the Server URL in SSO Server and the address in `OIDC_DISCOVERY_URL` are not the same. Otherwise the backend may not reach the NAS: this must print 200: `docker compose exec backend python -c "import requests; print(requests.get('<OIDC_DISCOVERY_URL>', timeout=5).status_code)"` |
| The NAS refuses the request | The redirect URI must match exactly, final slash included |
| "There is no Nudge account for that Synology account" | Self-registration is off for SSO: turn it on in **Ways to sign in** so that they can register |
| The email belongs to an account that signs in another way | That account cannot be linked now: it is deactivated, waits for approval, has not finished its first sign-in, or belongs to another account of the NAS. See it in **Manage users** |
| Linking the account took too long | There are 10 minutes to enter the password or the PIN. Press the button again |
| The email of the Synology account has changed | Write the new one in **Manage users** |
| "That Synology account can't get into Nudge" | The account is deactivated |
| "We couldn't sign you in" | The person cancelled or took over 10 minutes. If the log of the backend says "oidc answer refused", the reason follows: a wrong ID or secret, for example |
| The NAS account has no email | Add it in DSM |
| No administrator can sign in | [Let one back in from the server](troubleshooting.md#no-administrator-can-sign-in) |

## Other providers

Any OpenID Connect provider that offers a discovery document, the authorization code flow,
PKCE (`S256`), signed ID tokens (RSA or elliptic curve) and an `email` claim should work.
Only Synology has been tested. Set `OIDC_PROVIDER_NAME` to the name for the button.
