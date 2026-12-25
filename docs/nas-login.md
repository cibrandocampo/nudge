# Sign in with a Synology NAS

Nudge can let people in with the account they already have on a Synology NAS, through
OpenID Connect (OIDC) and Synology's **SSO Server** package. Their NAS password never
reaches Nudge. Signing in by email stays as it was, and is the way in when the NAS is down.

Checked with DSM 7. Another OIDC provider should work too: see
[Other providers](#other-providers).

- [Before you start](#before-you-start)
- [1. Set up SSO Server](#1-set-up-sso-server)
- [2. Configure Nudge](#2-configure-nudge)
- [3. Try it](#3-try-it)
- [Who can open an account](#who-can-open-an-account)
- [Day to day](#day-to-day)
- [If something fails](#if-something-fails)

## Before you start

- **Nudge and the NAS both need a domain with valid HTTPS.** The Nudge backend must also
  reach the NAS at its public address from inside the container.
- **Email must work** ([configuration.md](configuration.md#email-smtp)): the first sign-in
  sends a code.
- **Give each person the same email in Nudge and on the NAS** (DSM: Control Panel → User &
  Group). It is how Nudge finds the account the first time. With different emails
  Nudge takes the person for a new one: they are refused, or get a second, empty account or
  request, depending on [the policy](#who-can-open-an-account).
- **Keep one administrator that signs in with a password.** If your mail server runs on the
  same NAS, codes do not arrive while it is down.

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
OIDC_SIGNUP_POLICY=approval
```

Then apply it with `docker compose up -d`. The variables are described in
[configuration.md](configuration.md#sign-in-with-an-identity-provider-oidc).

## 3. Try it

1. Open `/login`: there is a **Sign in with Synology** button under the email form.
2. Sign in on the NAS. Nudge sends a 6-digit code to the email of that NAS account.
3. Enter the code. The two accounts are now linked, and the next sign-in asks for no code.

The code is there because the NAS does not state that the email is really that person's.

**To change somebody's email, change it in Nudge (Django Admin) and on the NAS.** The next
sign-in asks for a code again and keeps the account. Changed only on the NAS, the person
counts as a new one.

## Who can open an account

Someone with a NAS account but none in Nudge is a new sign-up. There are two policies, one
for each way in, and each can be `closed`, `approval` or `open`:

| You want | `SIGNUP_POLICY` (email) | `OIDC_SIGNUP_POLICY` (NAS) |
|---|---|---|
| Only the accounts you create | `closed` | `closed` |
| Anyone on the NAS, no strangers | `closed` | `open` |
| Anyone on the NAS, once you agree | `closed` | `approval` |
| Anyone may ask, you decide | `approval` | `approval` |

With `approval`, the person confirms their email and waits. Administrators (accounts with
**Staff status**) get a push notification and see how many are waiting on **Settings**, where
**Review requests** lets them approve or reject. Approving sends the person an email;
rejecting deletes the request, and they may ask again.

An account that already exists and is active never needs approval to be linked.

A NAS account counts as trusted: the block on disposable email addresses applies only to
sign-ups by email.

## Day to day

- **When the NAS is down**, the button says so and the person types their email. They get a
  code, or are asked for their password if that is how you set up their account. With email
  sign-ups `closed`, a new person has to wait for the NAS.
- **Taking access away**: disabling the NAS account does not end a session that is already
  open in Nudge, nor stop the person from signing in by email. Deactivate the account in
  Django Admin (untick **Active**).
- **Before you give a NAS username to somebody else**, deactivate the Nudge account of the
  person who had it, or delete its link (Django Admin → the user → external identities).
  Synology identifies people by their username.
- **Signing out of Nudge does not sign out of the NAS.** On a shared device, sign out of DSM
  too.

## If something fails

| What you see | What to check |
|---|---|
| No button | `OIDC_DISCOVERY_URL`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` must all be set, and the containers recreated |
| The backend does not start | Its log names the variable: `NUDGE_SITE_URL` is missing, the discovery URL is not `https`, or a policy has an unknown value |
| "Not available right now" | `docker compose logs backend` has the reason. "… belongs to another issuer": the Server URL in SSO Server and the address in `OIDC_DISCOVERY_URL` are not the same. Otherwise the backend may not reach the NAS: this must print 200: `docker compose exec backend python -c "import requests; print(requests.get('<OIDC_DISCOVERY_URL>', timeout=5).status_code)"` |
| The NAS refuses the request | The redirect URI must match exactly, final slash included |
| "That Synology account can't get into Nudge" | It has no active account in Nudge with that email and `OIDC_SIGNUP_POLICY` is `closed` (the default), or the account was deactivated |
| "We couldn't sign you in" | The person cancelled or took over 10 minutes. If the log of the backend says "oidc answer refused", the reason follows: a wrong ID or secret, for example |
| The NAS account has no email | Add it in DSM |
| A second, empty account | The emails are different. Delete the new account in Django Admin, match the emails and sign in again |

## Other providers

Any OpenID Connect provider that offers a discovery document, the authorization code flow,
PKCE (`S256`), signed ID tokens (RSA or elliptic curve) and an `email` claim should work.
Only Synology has been tested. Set `OIDC_PROVIDER_NAME` to the name for the button.
