"""A fake OpenID Connect provider for development and the E2E suite.

It behaves like Synology SSO Server where that matters to Nudge: the same claims
and scopes, no `email_verified`, no `response_mode=form_post`. Anyone can sign in
as anyone: never run it outside the dev stack.

Two addresses for one server: the browser reaches it at PUBLIC_URL, the backend
at INTERNAL_URL. `POST /control {"down": true}` makes it fail until set back.
"""

import base64
import hashlib
import html
import json
import os
import secrets
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlencode, urlsplit

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa

PUBLIC_URL = os.environ["PUBLIC_URL"]
INTERNAL_URL = os.environ["INTERNAL_URL"]
CLIENT_ID = os.environ["OIDC_CLIENT_ID"]
CLIENT_SECRET = os.environ["OIDC_CLIENT_SECRET"]
REDIRECT_URIS = os.environ["REDIRECT_URIS"].split()

KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
# Its own per start: the backend must fetch the keys again after a restart.
KID = secrets.token_hex(8)
CODES = {}  # code → what was asked for and who signed in
STATE = {"down": False}

DISCOVERY = {
    "issuer": INTERNAL_URL,
    "authorization_endpoint": f"{PUBLIC_URL}/authorize",
    "token_endpoint": f"{INTERNAL_URL}/token",
    "jwks_uri": f"{INTERNAL_URL}/keys",
    "claims_supported": ["aud", "email", "exp", "groups", "iat", "iss", "sub", "username"],
    "code_challenge_methods_supported": ["S256", "plain"],
    "grant_types_supported": ["authorization_code", "implicit"],
    "id_token_signing_alg_values_supported": ["RS256"],
    "response_types_supported": ["code", "code id_token", "id_token", "id_token token"],
    "scopes_supported": ["email", "groups", "openid"],
    "subject_types_supported": ["public"],
    "token_endpoint_auth_methods_supported": ["client_secret_basic", "client_secret_post"],
}

FORM = """<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Fake NAS</title>
<h1>Fake NAS sign-in</h1>
<form method="post" action="/authorize?{query}">
<p><label>Username <input name="username" required autofocus></label></p>
<p><label>Email <input name="email" type="email"></label></p>
<button>Sign in</button> <button name="cancel" value="1" formnovalidate>Cancel</button>
</form></html>"""


def bad_request(query):
    """What is wrong with an authorization request, or None."""
    if query.get("client_id") != CLIENT_ID:
        return "unknown client_id"
    if query.get("redirect_uri") not in REDIRECT_URIS:
        return "redirect_uri not registered"
    if query.get("response_type") != "code" or "openid" not in query.get("scope", "").split():
        return "unsupported request"
    if query.get("response_mode", "query") != "query":
        return "unsupported response_mode"
    return None


def id_token(grant):
    now = int(time.time())
    claims = {"iss": INTERNAL_URL, "aud": CLIENT_ID, "sub": grant["username"], "iat": now, "exp": now + 180}
    claims |= {"username": grant["username"], "nonce": grant["nonce"]}
    if grant["email"] and "email" in grant["scope"].split():
        claims["email"] = grant["email"]
    return jwt.encode(claims, KEY, algorithm="RS256", headers={"kid": KID})


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/health":
            return self.send_json({"ok": True})
        if STATE["down"]:
            return self.send_json({"error": "down"}, 503)
        if url.path == "/.well-known/openid-configuration":
            return self.send_json(DISCOVERY)
        if url.path == "/keys":
            key = jwt.algorithms.RSAAlgorithm.to_jwk(KEY.public_key(), as_dict=True)
            return self.send_json({"keys": [{**key, "kid": KID, "use": "sig", "alg": "RS256"}]})
        if url.path == "/authorize":
            problem = bad_request(self.fields(url.query))
            if problem:
                return self.send_json({"error": problem}, 400)
            return self.send(200, "text/html; charset=utf-8", FORM.format(query=html.escape(url.query)).encode())
        return self.send_json({"error": "not found"}, 404)

    def do_POST(self):
        url = urlsplit(self.path)
        body = self.rfile.read(int(self.headers.get("Content-Length", 0))).decode()
        if url.path == "/control":
            STATE["down"] = json.loads(body)["down"] is True
            return self.send_json(STATE)
        if STATE["down"]:
            return self.send_json({"error": "down"}, 503)
        if url.path == "/authorize":
            return self.authorize(self.fields(url.query), self.fields(body))
        if url.path == "/token":
            return self.token(self.fields(body))
        return self.send_json({"error": "not found"}, 404)

    def authorize(self, query, form):
        problem = bad_request(query)
        if problem:
            return self.send_json({"error": problem}, 400)
        answer = {"state": query.get("state", "")}
        if form.get("cancel"):
            answer["error"] = "access_denied"
        else:
            answer["code"] = secrets.token_urlsafe(24)
            CODES[answer["code"]] = {
                "redirect_uri": query["redirect_uri"],
                "scope": query["scope"],
                "nonce": query.get("nonce"),
                "challenge": query.get("code_challenge"),
                "username": form.get("username", ""),
                "email": form.get("email", ""),
            }
        self.send_response(302)
        self.send_header("Location", f"{query['redirect_uri']}?{urlencode(answer)}")
        self.end_headers()

    def token(self, form):
        client = (form.get("client_id"), form.get("client_secret"))
        basic = self.headers.get("Authorization", "")
        if basic.startswith("Basic "):
            client = tuple(unquote(part) for part in base64.b64decode(basic[6:]).decode().split(":", 1))
        if client != (CLIENT_ID, CLIENT_SECRET):
            return self.send_json({"error": "invalid_client"}, 401)
        grant = CODES.pop(form.get("code"), None)  # a code works once
        digest = hashlib.sha256(form.get("code_verifier", "").encode()).digest()
        challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode()
        if grant is None or (grant["redirect_uri"], grant["challenge"]) != (form.get("redirect_uri"), challenge):
            return self.send_json({"error": "invalid_grant"}, 400)
        return self.send_json(
            {"access_token": secrets.token_urlsafe(24), "expires_in": 180, "id_token": id_token(grant)}
        )

    @staticmethod
    def fields(encoded):
        return {name: values[0] for name, values in parse_qs(encoded).items()}

    def send_json(self, body, status=200):
        self.send(status, "application/json", json.dumps(body).encode())

    def send(self, status, content_type, body):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 9000), Handler).serve_forever()
